import { world, system, EquipmentSlot } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { MAIN_QUEST_TRACKS } from "./mainQuestData.js";

const PREFIX = "pa_main:";
const activeMenus = new Set();
const armorCounts = new Map();
const smithingSessions = new Map();
const smithingQueued = new Set();
const TOOL_PARTS = ["pickaxe", "axe", "shovel", "hoe", "sword"];
const ARMOR_PARTS = [[EquipmentSlot.Head, "helmet"], [EquipmentSlot.Chest, "chestplate"], [EquipmentSlot.Legs, "leggings"], [EquipmentSlot.Feet, "boots"]];
const definitions = MAIN_QUEST_TRACKS.flatMap(track => track.flatMap(quest => quest.objectives.map(objective => ({ quest, objective }))));
const doneTag = id => PREFIX + "done_" + id.replace("-", "_");
const flagTag = key => PREFIX + "goal_" + key;
const counterPrefix = key => PREFIX + "count_" + key + "_";

function addTag(player, tag) {
    player.addTag(tag);
    if (!player.hasTag(tag)) throw Error("메인 퀘스트 기록을 저장하지 못했습니다.");
}
function score(player, name) {
    try {
        const obj = world.scoreboard.getObjective(name);
        if (!obj || !player.scoreboardIdentity) return 0;
        return obj.getScore(player.scoreboardIdentity) ?? 0;
    } catch {
        return 0;
    }
}
export function getActiveMainQuest(player, trackIndex) {
    return MAIN_QUEST_TRACKS[trackIndex]?.find(quest => !player.hasTag(doneTag(quest.id)));
}
function count(player, key) {
    const prefix = counterPrefix(key);
    const values = player.getTags().filter(tag => tag.startsWith(prefix)).map(tag => Number(tag.slice(prefix.length))).filter(Number.isInteger);
    return values.length ? Math.max(0, ...values) : 0;
}
function setCount(player, key, value) {
    const prefix = counterPrefix(key), next = prefix + value;
    addTag(player, next);
    for (const tag of player.getTags()) if (tag.startsWith(prefix) && tag !== next) player.removeTag(tag);
}
export function getIronArmorCount(player) {
    const equipment = player.getComponent("minecraft:equippable");
    if (!equipment) return 0;
    return ARMOR_PARTS.filter(([slot, part]) => {
        const type = equipment.getEquipment(slot)?.typeId;
        return type === "minecraft:iron_" + part || type === "pa:invisible_iron_" + part;
    }).length;
}
export function getMainObjectiveProgress(player, objective) {
    if (objective.score) return score(player, objective.score) >= objective.level ? 1 : 0;
    if (objective.key === "iron_armor") return getIronArmorCount(player);
    if (objective.sources) return objective.sources.filter(key => player.hasTag(flagTag(key))).length;
    if (objective.goal === 1) return player.hasTag(flagTag(objective.key)) ? 1 : 0;
    return Math.min(objective.goal, count(player, objective.key));
}
export function recordMainQuestEvent(player, key, amount = 1) {
    if (!player?.isValid || !Number.isSafeInteger(amount) || amount <= 0) return false;
    const entry = definitions.find(({ objective }) => objective.key === key || objective.sources?.includes(key));
    if (!entry || entry.objective.score || key === "iron_armor") return false;
    const track = Number(entry.quest.id[0]) - 1;
    if (player.hasTag(doneTag(entry.quest.id))) return false;
    if (!entry.objective.early && getActiveMainQuest(player, track)?.id !== entry.quest.id) return false;
    const objective = entry.objective;
    if (objective.sources && player.hasTag(flagTag(key))) return false;
    const before = getMainObjectiveProgress(player, objective);
    if (before >= objective.goal) return false;
    if (objective.goal === 1 || objective.sources) addTag(player, flagTag(key));
    else setCount(player, key, Math.min(objective.goal, before + amount));
    if (getMainObjectiveProgress(player, objective) >= objective.goal) player.sendMessage(`§a[메인 퀘스트] ${objective.text} 완료 !`);
    return true;
}

