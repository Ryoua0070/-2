import { world, system, ItemStack, GameMode } from "@minecraft/server";
import { showMinerExperienceIndicator } from "../system/floatingIndicator.js";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { addQuestProgress } from "../contents/quest.js";
import { showJobNpcDialog } from "./jobUnlock.js";


/* ===========================
   광부(Miner) 피버타임 시스템
   기존 bdc(mcfunction) 로직을 스크립트로 이식
=========================== */

// 채굴 시 MinerCount에 더해지는 "최종" 포인트
// (원본에서 base +1 + 광물별 추가치를 합산한 값)
const MINER_ORE_POINTS = {
    "minecraft:coal_ore": 1,
    "minecraft:deepslate_coal_ore": 1,

    "minecraft:copper_ore": 2,
    "minecraft:deepslate_copper_ore": 2,

    "minecraft:iron_ore": 2,
    "minecraft:deepslate_iron_ore": 2,

    "minecraft:gold_ore": 5,
    "minecraft:deepslate_gold_ore": 5,
    "minecraft:nether_gold_ore": 5,

    "minecraft:redstone_ore": 3,
    "minecraft:deepslate_redstone_ore": 3,
    "minecraft:lit_redstone_ore": 3,
    "minecraft:lit_deepslate_redstone_ore": 3,

    "minecraft:lapis_ore": 2,
    "minecraft:deepslate_lapis_ore": 2,

    "minecraft:diamond_ore": 10,
    "minecraft:deepslate_diamond_ore": 10,

    "minecraft:emerald_ore": 10,
    "minecraft:deepslate_emerald_ore": 10,

    "minecraft:nether_quartz_ore": 2,
    "pa:saphire_ore": 15,
    "pa:ruby_ore": 20,
    "pa:opal_ore": 25,

    "minecraft:ancient_debris": 20
};

// 농부와 같은 승급 요구량(500 / 2,000 / 5,000 / 20,000 EXP).
// 광물 종류별 채굴 EXP.
const MINER_EXP_REQUIREMENTS = { 1: 500, 2: 2000, 3: 5000, 4: 20000, 5: Infinity };
const MINER_ORE_EXP = {
    "minecraft:coal_ore": 2,
    "minecraft:deepslate_coal_ore": 2,
    "minecraft:copper_ore": 3,
    "minecraft:deepslate_copper_ore": 3,
    "minecraft:iron_ore": 5,
    "minecraft:deepslate_iron_ore": 5,
    "minecraft:gold_ore": 7,
    "minecraft:deepslate_gold_ore": 7,
    "minecraft:nether_gold_ore": 7,
    "minecraft:redstone_ore": 7,
    "minecraft:deepslate_redstone_ore": 7,
    "minecraft:lit_redstone_ore": 7,
    "minecraft:lit_deepslate_redstone_ore": 7,
    "minecraft:lapis_ore": 7,
    "minecraft:deepslate_lapis_ore": 7,
    "minecraft:nether_quartz_ore": 3,
    "minecraft:diamond_ore": 8,
    "minecraft:deepslate_diamond_ore": 8,
    "minecraft:emerald_ore": 10,
    "minecraft:deepslate_emerald_ore": 10,
    "pa:saphire_ore": 15,
    "pa:ruby_ore": 20,
    "pa:opal_ore": 25
};

// 광산의 MineOreRoll 거치대 발밑이 비어 있으면 확률에 따라 광석을 채운다.
const MINE_ORE_ROLLS = [
    { block: "minecraft:iron_ore", weight: 40 },
    { block: "minecraft:gold_ore", weight: 25 },
    { block: "minecraft:diamond_ore", weight: 16 },
    { block: "minecraft:emerald_ore", weight: 10 },
    { block: "pa:saphire_ore", weight: 5 },
    { block: "pa:ruby_ore", weight: 3 },
    { block: "pa:opal_ore", weight: 1 }
];
const MINE_ORE_POSITIONS_PROPERTY = "pa:mine_ore_roll_positions";
let mineOrePositions;

function loadMineOrePositions() {
    if (mineOrePositions) return;
    mineOrePositions = new Map();
    try {
        const saved = world.getDynamicProperty(MINE_ORE_POSITIONS_PROPERTY);
        if (typeof saved !== "string") return;
        for (const position of JSON.parse(saved)) {
            if (!Number.isInteger(position.x) || !Number.isInteger(position.y) || !Number.isInteger(position.z)) continue;
            mineOrePositions.set(`${position.x},${position.y},${position.z}`, position);
        }
    } catch (error) {
        console.warn(`[MinerOreRoll] 표식 위치 불러오기 실패: ${error}`);
    }
}

function addMineOrePosition(location) {
    loadMineOrePositions();
    const position = { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) };
    const key = `${position.x},${position.y},${position.z}`;
    if (mineOrePositions.has(key)) return false;
    mineOrePositions.set(key, position);
    return true;
}

function removeMineOrePosition(location) {
    loadMineOrePositions();
    const key = `${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`;
    return mineOrePositions.delete(key);
}

function saveMineOrePositions() {
    try {
        world.setDynamicProperty(MINE_ORE_POSITIONS_PROPERTY, JSON.stringify([...mineOrePositions.values()]));
    } catch (error) {
        console.warn(`[MinerOreRoll] 표식 위치 저장 실패: ${error}`);
    }
}

function captureAndRemoveMineOreMarkers(dimension) {
    loadMineOrePositions();
    let changed = false;
    const legacyMarkers = dimension.getEntities({ type: "minecraft:armor_stand", tags: ["MineOreRoll"] });
    const temporaryMarkers = dimension.getEntities({ type: "pa:mine_ore_marker" });
    for (const marker of [...legacyMarkers, ...temporaryMarkers]) {
        try {
            if (addMineOrePosition(marker.location)) changed = true;
            marker.remove();
        } catch (error) {
            console.warn(`[MinerOreRoll] 엔티티 표식 정리 실패: ${error}`);
        }
    }
    if (changed) saveMineOrePositions();
}

function getMineOrePositions() {
    loadMineOrePositions();
    return [...mineOrePositions.values()];
}

