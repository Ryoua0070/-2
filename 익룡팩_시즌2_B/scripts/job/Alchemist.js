import { world, system, GameMode } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { addQuestProgress } from "../contents/quest.js";
import { showAlchemistExperienceIndicator } from "../system/floatingIndicator.js";
import { playNegativeNoticeSound } from "../system/utils.js";
import { showJobNpcDialog } from "./jobUnlock.js";

/* =========================================================
 * Alchemist 설정
 * ========================================================= */

const SCOREBOARD_OBJECTIVE = "AlchemistLv";
const EXP_OBJECTIVE = "AlchemistExp";
const ALCHEMIST_LEVEL_REQUIREMENTS = { 1: 500, 2: 2000, 3: 5000, 4: 20000 };
const ALCHEMIST_LEVEL_UP_TICKETS = { 1: 1, 2: 2, 3: 3, 4: 4 };
const MAX_ALCHEMIST_LEVEL = 5;
const JOB_LEVEL_TICKET_OBJECTIVE = "joblevelticket";
const ALCHEMIST_NPC_TAG = "job_alchemist";
const MONEY_OBJECTIVE = "Money";
const SHOP_GRID_COLUMNS = 6;
const MAX_SCORE = 2147483647;
const activeShops = new Set();

const EXP_INTERMEDIATE = 1;
const EXP_COMPLETION = 3;
const EXP_MODIFICATION = 2;

/*
 * 강화 포션 레시피 해금 설정 (연금술사 4레벨 이상 + 개별 레시피 구매)
 */
const ENHANCED_POTION_REQUIRED_LEVEL = 4;
const LOCKED_RECIPE_BUTTON_MARKER = "§1";
const ALCHEMIST_RECIPE_BUTTON_ICON = "textures/items/chef_recipe_icon";
const ENHANCED_POTION_REAGENT_ID = "pa:condensed_echo_core";
const ENHANCED_POTION_UNLOCKS_PROPERTY = "alchemist:unlockedEnhancedPotions";
const ENHANCED_POTION_RECIPES = Object.freeze([
    { id: "strong_strength", name: "강화된 힘의 물약", price: 5000, icon: "textures/items/potion_bottle_damageBoost", desc: "힘 I·II + 응축된 메아리 핵 → 힘 III (1:15)" },
    { id: "strong_swiftness", name: "강화된 신속의 물약", price: 5000, icon: "textures/items/potion_bottle_moveSpeed", desc: "신속 II + 응축된 메아리 핵 → 신속 III (1:15)" },
    { id: "strong_leaping", name: "강화된 도약의 물약", price: 4500, icon: "textures/items/potion_bottle_jump", desc: "도약 II + 응축된 메아리 핵 → 점프 강화 III (1:15)" },
    { id: "strong_regeneration", name: "강화된 재생의 물약", price: 6000, icon: "textures/items/potion_bottle_regeneration", desc: "재생 II + 응축된 메아리 핵 → 재생 III (0:18)" },
    { id: "strong_healing", name: "강화된 치유의 물약", price: 6000, icon: "textures/items/potion_bottle_heal", desc: "치유 II + 응축된 메아리 핵 → 즉시 회복 III" },
    { id: "strong_turtle_master", name: "강화된 거북 도사의 물약", price: 8000, icon: "textures/items/potion_bottle_turtleMaster", desc: "거북 도사 II + 응축된 메아리 핵 → 구속 VII · 저항 V (0:17)" },
]);
const ENHANCED_POTION_ITEMS = Object.freeze({
    "pa:potion_strength_3": { effectId: "strength", name: "강화된 힘의 물약", sellPrice: 1200 },
    "pa:potion_swiftness_3": { effectId: "swiftness", name: "강화된 신속의 물약", sellPrice: 1200 },
    "pa:potion_leaping_3": { effectId: "leaping", name: "강화된 도약의 물약", sellPrice: 1100 },
    "pa:potion_regeneration_3": { effectId: "regeneration", name: "강화된 재생의 물약", sellPrice: 1500 },
    "pa:potion_healing_3": { effectId: "healing", name: "강화된 치유의 물약", sellPrice: 1500 },
    "pa:potion_turtle_master_3": { effectId: "turtle_master", name: "강화된 거북 도사의 물약", sellPrice: 2000 },
});
const ENHANCED_POTION_BY_INPUT = new Map(ENHANCED_POTION_RECIPES.map(r => [r.id, r]));
const ENHANCED_POTION_EFFECT_ALIASES = Object.freeze({
    strength: "strong_strength",
    strong_speed: "strong_swiftness",
    strong_jump_boost: "strong_leaping",
});

function getUnlockedEnhancedPotions(player) {
    try {
        const raw = player.getDynamicProperty(ENHANCED_POTION_UNLOCKS_PROPERTY);
        if (typeof raw !== "string") return new Set();
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? new Set(parsed.filter(id => typeof id === "string")) : new Set();
    } catch {
        return new Set();
    }
}

function saveUnlockedEnhancedPotions(player, unlocked) {
    player.setDynamicProperty(ENHANCED_POTION_UNLOCKS_PROPERTY, JSON.stringify([...unlocked]));
}

function buyEnhancedPotionRecipe(player, recipe, unlocked) {
    if (unlocked.has(recipe.id)) {
        player.sendMessage(`§a[연금술사] §f${recipe.name} 레시피는 이미 해금되어 있습니다.`);
        return false;
    }
    const level = getAlchemistLevel(player);
    if (level < ENHANCED_POTION_REQUIRED_LEVEL) {
        player.sendMessage(`§c[연금술사] 강화 포션 레시피는 연금술사 레벨 ${ENHANCED_POTION_REQUIRED_LEVEL} 이상부터 구매할 수 있습니다.`);
        return false;
    }
    const identity = player.scoreboardIdentity;
    if (!identity) {
        player.sendMessage("§c[연금술사] 플레이어 점수 정보를 찾을 수 없습니다.");
        return false;
    }
    const moneyObjective = world.scoreboard.getObjective(MONEY_OBJECTIVE)
        ?? world.scoreboard.addObjective(MONEY_OBJECTIVE, "Gold");
    const currentMoney = moneyObjective.getScore(identity) ?? 0;
    if (currentMoney < recipe.price) {
        player.sendMessage(`§c[연금술사] 골드가 부족합니다. §7필요 골드: §e${recipe.price.toLocaleString()} G`);
        return false;
    }
    const nextUnlocked = new Set(unlocked);
    nextUnlocked.add(recipe.id);
    try {
        moneyObjective.setScore(identity, currentMoney - recipe.price);
        saveUnlockedEnhancedPotions(player, nextUnlocked);
        unlocked.add(recipe.id);
    } catch (error) {
        try { moneyObjective.setScore(identity, currentMoney); } catch {}
        console.warn(`[AlchemistRecipeShop] 레시피 구매 오류 (${recipe.name}): ${error}`);
        player.sendMessage("§c[연금술사] 레시피 구매 처리에 실패했습니다. 골드는 차감되지 않았습니다.");
        return false;
    }
    player.sendMessage(`§a[연금술사] §e${recipe.name} §f레시피를 해금했습니다!\n§7이제 양조대에서 응축된 메아리 핵으로 양조할 수 있습니다.`);
    return true;
}

