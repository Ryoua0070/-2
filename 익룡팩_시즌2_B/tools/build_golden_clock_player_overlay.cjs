const fs = require('node:fs');
const path = require('node:path');

// Official Mojang bedrock-samples v1.21.130.3, matching the pack's minimum engine.
// Keep these sources offline so a rebuild never silently changes vanilla poses.
const sourceDir = path.join(__dirname, 'vanilla-1.21.130');
function readSource(name) {
  // Mojang animation files contain full-line JSONC comments.
  return JSON.parse(fs.readFileSync(path.join(sourceDir, name), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
}

module.exports = function buildPlayerOverlay(root, cubes, save) {
  const playerPath = path.join(root, 'entity/player.entity.json');
  const player = fs.existsSync(playerPath)
    ? JSON.parse(fs.readFileSync(playerPath, 'utf8')) : readSource('player.entity.json');
  const d = player['minecraft:client_entity'].description;
  // Use the same skin property as the visibly working clock elytra. Evaluate
  // equipment queries in actor pre_animation, not separately in each renderer.
  const active = "(query.has_property('estex:elytra_skin_index') ? query.property('estex:elytra_skin_index') : 0) == 8";
  const swords = ['wooden','stone','copper','iron','golden','diamond','netherite'];
  // The legacy get_equipped_item_name query exposes legacy/internal names;
  // match full item identifiers in the actual equipment slot instead.
  const holdingSword = `query.is_item_name_any('slot.weapon.mainhand', 0, ${swords.map(m => `'minecraft:${m}_sword'`).join(', ')})`;
  // Check the current client item too: server synchronization runs every five
  // ticks and must never briefly hide a non-sword after a hotbar switch.
  const state = `variable.pa_clock_sword_visible = (${active}) && ${holdingSword} && !query.is_spectator;`;
  d.scripts.initialize = d.scripts.initialize.filter(s => !s.startsWith('variable.pa_clock_sword_visible ='));
  d.scripts.initialize.push('variable.pa_clock_sword_visible = 0.0;');
  d.scripts.pre_animation = d.scripts.pre_animation.filter(s => !s.startsWith('variable.pa_clock_sword_visible ='));
  d.scripts.pre_animation.push(state);
  const visible = 'variable.pa_clock_sword_visible && !variable.map_face_icon';
  const handName = 'pa_clock_hand';
  const sourceBones = readSource('humanoid.custom.geo.json')['minecraft:geometry'][0].bones;
  const hand = sourceBones.find(b => b.name.toLowerCase() === 'rightitem');
  const pivot = hand.pivot;
  // A separate sibling of rightItem keeps the rapier visible when the actual
  // held-item bone is hidden. Preserve vanilla ancestor transforms and pivots.
  const needed = new Set();
  let ancestor = hand;
  while (ancestor) {
    needed.add(ancestor.name);
    ancestor = sourceBones.find(b => b.name === ancestor.parent);
  }
  const bones = sourceBones.filter(b => needed.has(b.name)).map(b => {
    const copy = {name: b.name, pivot: b.pivot};
    if (b.parent) copy.parent = b.parent;
    if (b.rotation) copy.rotation = b.rotation;
    if (b === hand) copy.name = handName;
    return copy;
  });
  const shifted = structuredClone(cubes);
  for (const cube of shifted) {
    cube.origin = cube.origin.map((v, i) => v + pivot[i]);
    if (cube.pivot) cube.pivot = cube.pivot.map((v, i) => v + pivot[i]);
  }
  bones.push({name: 'pa_clock_blade', parent: handName, pivot, cubes: shifted});
  save('models/entity/pa_golden_clock_rapier.geo.json', {
    format_version: '1.16.0', 'minecraft:geometry': [{
      description: {identifier: 'geometry.pa.golden_clock_rapier', texture_width:48, texture_height:8,
        visible_bounds_width:5, visible_bounds_height:5, visible_bounds_offset:[0,1,0]}, bones
    }]
  });

  // The player controller already selects the correct walk/attack/first-person
  // animations. Mirror only its item-bone channels into our separate hand bone.
  // Retain every original channel unchanged so inactive vanilla rendering stays native.
  const allAnimations = {};
  for (const file of ['player.animation.json', 'player_firstperson.animation.json', 'humanoid.animation.json', 'skeleton.animation.json']) {
    Object.assign(allAnimations, readSource(file).animations);
  }
  const animations = {};
  for (const [alias, originalId] of Object.entries(readSource('player.entity.json')['minecraft:client_entity'].description.animations)) {
    const original = allAnimations[originalId];
    const itemKey = Object.keys(original?.bones ?? {}).find(k => k.toLowerCase() === 'rightitem');
    if (!itemKey) continue;
    const id = `animation.pa.clock_mirror.${alias}`;
    const mirrored = structuredClone(original);
    mirrored.bones[handName] = structuredClone(original.bones[itemKey]);
    animations[id] = mirrored;
    d.animations[alias] = id;
  }
  animations['animation.pa.clock_native_visibility'] = {
    loop:true, bones:{rightitem:{scale:`${visible} ? 0.0 : 1.0`}}
  };
  // Player geometry has no attachable -24 offset; the grip is already centered
  // at the native rightItem pivot. Only the cosmetic's hold rotation/size changes.
  animations['animation.pa.golden_clock_rapier.third'] = {
    loop:true, bones:{pa_clock_blade:{rotation:[90,0,0],scale:0.95}}
  };
  animations['animation.pa.golden_clock_rapier.first'] = {
    loop:true, bones:{pa_clock_blade:{rotation:[90,-15,-10],position:[0,1,0],scale:0.72}}
  };
  save('animations/pa_golden_clock_rapier.animation.json', {format_version:'1.8.0',animations});
  d.textures.pa_clock_rapier = 'textures/models/pa_golden_clock_rapier';
  d.materials.pa_clock_rapier = 'entity_alphatest';
  d.geometry.pa_clock_rapier = 'geometry.pa.golden_clock_rapier';
  d.animations.pa_clock_native_visibility = 'animation.pa.clock_native_visibility';
  d.animations.pa_clock_first = 'animation.pa.golden_clock_rapier.first';
  d.animations.pa_clock_third = 'animation.pa.golden_clock_rapier.third';
  const ownAliases = new Set(['pa_clock_native_visibility','pa_clock_first','pa_clock_third']);
  d.scripts.animate = d.scripts.animate.filter(a => !ownAliases.has(typeof a === 'string' ? a : Object.keys(a)[0]));
  d.scripts.animate.push(
    {pa_clock_first:`${visible} && variable.is_first_person`},
    {pa_clock_third:`${visible} && !variable.is_first_person`},
    // Last, after the vanilla root controller. Do not reset unrelated bone channels.
    {pa_clock_native_visibility:visible}
  );
  const controller = 'controller.render.pa.golden_clock_rapier';
  d.render_controllers = d.render_controllers.filter(c => !(typeof c === 'string' ? c === controller : controller in c));
  d.render_controllers.push({[controller]:visible});
  save('render_controllers/pa_golden_clock_rapier.render_controllers.json', {
    format_version:'1.8.0',render_controllers:{[controller]:{
      geometry:'Geometry.pa_clock_rapier', materials:[{'*':'Material.pa_clock_rapier'}], textures:['Texture.pa_clock_rapier']
    }}
  });
  save('entity/player.entity.json', player);

  // Archive only this generator's old overrides outside the resource pack,
  // then remove them: vanilla swords must have no replacement attachable at all.
  const archive = path.join(__dirname, 'backups/rapier-before-native-overlay');
  fs.mkdirSync(archive, {recursive:true});
  const oldFiles = ['models/entity/pa_clock_sword_default.geo.json',
    ...['wooden','stone','copper','iron','golden','diamond','netherite'].map(m=>`attachables/pa_clock_${m}_sword.json`)];
  for (const relative of oldFiles) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) continue;
    const backup = path.join(archive, path.basename(file));
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    fs.unlinkSync(file);
  }
  console.log(`Built player rapier overlay (${cubes.length} cubes); removed 7 vanilla sword overrides; mirrored ${Object.keys(animations).length-3} item animations.`);
};