// A summon acts as a one-shot editor marker: save its coordinates, then remove the targetable entity.
world.afterEvents.entitySpawn.subscribe(event => {
    const entity = event.entity;
    try {
        if (entity.typeId !== "pa:mine_ore_marker" || entity.dimension.id !== "custom:mainmap") return;
        if (!addMineOrePosition(entity.location)) removeMineOrePosition(entity.location);
        saveMineOrePositions();
        entity.remove();
    } catch (error) {
        console.warn(`[MinerOreRoll] 표식 소환 처리 실패: ${error}`);
    }
});

// The marker has no model; send its locator sparkle only to nearby creative players.
system.runInterval(() => {
    let mineDimension;
    try { mineDimension = world.getDimension("custom:mainmap"); } catch { return; }
    const creativePlayers = world.getAllPlayers().filter(player =>
        player.dimension.id === "custom:mainmap" && player.getGameMode() === GameMode.Creative
    );
    if (creativePlayers.length === 0) return;
    for (const marker of getMineOrePositions()) {
        const { x, y, z } = marker;
        const target = {
            x: x + 0.5,
            y: y + 0.5,
            z: z + 0.5
        };
        for (const player of creativePlayers) {
            const dx = player.location.x - target.x;
            const dy = player.location.y - target.y;
            const dz = player.location.z - target.z;
            if (dx * dx + dy * dy + dz * dz > 32 * 32) continue;
            try { player.spawnParticle("minecraft:heart_particle", target); }
            catch (error) { console.warn(`[MinerOreRoll] 관리자 표식 표시 실패: ${error}`); }
        }
    }
}, 10);

function rollMineOre() {
    let roll = Math.floor(Math.random() * 100);
    for (const entry of MINE_ORE_ROLLS) {
        roll -= entry.weight;
        if (roll < 0) return entry.block;
    }
    return MINE_ORE_ROLLS[0].block;
}

system.run(() => {
    try { captureAndRemoveMineOreMarkers(world.getDimension("custom:mainmap")); } catch {}
});
system.runInterval(() => {
    let mineDimension;
    try { mineDimension = world.getDimension("custom:mainmap"); } catch { return; }
    if (mineDimension.getPlayers().length === 0) return;
    for (const marker of getMineOrePositions()) {
        try {
            const location = { x: marker.x, y: marker.y - 1, z: marker.z };
            if (location.x < 974 || location.x > 1026 || location.y < 78 || location.y > 150
                || location.z < 974 || location.z > 1026) continue;
            const block = mineDimension.getBlock(location);
            if (block?.typeId === "minecraft:air") block.setType(rollMineOre());
        } catch (error) {
            console.warn(`[MinerOreRoll] 광석 배치 실패: ${error}`);
        }
    }
}, 20);

// 광물은 아니지만 야생에서 캐지는 일반 돌류
// (캘 때마다 MinerCount +1)
const MINER_STONE_BLOCKS = new Set([
    "minecraft:stone",
    "minecraft:cobblestone",
    "minecraft:granite",
    "minecraft:polished_granite",
    "minecraft:diorite",
    "minecraft:polished_diorite",
    "minecraft:andesite",
    "minecraft:polished_andesite",
    "minecraft:deepslate",
    "minecraft:cobbled_deepslate",
    "minecraft:tuff",
    "minecraft:calcite",
    "minecraft:blackstone",
    "minecraft:basalt",
    "minecraft:smooth_basalt",
    "minecraft:netherrack"
]);

const ORE_GOLEM_CHANCE = 0.1;
const MAX_ORE_GOLEMS_PER_PLAYER = 2;
const ORE_GOLEM_LIFETIME_MS = 30 * 1000;
const ORE_GOLEM_OWNER_PROPERTY = "pa:ore_golem_owner";
const ORE_GOLEM_EXPIRES_PROPERTY = "pa:ore_golem_expires";
const ORE_GOLEM_ORE_PROPERTY = "pa:ore_golem_ore";
const ORE_GOLEM_DIMENSIONS = [
    "overworld", "nether", "the_end",
    "custom:lobby", "custom:mainmap", "custom:village", "custom:casino"
];
const activeOreGolems = new Map();

function getAllOreGolems() {
    const golems = [];
    for (const dimensionId of ORE_GOLEM_DIMENSIONS) {
        try {
            golems.push(...world.getDimension(dimensionId).getEntities({ type: "pa:ore_golem" }));
        } catch {
            // A dimension may be unavailable in a particular world configuration.
        }
    }
    return golems;
}

function countActiveOreGolems(ownerId) {
    const now = Date.now();
    let count = 0;
    for (const [golemId, golem] of activeOreGolems) {
        try {
            if (!golem.isValid) {
                activeOreGolems.delete(golemId);
                continue;
            }
            const expiresAt = Number(golem.getDynamicProperty(ORE_GOLEM_EXPIRES_PROPERTY) ?? 0);
            if (!expiresAt) {
                activeOreGolems.delete(golemId);
                continue;
            }
            if (expiresAt <= now) {
                golem.remove();
                activeOreGolems.delete(golemId);
                continue;
            }
            if (golem.getDynamicProperty(ORE_GOLEM_OWNER_PROPERTY) === ownerId) count++;
        } catch {
            activeOreGolems.delete(golemId);
        }
    }
    return count;
}

function formatGolemTime(milliseconds) {
    const remainingMs = Math.max(0, Math.floor(milliseconds));
    const seconds = Math.floor(remainingMs / 1000);
    const tenths = Math.floor((remainingMs % 1000) / 100);
    return `${String(seconds).padStart(2, "0")}.${tenths}`;
}

function refreshOreGolemTimers() {
    const now = Date.now();
    for (const [golemId, golem] of activeOreGolems) {
        try {
            if (!golem.isValid) {
                activeOreGolems.delete(golemId);
                continue;
            }
            const expiresAt = Number(golem.getDynamicProperty(ORE_GOLEM_EXPIRES_PROPERTY) ?? 0);
            if (!expiresAt) {
                activeOreGolems.delete(golemId);
                continue;
            }
            if (expiresAt <= now) {
                golem.remove();
                activeOreGolems.delete(golemId);
                continue;
            }
            const nextTag = `§6광물 골렘 §7| §e${formatGolemTime(expiresAt - now)}`;
            if (golem.nameTag !== nextTag) golem.nameTag = nextTag;
        } catch {
            activeOreGolems.delete(golemId);
        }
    }
}