async function openAlchemistRecipeShop(player) {
    const unlocked = getUnlockedEnhancedPotions(player);
    while (player.isValid) {
        const availableRecipes = ENHANCED_POTION_RECIPES.filter(recipe => !unlocked.has(recipe.id));
        if (availableRecipes.length === 0) {
            player.sendMessage("§a[연금술사] 모든 강화 포션 레시피를 해금했습니다.");
            return;
        }
        const level = getAlchemistLevel(player);
        const isLocked = level < ENHANCED_POTION_REQUIRED_LEVEL;
        const lockText = isLocked ? `${LOCKED_RECIPE_BUTTON_MARKER}§k§${ENHANCED_POTION_REQUIRED_LEVEL}§r` : "";
        const form = new ActionFormData().title("buy_shop");
        const buttonRecipes = [];
        for (const recipe of availableRecipes) {
            const label = `§f${recipe.name} 레시피\n§e${recipe.price.toLocaleString()} §6G${lockText}`;
            form.button(label, ALCHEMIST_RECIPE_BUTTON_ICON);
            buttonRecipes.push(recipe);
        }
        const padding = (SHOP_GRID_COLUMNS - (buttonRecipes.length % SHOP_GRID_COLUMNS)) % SHOP_GRID_COLUMNS;
        for (let index = 0; index < padding; index++) {
            form.button("");
            buttonRecipes.push(undefined);
        }
        const result = await form.show(player);
        if (result.canceled || result.selection === undefined) return;
        const recipe = buttonRecipes[result.selection];
        if (!recipe) continue;
        buyEnhancedPotionRecipe(player, recipe, unlocked);
    }
}

/*
 * 연금술사 포션 매입가 (G)
 * 농부의 일반 작물 10~25G, 광부의 광물 8~200G 단가를 기준으로 책정.
 * 포션 효과 ID가 같아도 연장/강화 및 투척/잔류 형태에 따라 추가 가격을 반영한다.
 */
export const ALCHEMIST_POTION_SELL_PRICE_TABLE = Object.freeze({
    base: Object.freeze({
        water: 5,
        mundane: 10,
        thick: 10,
        awkward: 15,
        fire_resistance: 100,
        harming: 80,
        healing: 100,
        infested: 65,
        invisibility: 110,
        leaping: 90,
        night_vision: 70,
        oozing: 75,
        poison: 80,
        regeneration: 120,
        slow_falling: 90,
        slowness: 70,
        strength: 110,
        swiftness: 75,
        turtle_master: 130,
        water_breathing: 90,
        weakness: 60,
        weaving: 80,
        wind_charged: 75,
        wither: 140,
        decay: 140,
        // API/older data aliases for the same potion families.
        speed: 75,
        jump_boost: 90,
    }),
    longBonus: 25,
    strongBonus: 30,
    splashBonus: 20,
    lingeringBonus: 45,
});

/** Returns the planned unit sale price for a potion ItemStack or getPotionInfo() result. */
export function getAlchemistPotionSellPrice(itemOrInfo) {
    const info = itemOrInfo?.effectId !== undefined
        ? itemOrInfo
        : getPotionInfo(itemOrInfo);
    if (!info) return undefined;
    if (info.isEnhanced && Number.isFinite(info.sellPrice)) return info.sellPrice;

    const { effectId, modifier, deliveryId } = getPotionSaleVariant(info);
    const prices = ALCHEMIST_POTION_SELL_PRICE_TABLE;
    const basePrice = prices.base[effectId];
    if (basePrice === undefined) return undefined;
    const variantBonus = modifier === "long" ? prices.longBonus
        : modifier === "strong" ? prices.strongBonus : 0;
    const deliveryBonus = deliveryId === "splash" ? prices.splashBonus
        : deliveryId === "lingering" ? prices.lingeringBonus : 0;
    return basePrice + variantBonus + deliveryBonus;
}

const POTION_SELL_NAMES = Object.freeze({
    water: "물병", mundane: "평범한", thick: "진한", awkward: "어색한",
    fire_resistance: "화염저항", harming: "즉시피해", healing: "치유", infested: "감염",
    invisibility: "투명", leaping: "도약", night_vision: "야간투시", oozing: "점액",
    poison: "독", regeneration: "재생", slow_falling: "느린낙하", slowness: "구속",
    strength: "힘", swiftness: "신속", turtle_master: "거북도사", water_breathing: "수중호흡",
    weakness: "나약함", weaving: "방적", wind_charged: "돌풍", wither: "시듦", decay: "시듦",
    speed: "신속", jump_boost: "도약",
});

// Vanilla item_texture.json uses these case-sensitive suffixes for potion colours.
const POTION_TEXTURE_EFFECTS = Object.freeze({
    fire_resistance: "fireResistance",
    harming: "harm",
    healing: "heal",
    infested: "infested",
    invisibility: "invisibility",
    leaping: "jump",
    night_vision: "nightVision",
    oozing: "oozing",
    poison: "poison",
    regeneration: "regeneration",
    slow_falling: "slowFall",
    slowness: "moveSlowdown",
    strength: "damageBoost",
    swiftness: "moveSpeed",
    turtle_master: "turtleMaster",
    water_breathing: "waterBreathing",
    weakness: "weakness",
    weaving: "weaving",
    wind_charged: "windCharged",
    wither: "wither",
    decay: "wither",
});

function getPotionShopIcon(effectId, deliveryId) {
    const effect = POTION_TEXTURE_EFFECTS[effectId.replace(/^(long_|strong_)/, "")];
    const bottle = deliveryId === "drinkable" ? "potion_bottle" : `potion_bottle_${deliveryId}`;
    if (effect) return `textures/items/${bottle}_${effect}`;
    return `textures/items/${deliveryId === "drinkable" ? "potion_bottle_drinkable" : bottle}`;
}

function getPotionSellName(item, info) {
    if (info?.isEnhanced && info.displayName) return info.displayName;
    let effectId = String(info.effectId ?? "")
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, "");
    let suffix = "";
    if (effectId.startsWith("long_")) {
        effectId = effectId.slice(5);
        suffix = " (연장)";
    } else if (effectId.startsWith("strong_")) {
        effectId = effectId.slice(7);
        suffix = " II";
    }

    const baseName = POTION_SELL_NAMES[effectId];
    if (!baseName) return item.nameTag || "물약";
    if (effectId === "water") {
        const deliveryId = String(info.deliveryId ?? "").toLowerCase();
        if (deliveryId.includes("splash")) return "투척용 물병";
        if (deliveryId.includes("lingering")) return "잔류형 물병";
        return baseName;
    }

    const deliveryId = String(info.deliveryId ?? "").toLowerCase();
    const prefix = deliveryId.includes("splash")
        ? "투척용 "
        : deliveryId.includes("lingering") ? "잔류형 " : "";
    return `${prefix}${baseName} 물약${suffix}`;
}

// 보유 여부와 관계없이 효과마다 버튼 하나를 표시한다.
const ALCHEMIST_SHOP_CATALOG = Object.keys(ALCHEMIST_POTION_SELL_PRICE_TABLE.base)
    .filter(effectId => !["speed", "jump_boost", "decay"].includes(effectId))
    .map(effectId => ({
        effectId,
        name: effectId === "water" ? "물병" : POTION_SELL_NAMES[effectId] + " 물약",
        price: ALCHEMIST_POTION_SELL_PRICE_TABLE.base[effectId],
        icon: getPotionShopIcon(effectId, "drinkable"),
    }));

