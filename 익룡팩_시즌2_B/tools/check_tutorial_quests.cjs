const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const body = s => s.replace(/^import .*;\r?\n/gm, "").replace(/\bexport /g, "");
const source = read("scripts/contents/quest.js");
const chunk = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
function setup() {
    let inventoryReads = 0;
    let active = true, now = Date.UTC(2026, 10, 17, 3), foodHandler, failure, backCount = 0;
    const properties = {}, worldProperties = {}, reports = [], messages = [], responses = [], items = [], forms = [];
    function maybeFail(name) { if (failure === name) { failure = undefined; throw Error("Injected failure: " + name); } }
    const scores = { Level: 1, Money: 0, Gem: 0, TierExp: 0, joblevelticket: 0 };
    const scoreObjective = name => ({ getScore: () => scores[name], addScore: (_, n) => { scores[name] = (scores[name] ?? 0) + n; }, setScore: (_, n) => { scores[name] = n; maybeFail(name); } });
    const objectives = Object.fromEntries(Object.keys(scores).map(name => [name, scoreObjective(name)]));
    const tags = new Set();
    const player = { isValid: true, id: "p", hasTag: tag => tags.has(tag),
        getDynamicProperty: key => properties[key], setDynamicProperty: (key, value) => { properties[key] = value; maybeFail("storage"); },
        sendMessage: text => messages.push(text),
        getComponent: () => ({ container: { size: items.length, getItem: i => { inventoryReads++; return items[i]; } } }),
    };
    class Form { title() { return this; } body() { return this; } button(text) { (this.buttons ??= []).push(text); return this; } async show() { forms.push(this); return responses.shift() ?? { canceled: true }; } }
    class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
    const context = vm.createContext({ console, Date: TestDate, ActionFormData: Form,
        isTutorialActive: () => active, TUTORIAL_TAGS: { dailyClaimed: "claimed" }, recordTutorialDailyProgress: (_, status) => reports.push(status),
        world: { scoreboard: { getObjective: n => objectives[n], addObjective: n => objectives[n] = scoreObjective(n) },
            getDynamicProperty: n => worldProperties[n], setDynamicProperty: (n, value) => worldProperties[n] = value,
            afterEvents: { itemCompleteUse: { subscribe: fn => foodHandler = fn } } },
        showQuestMenu: () => { backCount++; },
    });
    vm.runInContext(body(read("scripts/contents/tutorialQuests.js")) + "\n" + body(source.slice(0, source.indexOf("export async function showQuestMenu")))
        + "\n" + body(chunk("function getPlayerLevel", "function getStarText"))
        + "\n" + body(chunk("function matchesQuestEvent", "function hasSilkTouch"))
        + "\n" + body(chunk("export function updateTutorialCollectionProgress", "system.runInterval"))
        + "\n" + body(chunk("function getStarText", "function matchesQuestEvent"))
        + "\n" + body(chunk("async function showQuestDetail", "function getPlayerLevel"))
        + "\n" + chunk("const FOOD_TYPES", '//---나무 베기---'), context);
    return { context, player, properties, worldProperties, setTime: value => { now = value; }, scores, items, messages, reports, responses, tags, forms, inventoryReads: () => inventoryReads,
        failNext: name => { failure = name; }, backCount: () => backCount,
        menu: () => context.showDailyQuestMenu(player),
        bulk: (expected = JSON.parse(properties.DailyQuest)) => context.claimDailyQuestRewards(player, expected, expected.quests.map(q => q.id), { showReceipt: true }),
        data: () => JSON.parse(properties.DailyQuest),
        reset: () => context.checkDailyReset(player),
        scan: () => context.updateTutorialCollectionProgress(player),
        eat: id => foodHandler({ source: player, itemStack: { typeId: id } }),
        finishTutorial: () => active = false,
        nextDay: () => now += 86400000,
        claim: async index => { const daily = JSON.parse(properties.DailyQuest); responses.push({ selection: 0 }); await context.showQuestDetail(player, daily, daily.quests[index], context.getQuest(daily.quests[index].id)); },
    };
}
(async () => {
    const t = setup(); t.reset();
    const ids = ["tutorial_log", "tutorial_cobblestone", "tutorial_coal", "tutorial_iron", "tutorial_food"];
    assert.deepEqual(t.data().quests.map(q => q.id), ids);
    assert.equal(t.data().tutorial, true);
    for (const id of ids) assert.equal(t.context.getQuest(id).star, 1);
    t.items.push({ typeId: "minecraft:oak_log", amount: 2 }, { typeId: "minecraft:birch_log", amount: 3 },
        { typeId: "minecraft:cobblestone", amount: 10 }, { typeId: "minecraft:coal", amount: 15 },
        { typeId: "minecraft:raw_iron", amount: 2 }, { typeId: "minecraft:iron_ingot", amount: 1 });
    t.scan(); assert.deepEqual(t.data().quests.map(q => q.progress), [5, 10, 15, 3, 0]);
    assert.equal(t.inventoryReads(), 6, "All four collections must share a single inventory read");
    t.scan(); assert.equal(t.inventoryReads(), 6, "Completed collection objectives must not reread inventory");
    t.items.length = 0; t.scan(); assert.deepEqual(t.data().quests.map(q => q.progress), [5, 10, 15, 3, 0]);
    t.eat("minecraft:milk_bucket"); assert.equal(t.data().quests[4].progress, 0);
    t.eat("minecraft:potion"); assert.equal(t.data().quests[4].progress, 0);
    t.eat("minecraft:bread"); assert.equal(t.data().quests[4].progress, 1);
    for (let i = 0; i < 5; i++) await t.claim(i);
    assert.deepEqual(t.scores, { Level: 1, Money: 10000, Gem: 25, TierExp: 500, joblevelticket: 5 });
    assert(t.data().quests.every(q => q.claimed));
    assert.equal(t.reports.at(-1).claimed, true);
    const before = JSON.stringify(t.scores); await t.claim(0); assert.equal(JSON.stringify(t.scores), before);
    t.finishTutorial(); t.reset(); assert.deepEqual(t.data().quests.map(q => q.id), ids, "Keep the completed set for today");
    t.nextDay(); t.reset(); assert.equal(t.data().tutorial, false);
    assert(t.data().quests.every(q => !q.id.startsWith("tutorial_")));

    const migrated = setup();
    migrated.properties.DailyQuest = JSON.stringify({ date: migrated.context.getQuestDate(), quests: Array.from({ length: 5 }, (_, i) => ({ id: "old_" + i, progress: i ? 0 : 10, claimed: i === 0 })) });
    migrated.reset(); assert.deepEqual(migrated.data().quests.map(q => q.id), ids);
    assert.equal(migrated.data().quests[0].claimed, false);
    assert.equal(migrated.data().quests[0].rewardClaimed, true);
    migrated.items.push({ typeId: "minecraft:cherry_log", amount: 5 }); migrated.scan();
    await migrated.claim(0); assert.equal(migrated.scores.Money, 0, "Do not repeat a migrated slot's paid reward");
    assert.equal(migrated.data().quests[0].claimed, true);
    const nextActiveDay = setup(); nextActiveDay.reset(); nextActiveDay.nextDay(); nextActiveDay.reset();
    assert.deepEqual(nextActiveDay.data().quests.map(q => q.id), ids);
    assert(nextActiveDay.data().quests.every(q => !q.claimed && !q.rewardClaimed));
    const customFood = setup(); customFood.reset(); customFood.eat("pa:golden_carrot");
    // Use the actual identifier found in this pack's edible items.
    const actualFood = fs.readdirSync(path.join(root, "items")).map(name => {
        try { return JSON.parse(read("items/" + name))["minecraft:item"]; } catch { return undefined; }
    }).find(item => item?.components?.["minecraft:food"]);
    assert(actualFood); customFood.eat(actualFood.description.identifier); assert.equal(customFood.data().quests[4].progress, 1);
    const cookedDish = setup(); cookedDish.reset(); cookedDish.eat("farmersdelight:vegetable_soup"); assert.equal(cookedDish.data().quests[4].progress, 1);
    const noCharcoal = setup(); noCharcoal.reset(); noCharcoal.items.push({ typeId: "minecraft:charcoal", amount: 64 }, { typeId: "minecraft:iron_nugget", amount: 64 }); noCharcoal.scan();
    assert.equal(noCharcoal.data().quests[2].progress, 0); assert.equal(noCharcoal.data().quests[3].progress, 0);
    const empty = setup(); empty.reset(); await empty.menu();
    assert.equal(empty.forms.at(-1).buttons.length, 6);
    assert.equal(empty.forms.at(-1).buttons.at(-1), "⬅ 뒤로");
    assert(!empty.forms.at(-1).buttons.includes("§a모두 받기"));
    empty.responses.push({ selection: 5 }); await empty.menu(); assert.equal(empty.backCount(), 1);

    const bulk = setup(); bulk.reset();
    const readyData = bulk.data();
    for (const saved of readyData.quests) saved.progress = bulk.context.getQuest(saved.id).goal;
    bulk.properties.DailyQuest = JSON.stringify(readyData);
    await bulk.menu(); assert.deepEqual(bulk.forms.at(-1).buttons.slice(-2), ["§a모두 받기", "⬅ 뒤로"]);
    bulk.responses.push({ selection: 6 }); await bulk.menu(); assert.equal(bulk.backCount(), 1);
    bulk.responses.push({ selection: 5 }); await bulk.menu();
    const receipt = bulk.messages.find(message => message.includes("5개의 보상을"));
    assert(receipt);
    for (const saved of readyData.quests) assert(receipt.includes(bulk.context.getQuest(saved.id).title));
    assert(receipt.includes("10,000 골드 · 25 젬 · 500 모험 EXP · 직업 레벨 업 티켓 5장"));
    assert(bulk.data().quests.every(q => q.claimed));
    assert.deepEqual(bulk.scores, { Level: 1, Money: 10000, Gem: 25, TierExp: 500, joblevelticket: 5 });
    assert.equal(bulk.reports.at(-1).claimed, true);
    assert.equal(bulk.forms.at(-1).buttons.length, 6, "Hide collect-all after claiming everything");
    const bulkBefore = JSON.stringify(bulk.scores); assert.equal(bulk.bulk(), 0); await bulk.claim(0); assert.equal(JSON.stringify(bulk.scores), bulkBefore);

    const mixed = setup(); mixed.reset(); const mixedData = mixed.data();
    mixedData.quests[0].progress = 5;
    mixedData.quests[1].progress = 10;
    mixedData.quests[1].rewardClaimed = true;
    mixedData.quests[2].claimed = true;
    mixed.properties.DailyQuest = JSON.stringify(mixedData);
    assert.equal(mixed.bulk(), 2);
    const mixedReceipt = mixed.messages.at(-1);
    assert(mixedReceipt.includes("1개의 보상을"));
    assert(mixedReceipt.includes(mixed.context.getQuest(mixedData.quests[0].id).title));
    assert(!mixedReceipt.includes(mixed.context.getQuest(mixedData.quests[1].id).title));
    assert.deepEqual(mixed.scores, { Level: 1, Money: 2000, Gem: 5, TierExp: 100, joblevelticket: 1 });
    assert.equal(mixed.data().quests[3].claimed, false); assert.equal(mixed.data().quests[4].claimed, false);
    for (const failedWrite of ["Money", "Gem", "TierExp", "joblevelticket", "storage"]) {
        const failed = setup(); failed.reset(); const data = failed.data();
        for (const saved of data.quests) saved.progress = failed.context.getQuest(saved.id).goal;
        failed.properties.DailyQuest = JSON.stringify(data);
        const beforeScores = JSON.stringify(failed.scores), beforeData = failed.properties.DailyQuest;
        failed.failNext(failedWrite); assert.equal(failed.bulk(), 0);
        assert.equal(JSON.stringify(failed.scores), beforeScores, failedWrite);
        assert.equal(failed.properties.DailyQuest, beforeData, failedWrite);
        assert.equal(failed.bulk(), 5, "Retry after rollback must pay exactly once");
    }
    const stale = setup(); stale.reset(); const old = stale.data(); stale.nextDay(); assert.equal(stale.bulk(old), 0);
    assert.equal(stale.scores.Money, 0);
    const normal = setup(); normal.reset(); normal.finishTutorial();
    const normalData = normal.data(); normalData.tutorial = false;
    normalData.quests = ["monster_3", "eat_2", "log_1"].map(id => ({ id, progress: normal.context.getQuest(id).goal, claimed: false }));
    normal.properties.DailyQuest = JSON.stringify(normalData);
    assert.equal(normal.bulk(), 3);
    assert.deepEqual(normal.scores, { Level: 1, Money: 12000, Gem: 55, TierExp: 650, joblevelticket: 3 });
    const weekly = setup();
    weekly.scores.Level = 7;
    const sunday = Date.UTC(2026, 10, 22, 14, 59, 59);
    weekly.setTime(sunday);
    const date = weekly.context.getWeeklyStart();
    assert.equal(date, Date.UTC(2026, 10, 15, 15));
    weekly.worldProperties.WeeklyQuestTierStars = JSON.stringify({ date, tiers: { 7: [1, 2, 3, 1, 2] } });
    vm.runInContext("Math.random = () => 0", weekly.context);
    const assigned = weekly.context.getWeeklyQuests(weekly.player);
    const byId = vm.runInContext("WEEKLY_BY_ID", weekly.context);
    const secondProperties = {};
    const secondPlayer = { ...weekly.player, id: "other", getDynamicProperty: key => secondProperties[key],
        setDynamicProperty: (key, value) => { secondProperties[key] = value; } };
    vm.runInContext("Math.random = () => 0.99", weekly.context);
    const second = weekly.context.getWeeklyQuests(secondPlayer);
    const stars = quests => Array.from(quests, q => byId.get(q.id).star);
    assert.deepEqual(stars(assigned.quests), [1, 2, 3, 1, 2]);
    assert.deepEqual(stars(second.quests), stars(assigned.quests));
    assert.notEqual(JSON.stringify(second.quests), JSON.stringify(assigned.quests));
    assert.equal(JSON.stringify(weekly.context.getWeeklyQuests(weekly.player)), JSON.stringify(assigned));
    assert.equal(byId.size, 52);
    assert.equal(byId.get("diamond_3").goal, 25);
    assert(!byId.has("diamond_1") && !byId.has("money_1"));
    const quests = ["coal_1", "cow_2", "diamond_3", "log_1", "eat_2"].map(id => ({ id, progress: 0, claimed: false }));
    weekly.properties.WeeklyQuest = JSON.stringify({ date, quests });
    weekly.context.addQuestProgress(weekly.player, "mining", 20, { block: "minecraft:coal_ore" });
    weekly.context.addQuestProgress(weekly.player, "animal", 28, { entity: "minecraft:cow" });
    weekly.context.addQuestProgress(weekly.player, "mining", 25, { block: "minecraft:diamond_ore" });
    const ready = weekly.context.getWeeklyQuests(weekly.player);
    assert.deepEqual(Array.from(ready.quests, q => q.progress), [20, 28, 25, 0, 0]);
    const action = { type: "weekly_all", weekly: ready };
    weekly.failNext("storage");
    assert.equal(weekly.context.handleQuestBookAction(weekly.player, action), 0);
    assert.equal(weekly.scores.TierExp, 0);
    assert.equal(weekly.context.handleQuestBookAction(weekly.player, action), 3);
    assert(!weekly.messages.at(-1).includes("티켓"));
    assert(weekly.context.getWeeklyQuestBookData(weekly.player).weeklyEntries.every(entry => !entry.reward.includes("티켓")));
    assert.deepEqual(weekly.scores, { Level: 7, Money: 24000, Gem: 110, TierExp: 3000, joblevelticket: 0 });
    assert.equal(weekly.context.handleQuestBookAction(weekly.player, action), 0);
    assert.equal(weekly.data().quests.length, 5);
    weekly.setTime(sunday + 1000);
    const renewed = weekly.context.getWeeklyQuests(weekly.player);
    assert.equal(renewed.date, Date.UTC(2026, 10, 22, 15));
    assert(renewed.quests.every(q => q.progress === 0 && !q.claimed));
    assert.equal(weekly.context.handleQuestBookAction(weekly.player, action), 0);
    console.log("PASS: weekly shared stars by tier, independent persisted quests, event matching, doubled rewards and fixed EXP, rollback, no duplicate payouts, and Monday KST reset.");
    console.log("PASS: conditional collect-all position and Back indices, only eligible unpaid rewards, mixed stars, repeat claims, tutorial completion, stale dates and rollback on every score/storage write.");
    console.log("PASS: five fixed 1-star quests; mixed logs, cobblestone, coal, raw/ingot iron, food; collection retained; unchanged rewards; migration without repeat payment; same-day retention; normal random quests next day.");
})().catch(error => { console.error(error); process.exitCode = 1; });