system.run(() => {
    for (const golem of getAllOreGolems()) {
        try {
            if (golem.isValid && Number(golem.getDynamicProperty(ORE_GOLEM_EXPIRES_PROPERTY) ?? 0) > 0) {
                activeOreGolems.set(golem.id, golem);
            }
        } catch { /* Ignore entities removed during startup rehydration. */ }
    }
    refreshOreGolemTimers();
});
system.runInterval(refreshOreGolemTimers, 2);

function getScore(objectiveName, player, def = 0) {
    try {
        const obj = world.scoreboard.getObjective(objectiveName);
        if (!obj) return def;
        return obj.getScore(player.scoreboardIdentity) ?? def;
    } catch {
        return def;
    }
}

function setScore(objectiveName, player, value) {
    const obj = world.scoreboard.getObjective(objectiveName)
        ?? world.scoreboard.addObjective(objectiveName, objectiveName);
    obj.setScore(player.scoreboardIdentity, value);
}

function addScore(objectiveName, player, amount) {
    setScore(objectiveName, player, getScore(objectiveName, player, 0) + amount);
}

function getToolHasSilkTouch(tool) {
    const enchantable = tool?.getComponent("minecraft:enchantable");
    return enchantable?.hasEnchantment("minecraft:silk_touch") ?? false;
}

function isPickaxe(tool) {
    if (!tool) return false;
    return tool.typeId.endsWith("_pickaxe") || tool.hasTag("minecraft:is_pickaxe");
}

function grantMinerExp(player, amount, dimension, location) {
    if (amount <= 0 || getScore("MinerLv", player, 0) <= 0) return;
    const identity = player.scoreboardIdentity;
    if (!identity) return;
    const objective = world.scoreboard.getObjective("MinerExp")
        ?? world.scoreboard.addObjective("MinerExp", "Miner EXP");
    const currentExp = Math.max(0, objective.getScore(identity) ?? 0);
    const level = Math.max(1, Math.min(5, Math.floor(getScore("MinerLv", player, 1))));
    const requirement = MINER_EXP_REQUIREMENTS[level];
    const cap = Number.isFinite(requirement) ? requirement * 2 : currentExp;
    const awardedExp = Math.min(amount, Math.max(0, cap - currentExp));
    if (awardedExp <= 0) return;
    objective.setScore(identity, currentExp + awardedExp);
    showMinerExperienceIndicator(player, dimension, location, awardedExp);
}

// 피버타임 지속시간 (틱). actionbarinfo.js의 게이지 애니메이션 계산에도 동일하게 사용됨.
export const MINER_FEVER_DURATION_TICKS = 300; // 15초 (20틱 * 15)


/* ===========================
   광물 채굴 → MinerCount 적립 → 100 도달 시 피버타임 발동
   ⚠ 원본에는 이 핸들러가 두 개로 나뉘어 있었고(피버 로직용 / golem 로직 근처),
      MinerLv>=2 & 곡괭이 조건이 두 번째 핸들러에만 걸려 있어서
      실제로는 조건이 적용되지 않았습니다. 하나로 병합하고
      맨 위에서 조건 체크를 먼저 하도록 수정했습니다.
=========================== */

world.afterEvents.playerBreakBlock.subscribe((ev) => {

    const player = ev.player;
    if (player.getGameMode() === GameMode.Creative) return;
    const blockId = ev.brokenBlockPermutation.type.id;
    const oreExp = MINER_ORE_EXP[blockId];
    const toolBeforeBreak = ev.itemStackBeforeBreak;
    const mainhandTool = player.getComponent("minecraft:equippable")
        ?.getEquipment("Mainhand");
    const miningTool = toolBeforeBreak ?? mainhandTool;
    const hasSilkTouch = getToolHasSilkTouch(miningTool);
    if (oreExp !== undefined && isPickaxe(miningTool) && !hasSilkTouch) {
        const location = ev.block?.location ?? player.location;
        grantMinerExp(player, oreExp, ev.dimension, location);

        const minerLevel = getScore("MinerLv", player, 0);
        if (isPickaxe(miningTool) && !hasSilkTouch) {
            if (minerLevel >= 5
                && Math.random() < ORE_GOLEM_CHANCE
                && countActiveOreGolems(player.id) < MAX_ORE_GOLEMS_PER_PLAYER) {
                let golem;
                try {
                    const blockLocation = ev.block?.location;
                    const spawnLocation = blockLocation
                        ? { x: blockLocation.x + 0.5, y: blockLocation.y, z: blockLocation.z + 0.5 }
                        : player.location;
                    golem = ev.dimension.spawnEntity("pa:ore_golem", spawnLocation);
                    golem.addTag("ore_golem");
                    const expiresAt = Date.now() + ORE_GOLEM_LIFETIME_MS;
                    golem.setDynamicProperty(ORE_GOLEM_OWNER_PROPERTY, player.id);
                    golem.setDynamicProperty(ORE_GOLEM_EXPIRES_PROPERTY, expiresAt);
                    golem.setDynamicProperty(ORE_GOLEM_ORE_PROPERTY, blockId);
                    golem.nameTag = `§6광물 골렘 §7| §e${formatGolemTime(ORE_GOLEM_LIFETIME_MS)}`;
                    activeOreGolems.set(golem.id, golem);
                    player.sendMessage("§6광물 골렘이 나타났습니다!");
                } catch (error) {
                    try { if (golem?.isValid) golem.remove(); } catch { /* Ignore partial spawn cleanup failures. */ }
                    console.warn(`[MinerGolem] 소환 실패 (${blockId}): ${error}`);
                }
            }
        }
    }

    // ===== MinerLv 2 이상 + 곡괭이로 캤을 때만 게이지 증가 =====
    const minerLv = getScore("MinerLv", player, 0);

    const canGainMinerCount = minerLv >= 2 && isPickaxe(miningTool) && !hasSilkTouch;
    // ============================================================

    if (canGainMinerCount) {

        const points = MINER_ORE_POINTS[blockId] ?? (MINER_STONE_BLOCKS.has(blockId) ? 1 : undefined);

        if (points !== undefined) {

            addScore("MinerCount", player, points);

            // 이미 피버 중이면 재발동하지 않는다 (중복 발동 방지)
            if (!player.hasTag("MinerFever") && getScore("MinerCount", player, 0) >= 100) {

                player.addTag("MinerFever");
                setScore("MinerFeverTimer", player, MINER_FEVER_DURATION_TICKS);

                // effect @s haste 15 2 true
                // -> 15초(300틱), 증폭 2(=헤이스트 3단계), true=파티클 숨김
                player.addEffect("haste", MINER_FEVER_DURATION_TICKS, {
                    amplifier: 2,
                    showParticles: false
                });

                player.playSound("random.levelup");

                const loc = player.location;
                player.dimension.spawnParticle("minecraft:totem_particle", { x: loc.x, y: loc.y + 1, z: loc.z });
                player.dimension.spawnParticle("minecraft:totem_particle", { x: loc.x + 0.5, y: loc.y + 1, z: loc.z });
                player.dimension.spawnParticle("minecraft:totem_particle", { x: loc.x - 0.5, y: loc.y + 1, z: loc.z });

                setScore("MinerCount", player, 0);

            }

        }

    }

});