function getPotionSaleVariant(info) {
    if (info?.isEnhanced) {
        return {
            effectId: info.effectId,
            modifier: "enhanced",
            deliveryId: "drinkable",
            label: "강화",
            order: 10,
            signature: [info.effectId, "enhanced", "drinkable"].join("|"),
        };
    }
    let effectId = String(info.effectId ?? "").trim().toLowerCase().replace(/^minecraft:/, "");
    const modifier = effectId.startsWith("strong_") ? "strong" : effectId.startsWith("long_") ? "long" : "base";
    effectId = effectId.replace(/^(long_|strong_)/, "");
    effectId = ({ speed: "swiftness", jump_boost: "leaping", decay: "wither" })[effectId] ?? effectId;
    const delivery = String(info.deliveryId || info.typeId || "").toLowerCase();
    const deliveryId = delivery.includes("lingering") ? "lingering" : delivery.includes("splash") ? "splash" : "drinkable";
    const labels = [];
    if (modifier === "strong") labels.push("강화");
    if (modifier === "long") labels.push("연장");
    if (deliveryId === "splash") labels.push("투척");
    if (deliveryId === "lingering") labels.push("잔류");
    return {
        effectId, modifier, deliveryId,
        label: labels.join(" + ") || "기본",
        order: ["drinkable", "splash", "lingering"].indexOf(deliveryId) * 3 + ["base", "strong", "long"].indexOf(modifier),
        signature: [effectId, modifier, deliveryId].join("|"),
    };
}

function potionSaleSignature(item) {
    const info = getPotionInfo(item);
    return info ? getPotionSaleVariant(info).signature : null;
}

function getAlchemistInventory(player) {
    return player.getComponent("minecraft:inventory")?.container;
}

