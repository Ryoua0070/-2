const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const moduleBody = source => source.replace(/^import .*;\r?\n/gm, "").replace(/\bexport /g, "");
class Item {
    constructor(typeId, amount = 1) { this.typeId = typeId; this.amount = amount; this.nameTag = "preserved"; }
    clone() { return Object.assign(new Item(this.typeId, this.amount), this); }
}
function setup({ level = 1, exp = 100000, gold = 10000000, gems = 1000, tickets = 0, tutorial = true, seals = true, fail, missing = [] } = {}) {
    const scores = { Level: level, TierExp: exp, Money: gold, Gem: gems, job_unlock_ticket: tickets };
    for (const name of missing) delete scores[name];
    const items = new Map();
    if (seals) ["beginner", "intermediate", "advanced"].forEach((tier, index) => items.set(index, new Item("pa:trial_seal_" + tier, 3)));
    let failure = fail;
    const writes = [], messages = [], forms = [], responses = [], scheduled = [];
    const events = {};
    function failAfter(key) { if (failure === key) { failure = undefined; throw Error("Injected failure: " + key); } }
    const container = {
        size: 9,
        getItem: index => items.get(index)?.clone(),
        setItem: (index, item) => { item ? items.set(index, item.clone()) : items.delete(index); writes.push("slot"); failAfter("slot"); },
    };
    const objectives = Object.fromEntries(Object.keys(scores).map(name => [name, objective(name)]));
    function objective(name) {
        return { getScore: () => scores[name], setScore: (_, value) => { scores[name] = value; writes.push(name); failAfter(name); } };
    }
    const player = { id: "player", isValid: true, scoreboardIdentity: {},
        hasTag: tag => tag === "tutorial_complete" && tutorial,
        getComponent: () => ({ container }), sendMessage: message => messages.push(message) };
    class Form {
        title(text) { this.titleText = text; return this; }
        body(text) { this.bodyText = text; return this; }
        button(text) { (this.buttons ??= []).push(text); return this; }
        async show() { forms.push(this); return responses.shift() ?? { canceled: true }; }
    }
    const context = vm.createContext({ console: { warn() {} }, ActionFormData: Form,
        world: { scoreboard: {
            getObjective: name => objectives[name],
            addObjective: name => { objectives[name] = objective(name); return objectives[name]; },
        }, getPlayers: () => [player], afterEvents: { playerSpawn: { subscribe: fn => { events.spawn = fn; } } } },
        system: { run: fn => scheduled.push(fn) },
    });
    vm.runInContext(moduleBody(read("scripts/contents/tierConfig.js")) + "\n" + moduleBody(read("scripts/contents/tierPromotion.js")), context);
    return { context, scores, items, player, writes, messages, forms, responses, scheduled, events,
        promote: (expected = context.getPlayerTierLevel(player)) => context.tryPromoteTier(player, expected),
        show: () => context.showTierPromotion(player) };
}
function snapshot(t) { return JSON.stringify({ scores: t.scores, items: [...t.items] }); }
(async () => {
    const expected = [
        ["새싹", 0, 0, 0], ["나무", 500, 5000, 0], ["브론즈", 5000, 10000, 0],
        ["실버", 10000, 150000, 10], ["골드", 30000, 500000, 25],
        ["다이아", 50000, 1000000, 50], ["마스터", 100000, 5000000, 500],
    ];
    const complete = setup();
    assert.equal(complete.context.getAdventurerTier(1).name, "새싹");
    for (let level = 1; level <= 6; level++) {
        const next = complete.context.getNextAdventurerTier(level);
        assert.deepEqual([next.name, next.exp, next.gold, next.gems], expected[level].slice());
        const beforeGold = complete.scores.Money, beforeGems = complete.scores.Gem;
        const result = complete.promote(level);
        assert.equal(result.success, true, result.message);
        assert.equal(complete.scores.Level, level + 1);
        assert.equal(complete.scores.Money, beforeGold - next.gold);
        assert.equal(complete.scores.Gem, beforeGems - next.gems);
        assert.equal(complete.scores.TierExp, 100000, "EXP must never be deducted");
    }
    assert.equal(complete.scores.job_unlock_ticket, 2, "Reward only on tree promotion");
    assert.equal(complete.scores.Money, 3335000);
    assert.equal(complete.scores.Gem, 415);
    for (const item of complete.items.values()) { assert.equal(item.amount, 2); assert.equal(item.nameTag, "preserved"); }
    assert(!complete.writes.includes("TierExp"));
    const atMax = snapshot(complete);
    assert.equal(complete.promote().success, false);
    assert.equal(snapshot(complete), atMax);

    for (let level = 1; level <= 6; level++) {
        const next = setup().context.getNextAdventurerTier(level);
        const cases = [{ exp: next.exp - 1 }, { gold: next.gold - 1 }];
        if (next.gems) cases.push({ gems: next.gems - 1 });
        if (next.seal) cases.push({ seals: false });
        if (next.tutorial) cases.push({ tutorial: false });
        for (const config of cases) {
            const t = setup({ level, ...config }); const before = snapshot(t);
            assert.equal(t.promote().success, false, JSON.stringify(config));
            assert.equal(snapshot(t), before, "Failed eligibility must not change inventory or balances");
            assert.equal(t.writes.length, 0);
        }
        const exact = setup({ level, exp: next.exp, gold: next.gold, gems: next.gems });
        assert.equal(exact.promote().success, true);
        assert.equal(exact.scores.Money, 0); assert.equal(exact.scores.Gem, 0);
        assert.equal(exact.scores.TierExp, next.exp);
    }
    for (const [level, fail] of [[1, "Money"], [1, "job_unlock_ticket"], [1, "Level"], [4, "Gem"], [4, "Level"], [2, "slot"], [2, "Money"], [2, "Level"]]) {
        const t = setup({ level, fail }); const before = snapshot(t);
        assert.equal(t.promote().success, false);
        assert.equal(snapshot(t), before, "Rollback failed at " + fail);
    }
    const overflow = setup({ tickets: 2147483646 });
    const beforeOverflow = snapshot(overflow);
    assert.equal(overflow.promote().success, false); assert.equal(snapshot(overflow), beforeOverflow);
    const noIdentity = setup(); noIdentity.player.scoreboardIdentity = undefined;
    assert.equal(noIdentity.promote().success, false);
    const repeated = setup(); assert.equal(repeated.promote(1).success, true);
    const afterFirst = snapshot(repeated); assert.equal(repeated.promote(1).success, false);
    assert.equal(snapshot(repeated), afterFirst);
    const singleSeal = setup({ level: 2 }); singleSeal.items.get(0).amount = 1;
    assert.equal(singleSeal.promote().success, true); assert.equal(singleSeal.items.has(0), false);

    const canceled = setup(); const beforeCancel = snapshot(canceled);
    await canceled.show(); assert.equal(snapshot(canceled), beforeCancel);
    assert.match(canceled.forms[0].bodyText, /500/); assert.match(canceled.forms[0].bodyText, /5,000/);
    assert.match(canceled.forms[0].bodyText, /EXP \(유지\)/);
    const submitted = setup(); submitted.responses.push({ selection: 0 }); await submitted.show();
    assert.equal(submitted.scores.Level, 2); assert.match(submitted.messages[0], /직업 확장 티켓 2장/);
    const concurrent = setup(); concurrent.responses.push({ selection: 0 });
    await Promise.all([concurrent.show(), concurrent.show()]);
    assert.equal(concurrent.forms.length, 1); assert.equal(concurrent.scores.job_unlock_ticket, 2);
    const missing = setup({ missing: ["Level", "job_unlock_ticket"] });
    missing.scheduled.shift()(); assert.equal(missing.scores.Level, 1);
    assert.equal(missing.promote().success, true); assert.equal(missing.scores.job_unlock_ticket, 2);
    const existing = setup({ level: 6 }); existing.scheduled.shift()(); assert.equal(existing.scores.Level, 6);
    const stale = setup();
    stale.responses.push(Promise.resolve({ selection: 0 }));
    const pending = stale.show(); stale.scores.Money = 0; await pending;
    assert.equal(stale.scores.Level, 1); assert.equal(stale.scores.job_unlock_ticket, 0);
    console.log("PASS: all six tier promotions; EXP retained; all costs/seals; tutorial gate; reward once; stale/concurrent requests; cancellation; rollback; initial tier.");

    for (const selection of [3, 4, 5, 6]) {
        let calls = 0;
        const context = vm.createContext({ world: { beforeEvents: { playerInteractWithEntity: { subscribe() {} } } }, system: {}, console,
            isTutorialActive: () => false, continueTutorial: async () => {},
            showNpcDialog: async () => ({ selection }), showTierPromotion: async () => { calls++; } });
        vm.runInContext(moduleBody(read("scripts/contents/lily.js")), context);
        await context.showLilyDialog({ id: "p", isValid: true });
        assert.equal(calls, selection === 5 ? 1 : 0);
    }
    assert.match(read("functions/tutorial_complete.mcfunction"), /scriptevent pa:tutorial_complete/);
    console.log("PASS: Lily third choice routes to promotion; other choices preserve current behavior; tutorial hook matches gate.");
})().catch(error => { console.error(error); process.exitCode = 1; });