/* ===========================
   피버타임 타이머 (매 틱 감소, 원본 tick 함수)
=========================== */

system.runInterval(() => {

    for (const player of world.getPlayers()) {

        if (!player.isValid) continue;
        if (!player.hasTag("MinerFever")) continue;

        const timer = getScore("MinerFeverTimer", player, 0) - 1;
        setScore("MinerFeverTimer", player, timer);

        if (timer <= 0) {

            player.sendMessage("§7광부의 집중력이 가라앉았습니다.");
            player.removeTag("MinerFever");
            setScore("MinerCount", player, 0); // 피버 종료 시 게이지도 0으로 초기화

        } else {

            // 원본의 애매한 마지막 줄:
            // "피버타임 진행 중엔 MinerCount를 100으로 고정" 해석 적용
            setScore("MinerCount", player, 100);

        }

    }

}, 1);


/* ===========================
   광물 골렘 사망 보상
=========================== */

const ORE_GOLEM_REWARDS = {
    "minecraft:coal_ore": "minecraft:coal_block",
    "minecraft:deepslate_coal_ore": "minecraft:coal_block",
    "minecraft:iron_ore": "minecraft:iron_block",
    "minecraft:deepslate_iron_ore": "minecraft:iron_block",
    "minecraft:copper_ore": "minecraft:copper_block",
    "minecraft:deepslate_copper_ore": "minecraft:copper_block",
    "minecraft:gold_ore": "minecraft:gold_block",
    "minecraft:deepslate_gold_ore": "minecraft:gold_block",
    "minecraft:nether_gold_ore": "minecraft:gold_block",
    "minecraft:redstone_ore": "minecraft:redstone_block",
    "minecraft:deepslate_redstone_ore": "minecraft:redstone_block",
    "minecraft:lit_redstone_ore": "minecraft:redstone_block",
    "minecraft:lit_deepslate_redstone_ore": "minecraft:redstone_block",
    "minecraft:lapis_ore": "minecraft:lapis_lazuli_block",
    "minecraft:deepslate_lapis_ore": "minecraft:lapis_lazuli_block",
    "minecraft:diamond_ore": "minecraft:diamond_block",
    "minecraft:deepslate_diamond_ore": "minecraft:diamond_block",
    "minecraft:emerald_ore": "minecraft:emerald_block",
    "minecraft:deepslate_emerald_ore": "minecraft:emerald_block",
    "minecraft:nether_quartz_ore": "minecraft:quartz_block",
    "pa:saphire_ore": "pa:sapphire",
    "pa:ruby_ore": "pa:ruby",
    "pa:opal_ore": "pa:opal"
};


world.afterEvents.entityDie.subscribe((ev) => {

    const entity = ev.deadEntity;

    if (!entity.hasTag("ore_golem"))
        return;

    activeOreGolems.delete(entity.id);
    const ore = entity.getDynamicProperty(ORE_GOLEM_ORE_PROPERTY);

    if (!ore)
        return;

    const reward = ORE_GOLEM_REWARDS[ore];
    if (!reward)
        return;

    const amount = Math.floor(Math.random() * 3) + 1; // 1~3개

    entity.dimension.spawnItem(
        new ItemStack(reward, amount),
        entity.location
    );
});

/* 광부 NPC · 구매/판매 상점 · 승급 */
const MINER_NPC_TAG = "job_miner";
const MONEY_OBJECTIVE = "Money";
const MINER_LEVEL_OBJECTIVE = "MinerLv";
const MINER_TICKET_DATE_OBJECTIVE = "MinerTicketDate";
const MINER_TICKET_DAILY_OBJECTIVE = "MinerTicketDaily";
const MINER_EXP_OBJECTIVE = "MinerExp";
const JOB_LEVEL_TICKET_OBJECTIVE = "joblevelticket";
const MAX_MINER_LEVEL = 5;
const MINER_LEVEL_REQUIREMENTS = { 1: 500, 2: 2000, 3: 5000, 4: 20000, 5: Infinity };
const MINER_LEVEL_UP_TICKETS = { 1: 1, 2: 2, 3: 3, 4: 4 };
const MAX_BUY_AMOUNT = 1000;
const DAILY_MINE_TICKET_LIMIT = 2;
const MINER_SELL_BONUS_LEVEL = 3;
const MINER_SELL_BONUS_RATE = 0.2;
const LOCKED_TICKET_BUTTON_MARKER = "§0";
const SHOP_GRID_COLUMNS = 6; // Farmer.js 및 리소스팩 shop UI와 동일
const MAX_SCORE = 2147483647;
const activeShops = new Set();