function collectSellablePotions(player) {
    const inventory = getAlchemistInventory(player);
    if (!inventory) return [];
    const entries = new Map();
    for (let slot = 0; slot < inventory.size; slot++) {
        const item = inventory.getItem(slot);
        if (!item) continue;
        const info = getPotionInfo(item);
        if (!info) continue;
        const price = getAlchemistPotionSellPrice(info);
        const signature = potionSaleSignature(item);
        if (price === undefined || !signature) continue;
        const existing = entries.get(signature);
        if (existing) existing.amount += item.amount;
        else entries.set(signature, {
            ...getPotionSaleVariant(info),
            signature,
            name: getPotionSellName(item, info),
            price,
            amount: item.amount,
        });
    }
    return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

function countMatchingPotions(inventory, signature) {
    if (!inventory) return 0;
    let amount = 0;
    for (let slot = 0; slot < inventory.size; slot++) {
        const item = inventory.getItem(slot);
        if (item && potionSaleSignature(item) === signature) amount += item.amount;
    }
    return amount;
}

function sellAlchemistPotions(player, selections) {
    const inventory = getAlchemistInventory(player);
    if (!inventory || selections.length === 0) {
        player.sendMessage("§c[연금술사 상점] 판매할 수량을 선택해주세요.");
        return;
    }
    let gold = 0;
    let totalAmount = 0;
    for (const { entry, amount } of selections) {
        if (!Number.isSafeInteger(amount) || amount <= 0 || countMatchingPotions(inventory, entry.signature) < amount) {
            player.sendMessage("§c[연금술사 상점] 보유 수량이 변경되었습니다. 다시 선택해주세요.");
            return;
        }
        gold += amount * entry.price;
        totalAmount += amount;
    }
    const objective = world.scoreboard.getObjective(MONEY_OBJECTIVE)
        ?? world.scoreboard.addObjective(MONEY_OBJECTIVE, "Gold");
    const identity = player.scoreboardIdentity;
    if (!identity) throw new Error("플레이어 스코어보드 정보를 찾을 수 없습니다.");
    const currentMoney = objective.getScore(identity) ?? 0;
    if (!Number.isSafeInteger(gold) || currentMoney + gold > MAX_SCORE) {
        player.sendMessage("§c[연금술사 상점] 보유 골드 한도를 초과하여 판매할 수 없습니다.");
        return;
    }
    const changedSlots = [];
    try {
        for (const { entry, amount } of selections) {
            let remaining = amount;
            for (let slot = 0; slot < inventory.size && remaining > 0; slot++) {
                const item = inventory.getItem(slot);
                if (!item || potionSaleSignature(item) !== entry.signature) continue;
                const removed = Math.min(item.amount, remaining);
                changedSlots.push({ slot, item: item.clone() });
                if (removed === item.amount) inventory.setItem(slot, undefined);
                else {
                    item.amount -= removed;
                    inventory.setItem(slot, item);
                }
                remaining -= removed;
            }
            if (remaining !== 0) throw new Error("판매 도중 포션 수량이 변경되었습니다.");
        }
        objective.setScore(identity, currentMoney + gold);
    } catch (error) {
        for (const saved of changedSlots.reverse()) inventory.setItem(saved.slot, saved.item);
        throw error;
    }
    try { addQuestProgress(player, "money", gold); }
    catch (error) { console.warn("[AlchemistShop] 퀘스트 진행 오류: " + error); }
    player.sendMessage("§6[연금술사 상점] §f포션 " + totalAmount + "개 판매 §6+" + gold.toLocaleString() + " G");
}

async function openAlchemistSellForm(player, family) {
    const entries = collectSellablePotions(player)
        .filter(entry => entry.effectId === family.effectId)
        .sort((a, b) => a.order - b.order);
    const prices = ALCHEMIST_POTION_SELL_PRICE_TABLE;
    const form = new ModalFormData()
        .title("§5" + family.name + " 판매")
        .label("§6기본 가격: §e" + family.price + " G\n§7강화 +" + prices.strongBonus + " G · 연장 +" + prices.longBonus
            + " G\n투척 +" + prices.splashBonus + " G · 잔류 +" + prices.lingeringBonus + " G\n§7조합의 추가 금액은 합산됩니다.");
    if (entries.length === 0) {
        form.label("§7보유한 포션이 없습니다.").submitButton("돌아가기");
        await form.show(player);
        return;
    }
    for (const entry of entries) {
        form.slider(entry.label + " : " + entry.amount + "개 §e(개당 " + entry.price + " G)", 0, entry.amount, {
            defaultValue: 0,
            valueStep: 1,
        });
    }
    const result = await form.submitButton("선택 수량 판매").show(player);
    if (result.canceled || !result.formValues) return;
    // Labels may occupy response slots; the final controls are all sliders.
    const values = result.formValues.slice(-entries.length);
    const selections = entries.map((entry, index) => ({ entry, amount: Number(values[index]) }))
        .filter(selection => selection.amount !== 0);
    sellAlchemistPotions(player, selections);
}

async function openAlchemistShop(player) {
    while (true) {
        const form = new ActionFormData().title("shop");
        for (const item of ALCHEMIST_SHOP_CATALOG) {
            form.button("§f" + item.name, item.icon);
        }
        const padding = (SHOP_GRID_COLUMNS - ALCHEMIST_SHOP_CATALOG.length % SHOP_GRID_COLUMNS) % SHOP_GRID_COLUMNS;
        for (let index = 0; index < padding; index++) form.button("");
        const result = await form.show(player);
        if (result.canceled || result.selection === undefined) return;
        const item = ALCHEMIST_SHOP_CATALOG[result.selection];
        if (item) await openAlchemistSellForm(player, item);
    }
}

function getAlchemistScore(player, name) {
    const identity = player.scoreboardIdentity;
    return identity ? (world.scoreboard.getObjective(name)?.getScore(identity) ?? 0) : 0;
}

function promoteAlchemist(player) {
    const identity = player.scoreboardIdentity;
    if (!identity) return;
    const level = getAlchemistLevel(player);
    if (!Number.isInteger(level) || level < 1 || level >= MAX_ALCHEMIST_LEVEL) return;
    const requiredExp = ALCHEMIST_LEVEL_REQUIREMENTS[level];
    const requiredTickets = ALCHEMIST_LEVEL_UP_TICKETS[level];
    const exp = Math.max(0, getAlchemistScore(player, EXP_OBJECTIVE));
    const tickets = Math.max(0, getAlchemistScore(player, JOB_LEVEL_TICKET_OBJECTIVE));
    if (exp < requiredExp) {
        player.sendMessage(`§c승급 실패: 경험치가 부족합니다. §f(${exp}/${requiredExp})`);
        return;
    }
    if (tickets < requiredTickets) {
        player.sendMessage(`§c승급 실패: 직업 레벨 업 티켓이 부족합니다. §f(${tickets}/${requiredTickets})`);
        return;
    }
    const levelObjective = world.scoreboard.getObjective(SCOREBOARD_OBJECTIVE)
        ?? world.scoreboard.addObjective(SCOREBOARD_OBJECTIVE, SCOREBOARD_OBJECTIVE);
    const expObjective = world.scoreboard.getObjective(EXP_OBJECTIVE)
        ?? world.scoreboard.addObjective(EXP_OBJECTIVE, EXP_OBJECTIVE);
    const ticketObjective = world.scoreboard.getObjective(JOB_LEVEL_TICKET_OBJECTIVE)
        ?? world.scoreboard.addObjective(JOB_LEVEL_TICKET_OBJECTIVE, JOB_LEVEL_TICKET_OBJECTIVE);
    // 대화가 열린 이후의 최신 점수로 한 단계만 승급하고, 초과 경험치는 이월한다.
    try {
        ticketObjective.setScore(identity, tickets - requiredTickets);
        expObjective.setScore(identity, exp - requiredExp);
        levelObjective.setScore(identity, level + 1);
    } catch (error) {
        for (const [objective, value] of [[ticketObjective, tickets], [expObjective, exp], [levelObjective, level]]) {
            try { objective.setScore(identity, value); }
            catch (restoreError) { console.warn(`[AlchemistShop] 승급 복원 오류: ${restoreError}`); }
        }
        console.warn(`[AlchemistShop] 승급 처리 오류: ${error}`);
        player.sendMessage("§c승급 처리에 실패했습니다. 다시 시도해주세요.");
        return;
    }
    player.sendMessage(`§a승급 성공! 연금술사 레벨이 ${level + 1}(으)로 올랐습니다.`);
}

async function showAlchemistPromotion(player) {
    const level = getAlchemistLevel(player);
    if (level >= MAX_ALCHEMIST_LEVEL) {
        await showJobNpcDialog(player, "alchemist", {
            text: "연금술의 모든 가르침을 익히셨군요 ! 이제 훌륭한 연금술사로 성장하셨어요.",
            name: "§e라스티야", choices: ["§f떠나기"],
        });
        return;
    }
    if (!Number.isInteger(level) || level < 1) return;
    const requiredTickets = ALCHEMIST_LEVEL_UP_TICKETS[level];
    const result = await showJobNpcDialog(player, "alchemist", {
        text: `연금술에 익숙해졌다면 §e${requiredTickets}§f개의 직업 레벨 업 티켓을 제출해 주세요.\n§7보유 티켓: ${Math.max(0, getAlchemistScore(player, JOB_LEVEL_TICKET_OBJECTIVE))}개 · 경험치: ${Math.max(0, getAlchemistScore(player, EXP_OBJECTIVE))}/${ALCHEMIST_LEVEL_REQUIREMENTS[level]}`,
        name: "§e라스티야", preserveFormatting: true,
        choices: ["§f제출하기", "§f직업 레벨 업 티켓은 어디서 얻나요?", "§f다음에 올게요."],
    });
    if (result.canceled) return;
    if (result.selection === 3) promoteAlchemist(player);
    else if (result.selection === 4) {
        await showJobNpcDialog(player, "alchemist", {
            text: "협회의 일일 퀘스트를 달성하면 직업 레벨 업 티켓을 받을 수 있어요.",
            name: "§e라스티야", choices: ["§f다음에 올게요."],
        });
    }
}

async function showAlchemistNpcDialogForm(player) {
    if (activeShops.has(player.id)) return;
    activeShops.add(player.id);
    try {
        const result = await showJobNpcDialog(player, "alchemist", {
            text: "정성껏 빚은 물약을 가져왔나요? 효과와 형태에 따라 값을 쳐드릴게요.",
            name: "§e라스티야",
            choices: [
                "§e새로운 직업 기술§f을 배우고 싶어요.",
                "§f물건을 §e구매§r 하고 싶어요.",
                "§f물건을 §e판매§r 하고 싶어요.",
                "§f안녕히 계세요.",
            ],
        });
        if (!result.canceled && result.selection === 3) await showAlchemistPromotion(player);
        else if (!result.canceled && result.selection === 4) await openAlchemistRecipeShop(player);
        else if (!result.canceled && result.selection === 5) await openAlchemistShop(player);
    } catch (error) {
        console.warn(`[AlchemistShop] 상점 처리 오류: ${error}`);
        try { player.sendMessage("§c[연금술사 상점] 상점을 여는 중 오류가 발생했습니다."); }
        catch { /* The player may have left. */ }
    } finally {
        activeShops.delete(player.id);
    }
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, target } = event;
    if (player.getGameMode() !== GameMode.Survival || !target.hasTag(ALCHEMIST_NPC_TAG)) return;
    event.cancel = true;
    system.run(() => showAlchemistNpcDialogForm(player));
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    if (player.getGameMode() === GameMode.Survival || !target.hasTag(ALCHEMIST_NPC_TAG)) return;
    system.run(() => showAlchemistNpcDialogForm(player));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => activeShops.delete(playerId));

const RETURN_REQUIRED_LEVEL = 2;
const RETURN_CHANCE = 0.3;

const CHECK_INTERVAL_TICKS = 4;

// GUI 접근 잠금
const ACCESS_LOCK_TIMEOUT_TICKS = 20 * 30;

// 실제 양조 소유권 잠금
const OWNER_TIMEOUT_TICKS = 20 * 30;

// 정화
const PURIFICATION_REQUIRED_LEVEL = 3;
const PURIFICATION_CHANCE = 0.6;

/* =========================================================
 * Brewing Stand 상태
 * ========================================================= */

const brewingStands = new Map();

let tickCounter = 0;


/* =========================================================
 * 기본 유틸
 * ========================================================= */

function getKey(block) {
    if (!block?.dimension) return null;

    return `${block.dimension.id}:${block.location.x},${block.location.y},${block.location.z}`;
}

function getBlockFromKey(key) {
    if (!key) return null;

    const separator = key.lastIndexOf(":");
    if (separator === -1) return null;

    const dimensionId = key.substring(0, separator);
    const location = key.substring(separator + 1);

    const parts = location.split(",");

    if (parts.length !== 3) return null;

    const x = Number(parts[0]);
    const y = Number(parts[1]);
    const z = Number(parts[2]);

    if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z)
    ) {
        return null;
    }

    try {
        const dimension = world.getDimension(dimensionId);

        return dimension.getBlock({
            x,
            y,
            z,
        });
    } catch {
        return null;
    }
}