export function recordMainQuestCraft(player, item) {
    if (!item || !Number.isSafeInteger(item.amount) || item.amount <= 0) return;
    const id = item.typeId;
    const keys = { "minecraft:iron_pickaxe": "iron_pickaxe", "minecraft:blast_furnace": "blast_furnace", "minecraft:smoker": "smoker", "minecraft:diamond_pickaxe": "diamond_pickaxe", "minecraft:elytra": "elytra" };
    if (keys[id]) recordMainQuestEvent(player, keys[id]);
    if (TOOL_PARTS.some(part => id === "minecraft:netherite_" + part)) recordMainQuestEvent(player, "netherite_tool");
    if (id === "pa:u_firework" || (id === "minecraft:firework_rocket" && item.getLore().includes("§7§o[UNLIMITED]"))) recordMainQuestEvent(player, "unlimited_firework");
}

export function completeMainQuest(player, trackIndex, expectedId) {
    const quest = getActiveMainQuest(player, trackIndex);
    if (!quest || quest.id !== expectedId) return { success: false, message: "§e메인 퀘스트 단계가 변경되었습니다. 다시 확인해 주세요." };
    if (!quest.objectives.every(objective => getMainObjectiveProgress(player, objective) >= objective.goal)) return { success: false, message: "§e묶음의 모든 목표를 먼저 완료해 주세요." };
    let money, beforeMoney, moneyAttempted = false, tagAttempted = false;
    try {
        if (quest.gold) {
            money = world.scoreboard.getObjective("Money") ?? world.scoreboard.addObjective("Money", "Money");
            beforeMoney = money.getScore(player) ?? 0;
            if (beforeMoney > 2147483647 - quest.gold) throw Error("골드 보유 한도를 초과합니다.");
            moneyAttempted = true;
            money.setScore(player, beforeMoney + quest.gold);
        }
        tagAttempted = true;
        addTag(player, doneTag(quest.id));
    } catch (error) {
        if (tagAttempted) {
            try { player.removeTag(doneTag(quest.id)); } catch (restoreError) { console.warn(restoreError); }
        }
        if (moneyAttempted) {
            try { money.setScore(player, beforeMoney); } catch (restoreError) { console.warn(restoreError); }
        }
        console.warn(`[MainQuest] 완료 처리 실패: ${error}`);
        return { success: false, message: "§c메인 퀘스트를 완료하지 못했습니다. 골드 보유량을 확인한 뒤 다시 시도해 주세요." };
    }
    return { success: true, message: `§a[메인 퀘스트] ${quest.id}. ${quest.title} 완료 !${quest.gold ? " 보상: " + quest.gold.toLocaleString() + " 골드" : ""}` };
}

export async function showMainQuestMenu(player, onBack) {
    if (activeMenus.has(player.id)) return;
    activeMenus.add(player.id);
    let back = false;
    try {
        while (player.isValid) {
            const current = MAIN_QUEST_TRACKS.map((_, index) => getActiveMainQuest(player, index));
            const form = new ActionFormData().title("메인 퀘스트").body("§7야생과 직업 퀘스트는 각각 순서대로 진행됩니다.\n");
            current.forEach((quest, index) => {
                const finished = quest?.objectives.filter(objective => getMainObjectiveProgress(player, objective) >= objective.goal).length;
                form.button(quest ? `${quest.id}. ${quest.title}\n§7목표 ${finished}/${quest.objectives.length}` : `§a${index === 0 ? "야생" : "직업"} 메인 퀘스트 모두 완료`);
            });
            form.button("⬅ 뒤로");
            const result = await form.show(player);
            if (result.canceled) return;
            if (result.selection === 2) { back = true; break; }
            const quest = current[result.selection];
            if (!quest) continue;
            const lines = quest.objectives.map(objective => {
                const value = getMainObjectiveProgress(player, objective);
                return `${value >= objective.goal ? "§a✔" : "§f-"} ${objective.text} (${value}/${objective.goal})`;
            });
            lines.push("", quest.gold === null ? "§7보상: 미정" : `§e보상: ${quest.gold.toLocaleString()} 골드`);
            const ready = quest.objectives.every(objective => getMainObjectiveProgress(player, objective) >= objective.goal);
            const detail = await new ActionFormData().title("메인 퀘스트 상세").body(["§e" + quest.id + ". " + quest.title, "", ...lines].join("\n"))
                .button(ready ? (quest.gold ? "보상 받고 완료" : "완료") : "진행 중").button("⬅ 뒤로").show(player);
            if (detail.canceled) return;
            if (detail.selection !== 0) continue;
            const completed = completeMainQuest(player, result.selection, quest.id);
            player.sendMessage(completed.message);
        }
    } catch (error) { console.warn(`[MainQuest] 화면 표시 실패: ${error}`); }
    finally { activeMenus.delete(player.id); }
    if (back && typeof onBack === "function") onBack(player);
}