// 임시 개당 판매가(G). 직업 레벨 보너스 없이 고정 가격으로 매입한다.
const MINER_ITEMS = [
    { id: "coal", name: "석탄", price: 10, icon: "coal" },
    { id: "copper_ingot", name: "구리 주괴", price: 15, icon: "copper_ingot" },
    { id: "iron_ingot", name: "철 주괴", price: 30, icon: "iron_ingot" },
    { id: "gold_ingot", name: "금 주괴", price: 60, icon: "gold_ingot" },
    { id: "redstone", name: "레드스톤 가루", price: 8, icon: "redstone_dust" },
    { id: "lapis_lazuli", name: "청금석", price: 12, icon: "dye_powder_blue" },
    { id: "diamond", name: "다이아몬드", price: 200, icon: "diamond" },
    { id: "emerald", name: "에메랄드", price: 500, icon: "emerald" },
    { id: "pa:sapphire", name: "사파이어", price: 1500, icon: "textures/items/pa_sapphire" },
    { id: "pa:ruby", name: "루비", price: 3000, icon: "textures/items/pa_ruby" },
    { id: "pa:opal", name: "오팔", price: 4500, icon: "textures/items/pa_opal" },
    { id: "quartz", name: "네더 석영", price: 15, icon: "quartz" },
    { id: "amethyst_shard", name: "자수정 조각", price: 20, icon: "amethyst_shard" },
    { id: "netherite_scrap", name: "네더라이트 파편", price: 850, icon: "netherite_scrap" },
    { id: "netherite_ingot", name: "네더라이트 주괴", price: 3640, icon: "netherite_ingot" }
].map(item => ({
    ...item,
    id: item.id.includes(":") ? item.id : `minecraft:${item.id}`,
    icon: item.icon.startsWith("textures/") ? item.icon : `textures/items/${item.icon}`
}));

// 농부 구매 상점과 같이 category가 바뀌는 지점에서 아이템 그리드를 나눈다.
const MINER_BUY_ITEMS = [
    { id: "minecraft:lava_bucket", name: "용암 양동이", price: 250, icon: "textures/items/bucket_lava", category: "구매.기본" },
    { id: "minecraft:blast_furnace", name: "용광로", price: 500, icon: "textures/blocks/blast_furnace_front_off", category: "구매.기본" },

    { id: "minecraft:bricks", name: "벽돌", price: 20, icon: "textures/blocks/brick", category: "구매.건축" },
    { id: "minecraft:smooth_stone", name: "매끄러운 돌", price: 15, icon: "textures/blocks/stone_slab_top", category: "구매.건축" },
    { id: "minecraft:stone_bricks", name: "석재 벽돌", price: 10, icon: "textures/blocks/stonebrick", category: "구매.건축" },
    { id: "minecraft:end_stone", name: "엔드 돌", price: 20, icon: "textures/blocks/end_stone", category: "구매.건축" },
    { id: "minecraft:quartz_block", name: "석영 블록", price: 40, icon: "textures/blocks/quartz_block_side", category: "구매.건축" },
    { id: "minecraft:purpur_block", name: "퍼퍼 블록", price: 30, icon: "textures/blocks/purpur_block", category: "구매.건축" },
    { id: "minecraft:purpur_pillar", name: "퍼퍼 기둥", price: 35, icon: "textures/blocks/purpur_pillar", category: "구매.건축" },
    { id: "minecraft:white_concrete_powder", name: "콘크리트 가루", price: 10, icon: "textures/blocks/concrete_powder_white", category: "구매.건축" },
    { id: "minecraft:white_concrete", name: "콘크리트 블록", price: 10, icon: "textures/blocks/concrete_white", category: "구매.건축" },
    { id: "minecraft:obsidian", name: "흑요석", price: 100, icon: "textures/blocks/obsidian", category: "구매.건축" },

    { id: "pa:mine_ticket", name: "전용 광산 티켓", price: 10000, icon: "textures/items/pamobile/pa_mine_ticket", category: "구매.전용 광산 티켓", minerLevel: 4, dailyLimit: DAILY_MINE_TICKET_LIMIT }
];

function getInventory(player) {
    return player.getComponent("minecraft:inventory")?.container;
}

function countItem(player, itemId) {
    const container = getInventory(player);
    if (!container) return 0;
    let amount = 0;
    for (let slot = 0; slot < container.size; slot++) {
        const stack = container.getItem(slot);
        if (stack?.typeId === itemId) amount += stack.amount;
    }
    return amount;
}

function getOrCreateObjective(name, displayName = name) {
    return world.scoreboard.getObjective(name)
        ?? world.scoreboard.addObjective(name, displayName);
}

function getMinerShopScore(player, objectiveName, fallback = 0) {
    const identity = player.scoreboardIdentity;
    if (!identity) return fallback;
    return world.scoreboard.getObjective(objectiveName)?.getScore(identity) ?? fallback;
}

function getKoreanDateKey() {
    const now = new Date();
    now.setHours(now.getHours() + 9);
    return Number(now.toISOString().slice(0, 10).replace(/-/g, ""));
}

function getDailyTicketPurchases(player) {
    const identity = player.scoreboardIdentity;
    if (!identity) return DAILY_MINE_TICKET_LIMIT;
    const dateObjective = getOrCreateObjective(MINER_TICKET_DATE_OBJECTIVE, "Miner Ticket Date");
    const dailyObjective = getOrCreateObjective(MINER_TICKET_DAILY_OBJECTIVE, "Miner Ticket Daily");
    const today = getKoreanDateKey();
    if ((dateObjective.getScore(identity) ?? 0) !== today) {
        dateObjective.setScore(identity, today);
        dailyObjective.setScore(identity, 0);
        return 0;
    }
    return Math.max(0, dailyObjective.getScore(identity) ?? 0);
}

function groupItemsByCategory(items) {
    const groups = [];
    for (const item of items) {
        let group = groups.find(entry => entry.category === item.category);
        if (!group) groups.push(group = { category: item.category, items: [] });
        group.items.push(item);
    }
    return groups;
}

