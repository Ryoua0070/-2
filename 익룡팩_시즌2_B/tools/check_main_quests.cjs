const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const body = text => text.replace(/^import .*;\r?\n/gm, "").replace(/\bexport /g, "");
const item = (typeId, amount = 1, lore = []) => ({ typeId, amount, getLore: () => lore });
function setup() {
    const tags = new Set(), equipment = new Map(), inventory = new Map(), messages = [], forms = [], responses = [], scheduled = [], intervals = [], events = {};
    const scores = { Money: 0, Level: 1, FarmerLv: 0, ChefLv: 0, MinerLv: 0, AlchemistLv: 0 };
    let failure;
    const maybeFail = key => { if (failure === key) { failure = undefined; throw Error("Injected failure: " + key); } };
    const player = { id: "p", typeId: "minecraft:player", isValid: true, dimension: { id: "minecraft:overworld" },
        getTags: () => [...tags], hasTag: tag => tags.has(tag),
        addTag: tag => { tags.add(tag); maybeFail("tag"); return true; }, removeTag: tag => tags.delete(tag),
        sendMessage: text => messages.push(text),
        getComponent: name => name === "minecraft:equippable" ? { getEquipment: slot => equipment.get(slot) }
            : { container: { size: 36, getItem: slot => inventory.get(slot) } },
    };
    const objective = name => ({ getScore: () => scores[name], setScore: (_, value) => { scores[name] = value; maybeFail("score"); } });
    const objectives = Object.fromEntries(Object.keys(scores).map(name => [name, objective(name)]));
    class Form {
        title(value) { this.titleValue = value; return this; }
        body(value) { this.bodyValue = value; return this; }
        button(value) { (this.buttons ??= []).push(value); return this; }
        async show() { forms.push(this); const response = responses.shift(); return typeof response === "function" ? response() : response ?? { canceled: true }; }
    }
    const context = vm.createContext({ console: { warn() {} }, EquipmentSlot: { Head: "head", Chest: "chest", Legs: "legs", Feet: "feet" }, ActionFormData: Form,
        world: { getPlayers: () => [player], scoreboard: { getObjective: name => objectives[name], addObjective: name => objectives[name] = objective(name) },
            afterEvents: new Proxy({}, { get: (_, name) => ({ subscribe: callback => { (events[name] ??= []).push(callback); } }) }) },
        system: { currentTick: 0, runInterval: (fn, ticks) => intervals.push({ fn, ticks }), runTimeout: fn => scheduled.push(fn) },
    });
    vm.runInContext(body(read("scripts/contents/mainQuestData.js")) + "\n" + body(read("scripts/contents/mainQuest.js")), context);
    const emit = (name, event) => (events[name] ?? []).forEach(fn => fn(event));
    return { context, tags, equipment, inventory, messages, scores, forms, responses, scheduled, intervals, player,
        event: (key, amount = 1) => context.recordMainQuestEvent(player, key, amount),
        craft: id => emit("playerCraftRecipe", { player, itemStack: typeof id === "string" ? item(id) : id }),
        active: track => context.getActiveMainQuest(player, track),
        value: (track, key) => context.getMainObjectiveProgress(player, context.getActiveMainQuest(player, track).objectives.find(o => o.key === key)),
        complete: (track, id = context.getActiveMainQuest(player, track)?.id) => context.completeMainQuest(player, track, id),
        emit: (name, event = {}) => emit(name, { player, ...event }),
        failNext: value => { failure = value; },
        armor: () => ["helmet", "chestplate", "leggings", "boots"].forEach((part, i) => equipment.set(["head", "chest", "legs", "feet"][i], item("minecraft:iron_" + part))),
    };
}
(async () => {
    const t = setup();
    assert.equal(t.active(0).id, "1-1"); assert.equal(t.active(1).id, "2-1");
    for (const key of ["diamond", "obsidian", "enchanting_table", "nether", "quartz", "blaze", "ancient_debris"]) assert.equal(t.event(key), false, "Unstarred event must wait: " + key);
    t.craft("minecraft:diamond_pickaxe"); t.craft("minecraft:elytra"); t.event("end_raid_reward");
    t.craft("minecraft:firework_rocket"); assert.equal(t.tags.has("pa_main:goal_unlimited_firework"), false);
    t.craft(item("minecraft:firework_rocket", 1, ["§7§o[UNLIMITED]"]));
    t.craft("minecraft:netherite_pickaxe");
    t.scores.Level = 7; t.intervals.find(i => i.ticks === 20).fn();
    assert(t.tags.has("pa_main:goal_master_tier"));
    assert.equal(t.complete(0).success, false);
    t.craft("minecraft:iron_pickaxe"); t.craft("minecraft:blast_furnace"); t.craft("minecraft:blast_furnace");
    assert.equal(t.value(0, "smelters"), 1); t.craft("minecraft:smoker"); assert.equal(t.value(0, "smelters"), 2);
    t.inventory.set(0, item("minecraft:iron_helmet")); assert.equal(t.value(0, "iron_armor"), 0);
    t.armor(); assert.equal(t.value(0, "iron_armor"), 4);
    t.equipment.set("head", item("pa:invisible_iron_helmet")); assert.equal(t.value(0, "iron_armor"), 4);
    t.equipment.delete("feet"); assert.equal(t.complete(0).success, false); t.armor();
    t.intervals.find(i => i.ticks === 1).fn();
    assert.equal(t.complete(0).success, true); assert.equal(t.scores.Money, 2000);
    assert.equal(t.active(0).id, "1-2"); assert.equal(t.active(1).id, "2-1");
    assert.equal(t.complete(0, "1-1").success, false); assert.equal(t.scores.Money, 2000);
    assert.equal(t.value(0, "diamond_pickaxe"), 1);
    t.emit("playerBreakBlock", { brokenBlockPermutation: { type: { id: "minecraft:deepslate_diamond_ore" } } });
    t.emit("playerBreakBlock", { brokenBlockPermutation: { type: { id: "minecraft:obsidian" } } });
    t.emit("playerInteractWithBlock", { block: { typeId: "minecraft:enchanting_table" }, isFirstEvent: true });
    assert.equal(t.complete(0).success, true); assert.equal(t.scores.Money, 7000);
    t.emit("playerDimensionChange", { toDimension: { id: "minecraft:nether" } });
    for (let i = 0; i < 40; i++) t.emit("playerBreakBlock", { brokenBlockPermutation: { type: { id: "minecraft:quartz_ore" } } });
    assert.equal(t.value(0, "quartz"), 32);
    assert.equal([...t.tags].filter(tag => tag.startsWith("pa_main:count_quartz_")).length, 1);
    t.emit("entityDie", { deadEntity: { typeId: "minecraft:blaze" }, damageSource: { damagingEntity: { typeId: "minecraft:zombie" } } });
    assert.equal(t.value(0, "blaze"), 0);
    for (let i = 0; i < 2; i++) t.emit("entityDie", { deadEntity: { typeId: "minecraft:blaze" }, damageSource: { damagingEntity: t.player } });
    assert.equal(t.complete(0).success, true); assert.equal(t.scores.Money, 14000);
    assert.equal(t.value(0, "netherite_tool"), 1); assert.equal(t.value(0, "end_raid_reward"), 1);
    t.event("ancient_debris", 4); assert.equal(t.complete(0).success, true); assert.equal(t.scores.Money, 39000);
    assert(t.active(0).objectives.every(o => t.context.getMainObjectiveProgress(t.player, o) === 1));
    assert.equal(t.complete(0).success, true); assert.equal(t.scores.Money, 139000); assert.equal(t.active(0), undefined);
    for (let level = 1; level <= 5; level++) {
        assert.equal(t.active(1).id, "2-" + level);
        assert.equal(t.active(1).objectives.length, 4); assert.equal(t.active(1).gold, null);
        for (const name of ["FarmerLv", "ChefLv", "MinerLv", "AlchemistLv"]) t.scores[name] = level;
        assert.equal(t.complete(1).success, true);
    }
    assert.equal(t.active(1), undefined); assert.equal(t.scores.Money, 139000);
    const rejoined = setup(); for (const tag of t.tags) rejoined.tags.add(tag);
    assert.equal(rejoined.active(0), undefined); assert.equal(rejoined.active(1), undefined);
    console.log("PASS: all 10 groups, independent tracks, future-stage star goals, stage-only mining/combat/interaction, distinct furnace types, live/hidden iron armor, master tier, wild rewards and unspecified job rewards.");
    for (const failedWrite of ["score", "tag"]) {
        const f = setup(); f.craft("minecraft:iron_pickaxe"); f.craft("minecraft:blast_furnace"); f.craft("minecraft:smoker"); f.armor();
        f.failNext(failedWrite); assert.equal(f.complete(0).success, false);
        assert.equal(f.scores.Money, 0); assert.equal(f.active(0).id, "1-1");
        assert.equal(f.complete(0).success, true); assert.equal(f.scores.Money, 2000);
    }
    const overflow = setup(); overflow.craft("minecraft:iron_pickaxe"); overflow.craft("minecraft:blast_furnace"); overflow.craft("minecraft:smoker"); overflow.armor();
    overflow.scores.Money = 2147483647; assert.equal(overflow.complete(0).success, false); assert.equal(overflow.active(0).id, "1-1");
    const ui = setup(); let backs = 0;
    ui.responses.push({ selection: 0 }, { selection: 1 }, { selection: 2 });
    await ui.context.showMainQuestMenu(ui.player, () => backs++);
    assert.match(ui.forms[0].buttons[0], /^1-1\. 야생 기초 생활/); assert.match(ui.forms[0].buttons[1], /^2-1\. 직업 기초 생활/);
    assert.equal(ui.forms[0].buttons.length, 3); assert(!ui.forms[0].buttons.some(text => text.includes("1-2")));
    assert.match(ui.forms[1].bodyValue, /0\/4/); assert.equal(backs, 1);
    console.log("PASS: pending groups hidden, two current groups shown together, detail/back navigation, overflow protection, duplicate claims and rollback.");
    const smith = setup();
    smith.inventory.set(0, item("minecraft:diamond_axe")); smith.inventory.set(1, item("minecraft:netherite_ingot")); smith.inventory.set(2, item("minecraft:netherite_upgrade_smithing_template"));
    smith.emit("playerInteractWithBlock", { block: { typeId: "minecraft:smithing_table" }, isFirstEvent: true });
    smith.inventory.clear(); smith.inventory.set(0, item("minecraft:netherite_axe"));
    smith.emit("playerInventoryItemChange"); smith.scheduled.shift()(); assert(smith.tags.has("pa_main:goal_netherite_tool"));
    const pickedUp = setup(); pickedUp.inventory.set(0, item("minecraft:netherite_pickaxe")); pickedUp.emit("playerInventoryItemChange");
    assert.equal(pickedUp.tags.has("pa_main:goal_netherite_tool"), false); assert.equal(pickedUp.scheduled.length, 0);
    const raid = read("scripts/contents/endopen.js");
    assert(raid.indexOf("pa:end_capsule 1") >= 0);
    assert(raid.indexOf("pa:end_capsule 1") < raid.indexOf('recordMainQuestEvent(rewardedPlayer, "end_raid_reward")'));
    assert(raid.includes('if (damage <= MIN_DAMAGE)'));
    console.log("PASS: smithing output plus material consumption counts; simple inventory acquisition does not; raid objective hooks after actual rewards.");
})().catch(error => { console.error(error); process.exitCode = 1; });