function inventoryCounts(player) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    const result = new Map();
    if (inventory) for (let slot = 0; slot < inventory.size; slot++) {
        const item = inventory.getItem(slot);
        if (item) result.set(item.typeId, (result.get(item.typeId) ?? 0) + item.amount);
    }
    return result;
}
function checkSmithing(player) {
    smithingQueued.delete(player.id);
    const pending = smithingSessions.get(player.id);
    if (!pending || !player.isValid || system.currentTick > pending.expires) { smithingSessions.delete(player.id); return; }
    const current = inventoryCounts(player), old = pending.counts;
    const used = id => (current.get(id) ?? 0) < (old.get(id) ?? 0);
    const made = TOOL_PARTS.some(part => (current.get("minecraft:netherite_" + part) ?? 0) > (old.get("minecraft:netherite_" + part) ?? 0) && used("minecraft:diamond_" + part));
    if (made && used("minecraft:netherite_ingot") && used("minecraft:netherite_upgrade_smithing_template")) {
        recordMainQuestEvent(player, "netherite_tool");
        smithingSessions.delete(player.id);
    }
}
world.afterEvents.playerCraftRecipe?.subscribe(({ player, itemStack }) => recordMainQuestCraft(player, itemStack));
world.afterEvents.playerBreakBlock.subscribe(({ player, brokenBlockPermutation }) => {
    const id = brokenBlockPermutation.type.id;
    const key = { "minecraft:diamond_ore": "diamond", "minecraft:deepslate_diamond_ore": "diamond", "minecraft:obsidian": "obsidian", "minecraft:quartz_ore": "quartz", "minecraft:ancient_debris": "ancient_debris" }[id];
    if (key) recordMainQuestEvent(player, key);
});
world.afterEvents.playerDimensionChange.subscribe(({ player, toDimension }) => {
    smithingSessions.delete(player.id);
    if (toDimension.id === "minecraft:nether") recordMainQuestEvent(player, "nether");
});
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const player = damageSource?.damagingEntity;
    if (deadEntity.typeId === "minecraft:blaze" && player?.typeId === "minecraft:player") recordMainQuestEvent(player, "blaze");
});
world.afterEvents.playerInteractWithBlock.subscribe(({ player, block, isFirstEvent }) => {
    if (isFirstEvent === false) return;
    if (block.typeId === "minecraft:enchanting_table") recordMainQuestEvent(player, "enchanting_table");
    if (block.typeId === "minecraft:smithing_table") smithingSessions.set(player.id, { counts: inventoryCounts(player), expires: system.currentTick + 2400 });
    else smithingSessions.delete(player.id);
});
world.afterEvents.playerInventoryItemChange.subscribe(({ player }) => {
    if (!smithingSessions.has(player.id) || smithingQueued.has(player.id)) return;
    smithingQueued.add(player.id);
    system.runTimeout(() => checkSmithing(player), 2);
});
// Only the current 1-1 group samples equipped armor each tick; armor is never inferred from inventory.
system.runInterval(() => {
    for (const player of world.getPlayers()) {
        try {
            if (getActiveMainQuest(player, 0)?.id === "1-1") {
                const equipped = getIronArmorCount(player);
                if (equipped === 4 && armorCounts.get(player.id) !== 4) player.sendMessage("§a[메인 퀘스트] 철 갑옷 전신 착용을 확인했습니다 !");
                armorCounts.set(player.id, equipped);
            } else armorCounts.delete(player.id);
        } catch (error) { console.warn(`[MainQuest] 장비 확인 실패: ${error}`); }
    }
}, 1);
system.runInterval(() => {
    for (const player of world.getPlayers()) {
        try { if (score(player, "Level") >= 7) recordMainQuestEvent(player, "master_tier"); }
        catch (error) { console.warn(`[MainQuest] 티어 확인 실패: ${error}`); }
    }
}, 20);
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    armorCounts.delete(playerId); smithingSessions.delete(playerId); smithingQueued.delete(playerId);
});