async function openMinerBuyShop(player) {
    while (player.isValid) {
        const form = new ActionFormData().title("buy_shop");
        const buttonRefs = [];
        for (const group of groupItemsByCategory(MINER_BUY_ITEMS)) {
            for (const item of group.items) {
                let label = `§f${item.name}\n§e${item.price.toLocaleString()} §6G`;
                if (item.minerLevel && getMinerShopScore(player, MINER_LEVEL_OBJECTIVE) < item.minerLevel) {
                    label += LOCKED_TICKET_BUTTON_MARKER;
                }
                form.button(label, item.icon);
                buttonRefs.push(item);
            }
            const remainder = buttonRefs.length % SHOP_GRID_COLUMNS;
            if (remainder !== 0) {
                for (let index = 0; index < SHOP_GRID_COLUMNS - remainder; index++) {
                    form.button("");
                    buttonRefs.push(undefined);
                }
            }
        }

        try {
            const result = await form.show(player);
            if (result.canceled || result.selection === undefined) return;
            const item = buttonRefs[result.selection];
            if (!item) continue;
            if (item.minerLevel && getMinerShopScore(player, MINER_LEVEL_OBJECTIVE) < item.minerLevel) {
                player.sendMessage(`§c[광부 상점] 전용 광산 티켓은 광부 레벨 ${item.minerLevel} 이상부터 구매할 수 있습니다.`);
                continue;
            }
            if (item.dailyLimit && getDailyTicketPurchases(player) >= item.dailyLimit) {
                player.sendMessage(`§c[광부 상점] 전용 광산 티켓은 하루 ${item.dailyLimit}개까지 구매할 수 있습니다.`);
                continue;
            }
            await openMinerBuyForm(player, item);
        } catch (error) {
            console.warn(`[MinerBuyShop] 구매 상점 오류: ${error}`);
            return;
        }
    }
}

async function openMinerBuyForm(player, item) {
    const remainingDaily = item.dailyLimit
        ? Math.max(0, item.dailyLimit - getDailyTicketPurchases(player))
        : MAX_BUY_AMOUNT;
    const affordable = Math.floor((getOrCreateObjective(MONEY_OBJECTIVE, "Gold").getScore(player.scoreboardIdentity) ?? 0) / item.price);
    const maxAmount = Math.min(MAX_BUY_AMOUNT, affordable, remainingDaily);
    if (maxAmount <= 0) {
        player.sendMessage(item.dailyLimit && remainingDaily <= 0
            ? `§c[광부 상점] 오늘 구매 가능한 수량이 없습니다.`
            : `§c[광부 상점] 골드가 부족합니다. §7필요 골드: §e${item.price.toLocaleString()} G`);
        return;
    }

    try {
        const result = await new ModalFormData()
            .title(`§2${item.name} 구매`)
            .slider(
                `§f구매 수량 (개)\n\n§6개당 가격: §e${item.price.toLocaleString()} G\n§6보유 골드: §e${getMinerShopScore(player, MONEY_OBJECTIVE).toLocaleString()} G\n§7최대 구매: §e${maxAmount.toLocaleString()}개${item.dailyLimit ? `\n§7오늘 남은 수량: §e${remainingDaily}개` : ""}\n\n§7수량 : `,
                1,
                maxAmount,
                { defaultValue: 1, valueStep: 1 }
            )
            .submitButton("구매")
            .show(player);
        if (result.canceled || !result.formValues) {
            return;
        }
        const amount = Math.floor(Number(result.formValues[0]) || 0);
        if (amount <= 0) {
            player.sendMessage("§c[광부 상점] 구매 수량이 올바르지 않습니다.");
            return;
        }
        buyMinerItem(player, item, amount);
    } catch (error) {
        console.warn(`[MinerBuyShop] 구매 수량 입력 오류: ${error}`);
    }
}

function buyMinerItem(player, item, requestedAmount) {
    const amount = Math.floor(Number(requestedAmount) || 0);
    const identity = player.scoreboardIdentity;
    const inventory = getInventory(player);
    if (!identity || !inventory || amount <= 0 || amount > MAX_BUY_AMOUNT) {
        player.sendMessage("§c[광부 상점] 구매 요청을 처리할 수 없습니다.");
        return;
    }
    if (item.minerLevel && getMinerShopScore(player, MINER_LEVEL_OBJECTIVE) < item.minerLevel) {
        player.sendMessage(`§c[광부 상점] 광부 레벨 ${item.minerLevel} 이상부터 구매할 수 있습니다.`);
        return;
    }
    const usedToday = item.dailyLimit ? getDailyTicketPurchases(player) : 0;
    if (item.dailyLimit && usedToday + amount > item.dailyLimit) {
        player.sendMessage(`§c[광부 상점] 오늘 남은 구매 가능 수량은 ${Math.max(0, item.dailyLimit - usedToday)}개입니다.`);
        return;
    }

    const totalPrice = item.price * amount;
    const moneyObjective = getOrCreateObjective(MONEY_OBJECTIVE, "Gold");
    const currentMoney = moneyObjective.getScore(identity) ?? 0;
    if (!Number.isSafeInteger(totalPrice) || totalPrice <= 0 || currentMoney < totalPrice) {
        player.sendMessage(`§c[광부 상점] 골드가 부족합니다. §7필요: §e${totalPrice.toLocaleString()} G`);
        return;
    }

    const snapshot = Array.from({ length: inventory.size }, (_, slot) => inventory.getItem(slot)?.clone());
    try {
        let remaining = amount;
        const maxStack = new ItemStack(item.id, 1).maxAmount ?? 64;
        while (remaining > 0) {
            const stackAmount = Math.min(maxStack, remaining);
            const leftover = inventory.addItem(new ItemStack(item.id, stackAmount));
            if (leftover) {
                const error = new Error(`인벤토리 공간 부족: ${leftover.amount}개 남음`);
                error.code = "INVENTORY_FULL";
                throw error;
            }
            remaining -= stackAmount;
        }
        moneyObjective.setScore(identity, currentMoney - totalPrice);
        if (item.dailyLimit) {
            getOrCreateObjective(MINER_TICKET_DAILY_OBJECTIVE, "Miner Ticket Daily")
                .setScore(identity, usedToday + amount);
        }
        player.sendMessage(`§a[구매] §f${item.name} §7x${amount.toLocaleString()} §6-${totalPrice.toLocaleString()}G`);
    } catch (error) {
        for (let slot = 0; slot < snapshot.length; slot++) inventory.setItem(slot, snapshot[slot]);
        try { moneyObjective.setScore(identity, currentMoney); } catch { /* 원래 잔액 보존을 시도 */ }
        console.warn(`[MinerBuyShop] ${item.id} 구매 처리 오류: ${error}`);
        player.sendMessage(error?.code === "INVENTORY_FULL"
            ? "§c[광부 상점] 인벤토리 공간이 부족합니다. 공간을 확보한 뒤 다시 구매해주세요. 골드는 차감되지 않았습니다."
            : "§c[광부 상점] 구매에 실패했습니다. 골드는 차감되지 않았습니다.");
    }
}

