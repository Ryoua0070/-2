const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const rp = path.resolve(root, '../../development_resource_packs/익룡의놀이터시즌2콘');
const bp = path.resolve(root, '../익룡의놀이터시즌2콘');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const client = read(path.join(rp, 'entity/trim_preview.entity.json'))['minecraft:client_entity'].description;
const behavior = read(path.join(bp, 'entities/trim_preview.json'))['minecraft:entity'];
const controllers = read(path.join(rp, 'render_controllers/pa_trim_preview.render_controllers.json')).render_controllers;
const models = read(path.join(rp, 'models/entity/pa_trim_preview.geo.json'))['minecraft:geometry'];
const rotation = read(path.join(rp, 'animations/pa_trim_preview.animation.json')).animations[client.animations.preview_rotate];
assert.equal(rotation.loop, true);
assert.equal(rotation.animation_length, 20);
assert.deepEqual(rotation.bones.root.rotation, rotation.bones.baseplate.rotation);
assert.match(rotation.bones.root.rotation[1], /query.anim_time/);
assert.equal((fs.readFileSync(path.join(root, 'scripts/contents/trimPreview.js'), 'utf8').match(/\.setRotation\(/g) ?? []).length, 1,
    'Only set the initial facing; rotation must run on the client, not over the network');
assert.equal(behavior.description.properties['pa:preview_visible'].default, false);
assert.equal(behavior.components['minecraft:physics'].has_collision, false);
assert.equal(client.render_controllers.length, 9);
assert.equal(behavior.description.properties['pa:preview_armor'].default, 5);
assert.deepEqual(controllers['controller.render.pa.trim_preview_chest'].arrays.textures['Array.armors'],
    ['leather','copper','iron','chain','gold','diamond','netherite'].map(a => `Texture.armor_${a}`));
assert.ok(behavior.events['pa:keep_preview']);
for (const entry of client.render_controllers) {
    const [name, gate] = Object.entries(entry)[0];
    assert.ok(controllers[name], name);
    assert.match(gate, /query\.property\('pa:preview_visible'\)/);
}
for (const texture of Object.values(client.textures).filter(t => t.startsWith('textures/pa/'))) {
    assert.ok(fs.existsSync(path.join(rp, texture + '.png')), texture);
}
const modelIds = new Set(models.map(m => m.description.identifier));
for (const geo of Object.values(client.geometry).filter(g => g.startsWith('geometry.pa.'))) assert.ok(modelIds.has(geo));

function harness() {
    let sequence = 1;
    const timers = new Map();
    const players = [], entities = [], commands = [];
    const signal = () => ({ callbacks: [], subscribe(fn) { this.callbacks.push(fn); }, emit(event) { for (const fn of this.callbacks) fn(event); } });
    const world = {
        afterEvents: { playerLeave: signal(), entityHurt: signal(), playerSpawn: signal() },
        getAllPlayers: () => players,
        getDimension: () => dimension,
    };
    const dimension = {
        id: 'custom:mainmap',
        runCommand(command) { commands.push(command); },
        getBlock() { return {}; },
        getEntities() { return entities.filter(e => e.isValid); },
        spawnEntity(type, position) {
            const entity = { id: String(sequence++), typeId: type, isValid: true, location: {...position},
                setRotation(rotation) { this.rotation = rotation; }, remove() { this.isValid = false; }, triggerEvent() {} };
            entities.push(entity); return entity;
        }
    };
    const system = {
        run(fn) { fn(); }, runTimeout(fn) { fn(); },
        runInterval(fn) { const id = sequence++; timers.set(id, fn); return id; }, clearRun(id) { timers.delete(id); }
    };
    const categories = { Camera: 1, LateralMovement: 4, Jump: 6, Mount: 7, Dismount: 8 };
    function player(id) {
        const permissions = new Map([[1, true],[4, false],[6, true],[7, true],[8, true]]);
        const dynamic = new Map();
        const p = { id, isValid: true, isSneaking: false, dimension, overrides: new Map(), messages: [],
            movement: { x: 0, y: 0 },
            location: {x: 1, y: 70, z: 2},
            getDynamicProperty: k => dynamic.get(k),
            setDynamicProperty: (k,v) => v === undefined ? dynamic.delete(k) : dynamic.set(k,v),
            sendMessage(msg) { this.messages.push(msg); },
            inputPermissions: { isPermissionCategoryEnabled: c => permissions.get(c), setPermissionCategory: (c,v) => permissions.set(c,v) },
            camera: { active: false, setCamera(preset, options) { this.active = true; this.options = options; }, clear() { this.active = false; } },
            onScreenDisplay: { setActionBar() {} },
            setPropertyOverrideForEntity(e,k,v) { const o = this.overrides.get(e.id) ?? {}; o[k] = v; this.overrides.set(e.id,o); },
            clearPropertyOverridesForEntity(e) { this.overrides.delete(e.id); }
        };
        p.inputInfo = { getMovementVector: () => p.movement };
        players.push(p); return p;
    }
    const source = fs.readFileSync(path.join(root, 'scripts/contents/trimPreview.js'), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
    const api = new Function('world','system','InputPermissionCategory', source + '\nreturn {previewTrimSkin,cancelTrimPreview};')(world,system,categories);
    const tick = () => { for (const callback of [...timers.values()]) callback(); };
    return {api, player, world, entities, commands, tick};
}

(async () => {
    const h = harness(), a = h.player('a'), b = h.player('b');
    const original = {...a.location};
    const pa = h.api.previewTrimSkin(a, {head: 1}), pb = h.api.previewTrimSkin(b, {head: 180});
    await Promise.resolve(); await Promise.resolve();
    assert.equal(h.entities.length, 2);
    assert.equal(a.overrides.size, 1); assert.equal(b.overrides.size, 1);
    assert.notEqual([...a.overrides.keys()][0], [...b.overrides.keys()][0]);
    assert.equal([...a.overrides.values()][0]['pa:preview_visible'], true);
    assert.equal([...b.overrides.values()][0]['pa:trim_head'], 180);
    assert.deepEqual(a.location, original);
    assert.equal(a.camera.options.location.y, 53.62);
    assert.equal(a.camera.options.rotation.y, 90);
    const armor = p => [...p.overrides.values()][0]['pa:preview_armor'];
    assert.equal(armor(a), 5);
    a.movement.x = -1; h.tick(); assert.equal(armor(a), 6); // Right -> netherite.
    for(let i=0;i<10;i++) h.tick(); assert.equal(armor(a), 6); // Holding is one step.
    a.movement.x = 0; h.tick(); a.movement.x = -1; h.tick(); assert.equal(armor(a), 6); // Upper bound.
    a.movement.x = 1; h.tick(); assert.equal(armor(a), 5); // Reversing -> diamond.
    a.movement.x = 0.3; h.tick(); a.movement.x = 1; h.tick(); assert.equal(armor(a), 5); // Joystick noise.
    for(let i=0;i<8;i++){a.movement.x=0;h.tick();a.movement.x=1;h.tick();}
    assert.equal(armor(a), 0); // Lower bound.
    assert.equal(armor(b), 5); // Private armor selection.
    a.isSneaking = true;
    for(let i=0;i<29;i++) h.tick();
    assert.equal(a.camera.active, true); // Less than 3 seconds must not exit.
    a.isSneaking = false; h.tick();
    a.isSneaking = true;
    for(let i=0;i<29;i++) h.tick();
    assert.equal(a.camera.active, true); // Releasing resets the hold timer.
    h.tick();
    assert.equal(await pa, true); assert.equal(a.camera.active, false);
    assert.equal(a.inputPermissions.isPermissionCategoryEnabled(4), false); // Preserve previously disabled input.
    assert.equal(b.camera.active, true); // Ending A must not disrupt B.
    for (let i = 0; i < 400; i++) h.tick();
    assert.equal(b.camera.active, true); // No old 15/30-second timeout.
    b.isSneaking = true;
    for(let i=0;i<30;i++) h.tick();
    assert.equal(await pb, true);
    assert.equal(h.entities.filter(e => e.isValid).length, 0);
    assert.equal(h.commands.at(-1), 'tickingarea remove pa_trim_preview');

    const p = h.player('disconnect');
    const pending = h.api.previewTrimSkin(p, {chest: 52});
    await Promise.resolve(); await Promise.resolve();
    p.isValid = false; h.world.afterEvents.playerLeave.emit({playerId:p.id});
    assert.equal(await pending, false);
    assert.ok(p.getDynamicProperty('pa:trim_preview_recovery'));
    p.isValid = true; h.world.afterEvents.playerSpawn.emit({player:p});
    assert.equal(p.camera.active, false);
    assert.equal(p.getDynamicProperty('pa:trim_preview_recovery'), undefined);

    const bad = h.player('failure');
    bad.camera.setCamera = () => { throw new Error('simulated camera failure'); };
    assert.equal(await h.api.previewTrimSkin(bad, {}), false);
    assert.equal(bad.inputPermissions.isPermissionCategoryEnabled(1), true);
    assert.equal(bad.getDynamicProperty('pa:trim_preview_recovery'), undefined);
    assert.equal(h.entities.filter(e => e.isValid).length, 0);
    const away = h.player('other-dimension'); away.dimension = {id:'minecraft:nether'};
    assert.equal(await h.api.previewTrimSkin(away, {}), false);
    console.log('PASS: 7 armor order, left/right edges and bounds, joystick debounce, private selection, continuous 3-second sneak/reset, no timeout, resources and recovery. In-game rendering still requires verification.');
})().catch(error => { console.error(error); process.exitCode = 1; });