function isBrewingStand(block) {
    return block?.typeId === "minecraft:brewing_stand";
}


/* =========================================================
 * 플레이어
 * ========================================================= */

function getPlayerById(id) {
    if (!id) return undefined;

    try {
        return world.getPlayers().find(
            player => player.id === id
        );
    } catch {
        return undefined;
    }
}


/* =========================================================
 * Scoreboard
 * ========================================================= */

function getAlchemistLevel(player) {
    try {
        const objective = world.scoreboard.getObjective(
            SCOREBOARD_OBJECTIVE
        );

        if (!objective) return 0;

        const identity = player.scoreboardIdentity;

        if (!identity) return 0;

        return objective.getScore(identity) ?? 0;
    } catch {
        return 0;
    }
}

function addAlchemistExp(player, amount, stationKey) {
    if (!player?.isValid || amount <= 0) return;

    try {
        const level = getAlchemistLevel(player);
        if (level <= 0 || level >= MAX_ALCHEMIST_LEVEL) return;

        const objective = world.scoreboard.getObjective(EXP_OBJECTIVE)
            ?? world.scoreboard.addObjective(EXP_OBJECTIVE, EXP_OBJECTIVE);

        const participant = player.scoreboardIdentity ?? player;
        const currentExp = Math.max(0, objective.getScore(participant) ?? 0);
        const requiredExp = ALCHEMIST_LEVEL_REQUIREMENTS[level];
        const cap = Number.isFinite(requiredExp) ? Math.min(MAX_SCORE, requiredExp * 2) : currentExp;
        const nextExp = Math.min(cap, currentExp + amount);
        const awarded = Math.max(0, nextExp - currentExp);
        if (awarded <= 0) return;

        objective.setScore(participant, nextExp);

        const block = getBlockFromKey(stationKey);
        if (block) {
            showAlchemistExperienceIndicator(
                stationKey,
                block.dimension,
                block.location,
                awarded
            );
        }

        player.onScreenDisplay.setActionBar(
            `§a연금술 경험치 +${awarded}`
        );
    } catch (error) {
        console.warn(
            `[Alchemist] Failed to add EXP: ${error}`
        );
    }
}


/* =========================================================
 * Potion 정보
 *
 * 최신 API:
 * ItemStack
 *   └─ minecraft:potion
 *        ├─ potionEffectType
 *        │    └─ id
 *        │    └─ durationTicks
 *        └─ potionDeliveryType
 *             └─ id
 * ========================================================= */

function getPotionInfo(item) {
    if (!item) return null;

    const enhanced = ENHANCED_POTION_ITEMS[item.typeId];
    if (enhanced) {
        return {
            effectId: enhanced.effectId,
            durationTicks: null,
            deliveryId: "drinkable",
            localizationKey: "",
            typeId: item.typeId,
            isEnhanced: true,
            sellPrice: enhanced.sellPrice,
            displayName: enhanced.name,
        };
    }

    try {
        const potionComponent =
            item.getComponent("minecraft:potion");

        if (!potionComponent) {
            return null;
        }

        const effectType =
            potionComponent.potionEffectType;

        const deliveryType =
            potionComponent.potionDeliveryType;

        let localizationKey = "";

        try {
            localizationKey =
                item.localizationKey ?? "";
        } catch {
            localizationKey = "";
        }

        return {
            effectId: effectType?.id ?? "",
            durationTicks:
                effectType?.durationTicks ?? null,

            deliveryId:
                deliveryType?.id ?? "",

            localizationKey,

            typeId: item.typeId,
        };
    } catch {
        return null;
    }
}


/* =========================================================
 * Potion 판별
 * ========================================================= */

function isPotion(item) {
    return getPotionInfo(item) !== null;
}


/* =========================================================
 * 중간 단계 Potion 판별
 *
 * 물
 * 어색한
 * 평범한
 * 진한
 *
 * localizationKey는 fallback으로만 사용.
 * ========================================================= */

function isIntermediatePotion(itemOrInfo) {
    const info =
        itemOrInfo?.effectId !== undefined
            ? itemOrInfo
            : getPotionInfo(itemOrInfo);

    if (!info) return false;

    const effectId =
        String(info.effectId ?? "")
            .toLowerCase()
            .replace(/^minecraft:/, "");

    if (
        effectId === "water" ||
        effectId === "awkward" ||
        effectId === "mundane" ||
        effectId === "thick" ||
        effectId === "empty" ||
        effectId === "none"
    ) {
        return true;
    }

    /*
     * API에서 effectId가 예상과 다르게 들어오는 경우를
     * 대비한 fallback.
     */
    const key =
        String(info.localizationKey ?? "")
            .toLowerCase();

    if (
        key.includes("potion.water") ||
        key.includes("potion.awkward") ||
        key.includes("potion.mundane") ||
        key.includes("potion.thick") ||
        key.includes("potion.empty")
    ) {
        return true;
    }

    return false;
}

function isFinishedPotion(itemOrInfo) {
    const info =
        itemOrInfo?.effectId !== undefined
            ? itemOrInfo
            : getPotionInfo(itemOrInfo);

    if (!info) return false;

    return !isIntermediatePotion(info);
}


/* =========================================================
 * Potion Signature
 *
 * 같은 효과라도:
 * - 일반
 * - 강화
 * - 지속시간 증가
 * - 투척
 * - 잔류
 *
 * 등을 구분할 수 있도록 구성.
 * ========================================================= */

function getPotionSignature(item) {
    const info = getPotionInfo(item);

    if (!info) return null;

    return [
        info.effectId,
        info.deliveryId,
        info.durationTicks,
        info.localizationKey,
    ].join("|");
}


/* =========================================================
 * Potion EXP 계산
 *
 * 중간 → 중간       +1
 * 중간 → 완성       +3
 * 완성 → 완성       +2
 * 그 외             +0
 * ========================================================= */

function getPotionExp(before, after) {
    if (!before || !after) {
        return 0;
    }

    const beforeInfo = getPotionInfo(before);
    const afterInfo = getPotionInfo(after);

    if (!beforeInfo || !afterInfo) {
        return 0;
    }

    const beforeSignature =
        getPotionSignature(before);

    const afterSignature =
        getPotionSignature(after);

    // 완전히 같은 Potion이면 변화 없음
    if (
        beforeSignature &&
        afterSignature &&
        beforeSignature === afterSignature
    ) {
        return 0;
    }

    const beforeIntermediate =
        isIntermediatePotion(beforeInfo);

    const afterIntermediate =
        isIntermediatePotion(afterInfo);

    /*
     * 중간 → 중간
     *
     * 예:
     * 물 → 평범
     * 평범 → 어색
     * 어색 → 진한
     */
    if (
        beforeIntermediate &&
        afterIntermediate
    ) {
        return EXP_INTERMEDIATE;
    }

    /*
     * 중간 → 완성
     *
     * 예:
     * 어색 → 힘
     * 어색 → 신속
     * 어색 → 재생
     */
    if (
        beforeIntermediate &&
        !afterIntermediate
    ) {
        return EXP_COMPLETION;
    }

    /*
     * 완성 → 완성
     *
     * 예:
     * 힘 → 힘 II
     * 신속 → 신속(연장)
     * 일반 → 투척
     *
     * 실제 게임의 양조 결과 변화에 따라
     * 변형 EXP를 지급.
     */
    if (
        !beforeIntermediate &&
        !afterIntermediate
    ) {
        return EXP_MODIFICATION;
    }

    return 0;
}