function sellMinerItem(player, item, requestedAmount) {
    const container = getInventory(player);
    if (!container || !Number.isSafeInteger(requestedAmount) || requestedAmount <= 0) {
        player.sendMessage("§c[광부 상점] 판매 수량을 1개 이상 선택해주세요.");
        return;
    }

    // 폼을 연 뒤 바뀐 인벤토리를 다시 확인하고 실제 보유량만 판매한다.
    const amount = Math.min(requestedAmount, countItem(player, item.id));
    if (amount <= 0) {
        player.sendMessage(`§c[광부 상점] ${item.name}이(가) 없습니다.`);
        return;
    }
    const objective = world.scoreboard.getObjective(MONEY_OBJECTIVE)
        ?? world.scoreboard.addObjective(MONEY_OBJECTIVE, "Gold");
    const identity = player.scoreboardIdentity;
    if (!identity) throw new Error("플레이어 스코어보드 정보를 찾을 수 없습니다.");
    const currentMoney = objective.getScore(identity) ?? 0;
    const baseGold = amount * item.price;
    const minerLevel = Math.max(0, Math.floor(getMinerShopScore(player, MINER_LEVEL_OBJECTIVE)));
    const hasMasteryBonus = minerLevel >= MINER_SELL_BONUS_LEVEL;
    const gold = hasMasteryBonus ? Math.floor(baseGold * (1 + MINER_SELL_BONUS_RATE)) : baseGold;
    const masteryBonus = gold - baseGold;
    if (currentMoney + gold > MAX_SCORE) {
        player.sendMessage("§c[광부 상점] 보유 골드 한도를 초과하여 판매할 수 없습니다.");
        return;
    }

    // 원래 스택을 보관하여 실패 시 이름/로어 등도 함께 복원한다.
    const changedSlots = [];
    let remaining = amount;
    try {
        for (let slot = 0; slot < container.size && remaining > 0; slot++) {
            const stack = container.getItem(slot);
            if (stack?.typeId !== item.id) continue;
            const removed = Math.min(stack.amount, remaining);
            changedSlots.push({ slot, stack: stack.clone() });
            if (removed === stack.amount) {
                container.setItem(slot, undefined);
            } else {
                stack.amount -= removed;
                container.setItem(slot, stack);
            }
            remaining -= removed;
        }
        if (remaining !== 0) throw new Error("판매 도중 보유 수량이 변경되었습니다.");
        objective.setScore(identity, currentMoney + gold);
    } catch (error) {
        for (const saved of changedSlots) container.setItem(saved.slot, saved.stack);
        throw error;
    }

    // 거래 완료 이후의 퀘스트 오류는 판매 아이템을 복원하지 않는다.
    try {
        addQuestProgress(player, "money", gold);
    } catch (error) {
        console.warn(`[MinerShop] 퀘스트 진행 오류: ${error}`);
    }
    player.sendMessage(`§6[광부 상점] §f${item.name} ${amount}개 판매 §6+${gold.toLocaleString()} G${masteryBonus > 0 ? ` §a(숙련 보너스 +${masteryBonus.toLocaleString()} G)` : ""}`);
}

async function openMinerSellForm(player, item) {
    const currentAmount = countItem(player, item.id);
    if (currentAmount <= 0) {
        player.sendMessage(`§c[광부 상점] ${item.name}이(가) 없습니다.`);
        return;
    }
    const result = await new ModalFormData()
        .title(`§8${item.name} 판매`)
        .slider(`§f판매 수량 (개)\n\n§6개당 기본 가격: §e${item.price} G${getMinerShopScore(player, MINER_LEVEL_OBJECTIVE) >= MINER_SELL_BONUS_LEVEL ? "\n§aLv.3 숙련 보너스: +20%" : ""}\n\n§7수량:`, 0, currentAmount, {
            defaultValue: 1,
            valueStep: 1
        })
        .toggle(`§e보유량 전체 판매\n§7현재 보유: ${currentAmount}개`, {
            defaultValue: false,
            tooltip: "현재 인벤토리에 보유한 해당 광물을 전부 판매합니다."
        })
        .submitButton("판매")
        .show(player);
    if (result.canceled || !result.formValues) return;
    const [selectedAmount, sellAll] = result.formValues;
    const amount = sellAll === true
        ? countItem(player, item.id)
        : Math.floor(Number(selectedAmount));
    sellMinerItem(player, item, amount);
}

async function openMinerSellShop(player) {
    while (true) {
        const form = new ActionFormData().title("shop");
        const hasMasteryBonus = getMinerShopScore(player, MINER_LEVEL_OBJECTIVE) >= MINER_SELL_BONUS_LEVEL;
        for (const item of MINER_ITEMS) {
            const bonusGold = hasMasteryBonus ? Math.floor(item.price * (1 + MINER_SELL_BONUS_RATE)) - item.price : 0;
            form.button(`§f${item.name}\n§e${item.price}${hasMasteryBonus ? `§7(+${bonusGold})` : ""} §6G`, item.icon);
        }
        const padding = (SHOP_GRID_COLUMNS - MINER_ITEMS.length % SHOP_GRID_COLUMNS) % SHOP_GRID_COLUMNS;
        for (let index = 0; index < padding; index++) form.button("");
        const result = await form.show(player);
        if (result.canceled || result.selection === undefined) return;
        const item = MINER_ITEMS[result.selection];
        if (!item) continue;
        await openMinerSellForm(player, item);
    }
}

