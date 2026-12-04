import { world, system, EnchantmentTypes } from "@minecraft/server";

import { getRaidShieldRemainingSeconds, isInRaidSafeZone, isPlayerInRaidBreath, isPlayerInRaidMark } from "./endopen.js";
import { getBoundaryDistance } from "./village.js";
import { MINER_FEVER_DURATION_TICKS } from "../job/Miner.js";

import { getElevatorUI } from "./ev.js";
import { getMineTimeActionBar } from "./mineTime.js";
import { isTrimPreviewActive } from "./trimPreview.js";
import { getFireworkCharge, isUnlimitedFirework, isBrokenFirework, USE_COST as FIREWORK_USE_COST } from "../contents/item.js";

// hud_screen.json의 60단계 비네트와 일치시킨다. 제어 코드는 화면에 글자로 표시되지 않는다.
function getBoundaryVignetteMarker(player, distance) {
    if (player.hasTag("OP") || player.getDynamicProperty("RespawnLock")) return "";
    const level = Math.round(Math.max(0, Math.min(1, (30 - distance) / 30)) * 60);
    return getVignetteMarker(level);
}

function getVignetteMarker(level) {
    if (level === 0) return "";
    const hex = level.toString(16).padStart(2, "0");
    return `§0§b§4§${hex[0]}§${hex[1]}§r`;
}

const RAID_WARNING_VIGNETTE = getVignetteMarker(45);
const BLANK_RAID_ACTIONBAR = "§r ";

function getScore(player, objective) {
    try {
        const obj = world.scoreboard.getObjective(objective);
        if (!obj) return 0;

        return obj.getScore(player.scoreboardIdentity) ?? 0;
    } catch {
        return 0;
    }
}

function createGauge(percent) {
    percent = Math.max(0, Math.min(100, percent));

    const filled = Math.floor(percent / 10);

    let gauge = "";

    gauge += filled >= 1 ? "" : "";

    for (let i = 2; i <= 9; i++) {
        gauge += filled >= i ? "" : "";
    }

    gauge += percent >= 100 ? "" : "";

    return gauge;
}

function createGaugeUI(player) {
    const gauges = [];

    const miner = createMinerUI(player);
    if (miner)
        gauges.push(miner);

    const farmer = createFarmerUI(player);
    if (farmer)
        gauges.push(farmer);

    const firework = createFireworkUI(player);
    if (firework)
        gauges.push(firework);

    return gauges;
}

function createMinerUI(player, mainhand) {
    const level = getScore(player, "MinerLv");
    if (level < 2) return null;

    const item = mainhand !== undefined
        ? mainhand
        : player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");

    if (!item || (!item.typeId.endsWith("_pickaxe") && !item.hasTag?.("minecraft:is_pickaxe")))
        return null;

    // 섬세한 손길 체크
    const enchantable = item.getComponent("minecraft:enchantable");

    try {
        if (enchantable?.hasEnchantment("silk_touch")) {
            return `§c섬세한 손길은 게이지가 채워지지 않습니다.`;
        }
    } catch {}

    const mineCount = getScore(player, "MinerCount");
    const feverTimer = getScore(player, "MinerFeverTimer");

    // 피버타임 중엔 남은 시간에 비례해서 게이지가 점점 깎이다가,
    // 종료되면 MinerCount(0으로 초기화됨)를 기준으로 다시 채워짐
    const percent = feverTimer > 0
        ? Math.max(0, Math.min(100, (feverTimer / MINER_FEVER_DURATION_TICKS) * 100))
        : Math.min(100, mineCount);

    return `   §6${createGauge(percent)}    §7(${Math.round(percent)}%)   `;
}

const FARMER_COOLDOWN_MAX = 30; // 농사 스크립트와 동일한 값으로 맞춰야 함

function createFarmerUI(player, mainhand) {
    const level = getScore(player, "FarmerLv");
    if (level < 4) return null;

    const item = mainhand !== undefined
        ? mainhand
        : player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");

    if (!item || !item.typeId.endsWith("_hoe"))
        return null;

    const cooldown = getScore(player, "FarmerCooldown");

    const percent = cooldown <= 0
        ? 100
        : Math.min(100, Math.max(0, ((FARMER_COOLDOWN_MAX - cooldown) / FARMER_COOLDOWN_MAX) * 100));

    const color = percent >= 100 ? "§a" : "§e";

    return `${color}${createGauge(percent)}    §7(${Math.floor(percent)}%)  `;
}

function createFireworkUI(player, mainhand) {
    const item = mainhand !== undefined
        ? mainhand
        : player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");

    if (!isUnlimitedFirework(item) && !isBrokenFirework(item))
        return null;

    const percent = getFireworkCharge(player);

    const color = percent < FIREWORK_USE_COST
        ? "§c"
        : percent >= 100
            ? "§b"
            : "§e";

    return `   ${color}${createGauge(percent)}    §7(${Math.floor(percent)}%)${
        percent < FIREWORK_USE_COST
            ? "\n§c(폭죽이 사용 대기중입니다)"
            : ""
    }`;
}

const raidTreatmentNotices = new Map();

export function showRaidTreatmentNotice(player) {
    raidTreatmentNotices.set(player.id, system.currentTick + 100);
}

const lastActionBarState = new Map();
const ACTIONBAR_KEEPALIVE_TICKS = 20;