/* =========================================================
 * Brewing Stand 슬롯 Snapshot
 *
 * 0 = ingredient
 * 1~3 = potion result
 * ========================================================= */

function snapshotSlots(block) {
    try {
        const inventory =
            block
                .getComponent("minecraft:inventory")
                ?.container;

        if (!inventory) return null;

        const ingredient =
            inventory.getItem(0)?.clone();

        const results = [
            inventory.getItem(1)?.clone(),
            inventory.getItem(2)?.clone(),
            inventory.getItem(3)?.clone(),
        ];

        return {
            ingredient,
            results,
        };
    } catch {
        return null;
    }
}


/* =========================================================
 * Result가 전부 비었는지
 * ========================================================= */

function areAllResultsEmpty(snapshot) {
    if (!snapshot) return true;

    return snapshot.results.every(
        item => !item
    );
}


/* =========================================================
 * Ingredient 소비 감지
 * ========================================================= */

function getIngredientConsumption(
    before,
    after
) {
    if (!before?.ingredient) {
        return null;
    }

    const previous = before.ingredient;
    const current = after?.ingredient;

    // 양조는 항상 재료 1개만 소모한다. (수동으로 통째로 빼거나 교체한 경우 제외)
    if (!current) {
        if (previous.amount !== 1) return null;
        const consumed = previous.clone();
        consumed.amount = 1;
        return consumed;
    }

    if (
        current.typeId === previous.typeId &&
        previous.amount - current.amount === 1
    ) {
        const consumed = previous.clone();
        consumed.amount = 1;
        return consumed;
    }

    return null;
}


/* =========================================================
 * Potion 변환 EXP 감지
 * ========================================================= */

function detectPotionTransformExp(
    before,
    after
) {
    if (!before || !after) {
        return 0;
    }

    let totalExp = 0;

    for (let i = 0; i < 3; i++) {
        const previous =
            before.results[i];

        const current =
            after.results[i];

        if (!previous || !current) {
            continue;
        }

        const exp =
            getPotionExp(
                previous,
                current
            );

        totalExp += exp;
    }

    return totalExp;
}


/* =========================================================
 * 양조 시작 Owner 지정
 * ========================================================= */

function tryAssignOwner(
    record,
    currentSnapshot
) {
    if (!record) return;

    if (record.ownerId) {
        return;
    }

    if (!currentSnapshot) {
        return;
    }

    const hasIngredient =
        !!currentSnapshot.ingredient;

    const hasResult =
        currentSnapshot.results.some(
            item => !!item
        );

    if (!hasIngredient || !hasResult) {
        return;
    }

    const hadIngredient =
        !!record.prevSlots?.ingredient;

    const hadResult =
        record.prevSlots?.results?.some(
            item => !!item
        );

    /*
     * 기존 상태부터 이미 ingredient + result가
     * 존재했던 경우에는 새 양조 시작으로 보지 않음.
     */
    if (hadIngredient && hadResult) {
        return;
    }

    const ownerCandidate =
        record.accessLockId ||
        record.lastOpenerId;

    if (!ownerCandidate) {
        return;
    }

    record.ownerId =
        ownerCandidate;

    record.ownerStartTick =
        tickCounter;

    record.lastIngredientChangeTick =
        tickCounter;
}


/* =========================================================
 * 양조 감지 처리
 * ========================================================= */

function handleBrewDetected(
    record,
    ingredient,
    exp
) {
    if (!record) return;

    const owner =
        getPlayerById(record.ownerId);

    if (!owner) return;

    if (exp > 0) {
        addAlchemistExp(
            owner,
            exp,
            record.key
        );
    }

    /*
     * 레벨 2 이상:
     * 사용된 양조 재료 30% 확률 반환
     */
    const level =
        getAlchemistLevel(owner);

    if (
        ingredient &&
        level >= RETURN_REQUIRED_LEVEL &&
        Math.random() < RETURN_CHANCE
    ) {
        try {
            const returned = ingredient.clone();
            returned.amount = 1;
            owner
                .dimension
                .spawnItem(
                    returned,
                    {
                        x: owner.location.x,
                        y: owner.location.y + 1,
                        z: owner.location.z,
                    }
                );
        } catch {
            // spawn 실패는 무시
        }
    }
}


/* =========================================================
 * Pending 양조 처리
 * ========================================================= */

function processPendingBrewing(record) {
    if (!record) return;

    while (
        record.pendingIngredientConsumptions.length > 0 &&
        record.pendingTransforms.length > 0
    ) {
        const ingredientEntry =
            record.pendingIngredientConsumptions.shift();

        const transform =
            record.pendingTransforms.shift();

        handleBrewDetected(
            record,
            ingredientEntry?.item ?? ingredientEntry,
            transform.exp
        );
    }
}


/* =========================================================
 * Brewing Stand 열기 잠금
 * ========================================================= */

world.beforeEvents.playerInteractWithBlock.subscribe(
    event => {
        const player = event.player;
        const block = event.block;

        if (!isBrewingStand(block)) {
            return;
        }

        /*
        * 연금술사 직업 미해금 (레벨 0) 시 사용 차단
        */
        if (getAlchemistLevel(player) <= 0) {
            event.cancel = true;

            player.sendMessage(
                "§c물약을 양조하려면 연금술사 직업을 해금해야 합니다."
            );

            return;
        }

        const key =
            getKey(block);

        if (!key) return;

        let record =
            brewingStands.get(key);

        if (!record) {
            record = {
                key,
                accessLockId: null,
                ownerId: null,
                lastOpenerId: null,

                prevSlots:
                    snapshotSlots(block),

                lastIngredientChangeTick:
                    tickCounter,

                accessLockStartTick:
                    tickCounter,

                ownerStartTick:
                    null,

                pendingTransforms: [],

                pendingIngredientConsumptions: [],
            };

            brewingStands.set(
                key,
                record
            );
        }

        /*
         * 이미 다른 사람이 양조 중
         */
        if (
            record.ownerId &&
            record.ownerId !== player.id
        ) {
            event.cancel = true;

            player.sendMessage(
                "§c이 양조기는 다른 플레이어가 양조 중입니다. \n§7( 해당 플레이어가 완성된 포션을 회수 시 상호작용이 가능합니다. )"
            );

            return;
        }

        /*
         * 아직 양조 시작 전인데
         * 다른 사람이 GUI를 열고 있는 경우
         */
        if (
            record.accessLockId &&
            record.accessLockId !== player.id
        ) {
            event.cancel = true;

            player.sendMessage(
                "§c이 양조기는 다른 플레이어가 사용 중입니다. \n§7( 잠시 후 다시 시도하세요. )"
            );

            return;
        }

        /*
         * 현재 플레이어를 GUI 접근자로 등록
         */
        record.accessLockId =
            player.id;

        record.lastOpenerId =
            player.id;

        record.accessLockStartTick =
            tickCounter;
    }
);


/* =========================================================
 * Brewing Stand 닫힘
 * ========================================================= */

