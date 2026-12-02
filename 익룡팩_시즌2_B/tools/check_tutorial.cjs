const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const body = source => source.replace(/^import .*;\r?\n/gm, "").replace(/\bexport /g, "");
class Item { constructor(typeId, amount) { this.typeId = typeId; this.amount = amount; } clone() { return new Item(this.typeId, this.amount); } }
function setup({ full = false, fail, cancelAt = -1, scores = {} } = {}) {
    const tags = new Set(), messages = [], lines = [], items = new Map(), eventHandlers = [], scheduled = [];
    const balances = { Money: 100, Gem: 3, job_unlock_ticket: 4, ...scores };
    let failure = fail, canceledOnce = false;
    if (full) for (let i = 0; i < 9; i++) items.set(i, new Item("minecraft:stone", 64));
    function maybeFail(name) { if (failure === name) { failure = undefined; throw Error("Injected: " + name); } }
    const container = { size: 9, getItem: slot => items.get(slot)?.clone(), setItem: (slot, item) => {
        item ? items.set(slot, item.clone()) : items.delete(slot); maybeFail("slot");
    } };
    const player = { id: "test", isValid: true, typeId: "minecraft:player", scoreboardIdentity: {},
        hasTag: tag => tags.has(tag), getTags: () => [...tags],
        addTag: tag => { maybeFail("tag:" + tag); tags.add(tag); return true; }, removeTag: tag => tags.delete(tag),
        getComponent: () => ({ container }), getDynamicProperty: () => undefined,
        sendMessage: message => messages.push(message) };
    const objective = name => ({ getScore: () => balances[name], setScore: (_, value) => { balances[name] = value; maybeFail(name); } });
    const objectives = Object.fromEntries(Object.keys(balances).map(name => [name, objective(name)]));
    const context = vm.createContext({ console: { warn() {} }, ItemStack: Item, TUTORIAL_COMPLETE_TAG: "tutorial_complete",
        showNpcNarration: async (_, options) => {
            lines.push(options.text);
            if (!canceledOnce && lines.length - 1 === cancelAt) { canceledOnce = true; return { canceled: true }; }
            return { canceled: false };
        },
        uiManager: { closeAllForms() {} }, CustomCommandStatus: { Success: 0, Failure: 1 }, CommandPermissionLevel: { Any: 0 },
        createTutorialDailyQuests: (previous = []) => previous.map(q => ({ ...q, progress: 0, claimed: false, rewardClaimed: q.claimed || q.rewardClaimed })),
        world: { scoreboard: { getObjective: name => objectives[name], addObjective: name => objectives[name] = objective(name) } },
        system: { beforeEvents: { startup: { subscribe() {} } }, afterEvents: { scriptEventReceive: { subscribe: fn => eventHandlers.push(fn) } }, run: fn => scheduled.push(fn) },
    });
    vm.runInContext(body(read("scripts/contents/tutorial.js")), context);
    return { tags, messages, lines, items, balances, player, context, scheduled, eventHandlers,
        start: () => context.startTutorial(player), next: () => context.continueTutorial(player),
        step: () => context.getTutorialStep(player),
        daily: (completed, claimed) => context.recordTutorialDailyProgress(player, { completed, claimed }),
        clover: () => context.recordTutorialCloverUse(player),
        village: () => context.recordTutorialVillageMenu(player) };
}
async function reachFinal(t) {
    await t.start(); t.clover(); await t.next(); t.daily(true, true); await t.next(); t.village(); await t.next();
}
(async () => {
    const t = setup();
    assert.equal(t.context.canUseVillageMenu(t.player), false);
    assert.equal(t.context.canVisitVillage(t.player), false);
    t.clover(); assert.equal(t.tags.has("pa_tutorial:clover_used"), false);
    await t.start();
    assert.equal(t.step(), 3); assert.equal(t.lines.length, 3);
    assert.equal(t.items.get(0).typeId, "pa:clover");
    assert.equal(t.items.get(0).amount, 1);
    await t.next(); assert.equal(t.lines.length, 3); assert.match(t.messages.at(-1), /클로버를 먼저/);
    t.clover(); await t.next(); assert.equal(t.step(), 9); assert.equal(t.lines.length, 9);
    await t.next(); assert.match(t.messages.at(-1), /다섯 개/);
    t.daily(true, false); t.daily(true, false);
    assert.equal(t.messages.filter(message => message.includes("오늘의 일일 퀘스트")).length, 1);
    await t.next(); assert.equal(t.step(), 9); assert.match(t.messages.at(-1), /보상까지/);
    t.daily(true, true); await t.next(); assert.equal(t.step(), 11);
    assert.equal(t.context.canUseVillageMenu(t.player), true);
    assert.equal(t.context.canVisitVillage(t.player), false);
    await t.next(); assert.equal(t.step(), 11);
    t.village(); await t.next();
    assert.equal(t.step(), 22); assert.equal(t.lines.length, 22);
    assert.equal(t.tags.has("tutorial_complete"), true);
    assert.equal(t.context.canVisitVillage(t.player), true);
    assert.deepEqual(t.balances, { Money: 10100, Gem: 103, job_unlock_ticket: 5 });
    const reset = setup(); await reachFinal(reset);
    const resetBalances = JSON.stringify(reset.balances);
    reset.tags.add("unrelated");
    let resetDaily;
    reset.player.getDynamicProperty = () => JSON.stringify({ date: 20261117, tutorial: true, quests: Array.from({ length: 5 }, () => ({ progress: 10, claimed: true })) });
    reset.player.setDynamicProperty = (_, value) => { resetDaily = JSON.parse(value); };
    reset.context.resetTutorial(reset.player);
    assert.equal(reset.step(), 0);
    assert.equal(reset.tags.has("tutorial_complete"), false);
    assert.equal(reset.tags.has("pa_tutorial:rewarded"), true);
    assert.equal(reset.tags.has("pa_tutorial:clover_given"), true);
    assert.equal(reset.tags.has("unrelated"), true);
    assert.equal(JSON.stringify(reset.balances), resetBalances);
    assert(resetDaily.quests.every(q => !q.claimed && q.rewardClaimed));
    await reset.next(); assert.equal(reset.step(), 3); assert.equal(reset.items.size, 1);
    const done = JSON.stringify(t.balances);
    await t.start(); await t.next(); t.context.completeTutorial(t.player);
    assert.equal(JSON.stringify(t.balances), done);
    assert.equal(t.items.size, 1);
    assert.equal(t.player.getTags().filter(tag => tag.startsWith("pa_tutorial:step_")).length, 1);

    const canceled = setup({ cancelAt: 1 }); await canceled.start();
    assert.equal(canceled.step(), 1); assert.equal(canceled.items.size, 0);
    await canceled.start(); assert.equal(canceled.step(), 3); assert.equal(canceled.items.size, 1);
    const full = setup({ full: true }); await full.start();
    assert.equal(full.step(), 2); assert.equal(full.tags.has("pa_tutorial:clover_given"), false);
    full.items.delete(8); await full.next(); assert.equal(full.step(), 3); assert.equal(full.items.get(8).typeId, "pa:clover");
    const existing = setup(); existing.items.set(0, new Item("pa:clover", 1)); await existing.start();
    assert.equal(existing.items.size, 1);
    const badSlot = setup({ fail: "slot" }); await badSlot.start();
    assert.equal(badSlot.step(), 2); assert.equal(badSlot.items.size, 0); await badSlot.next(); assert.equal(badSlot.items.size, 1);
    for (const fail of ["Money", "Gem", "job_unlock_ticket", "tag:pa_tutorial:rewarded"]) {
        const f = setup({ fail }); await reachFinal(f);
        assert.equal(f.tags.has("tutorial_complete"), false, fail);
        assert.deepEqual(f.balances, { Money: 100, Gem: 3, job_unlock_ticket: 4 }, fail);
        await f.next(); assert.equal(f.tags.has("tutorial_complete"), true);
        assert.deepEqual(f.balances, { Money: 10100, Gem: 103, job_unlock_ticket: 5 });
    }
    const completionTagFail = setup({ fail: "tag:tutorial_complete" }); await reachFinal(completionTagFail);
    assert.equal(completionTagFail.tags.has("pa_tutorial:rewarded"), true);
    assert.equal(completionTagFail.tags.has("tutorial_complete"), false);
    await completionTagFail.next(); assert.equal(completionTagFail.tags.has("tutorial_complete"), true);
    assert.equal(completionTagFail.balances.Money, 10100);
    const overflow = setup({ scores: { Money: 2147483647 } }); await reachFinal(overflow);
    assert.equal(overflow.tags.has("tutorial_complete"), false); assert.equal(overflow.balances.Gem, 3);
    const bypass = setup(); assert.equal(bypass.context.completeTutorial(bypass.player), false);
    const concurrent = setup(); await Promise.all([concurrent.start(), concurrent.start()]);
    assert.equal(concurrent.lines.length, 3); assert.equal(concurrent.items.size, 1);
    const restored = setup(); await restored.start();
    // Recreate a new script context using only persisted player tags and inventory.
    const reloaded = setup(); for (const tag of restored.tags) reloaded.tags.add(tag);
    for (const [slot, item] of restored.items) reloaded.items.set(slot, item);
    reloaded.clover(); await reloaded.next(); assert.equal(reloaded.step(), 9); assert.equal(reloaded.items.size, 1);
    const allClaimed = setup(); await allClaimed.start(); allClaimed.clover(); await allClaimed.next();
    allClaimed.player.getDynamicProperty = () => JSON.stringify({ tutorial: true, quests: Array.from({ length: 5 }, () => ({ claimed: true })) });
    await allClaimed.next(); assert.equal(allClaimed.step(), 11);
    console.log("PASS: tag checkpoints, scene flow, all gates, daily notice once, clover capacity/duplicates, restart/cancel recovery, reward rollback/duplicates/overflow, concurrent calls.");

    // Narration uses the normal NPC Next choice and never advances on a timer.
    const shown = [];
    let timers = 0;
    class Form {
        title(value) { this.titleValue = value; return this; }
        button(text) { (this.buttons ??= []).push(text); return this; }
        show() { return new Promise(resolve => { this.resolve = resolve; shown.push(this); }); }
    }
    const player = { id: "narration", isValid: true };
    const npc = vm.createContext({ ActionFormData: Form,
        world: { beforeEvents: { playerInteractWithEntity: { subscribe() {} } } }, GameMode: { Survival: "Survival" },
        system: { runTimeout: () => { timers++; throw Error("Narration must not use a timer"); } } });
    vm.runInContext(body(read("scripts/system/npcDialog.js")), npc);
    let advanced = false;
    const manual = npc.showNpcNarration(player, { name: "릴리", text: "안녕하세요 !" }).then(result => { advanced = true; return result; });
    assert.equal(shown[0].titleValue, "npc_dialog");
    assert.equal(shown[0].buttons.length, 87);
    assert.deepEqual(shown[0].buttons.slice(3, 7), ["", "", "", "<다음>"]);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(advanced, false); assert.equal(timers, 0);
    const duplicate = await npc.showNpcNarration(player, { name: "릴리", text: "중복" });
    assert.equal(duplicate.canceled, true); assert.equal(shown.length, 1);
    shown[0].resolve({ canceled: false, selection: 6 });
    assert.equal((await manual).canceled, false);
    const early = npc.showNpcNarration(player, { name: "릴리", text: "중간에 닫기" });
    shown.at(-1).resolve({ canceled: true }); assert.equal((await early).canceled, true);
    const unexpected = npc.showNpcNarration(player, { name: "릴리", text: "잘못된 버튼" });
    shown.at(-1).resolve({ canceled: false, selection: 0 }); assert.equal((await unexpected).canceled, true);
    const normal = npc.showNpcDialog(player, { name: "일반 NPC", text: "선택해 주세요", portrait: "", choices: ["선택"] });
    assert.equal(shown.at(-1).titleValue, "npc_dialog");
    shown.at(-1).resolve({ canceled: false, selection: 6 });
    assert.equal((await normal).selection, 3);

    const rp = path.resolve(root, "../../development_resource_packs/익룡팩_시즌2_R");
    const ui = JSON.parse(fs.readFileSync(path.join(rp, "ui/npc_dialog.json"), "utf8"));
    const controls = ui[ui.namespace].controls;
    const toggle = Object.values(controls.find(c => Object.keys(c)[0].startsWith("npc_skip_toggle@")))[0];
    assert.equal(toggle.$toggle_default_state, false);
    assert.equal(toggle.bindings, undefined, "Panel click retains its existing animation-skip behavior");
    assert.equal(controls.some(control => control.npc_narration_next_panel), false);
    const serverUi = JSON.parse(fs.readFileSync(path.join(rp, "ui/server_form.json"), "utf8"));
    assert(!JSON.stringify(serverUi).includes("npc_dialog_narration"));
    const router = serverUi.main_screen_content.controls.find(c => c.title_router).title_router;
    assert.deepEqual(router.property_bag["#pa_route_npc_dialog"], ["npc_dialog"]);
    assert.equal(router.factory.control_ids.npc_dialog, "@76n2uznamespace.76n2uznamespace");
    console.log("PASS: tutorial uses the standard <다음> NPC choice, has no timer, pauses on ESC, and ignores panel submissions; existing skip UI restored.");

    const questSource = read("scripts/contents/quest.js");
    const saved = [], reports = [];
    const questContext = vm.createContext({ getQuest: () => ({ goal: 10 }), recordTutorialDailyProgress: (_, status) => reports.push(status) });
    vm.runInContext(questSource.slice(questSource.indexOf("function saveDailyQuest(player, data)"), questSource.indexOf("function getDailyQuest(player)")), questContext);
    const questPlayer = { setDynamicProperty: (_, value) => saved.push(value) };
    const daily = { tutorial: true, quests: Array.from({ length: 5 }, (_, id) => ({ id, progress: 10, claimed: false })) };
    questContext.saveDailyQuest(questPlayer, daily);
    assert.equal(reports[0].completed, true); assert.equal(reports[0].claimed, false);
    daily.quests[4].progress = 9;
    questContext.saveDailyQuest(questPlayer, daily); assert.equal(reports[1].completed, false);
    daily.quests.forEach(q => q.claimed = true);
    questContext.saveDailyQuest(questPlayer, daily); assert.equal(reports[2].claimed, true);
    assert.equal(saved.length, 3);

    const villageSource = read("scripts/contents/village.js");
    const blockedMessages = [];
    let menuOpen = false, visitOpen = false, menuRecorded = 0, shownMenus = 0;
    const villageContext = vm.createContext({
        isTutorialSceneActive: () => false, canUseVillageMenu: () => menuOpen, canVisitVillage: () => visitOpen,
        recordTutorialVillageMenu: () => menuRecorded++,
        villageManager: { has: () => false, showVisitList() {} },
        ActionFormData: class { title() { return this; } body() { return this; } button() { return this; } },
        showForm: async () => { shownMenus++; return { canceled: true, cancelationReason: "UserClosed" }; },
    });
    const villagePlayer = { sendMessage: message => blockedMessages.push(message) };
    const menuStart = villageSource.indexOf("export async function showVillageMenu(player)");
    const menuEnd = villageSource.indexOf("class VillageManager", menuStart);
    vm.runInContext(body(villageSource.slice(menuStart, menuEnd)), villageContext);
    await villageContext.showVillageMenu(villagePlayer); assert.equal(shownMenus, 0);
    menuOpen = true; await villageContext.showVillageMenu(villagePlayer);
    assert.equal(shownMenus, 1); assert.equal(menuRecorded, 1);
    const visitStart = villageSource.indexOf("async showVisitList(player)");
    const visitEnd = villageSource.indexOf("async visitVillage(player, village)", visitStart);
    const teleportEnd = villageSource.indexOf("async showMemberList(player)", visitEnd);
    vm.runInContext("var visitMethods = ({" + villageSource.slice(visitStart, visitEnd).trim() + "," + villageSource.slice(visitEnd, teleportEnd).trim() + "});", villageContext);
    await villageContext.visitMethods.showVisitList(villagePlayer);
    await villageContext.visitMethods.visitVillage(villagePlayer, {});
    assert.equal(blockedMessages.filter(message => message.includes("마을 방문은")).length, 2);

    const moveStart = villageSource.indexOf("    teleport(player) {");
    const moveEnd = villageSource.indexOf("async showCreateForm(player)", moveStart);
    let moved = 0, cleaned = 0, guideScheduled = 0;
    villageContext.VISIT_PROPERTY = "visit";
    villageContext.VILLAGE_DIMENSION = "custom:village";
    villageContext.world = { getDimension: id => ({ id }) };
    villageContext.system = { runTimeout: () => guideScheduled++ };
    vm.runInContext("var moveMethods = ({" + villageSource.slice(moveStart, moveEnd).trim() + "});", villageContext);
    villageContext.moveMethods.get = () => ({ id: "v", center: { x: 1, y: 2, z: 3 } });
    villagePlayer.getDynamicProperty = () => undefined;
    villagePlayer.setDynamicProperty = () => cleaned++;
    villagePlayer.teleport = () => moved++;
    villageContext.moveMethods.teleport(villagePlayer);
    assert.equal(moved, 0); assert.equal(cleaned, 0); assert.equal(guideScheduled, 0);
    assert.match(blockedMessages.at(-1), /마을 이동은 튜토리얼/);
    visitOpen = true;
    villageContext.moveMethods.teleport(villagePlayer);
    assert.equal(moved, 1); assert.equal(cleaned, 2); assert.equal(guideScheduled, 1);
    assert(villageSource.includes('canVisitVillage(player) ? "마을 이동" : "§8마을 이동 (튜토리얼 완료 후 해금)"'));

    const cloverSource = read("scripts/contents/clover.js");
    const cloverStart = cloverSource.indexOf("world.afterEvents.itemUse.subscribe");
    const cloverEnd = cloverSource.indexOf("world.beforeEvents.playerInteractWithEntity", cloverStart);
    let cloverHandler, uses = 0, menus = 0, bags = 0, scene = false;
    const cloverContext = vm.createContext({
        world: { afterEvents: { itemUse: { subscribe: fn => cloverHandler = fn } } },
        ignoreNextItemUse: new Set(), isTutorialSceneActive: () => scene,
        recordTutorialCloverUse: () => uses++, showMainMenu: () => menus++, showBags: () => bags++,
    });
    vm.runInContext(cloverSource.slice(cloverStart, cloverEnd), cloverContext);
    const event = { itemStack: { typeId: "pa:clover" }, source: { id: "c", isSneaking: false } };
    cloverHandler(event); assert.equal(uses, 1); assert.equal(menus, 1);
    scene = true; cloverHandler(event); assert.equal(uses, 1); assert.equal(menus, 1);
    scene = false; event.source.isSneaking = true; cloverHandler(event); assert.equal(bags, 1); assert.equal(uses, 1);
    console.log("PASS: actual quest-save completion observer, village menu entry detection, both visit guards, and actual Clover item-use integration.");

})().catch(error => { console.error(error); process.exitCode = 1; });
