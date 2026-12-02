const fs=require('node:fs');
const path=require('node:path');
// Bedrock damage is the component bonus + the player's base attack (1).
const tiers={
 wooden:{damage:4,durability:59,enchant:15,repair:['minecraft:planks']},
 stone:{damage:5,durability:131,enchant:5,repair:['minecraft:cobblestone','minecraft:blackstone','minecraft:cobbled_deepslate']},
 copper:{damage:5,durability:190,enchant:13,repair:['minecraft:copper_ingot']},
 iron:{damage:6,durability:250,enchant:14,repair:['minecraft:iron_ingot']},
 golden:{damage:4,durability:32,enchant:22,repair:['minecraft:gold_ingot']},
 diamond:{damage:7,durability:1561,enchant:10,repair:['minecraft:diamond']},
 netherite:{damage:8,durability:2031,enchant:15,repair:['minecraft:netherite_ingot']}
};
module.exports=function(root,cubes,save){
 const archive=path.join(__dirname,'backups/rapier-before-custom-swords');fs.mkdirSync(archive,{recursive:true});
 const playerFile=path.join(root,'entity/player.entity.json');
 if(fs.existsSync(playerFile)){
  const p=JSON.parse(fs.readFileSync(playerFile,'utf8')),d=p['minecraft:client_entity'].description;
  const original=JSON.parse(fs.readFileSync(path.join(__dirname,'vanilla-1.21.130/player.entity.json'),'utf8'));
  const backup=path.join(archive,'player.entity.json');if(!fs.existsSync(backup))fs.copyFileSync(playerFile,backup);
  for(const [alias,id] of Object.entries(d.animations)){
   if(id.startsWith('animation.pa.clock_mirror.')) d.animations[alias]=original['minecraft:client_entity'].description.animations[alias];
   else if(alias.startsWith('pa_clock_')) delete d.animations[alias];
  }
  for(const group of ['materials','textures','geometry'])delete d[group].pa_clock_rapier;
  for(const key of ['initialize','pre_animation'])d.scripts[key]=d.scripts[key].filter(s=>!s.startsWith('variable.pa_clock_sword_visible ='));
  d.scripts.animate=d.scripts.animate.filter(a=>!(typeof a==='string'?a:Object.keys(a)[0]).startsWith('pa_clock_'));
  d.render_controllers=d.render_controllers.filter(a=>!(typeof a==='string'?a:Object.keys(a)[0]).startsWith('controller.render.pa.golden_clock_rapier'));
  const canonical=o=>JSON.stringify(o,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v);
  if(canonical(p)===canonical(original))fs.unlinkSync(playerFile);else save('entity/player.entity.json',p);
 }
 save('models/entity/pa_golden_clock_rapier.geo.json',{format_version:'1.16.0','minecraft:geometry':[{description:{identifier:'geometry.pa.golden_clock_rapier',texture_width:48,texture_height:8,visible_bounds_width:5,visible_bounds_height:5,visible_bounds_offset:[0,1,0]},bones:[{name:'rapier',binding:'query.item_slot_to_bone_name(context.item_slot)',pivot:[0,0,0],cubes}]}]});
 save('animations/pa_golden_clock_rapier.animation.json',{format_version:'1.8.0',animations:{
  'animation.pa.golden_clock_rapier.third':{loop:true,bones:{rapier:{rotation:[90,0,0],position:[0,24,0],scale:0.95}}},
  'animation.pa.golden_clock_rapier.first':{loop:true,bones:{rapier:{rotation:[90,60,-10],position:[0,25,0],scale:0.72}}}
 }});
 save('render_controllers/pa_golden_clock_rapier.render_controllers.json',{format_version:'1.8.0',render_controllers:{'controller.render.pa.golden_clock_rapier':{
  geometry:'Geometry.default',materials:[{'*':'query.is_enchanted ? Material.enchanted : Material.default'}],textures:['Texture.default','Texture.enchanted']
 }}});
 const atlas=JSON.parse(fs.readFileSync(path.join(root,'textures/item_texture.json'),'utf8'));
 for(const [material,tier] of Object.entries(tiers)){
  const id=`pa:clock_${material}_sword`,icon=`pa_clock_${material}_sword`;
  atlas.texture_data[icon]={textures:`textures/items/${material==='wooden'?'wood':material==='golden'?'gold':material}_sword`};
  const components={
   'minecraft:display_name':{value:`item.${material}_sword.name`},'minecraft:icon':icon,
   'minecraft:max_stack_size':1,'minecraft:hand_equipped':true,'minecraft:damage':tier.damage,
   'minecraft:can_destroy_in_creative':false,
   'minecraft:durability':{max_durability:tier.durability,damage_chance:{min:100,max:100}},
   'minecraft:enchantable':{slot:'sword',value:tier.enchant},
   'minecraft:tags':{tags:['minecraft:is_sword',`minecraft:${material==='wooden'?'wooden':material==='golden'?'golden':material}_tier`]},
   'minecraft:digger':{use_efficiency:true,destroy_speeds:[{block:'minecraft:web',speed:15},{block:'minecraft:bamboo',speed:30}]},
   'minecraft:repairable':{repair_items:[{items:material==='wooden'?[{tags:"q.any_tag('minecraft:planks')"}]:tier.repair,repair_amount:'query.max_durability * 0.25'},{items:[id],repair_amount:'context.other->query.remaining_durability + query.max_durability * 0.12'}]},
   'pa:clock_sword_wear':{}
  };
  if(material==='netherite')components['minecraft:fire_resistant']={value:true};
  fs.writeFileSync(path.join(__dirname,`../items/pa_clock_${material}_sword.json`),JSON.stringify({format_version:'1.21.130','minecraft:item':{description:{identifier:id},components}},null,2)+'\n');
  save(`attachables/pa_clock_${material}_sword.json`,{format_version:'1.10.0','minecraft:attachable':{description:{identifier:id,
   materials:{default:'entity_alphatest',enchanted:'entity_alphatest_glint'},textures:{default:'textures/models/pa_golden_clock_rapier',enchanted:'textures/misc/enchanted_item_glint'},geometry:{default:'geometry.pa.golden_clock_rapier'},
   animations:{first:'animation.pa.golden_clock_rapier.first',third:'animation.pa.golden_clock_rapier.third'},scripts:{animate:[{first:'context.is_first_person'},{third:'!context.is_first_person'}]},render_controllers:['controller.render.pa.golden_clock_rapier']
  }}});
 }
 save('textures/item_texture.json',atlas);
 console.log('Built 7 custom swords and attachables; retired the player overlay.');
};
