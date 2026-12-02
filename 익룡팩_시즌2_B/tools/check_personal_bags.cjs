const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Native payload identity is modeled by opaque object references. These tests
// cannot establish Bedrock UI, chunk-engine or serialized item behavior.
(async () => {
  const source = fs.readFileSync(path.join(__dirname, '../scripts/contents/personalBagStore.js'), 'utf8');
  const { PersonalBagStore, BAG_TYPE, BAG_SIZE, OWNER, SLOT } =
    await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  assert.equal(BAG_TYPE, 'custom:personal_bag_162');
  assert.equal(BAG_SIZE, 165);
  const point = (x = 0, dimension = 'minecraft:overworld') => ({ dimension, x, y: 70, z: 0 });
  const chunk = p => [p.dimension, Math.floor(p.x / 16), Math.floor(p.z / 16)].join(':');
  const item = label => Object.freeze({ label, nativePayload: Symbol(label) });
  const player = id => ({ id, name: 'same display name' });
  const tests = [];
  const test = (name, run) => tests.push({ name, run });

  function fixture() {
    const records = new Map(), entities = new Map(), unloaded = new Set(), loadedChunks = new Set();
    const opened = new Set(), events = [], releases = new Map();
    const faults = { write: null, move: null, itemMove: null, load: null, prepare: null };
    const metrics = { spawns: 0, itemMoves: 0, loads: 0, removals: 0 };
    let serial = 0, loadSerial = 0, store;
    function create(typeId, at, owner, slot, size = BAG_SIZE) {
      const props = new Map(), items = new Array(size);
      if (owner !== undefined) props.set(OWNER, owner);
      if (slot !== undefined) props.set(SLOT, slot);
      const entity = {
        id: 'entity-' + (++serial), typeId, at: { ...at }, items,
        getDynamicProperty: key => props.get(key),
        setDynamicProperty: (key, value) => props.set(key, value),
        getComponent: name => name === 'minecraft:inventory' ? { container } : undefined,
        remove() {
          assert.ok(items.every(value => value === undefined), 'removed source contains native items');
          const r = store.read(props.get(OWNER), props.get(SLOT));
          assert.notEqual(r.id, entity.id, 'removed source is still canonical');
          assert.ok(!r.migration || r.migration.complete === true, 'source removed before durable migration completion');
          assert.ok(entities.has(r.id), 'source removed without surviving replacement');
          entities.delete(entity.id);
          metrics.removals++;
          events.push({ kind: 'remove', id: entity.id });
        }
      };
      const container = {
        size, getItem: i => items[i], nativeItems: items,
        moveItem(from, to, destination) {
          faults.itemMove?.({ entity, from, to, destination });
          assert.ok(items[from], 'empty native source');
          assert.equal(destination.getItem(to), undefined, 'overwriting native destination');
          destination.nativeItems[to] = items[from];
          items[from] = undefined;
          metrics.itemMoves++;
        }
      };
      entities.set(entity.id, entity);
      loadedChunks.add(chunk(at));
      return entity;
    }
    const io = {
      read: key => records.get(key),
      write(key, raw) {
        const r = JSON.parse(raw);
        faults.write?.(r);
        records.set(key, raw);
        events.push({ kind: 'write', record: r });
      },
      get: id => unloaded.has(id) ? undefined : entities.get(id),
      spawn(p) { metrics.spawns++; return create(BAG_TYPE, p); },
      location: e => ({ ...e.at }),
      find: p => [...entities.values()].filter(e => !unloaded.has(e.id) &&
        e.at.dimension === p.dimension && Math.hypot(e.at.x-p.x, e.at.y-p.y, e.at.z-p.z) <= 4),
      findOwned: (owner, slot) => [...entities.values()].filter(e => !unloaded.has(e.id) &&
        e.getDynamicProperty(OWNER) === owner && e.getDynamicProperty(SLOT) === slot),
      async load(p) {
        await faults.load?.(p);
        const id = ++loadSerial;
        metrics.loads++;
        loadedChunks.add(chunk(p));
        for (const e of entities.values()) if (chunk(e.at) === chunk(p)) unloaded.delete(e.id);
        releases.set(id, 0);
        events.push({ kind: 'load', point: { ...p }, id });
        return () => { releases.set(id, releases.get(id) + 1); events.push({ kind: 'release', id }); };
      },
      assertClosed(e) { if (opened.has(e.id)) throw Error('fixture: container is open'); },
      prepare(e) {
        io.assertClosed(e);
        assert.equal(e.typeId, BAG_TYPE);
        assert.equal(e.getComponent('minecraft:inventory').container.size, BAG_SIZE);
        faults.prepare?.(e);
      },
      move(e, p) {
        faults.move?.(e, p);
        assert.ok(loadedChunks.has(chunk(p)), 'destination chunk not loaded before teleport');
        events.push({ kind: 'move', id: e.id, point: { ...p } });
        e.at = { ...p };
      },
      settle: async () => {},
      warn: error => events.push({ kind: 'warning', error })
    };
    store = new PersonalBagStore(io);
    return {
      store, io, records, entities, unloaded, loadedChunks, opened, faults, metrics, events, create,
      ready(p) { loadedChunks.add(chunk(p)); return p; },
      record(e, owner, slot, extra = {}) {
        const r = { v: 1, owner, slot, id: e.id, at: { ...e.at }, state: 'active', ...extra };
        store.write(r); return r;
      },
      checkReleased() {
        assert.equal(releases.size, metrics.loads);
        for (const count of releases.values()) assert.equal(count, 1, 'lease must release exactly once');
      },
      occurrences(value) {
        return [...entities.values()].reduce((sum, e) => sum + e.items.filter(v => v === value).length, 0);
      }
    };
  }

  test('six independent bags and player-ID isolation despite equal display names', async () => {
    const h = fixture(), a = player('A'), b = player('B'), bags = [];
    for (let slot = 1; slot <= 6; slot++) {
      const e = await h.store.summon(a, slot, h.ready(point(slot * 20)));
      e.items[161] = item('bag-' + slot); bags.push(e);
      assert.equal(h.store.canAccess(e, a.id), true);
      assert.equal(h.store.canAccess(e, b.id), false);
    }
    const other = await h.store.summon(b, 1, h.ready(point(200)));
    assert.equal(new Set([...bags, other].map(e => e.id)).size, 7);
    for (let slot = 1; slot <= 6; slot++) {
      assert.equal(await h.store.summon(a, slot, h.ready(point(300 + slot))), bags[slot - 1]);
      assert.equal(bags[slot - 1].items[161].label, 'bag-' + slot);
    }
    h.checkReleased();
  });

  test('access fails closed for pending, migration, parked, wrong ID and corruption', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    const good = h.store.read(p.id, 1);
    for (const extra of [{ pending: point(100) }, { migration: { from: 'old', to: e.id } },
      { state: 'parked' }, { id: 'other-entity' }]) {
      h.store.write({ ...good, ...extra });
      assert.equal(h.store.canAccess(e, p.id), false);
    }
    h.records.set(h.store.key(p.id, 1), 'corrupt');
    assert.equal(h.store.canAccess(e, p.id), false);
    await assert.rejects(h.store.summon(p, 1, point(10)));
    assert.equal(h.metrics.spawns, 1);
  });

  test('missing saved entity never spawns an empty replacement', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    h.entities.delete(e.id);
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))));
    assert.equal(h.metrics.spawns, 1);
    assert.equal(h.store.read(p.id, 1).id, e.id);
    h.checkReleased();
  });

  test('162-slot inventory upgrades to 165 while preserving native item payloads', async () => {
    const h = fixture(), p = player('A'), old = h.create(BAG_TYPE, point(), p.id, 1, 162);
    const values = [item('enchanted'), item('nested-container'), item('mob-bucket')];
    [0, 80, 161].forEach((i, j) => { old.items[i] = values[j]; });
    h.record(old, p.id, 1);
    const current = await h.store.summon(p, 1, h.ready(point(100)));
    assert.equal(current.typeId, BAG_TYPE);
    assert.equal(h.entities.has(old.id), false);
    [0, 80, 161].forEach((i, j) => assert.equal(current.items[i], values[j]));
    assert.equal(current.getComponent('minecraft:inventory').container.size, 165);
    for (const value of values) assert.equal(h.occurrences(value), 1);
    assert.equal(h.store.read(p.id, 1).migration, undefined);
    assert.equal(h.store.canAccess(current, p.id), true);
    h.checkReleased();
  });

  test('partial migration blocks access and resumes without duplicate or missing items', async () => {
    const h = fixture(), p = player('A'), old = h.create(BAG_TYPE, point(), p.id, 1, 162);
    const values = [item('first'), item('second'), item('last')];
    [0, 1, 161].forEach((i, j) => { old.items[i] = values[j]; });
    h.record(old, p.id, 1);
    h.faults.itemMove = ({ from }) => { if (from === 1) throw Error('injected native move failure'); };
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))), /native move failure/);
    assert.ok(h.store.read(p.id, 1).migration);
    for (const e of h.entities.values()) assert.equal(h.store.canAccess(e, p.id), false);
    for (const value of values) assert.equal(h.occurrences(value), 1);
    assert.equal(h.entities.has(old.id), true);
    h.faults.itemMove = null;
    const current = await h.store.summon(p, 1, h.ready(point(120)));
    [0, 1, 161].forEach((i, j) => assert.equal(current.items[i], values[j]));
    assert.equal(h.entities.has(old.id), false);
    for (const value of values) assert.equal(h.occurrences(value), 1);
    h.checkReleased();
  });

  test('failed initial migration journal write moves no native items', async () => {
    const h = fixture(), p = player('A'), old = h.create(BAG_TYPE, point(), p.id, 1, 162);
    const value = item('untouched'); old.items[161] = value;
    h.record(old, p.id, 1);
    h.faults.write = r => { if (r.migration) throw Error('injected journal failure'); };
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))), /journal failure/);
    assert.equal(h.metrics.itemMoves, 0);
    assert.equal(old.items[161], value);
    assert.equal(h.entities.has(old.id), true);
    assert.equal(h.occurrences(value), 1);
    h.checkReleased();
  });

  test('migration same-slot conflict preserves both items and blocks access', async () => {
    const h = fixture(), p = player('A'), old = h.create(BAG_TYPE, point(), p.id, 1, 162);
    const current = h.create(BAG_TYPE, point(), p.id, 1), original = item('old'), conflicting = item('new');
    old.items[50] = original; current.items[50] = conflicting;
    h.record(current, p.id, 1, { migration: { from: old.id, to: current.id, at: point() } });
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))));
    assert.equal(old.items[50], original);
    assert.equal(current.items[50], conflicting);
    assert.equal(h.store.canAccess(current, p.id), false);
    assert.equal(h.metrics.removals, 0);
    h.checkReleased();
  });

  test('missing migration source preserves destination without allocating replacement', async () => {
    const h = fixture(), p = player('A'), current = h.create(BAG_TYPE, point(), p.id, 1);
    const value = item('partial payload'); current.items[0] = value;
    h.record(current, p.id, 1, { migration: { from: 'missing-old', to: current.id, at: point() } });
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))));
    assert.equal(h.metrics.spawns, 0);
    assert.equal(current.items[0], value);
    assert.equal(h.store.canAccess(current, p.id), false);
    h.checkReleased();
  });

  test('parking loads its destination and restart restores the same native entity', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    const value = item('retained through parking'); e.items[161] = value;
    assert.equal(await h.store.park(p.id, 1), true);
    assert.equal(h.store.read(p.id, 1).state, 'parked');
    assert.equal(h.store.canAccess(e, p.id), false);
    h.unloaded.add(e.id);
    const restarted = new PersonalBagStore(h.io);
    const restored = await restarted.summon(p, 1, h.ready(point(300)));
    assert.equal(restored, e);
    assert.equal(restored.items[161], value);
    assert.equal(h.metrics.spawns, 1);
    assert.equal(restarted.canAccess(restored, p.id), true);
    h.checkReleased();
  });

  test('failed parking retries its pending journal without replacing inventory', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    const value = item('retry retained'); e.items[4] = value;
    h.faults.move = () => { throw Error('injected park teleport failure'); };
    await assert.rejects(h.store.park(p.id, 1), /park teleport failure/);
    assert.equal(h.store.canAccess(e, p.id), false);
    assert.equal(e.items[4], value);
    h.faults.move = null;
    assert.equal(await h.store.park(p.id, 1), true);
    assert.equal(h.store.read(p.id, 1).pending, undefined);
    assert.equal(h.store.read(p.id, 1).state, 'parked');
    assert.equal(e.items[4], value);
    assert.equal(h.metrics.spawns, 1);
    h.checkReleased();
  });

  test('open containers cannot be moved or parked', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    const at = { ...e.at }; h.opened.add(e.id);
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))), /container is open/);
    await assert.rejects(h.store.park(p.id, 1), /container is open/);
    assert.deepEqual(e.at, at);
    h.checkReleased();
  });

  test('owner lock covers delayed loading, isolates players and releases leases', async () => {
    const h = fixture(), a = player('A'), b = player('B'), e = await h.store.summon(a, 1, h.ready(point()));
    h.unloaded.add(e.id);
    let releaseDelay, markEntered;
    const entered = new Promise(resolve => { markEntered = resolve; });
    const delayed = new Promise(resolve => { releaseDelay = resolve; });
    h.faults.load = async () => { markEntered(); await delayed; };
    const first = h.store.summon(a, 1, h.ready(point(100)));
    await entered;
    try {
      await assert.rejects(h.store.summon(a, 2, h.ready(point(120))));
      assert.equal(h.store.canAccess(e, a.id), false);
      // New creation for B must not acquire A's chunk lease or lock.
      h.faults.load = null;
      await h.store.summon(b, 1, h.ready(point(200)));
    } finally { releaseDelay(); }
    assert.equal(await first, e);
    assert.equal(h.store.busy.size, 0);
    h.checkReleased();
  });

  test('failure after loading releases leases and the owner lock', async () => {
    const h = fixture(), p = player('A'), e = await h.store.summon(p, 1, h.ready(point()));
    h.unloaded.add(e.id);
    h.faults.prepare = () => { throw Error('injected preparation failure'); };
    await assert.rejects(h.store.summon(p, 1, h.ready(point(100))), /preparation failure/);
    assert.equal(h.store.busy.size, 0);
    h.checkReleased();
    h.faults.prepare = null;
    assert.equal(await h.store.summon(p, 1, h.ready(point(100))), e);
  });

  let passed = 0;
  for (const { name, run } of tests) {
    try { await run(); passed++; console.log('PASS: ' + name); }
    catch (error) { throw new Error('FAILED: ' + name, { cause: error }); }
  }
  console.log('PASS: ' + passed + ' persistence, migration, ownership and parking scenarios. Bedrock UI, native serialization and multiplayer still require engine verification.');
})().catch(error => { console.error(error); process.exitCode = 1; });

