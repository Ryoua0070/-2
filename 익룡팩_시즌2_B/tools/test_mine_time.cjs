const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

function setup() {
    const before = {}, after = {}, intervals = [], queued = [], forms = [], scores = new Map();
    const signal = () => ({ callbacks: [], subscribe(fn) { this.callbacks.push(fn); } });
    for (const name of ['itemUse', 'playerInteractWithBlock', 'playerInteractWithEntity', 'playerBreakBlock', 'chatSend']) before[name] = signal();
    for (const name of ['playerButtonInput', 'playerSwingStart', 'playerPlaceBlock', 'playerLeave']) after[name] = signal();
    const mainmap = { id: 'custom:mainmap' };
    const score = { getScore: p => scores.get(p.id), setScore: (p, n) => scores.set(p.id, n) };
    let created = false;
    const stack = amount => ({ typeId: 'pa:mine_ticket', amount, clone() { return stack(this.amount); } });
    let held = stack(12);
    const player = {
        id: 'test', name: 'Test', isValid: true, dimension: mainmap,
        location: { x: 1000, y: 92, z: 1000 }, rotation: { x: 0, y: 0 }, selectedSlotIndex: 0,
        messages: [], teleports: [], inputInfo: { getMovementVector: () => ({ x: 0, y: 0 }) },
        onScreenDisplay: { setActionBar() {} }, getRotation() { return { ...this.rotation }; },
        getComponent() { return { container: { getItem: () => held?.clone(), setItem: (_, item) => { held = item; } } }; },
        teleport(location, opts) { this.location = { ...location }; this.dimension = opts.dimension; this.teleports.push({ location, opts }); },
        sendMessage(message) { this.messages.push(message); }
    };
    const system = { currentTick: 0, run: fn => queued.push(fn), runTimeout: fn => queued.push(fn), runInterval: (fn, ticks) => intervals.push({ fn, ticks }) };
    const world = { beforeEvents: before, afterEvents: after, scoreboard: {
        getObjective: () => created ? score : undefined,
        addObjective(name) { assert.equal(name, 'minetime'); created = true; return score; }
    }, getAllPlayers: () => [player], getDimension: id => { assert.equal(id, mainmap.id); return mainmap; } };
    class ActionFormData {
        title(v) { this.titleValue = v; return this; }
        body(v) { this.bodyValue = v; return this; }
        button(v) { (this.buttons ??= []).push(v); return this; }
        show() { forms.push(this); return new Promise(resolve => { this.resolve = resolve; }); }
    }
    const source = fs.readFileSync('scripts/contents/mineTime.js', 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/export function /g, 'function ');
    const context = { world, system, ActionFormData, console };
    vm.runInNewContext(source, context);
    function flush() { const pending = queued.splice(0); pending.forEach(fn => fn()); }
    flush();
    function tick() { system.currentTick += 20; intervals[0].fn(); flush(); }
    function emit(name, event) { for (const fn of (before[name] ?? after[name]).callbacks) fn(event); }
    function use() { const event = { source: player, player, itemStack: held?.clone() }; emit('itemUse', event); flush(); return event; }
    return { player, scores, forms, tick, flush, emit, use, context, system, held: () => held, intervals };
}