world.afterEvents.blockContainerClosed.subscribe(
    event => {
        const block =
            event.block;

        const player =
            event.closeSource?.entity;

        if (
            !player ||
            player.typeId !== "minecraft:player"
        ) {
            return;
        }

        if (!isBrewingStand(block)) {
            return;
        }

        const key =
            getKey(block);

        if (!key) return;

        const record =
            brewingStands.get(key);

        if (!record) return;

        /*
         * 실제 양조 중이면 GUI를 닫아도
         * owner 잠금을 유지.
         */
        if (
            record.ownerId &&
            record.ownerId === player.id
        ) {
            return;
        }

        /*
         * 양조 중이 아니라면
         * 접근 잠금 해제
         */
        if (
            record.accessLockId ===
            player.id
        ) {
            record.accessLockId =
                null;
        }

        /*
         * 완전히 빈 상태면 기록 제거
         */
        const snapshot =
            snapshotSlots(block);

        if (
            snapshot &&
            !snapshot.ingredient &&
            areAllResultsEmpty(snapshot) &&
            !record.ownerId
        ) {
            brewingStands.delete(key);
        }
    }
);


/* =========================================================
 * 강화 포션 양조 자격 검사 (Lv.4 + 개별 레시피 해금, 호퍼 포함)
 * ========================================================= */

const HOPPER_ADJACENT_OFFSETS = [
    { x: 0, y: -1, z: 0 },
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
];

function ensureBrewingStandTracked(block, openerId = null) {
    const key = getKey(block);
    if (!key) return null;
    let record = brewingStands.get(key);
    if (!record) {
        record = {
            key,
            accessLockId: null,
            ownerId: null,
            lastOpenerId: openerId,
            prevSlots: snapshotSlots(block),
            lastIngredientChangeTick: tickCounter,
            accessLockStartTick: tickCounter,
            ownerStartTick: null,
            pendingTransforms: [],
            pendingIngredientConsumptions: [],
        };
        brewingStands.set(key, record);
        registerPersistedStandKey(key);
    } else if (openerId && !record.lastOpenerId) {
        record.lastOpenerId = openerId;
    }
    return record;
}

const PERSISTED_STANDS_PROPERTY = "alchemist:trackedStands";
const MAX_PERSISTED_STANDS = 400;
const persistedStandKeys = new Set();

function loadPersistedStandKeys() {
    try {
        const raw = world.getDynamicProperty(PERSISTED_STANDS_PROPERTY);
        if (typeof raw !== "string") return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            for (const k of parsed) {
                if (typeof k === "string") persistedStandKeys.add(k);
            }
        }
    } catch {}
}

function savePersistedStandKeys() {
    try {
        const arr = [...persistedStandKeys].slice(-MAX_PERSISTED_STANDS);
        world.setDynamicProperty(PERSISTED_STANDS_PROPERTY, JSON.stringify(arr));
    } catch {}
}

function registerPersistedStandKey(key) {
    if (persistedStandKeys.has(key)) return;
    persistedStandKeys.add(key);
    savePersistedStandKeys();
}

function unregisterPersistedStandKey(key) {
    if (!persistedStandKeys.delete(key)) return;
    savePersistedStandKeys();
}

system.run(() => loadPersistedStandKeys());

function hasAdjacentHopper(block) {
    try {
        const dim = block.dimension;
        const { x, y, z } = block.location;
        for (const [dx, dy, dz] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
            const neighbor = dim.getBlock({ x: x + dx, y: y + dy, z: z + dz });
            if (neighbor?.typeId === "minecraft:hopper") return true;
        }
    } catch {}
    return false;
}

world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
    if (isBrewingStand(block)) {
        ensureBrewingStandTracked(block, player?.id ?? null);
        return;
    }
    if (block?.typeId === "minecraft:hopper") {
        const dim = block.dimension;
        const { x, y, z } = block.location;
        for (const off of HOPPER_ADJACENT_OFFSETS) {
            try {
                const target = dim.getBlock({ x: x + off.x, y: y + off.y, z: z + off.z });
                if (isBrewingStand(target)) ensureBrewingStandTracked(target, player?.id ?? null);
            } catch {}
        }
    }
});

world.afterEvents.playerInteractWithBlock.subscribe(({ block, player }) => {
    if (block?.typeId !== "minecraft:hopper") return;
    const dim = block.dimension;
    const { x, y, z } = block.location;
    for (const off of HOPPER_ADJACENT_OFFSETS) {
        try {
            const target = dim.getBlock({ x: x + off.x, y: y + off.y, z: z + off.z });
            if (isBrewingStand(target)) {
                const rec = ensureBrewingStandTracked(target, player?.id ?? null);
                if (rec && player?.id && !rec.ownerId && !rec.accessLockId) {
                    rec.lastOpenerId = player.id;
                }
            }
        } catch {}
    }
});

function normalizeEnhancedPotionInputId(item) {
    const info = getPotionInfo(item);
    if (!info?.effectId) return null;
    const raw = String(info.effectId).toLowerCase().replace(/^minecraft:/, "");
    const mapped = ENHANCED_POTION_EFFECT_ALIASES[raw] ?? raw;
    return ENHANCED_POTION_BY_INPUT.has(mapped) ? mapped : null;
}

function ejectEchoCoreAndNotify(block, record, player, reasonMessage) {
    const container = block.getComponent("minecraft:inventory")?.container;
    if (!container) return;
    const ingredient = container.getItem(0);
    if (!ingredient || ingredient.typeId !== ENHANCED_POTION_REAGENT_ID) return;

    const removed = ingredient.clone();
    container.setItem(0, undefined);

    let leftover = removed;
    if (player?.isValid) {
        const inv = player.getComponent("minecraft:inventory")?.container;
        if (inv) {
            try { leftover = inv.addItem(removed); } catch { leftover = removed; }
        }
    }
    if (leftover) {
        try {
            block.dimension.spawnItem(leftover, {
                x: block.location.x + 0.5,
                y: block.location.y + 1.0,
                z: block.location.z + 0.5,
            });
        } catch {}
    }

    if (player?.isValid && reasonMessage) {
        const isHopperFeed = record.accessLockId !== player.id;
        const recentlyNotified = isHopperFeed
            && tickCounter - (record.lastHopperRejectTick ?? -999) <= 40;
        if (isHopperFeed) record.lastHopperRejectTick = tickCounter;
        if (recentlyNotified) {
            playNegativeNoticeSound(player);
        } else {
            player.sendMessage(reasonMessage);
        }
    }
    if (!record.ownerId) record.pendingIngredientConsumptions = [];
}

function enforceEnhancedPotionBrewingGate(block, record, current) {
    if (current.ingredient?.typeId !== ENHANCED_POTION_REAGENT_ID) return false;

    const actorId = record.accessLockId || record.ownerId || record.lastOpenerId;
    const player = actorId ? world.getAllPlayers().find(p => p.id === actorId && p.isValid) : undefined;

    if (!player) {
        ejectEchoCoreAndNotify(block, record, undefined, "");
        return true;
    }

    const level = getAlchemistLevel(player);
    if (level < ENHANCED_POTION_REQUIRED_LEVEL) {
        ejectEchoCoreAndNotify(
            block,
            record,
            player,
            `§c[연금술사] 응축된 메아리 핵은 연금술사 레벨 ${ENHANCED_POTION_REQUIRED_LEVEL} 이상부터 양조에 사용할 수 있습니다.`
        );
        return true;
    }

    const unlocked = getUnlockedEnhancedPotions(player);
    if (unlocked.size === 0) {
        ejectEchoCoreAndNotify(
            block,
            record,
            player,
            "§c[연금술사] 해금한 강화 포션 레시피가 없습니다. 연금술사 NPC(라스티야)에게서 레시피를 구매해 주세요."
        );
        return true;
    }

    const missingRecipes = [];
    for (const bottle of current.results) {
        if (!bottle) continue;
        const inputId = normalizeEnhancedPotionInputId(bottle);
        if (inputId && !unlocked.has(inputId)) {
            const recipe = ENHANCED_POTION_BY_INPUT.get(inputId);
            if (recipe) missingRecipes.push(recipe.name);
        }
    }

    if (missingRecipes.length > 0) {
        const uniqueNames = [...new Set(missingRecipes)].join(", ");
        ejectEchoCoreAndNotify(
            block,
            record,
            player,
            `§c[연금술사] §e${uniqueNames} §c레시피를 구매하지 않아 양조할 수 없습니다.\n§7연금술사 NPC(라스티야)에게서 해당 레시피를 먼저 구매해 주세요.`
        );
        return true;
    }

    return false;
}