async function showMinerNpcDialogForm(player) {
    if (activeShops.has(player.id)) return;
    activeShops.add(player.id);
    try {
        const result = await showJobNpcDialog(player, "miner", {
            text: "깊은 광맥에서 캐낸 보석만큼 섬세한 것도 드물지. 자네가 가진 게 있다면 후하게 값을 쳐주겠네.",
            portrait: "textures/assets/npc_dialog/Miner_Profile_Icon",
            name: "§e알프레드",
            choices: ["§e새로운 직업 기술§f을 배우고 싶어요.", "§f물건을 §e구매§r 하고 싶어요.", "§f물건을 §e판매§r 하고 싶어요.", "§f안녕히 계세요."]
        });
        if (result.canceled || result.selection === undefined) return;
        if (result.selection === 3) {
            const level = Math.max(1, Math.min(MAX_MINER_LEVEL, Math.floor(getMinerShopScore(player, MINER_LEVEL_OBJECTIVE, 1))));
            if (level >= MAX_MINER_LEVEL) {
                await showJobNpcDialog(player, "miner", {
                    text: "허허, 자네는 이미 광부의 모든 기술을 익혔네. 이제 내가 더 알려줄 것은 없을 것 같군.",
                    portrait: "textures/assets/npc_dialog/Miner_Profile_Icon",
                    name: "§e알프레드",
                    preserveFormatting: true,
                    choices: ["§f떠나기"]
                });
                return;
            }
            getOrCreateObjective(JOB_LEVEL_TICKET_OBJECTIVE, JOB_LEVEL_TICKET_OBJECTIVE);
            const requiredTickets = MINER_LEVEL_UP_TICKETS[level] ?? 0;
            const promotion = await showJobNpcDialog(player, "miner", {
                text: `광맥을 다루는 솜씨가 제법 늘었군. 경험을 더 쌓고 직업 레벨 업 티켓 §e${requiredTickets}§f장을 가져오면 다음 기술을 가르쳐 주겠네.\n§7보유 티켓: ${Math.max(0, getMinerShopScore(player, JOB_LEVEL_TICKET_OBJECTIVE))}개 · 경험치: ${Math.max(0, getMinerShopScore(player, MINER_EXP_OBJECTIVE))}/${MINER_LEVEL_REQUIREMENTS[level]}`,
                portrait: "textures/assets/npc_dialog/Miner_Profile_Icon",
                name: "§e알프레드",
                preserveFormatting: true,
                choices: ["§f제출하기", "§f직업 레벨 업 티켓은 어디서 얻나요?", "§f다음에 올게요."]
            });
            if (promotion.canceled || promotion.selection === 5) return;
            if (promotion.selection === 4) {
                await showJobNpcDialog(player, "miner", {
                    text: "그 티켓은 모험가 협회에서 내준다네. 일일 퀘스트를 마치고 보상을 받아 보게.",
                    portrait: "textures/assets/npc_dialog/Miner_Profile_Icon",
                    name: "§e알프레드",
                    choices: ["§f다음에 올게요."]
                });
                return;
            }
            if (promotion.selection === 3) showMinerLevelUp(player);
            return;
        }
        if (result.selection === 4) await openMinerBuyShop(player);
        else if (result.selection === 5) await openMinerSellShop(player);
    } catch (error) {
        console.warn(`[MinerShop] 상점 처리 오류: ${error}`);
        try {
            player.sendMessage("§c[광부 상점] 상점 처리에 실패했습니다. 다시 시도해주세요.");
        } catch { /* 이미 접속을 종료한 플레이어 */ }
    } finally {
        activeShops.delete(player.id);
    }
}

function showMinerLevelUp(player) {
    const identity = player.scoreboardIdentity;
    if (!identity) return;
    const rawLevel = Math.floor(getMinerShopScore(player, MINER_LEVEL_OBJECTIVE, 0));
    if (rawLevel < 1) {
        player.sendMessage("§c승급 실패: 광부 직업을 먼저 해금해주세요.");
        return;
    }
    const level = Math.min(MAX_MINER_LEVEL, rawLevel);
    if (level >= MAX_MINER_LEVEL) {
        player.sendMessage("§c승급 실패: 이미 광부 최고 레벨입니다.");
        return;
    }
    const requiredExp = MINER_LEVEL_REQUIREMENTS[level];
    const expObjective = getOrCreateObjective(MINER_EXP_OBJECTIVE, "Miner EXP");
    const exp = Math.max(0, expObjective.getScore(identity) ?? 0);
    const requiredTickets = MINER_LEVEL_UP_TICKETS[level];
    const ticketObjective = getOrCreateObjective(JOB_LEVEL_TICKET_OBJECTIVE, JOB_LEVEL_TICKET_OBJECTIVE);
    const tickets = Math.max(0, ticketObjective.getScore(identity) ?? 0);
    if (exp < requiredExp) {
        player.sendMessage(`§c승급 실패: 경험치가 부족합니다. §f(${exp}/${requiredExp})`);
        return;
    }
    if (tickets < requiredTickets) {
        player.sendMessage(`§c승급 실패: 직업 레벨 업 티켓이 부족합니다. §f(${tickets}/${requiredTickets})`);
        return;
    }
    const levelObjective = getOrCreateObjective(MINER_LEVEL_OBJECTIVE, "Miner Level");
    try {
        ticketObjective.setScore(identity, tickets - requiredTickets);
        expObjective.setScore(identity, Math.max(0, exp - requiredExp));
        levelObjective.setScore(identity, level + 1);
    } catch (error) {
        for (const [obj, val] of [[ticketObjective, tickets], [expObjective, exp], [levelObjective, level]]) {
            try { obj.setScore(identity, val); } catch {}
        }
        console.warn(`[MinerShop] 승급 처리 오류: ${error}`);
        player.sendMessage("§c승급 처리에 실패했습니다. 다시 시도해주세요.");
        return;
    }
    player.sendMessage(`§a승급 성공! 광부 레벨이 ${level + 1}(으)로 올랐습니다.`);
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, target } = event;
    if (player.getGameMode() !== GameMode.Survival || !target.hasTag(MINER_NPC_TAG)) return;
    event.cancel = true;
    system.run(() => showMinerNpcDialogForm(player));
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    if (player.getGameMode() === GameMode.Survival) return;
    if (!target.hasTag(MINER_NPC_TAG)) return;
    system.run(() => showMinerNpcDialogForm(player));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    activeShops.delete(playerId);
});