function sendActionBarDiff(player, text) {
    const now = system.currentTick;
    const prev = lastActionBarState.get(player.id);
    const isEmpty = !text || text === BLANK_RAID_ACTIONBAR;
    if (prev && prev.text === text) {
        if (isEmpty || now - prev.tick < ACTIONBAR_KEEPALIVE_TICKS) return;
    }
    lastActionBarState.set(player.id, { text, tick: now });
    player.onScreenDisplay.setActionBar(text);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    raidTreatmentNotices.delete(playerId);
    lastActionBarState.delete(playerId);
});

const CASINO_DIMENSION_ID = "custom:casino";
let raidStatusPlayers = new Set();
let raidWarningPlayers = new Set();
let casinoPlayers = new Set();
system.runInterval(() => {
    const previousRaidStatus = raidStatusPlayers;
    const previousRaidWarnings = raidWarningPlayers;
    const previousCasinoPlayers = casinoPlayers;
    raidStatusPlayers = new Set();
    raidWarningPlayers = new Set();
    casinoPlayers = new Set();
    const shieldSeconds = getRaidShieldRemainingSeconds();
    const shieldStatus = shieldSeconds > 0 ? `§b실드 남은 시간 §f${shieldSeconds}초` : "";
    for (const player of world.getPlayers()) {
        if (player.dimension.id === CASINO_DIMENSION_ID) {
            if (!previousCasinoPlayers.has(player.id)) {
                sendActionBarDiff(player, "");
            }
            casinoPlayers.add(player.id);
            continue;
        }
        const noticeUntil = raidTreatmentNotices.get(player.id);
        if (noticeUntil !== undefined) {
            if (system.currentTick < noticeUntil) {
                sendActionBarDiff(player, "레이드로 인한 치료비는 전액 지원됩니다 ( 청구 : 0원 )");
                continue;
            }
            raidTreatmentNotices.delete(player.id);
            sendActionBarDiff(player, "");
        }
        const inBreath = isPlayerInRaidBreath(player);
        if (inBreath || isPlayerInRaidMark(player)) {
            raidStatusPlayers.add(player.id);
            raidWarningPlayers.add(player.id);
            const warning = inBreath
                ? "§c§l드래곤의 숨결 안에 있습니다! 지속 피해를 받는 범위입니다."
                : "§c§l폭발 장판 안에 있습니다! 범위 밖으로 이동하세요.";
            const shieldLine = shieldStatus && player.dimension.id === "minecraft:the_end" ? "\n" + shieldStatus : "";
            sendActionBarDiff(player, RAID_WARNING_VIGNETTE + warning + shieldLine);
            continue;
        }
        if (previousRaidWarnings.has(player.id)) {
            sendActionBarDiff(player, BLANK_RAID_ACTIONBAR);
            continue;
        }
        if (player.dimension.id === "minecraft:the_end") {
            raidStatusPlayers.add(player.id);
            const safeZoneStatus = isInRaidSafeZone(player)
                ? "§a현재 안전지역 내부에 있습니다. 플랫폼에 진입하면 데미지 면역이 해제됩니다."
                : "";
            sendActionBarDiff(player, [safeZoneStatus, shieldStatus].filter(Boolean).join("\n") || BLANK_RAID_ACTIONBAR);
            continue;
        }
        const hadRaidStatus = previousRaidStatus.has(player.id);
        if (!hadRaidStatus && system.currentTick % 3 !== 0) continue;
        if (isTrimPreviewActive(player)) {
            if (hadRaidStatus) sendActionBarDiff(player, "");
            continue;
        }
        const mainhand = player.getComponent("minecraft:equippable")?.getEquipment("Mainhand") ?? null;
        const gaugeLines = [];
        const minerUi = createMinerUI(player, mainhand);
        if (minerUi) gaugeLines.push(minerUi);
        const farmerUi = createFarmerUI(player, mainhand);
        if (farmerUi) gaugeLines.push(farmerUi);
        const fireworkUi = createFireworkUI(player, mainhand);
        if (fireworkUi) gaugeLines.push(fireworkUi);

        const mineTime = getMineTimeActionBar(player);
        if (mineTime) {
            sendActionBarDiff(player, [mineTime, ...gaugeLines].join("\n"));
            continue;
        }
        if (!player.hasTag("player") && !minerUi) {
            if (hadRaidStatus) sendActionBarDiff(player, "");
            continue;
        }

        // 마을 경계 근접이면 경계 안내로 대체
        const boundaryDistance = getBoundaryDistance(player);

        if (boundaryDistance !== null && boundaryDistance <= 32) {
            const remaining = Math.max(0, Math.round(boundaryDistance));

            const vignetteMarker = getBoundaryVignetteMarker(player, boundaryDistance);
            sendActionBarDiff(
                player,
                `${vignetteMarker}    §c${remaining} 블록 밖에 마을 경계가 있습니다.\n§c경계 밖에선 이동 및 건축이 불가능 합니다`
            );
            continue;
        }

        const lines = [...gaugeLines];

        const elevator = getElevatorUI(player);

        if (elevator)
            lines.push(elevator);

        if (player.hasTag("OP")) {
            lines.push("§7현재 OP 상태입니다. 원활한 게임 진행을 위해 tag를 삭제해주세요.");
        }

        sendActionBarDiff(player, lines.join("\n"));
    }
}, 1);