/* =========================================================
 * 주기적인 Brewing Stand 감시
 * ========================================================= */

system.runInterval(
    () => {
        tickCounter +=
            CHECK_INTERVAL_TICKS;

        // 재시작 후 청크가 로드된 영속 양조기를 자동 재등록 (호퍼 우회 차단)
        if (tickCounter % 20 === 0 && persistedStandKeys.size > 0) {
            for (const key of persistedStandKeys) {
                if (brewingStands.has(key)) continue;
                const block = getBlockFromKey(key);
                if (!block) continue;
                if (!isBrewingStand(block)) {
                    unregisterPersistedStandKey(key);
                    continue;
                }
                ensureBrewingStandTracked(block, null);
            }
        }

        for (
            const [key, record]
            of brewingStands
        ) {
            const block =
                getBlockFromKey(key);

            if (!block) {
                brewingStands.delete(key);
                continue;
            }

            if (!isBrewingStand(block)) {
                brewingStands.delete(key);
                continue;
            }

            const current =
                snapshotSlots(block);

            if (!current) {
                continue;
            }

            if (enforceEnhancedPotionBrewingGate(block, record, current)) {
                record.prevSlots = snapshotSlots(block) ?? current;
                continue;
            }

            const previous =
                record.prevSlots;

            /*
             * Ingredient 변화
             */
            const ingredientConsumed =
                getIngredientConsumption(
                    previous,
                    current
                );

            if (ingredientConsumed) {
                record.pendingIngredientConsumptions
                    .push({
                        item: ingredientConsumed,
                        tick: tickCounter,
                    });

                record.lastIngredientChangeTick =
                    tickCounter;
            }

            /*
             * 양조 시작 Owner 지정
             */
            tryAssignOwner(
                record,
                current
            );

            /*
             * Potion 결과 변화
             */
            if (previous) {
                const exp =
                    detectPotionTransformExp(
                        previous,
                        current
                    );

                if (exp > 0) {
                    record.pendingTransforms.push({
                        exp,
                        tick: tickCounter,
                    });
                }
            }

            /*
             * Ingredient 소비와 Potion 변환 연결
             */
            processPendingBrewing(
                record
            );

            /*
             * 너무 오래 남아 있는 pending 제거 (재료 소비는 1초 이내 변환과만 매칭)
             */
            const pendingTimeout = 20 * 10;
            const ingredientPendingTimeout = 20;

            record.pendingTransforms =
                record.pendingTransforms.filter(
                    entry =>
                        tickCounter - entry.tick
                        <= pendingTimeout
                );

            record.pendingIngredientConsumptions =
                record.pendingIngredientConsumptions.filter(
                    entry =>
                        tickCounter - (entry?.tick ?? 0)
                        <= ingredientPendingTimeout
                );

            /*
             * 양조 완료 감지
             *
             * 이전에는 결과가 있었고
             * 현재는 결과가 전부 사라졌다면
             * 양조 결과를 모두 꺼낸 것으로 판단.
             */
            const previousHadResult =
                previous?.results?.some(
                    item => !!item
                );

            const currentHasResult =
                current.results.some(
                    item => !!item
                );

            if (
                previousHadResult &&
                !currentHasResult
            ) {
                /*
                 * 결과가 모두 빠졌다면
                 * 양조기 owner 해제
                 */
                record.ownerId =
                    null;

                record.ownerStartTick =
                    null;

                record.pendingTransforms =
                    [];

                record.pendingIngredientConsumptions =
                    [];

                /*
                 * 아직 GUI를 열고 있는 사람은
                 * access lock을 유지.
                 */
                if (
                    !record.accessLockId
                ) {
                    record.lastOpenerId =
                        null;
                }
            }

            /*
             * Owner timeout
             *
             * 양조 시작 후 재료 변화가 너무 오래 없으면
             * 비정상적으로 남은 lock을 해제.
             */
            if (
                record.ownerId &&
                tickCounter -
                record.lastIngredientChangeTick
                >= OWNER_TIMEOUT_TICKS
            ) {
                record.ownerId =
                    null;

                record.ownerStartTick =
                    null;

                record.pendingTransforms =
                    [];

                record.pendingIngredientConsumptions =
                    [];
            }

            /*
             * GUI 접근 lock timeout
             */
            if (
                record.accessLockId &&
                tickCounter -
                record.accessLockStartTick
                >= ACCESS_LOCK_TIMEOUT_TICKS
            ) {
                /*
                 * 실제 양조 중이면 access lock을
                 * owner에 맞춰 유지.
                 */
                if (
                    !record.ownerId
                ) {
                    record.accessLockId =
                        null;

                    record.lastOpenerId =
                        null;
                }
            }

            /*
             * Snapshot 갱신
             */
            record.prevSlots =
                current;

            /*
             * 완전히 idle이면 기록 삭제
             */
            if (
                !record.ownerId &&
                !record.accessLockId &&
                !current.ingredient &&
                areAllResultsEmpty(current) &&
                record.pendingTransforms.length === 0 &&
                record.pendingIngredientConsumptions.length === 0 &&
                !hasAdjacentHopper(block)
            ) {
                brewingStands.delete(key);
            }
        }
    },
    CHECK_INTERVAL_TICKS
);


/* =========================================================
 * 효과 정화
 * ========================================================= */

const HARMFUL_EFFECTS = new Set([
    "poison",
    "wither",
    "weakness",
    "mining_fatigue",
    "slowness",
    "blindness",
    "hunger",
    "nausea",
    "bad_omen",
    "darkness",
    "levitation",
    "infested",
    "oozing",
    "weaving",
]);

function tryPurifyEffect(player, effect) {
    if (!player || !effect) {
        return;
    }

    /*
     * End에서는 정화하지 않음.
     */
    if (
        player.dimension.id ===
        "minecraft:the_end"
    ) {
        return;
    }

    const level =
        getAlchemistLevel(player);

    if (
        level < PURIFICATION_REQUIRED_LEVEL
    ) {
        return;
    }

    const effectId = String(effect.typeId ?? "").replace(/^minecraft:/, "");
    if (!HARMFUL_EFFECTS.has(effectId)) {
        return;
    }

    if (
        Math.random() >=
        PURIFICATION_CHANCE
    ) {
        return;
    }

    try {
        player.removeEffect(effect.typeId);

        player.onScreenDisplay.setActionBar(
            "§b연금술 효과 정화 성공!"
        );
    } catch {
        // 무시
    }
}

world.afterEvents.effectAdd.subscribe(
    event => {
        const entity =
            event.entity;

        if (
            !entity ||
            entity.typeId !==
            "minecraft:player"
        ) {
            return;
        }

        const effect =
            event.effect;

        tryPurifyEffect(
            entity,
            effect
        );
    }
);