(async () => {
    let t = setup();
    assert.equal(t.intervals[0].ticks, 20);
    assert.equal(t.use().cancel, true);
    assert.equal(t.scores.get('test'), 1800);
    assert.equal(t.held().amount, 11);
    t.use();
    assert.equal(t.held().amount, 11, 'same-use duplicate must not consume twice');
    for (let i = 0; i < 9; i++) { t.system.currentTick += 10; t.use(); }
    assert.equal(t.scores.get('test'), 18000);
    t.system.currentTick += 10; t.use();
    assert.equal(t.held().amount, 2, 'full balance preserves ticket');
    t.scores.set('test', 17000); t.system.currentTick += 10; t.use();
    assert.equal(t.scores.get('test'), 17000, 'reject partial credit');
    assert.equal(t.held().amount, 2);

    t = setup(); t.scores.set('test', 1801); t.tick(); t.tick();
    assert.equal(t.scores.get('test'), 1800);
    t.tick();
    assert.equal(t.player.messages.filter(m => m.includes('30분 남았습니다')).length, 1);
    for (const threshold of [600, 300, 180, 60]) {
        t.scores.set('test', threshold + 1); t.tick(); t.tick();
        assert.equal(t.player.messages.filter(m => m.includes(` ${threshold / 60}분 남았습니다`)).length, 1);
    }
    assert.match(t.context.getMineTimeActionBar(t.player), /0:00:59/);
    t.player.location.x = 974.61; t.tick();
    assert.equal(t.scores.get('test'), 59, 'outside must not charge');
    t.player.location.x = 1000; t.player.dimension = { id: 'minecraft:overworld' }; t.tick();
    assert.equal(t.scores.get('test'), 59, 'other dimensions must not charge');

    t = setup(); t.scores.set('test', 5000); t.tick();
    for (let i = 0; i < 119; i++) t.tick();
    assert.equal(t.player.teleports.length, 0);
    t.tick();
    assert.equal(t.player.teleports.length, 1, 'idle expires at 120 seconds');
    assert.equal(t.player.location.x, -107.91);
    assert.equal(t.scores.get('test'), 4880);
    assert.equal(t.forms.length, 0, 'idle exit does not show depleted-time form');
    t.tick(); assert.equal(t.scores.get('test'), 4880);

    for (const activity of ['look', 'move', 'input', 'swing']) {
        t = setup(); t.scores.set('test', 5000); t.tick();
        for (let i = 0; i < 130; i++) {
            if (activity === 'look') t.player.rotation.y += 1;
            if (activity === 'move') t.player.location.x += 0.02;
            if (activity === 'input') t.emit('playerButtonInput', { player: t.player });
            if (activity === 'swing') t.emit('playerSwingStart', { player: t.player });
            t.tick();
        }
        assert.equal(t.player.teleports.length, 0, `${activity} prevents idle exit`);
    }

    t = setup(); t.scores.set('test', 1); t.tick(); t.tick();
    assert.equal(t.scores.get('test'), 0);
    assert.equal(t.player.location.x, -107.91);
    assert.equal(t.forms.length, 1);
    assert.equal(t.forms[0].titleValue, '안내');
    assert.deepEqual(t.forms[0].buttons, ['네', '아니오']);
    t.forms[0].resolve({ canceled: false, selection: 0 }); await Promise.resolve();
    assert.equal(t.player.location.x, -108.75);
    assert.equal(t.player.location.y, 82);
    assert.equal(t.player.location.z, 69.56);

    t = setup(); t.tick();
    assert.equal(t.forms.length, 1, 'missing score is zero');
    t.forms[0].resolve({ canceled: true, cancelationReason: 'UserBusy' }); await Promise.resolve(); t.flush();
    assert.equal(t.forms.length, 2);
    t.forms[1].resolve({ canceled: false, selection: 1 }); await Promise.resolve();
    assert.equal(t.player.teleports.length, 1, 'No leaves player at entrance');
    t.tick(); assert.equal(t.forms.length, 2, 'no repeated popup outside');

    t = setup(); t.scores.set('test', 3600);
    t.player.location = { x: 974.62, y: 78.22, z: 974.55 };
    assert.equal(t.context.isInsideTimedMine(t.player), true);
    t.player.location = { x: 1025.76, y: 150.33, z: 1025.52 };
    assert.equal(t.context.isInsideTimedMine(t.player), true);
    for (const axis of ['x', 'y', 'z']) {
        t.player.location[axis] += 0.001;
        assert.equal(t.context.isInsideTimedMine(t.player), false);
        t.player.location[axis] -= 0.001;
    }
    t.tick();
    assert.match(t.context.getMineTimeActionBar(t.player), /1:00:00/);
    t.emit('playerLeave', { playerId: 'test' });
    assert.equal(t.scores.get('test'), 3600, 'disconnect preserves scoreboard balance');
    t.tick(); t.tick();
    assert.equal(t.scores.get('test'), 3599, 're-entry resumes countdown');

    t = setup();
    const pendingUse = { source: t.player, itemStack: t.held().clone() };
    t.emit('itemUse', pendingUse);
    t.player.selectedSlotIndex = 1;
    t.flush();
    assert.equal(t.held().amount, 12, 'switching slot before callback does not consume');
    assert.equal(t.scores.get('test'), undefined);
    console.log('PASS: credit/cap/dedup, countdown/region/dimension, warnings/HUD, AFK/activity, expiry/forms');
})().catch(error => { console.error(error); process.exitCode = 1; });
