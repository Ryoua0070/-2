import { recordMainQuestEvent } from "./mainQuest.js";
import { MAINMAP_DIMENSION_ID, MAINMAP_SPAWN, MAINMAP_ROTATION } from "./demenssion.js";
import { world, system, ItemStack, EntityDamageCause, GameMode, CommandPermissionLevel, CustomCommandStatus, BlockVolume, MolangVariableMap } from "@minecraft/server";

/*
|--------------------------------------------------------------------------
| 설정
|--------------------------------------------------------------------------
*/









//0:일 1:월 2:화 3:수 4:목 5:금 6:토 
const OPEN_DAY = 0; 
const OPEN_HOUR = 20;
const OPEN_MINUTE = 0;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const OPENING_SHOW_SEC = 20;
const OPENING_LEAD_SEC = OPENING_SHOW_SEC + 2;
const OPENING_FOG_SEC = 10;
const PORTAL_STRUCTURE_ORIGIN = "-6 81 -11";
const RAID_OPEN_SIGN_ID = "pa:end_raid_open_sign";
const RAID_OPEN_SIGN_POSITION = { x: 5.5, y: 106, z: 0.5 };
const RAID_MAINMAP_FOG_ID = "pa:raid_mainmap_fog";
const RAID_MAINMAP_FOG_LAYER = "pa_raid_mainmap_fog";
const PORTAL_LIGHT_POSITIONS = [
    [-8, 79, 0], [-4, 79, -9], [5, 79, -13], [14, 79, -9],
    [18, 79, 0], [14, 79, 9], [5, 79, 13], [-4, 79, 9],
];

const END_SPAWN = {
    x: 100.5,
    y: 50,
    z: 0.5
};

const DRAGON_SPAWN = { x: 0.5, y: 110, z: 0.5 };
const SHIELD_CENTER = { x: 0.5, y: 80, z: 0.5 };
const DRAGON_SPAWN_DELAY_TICKS = 20;
const RAID_WAVE_INTERVAL_MS = 10_000;
const RAID_FIELD_MARK_OFFSET_TICKS = 60;
const RAID_FIELD_MARK_LAYOUT_COUNT = 3;
const RAID_SPAWN_TAG = "pa_raid_spawn";
const RAID_WAVE_MOB_LIMIT = 3;
const EXIT_PORTAL_MIN = { x: -6, y: 61, z: -5 };
const EXIT_PORTAL_MAX = { x: 6, y: 66, z: 6 };
const EXIT_PORTAL_CENTER = { x: 0.5, y: 64, z: 1 };
const EXIT_PORTAL_EXEMPT_TYPES = new Set(["minecraft:player", "minecraft:armor_stand", "minecraft:npc"]);
const RAID_JUMP_PAD = { x: 90, y: 51, z: 0 };
const RAID_JUMP_PAD_RADIUS = 4;
const RAID_JUMP_FORWARD_SPEED = 4.08;
const RAID_JUMP_UP_SPEED = 2.28;
const RAID_SAFE_RADIUS = 15;
const RAID_FIELD_CENTER = { x: 0, y: 62, z: 0 };

const PORTAL_POS1 = {
    x: -26,
    y: 173,
    z: -14
};

const PORTAL_POS2 = {
    x: -22,
    y: 173,
    z: -10
};


const MAIN_ISLAND_CENTER = { x: 0, y: 73, z: 0 };
const MAIN_ISLAND_RADIUS = 130;

let pendingDragonCycle;
let pendingCloseRun;
let nextRaidWaveAt;
let raidFieldMarkLayout = 0;
const exitPortalCandidates = new Map();
let playersOnRaidJumpPad = new Set();
const raidJumpLandings = new Map();
let renderedOpening;

const damageMap = new Map();
const MIN_DAMAGE = 20; // 보상은 이 피해량을 초과해야 지급

/*
|--------------------------------------------------------------------------
| Dynamic Property
|--------------------------------------------------------------------------
*/

const DP_OPEN = "end_open";
const DP_OPEN_TIME = "end_open_time";
const DP_CLOSING = "end_closing";
const DP_OPENING_AT = "end_opening_at";
const DP_LAST_SCHEDULED_OPEN = "end_last_scheduled_open";
const DP_DRAGON_STARTED_FOR = "end_dragon_started_for";
const DP_DRAGON_HEALED_FOR = "end_dragon_healed_for";
const DP_EXIT_PORTAL_RESTORED = "end_exit_portal_restored";
const DP_RAID_WAVE_MOBS = "end_raid_wave_mobs";
const DP_RAID_PREVIOUS_MOB_GRIEFING = "end_raid_previous_mob_griefing";
const DP_MOB_GRIEFING_ENABLED = "end_mob_griefing_enabled";

/*
|--------------------------------------------------------------------------
| 상태 함수
|--------------------------------------------------------------------------
*/

function isEndOpen() {
    return world.getDynamicProperty(DP_OPEN) === true;
}

function setEndOpen(value) {
    world.setDynamicProperty(DP_OPEN, value);
}

function disableMobGriefingForEndRaid() {
    try {
        if (world.getDynamicProperty(DP_RAID_PREVIOUS_MOB_GRIEFING) === undefined) {
            world.setDynamicProperty(DP_RAID_PREVIOUS_MOB_GRIEFING, world.gameRules.mobGriefing);
        }
        world.gameRules.mobGriefing = false;
    } catch (e) {
        console.warn("[EndRaid] mobGriefing 비활성화 실패: " + e);
    }
}

function restoreMobGriefingAfterEndRaid() {
    try {
        const prev = world.getDynamicProperty(DP_RAID_PREVIOUS_MOB_GRIEFING);
        if (typeof prev === "boolean") {
            world.gameRules.mobGriefing = prev;
        }
        world.setDynamicProperty(DP_RAID_PREVIOUS_MOB_GRIEFING, undefined);
    } catch (e) {
        console.warn("[EndRaid] mobGriefing 복구 실패: " + e);
    }
}

// 서버 시작/리로드 시 엔드 개방 상태에 맞춰 mobGriefing 동기화
system.run(() => {
    if (isEndOpen()) {
        disableMobGriefingForEndRaid();
        return;
    }
    if (world.getDynamicProperty(DP_RAID_PREVIOUS_MOB_GRIEFING) !== undefined) {
        restoreMobGriefingAfterEndRaid();
    }
    if (world.getDynamicProperty(DP_MOB_GRIEFING_ENABLED)) return;
    world.gameRules.mobGriefing = true;
    world.setDynamicProperty(DP_MOB_GRIEFING_ENABLED, true);
});

function getOpenTime() {
    return Number(world.getDynamicProperty(DP_OPEN_TIME) ?? 0);
}

function setOpenTime(time) {
    world.setDynamicProperty(DP_OPEN_TIME, time);
}

function isClosing() {
    return world.getDynamicProperty(DP_CLOSING) === true;
}

function setClosing(value) {
    world.setDynamicProperty(DP_CLOSING, value);
}

/*
|--------------------------------------------------------------------------
| 공지
|--------------------------------------------------------------------------
*/

function announce(message) {
    world.sendMessage(`§6[엔드 레이드] §r${message}`);
}

/*
|--------------------------------------------------------------------------
| 엔드 오픈
|--------------------------------------------------------------------------
*/

function getOpeningAt() {
    return world.getDynamicProperty(DP_OPENING_AT);
}

function getOpeningSecond(openAt, now) {
    return Math.floor((now - openAt + OPENING_LEAD_SEC * 1000) / 1000);
}

function getRaidFogStep(now = Date.now()) {
    if (isEndOpen()) return OPENING_FOG_SEC;
    const openAt = getOpeningAt();
    if (openAt === undefined) return 0;
    return Math.max(0, Math.min(OPENING_FOG_SEC, getOpeningSecond(openAt, now)));
}

function syncRaidMainmapFog(player, step = getRaidFogStep()) {
    if (!player.isValid) return;
    // Fog layers persist on reconnect. Remove our layer before applying it again.
    try { player.runCommand("fog @s remove " + RAID_MAINMAP_FOG_LAYER); } catch {}
    if (step === 0 || player.dimension.id !== MAINMAP_DIMENSION_ID) return;

    const fogId = step === OPENING_FOG_SEC ? RAID_MAINMAP_FOG_ID : RAID_MAINMAP_FOG_ID + "_" + step;
    try {
        player.runCommand("fog @s push " + fogId + " " + RAID_MAINMAP_FOG_LAYER);
    } catch (error) {
        console.warn("[EndRaid] 광장 안개 적용 실패: " + error);
    }
}

function setPortalLights(dimension, blockId, positions = PORTAL_LIGHT_POSITIONS, soundId) {
    for (const [x, y, z] of positions) {
        try {
            dimension.runCommand("setblock " + x + " " + y + " " + z + " " + blockId);
        } catch (error) {
            console.warn("[EndRaid] 조명 변경 실패 (" + x + ", " + y + ", " + z + "): " + error);
            continue;
        }
        if (!soundId) continue;
        try {
            const location = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
            dimension.playSound(soundId, location, { volume: 1.2 });
        } catch (error) {
            console.warn("[EndRaid] 신호기 소리 재생 실패: " + error);
        }

        const pitch = 0.8 + Math.random() * 0.4;
        for (const player of dimension.getPlayers()) {
            try {
                player.playSound("meditation.bell", { location: player.location, volume: 1.2, pitch });
            } catch (error) {
                console.warn("[EndRaid] 종소리 재생 실패: " + error);
            }
        }
    }
}

function syncRaidOpenSign(mainmap) {
    try {
        if (isEndOpen()) {
            if (!mainmap.getBlock(RAID_OPEN_SIGN_POSITION)) return;
            const [sign, ...duplicates] = mainmap.getEntities({ type: RAID_OPEN_SIGN_ID });
            for (const duplicate of duplicates) duplicate.remove();
            if (!sign) {
                mainmap.spawnEntity(RAID_OPEN_SIGN_ID, RAID_OPEN_SIGN_POSITION);
            } else {
                const { x, y, z } = sign.location;
                const target = RAID_OPEN_SIGN_POSITION;
                if (x !== target.x || y !== target.y || z !== target.z) sign.teleport(target);
            }
        } else {
            for (const sign of mainmap.getEntities({ type: RAID_OPEN_SIGN_ID })) sign.remove();
        }
    } catch (error) {
        if (error.name !== "LocationInUnloadedChunkError") {
            console.warn("[EndRaid] 개방 안내판 갱신 실패: " + error);
        }
    }
}

function healRaidDragonOnOpen(dragon) {
    const cycle = getOpenTime();
    try {
        if (dragon.getDynamicProperty(DP_DRAGON_HEALED_FOR) === cycle) return;
        const health = dragon.getComponent("minecraft:health");
        if (!health || health.currentValue <= 0) return;
        health.setCurrentValue(health.effectiveMax);
        dragon.setDynamicProperty(DP_DRAGON_HEALED_FOR, cycle);
    } catch (error) {
        console.warn("[EndRaid] 개방 시 드래곤 체력 회복 실패: " + error);
    }
}

function openEnd() {

    if (isEndOpen()) return;

    setEndOpen(true);
    setClosing(false);
    setOpenTime(Date.now());
    disableMobGriefingForEndRaid();
    world.setDynamicProperty(DP_OPENING_AT, undefined);
    renderedOpening = undefined;

    damageMap.clear();
    
    


    announce("엔드 차원이 개방되었습니다!");
    announce("제한 시간은 1시간입니다.");

    const overworld =
        world.getDimension("minecraft:overworld");

    const end =
        world.getDimension("minecraft:the_end");

    for (const dragon of end.getEntities({ type: "minecraft:ender_dragon" })) healRaidDragonOnOpen(dragon);

    const mainmap = world.getDimension(MAINMAP_DIMENSION_ID);

    // 포탈 생성
    try {
        mainmap.runCommand("structure load mystructure:fountain_end " + PORTAL_STRUCTURE_ORIGIN);

        overworld.runCommand(
        `setblock 4 189 39 air`
        );

        overworld.runCommand(
        `setblock 4 189 39 stone_brick_wall`
        );
    } catch (e) {
        world.sendMessage(`§c구조물 불러오기 실패: ${e}`);
    }

    
    setPortalLights(mainmap, "minecraft:beacon");
    syncRaidOpenSign(mainmap);
    for (const player of mainmap.getPlayers()) syncRaidMainmapFog(player);

    for (const player of mainmap.getPlayers()) {
        try {
            player.playSound("mob.enderdragon.growl", { location: player.location, volume: 0.65 });
        } catch (error) {
            console.warn("[EndRaid] 개방 포효 재생 실패: " + error);
        }
        try {
            player.runCommand("camerashake add @s 2 0.3 positional");
        } catch (error) {
            console.warn("[EndRaid] 개방 카메라 흔들림 적용 실패: " + error);
        }
    }
}

/*
|--------------------------------------------------------------------------
| 엔드 종료
|--------------------------------------------------------------------------
*/

function closeEnd(reason) {
    if (pendingCloseRun !== undefined) {
        system.clearRun(pendingCloseRun);
        pendingCloseRun = undefined;
    }

    if (!isEndOpen()) {
        cancelEndOpening();
        return;
    }

    setEndOpen(false);
    setClosing(false);
    restoreMobGriefingAfterEndRaid();
    nextRaidWaveAt = undefined;
    raidFieldMarkLayout = 0;
    world.setDynamicProperty(DP_RAID_WAVE_MOBS, undefined);

    

    sessions.clear();   // ← 세션 상태 초기화

    // ▼ 드래곤 풀피 회복 ▼
    try {
        const endDim = world.getDimension("minecraft:the_end");
        for (const entity of endDim.getEntities({ tags: [RAID_SPAWN_TAG] })) entity.remove();
        const dragons = endDim.getEntities({ type: "minecraft:ender_dragon" });
        for (const dragon of dragons) {
            const health = dragon.getComponent("minecraft:health");
            if (health) {
                health.setCurrentValue(health.effectiveMax);
            }
            dragon.nameTag = ""; // 혹시 Shield/Groggy 네임태그 남아있으면 초기화
        }
    } catch (e) {}

    const mainmap = world.getDimension(MAINMAP_DIMENSION_ID);
    syncRaidOpenSign(mainmap);

    for (const player of world.getAllPlayers()) {

        clearLegacyRaidPoison(player);
        if (player.dimension.id === MAINMAP_DIMENSION_ID) syncRaidMainmapFog(player);

        if (player.dimension.id !== "minecraft:the_end") continue;

        try {

            player.teleport(MAINMAP_SPAWN, { dimension: mainmap, rotation: MAINMAP_ROTATION });

        } catch {}
    }

    announce(`§c엔드가 폐쇄되었습니다. (${reason})`);

    try {
        mainmap.runCommand("structure load mystructure:fountain " + PORTAL_STRUCTURE_ORIGIN);
    } finally {
        setPortalLights(mainmap, "minecraft:sea_lantern");
    }

}

/*
|--------------------------------------------------------------------------
| 종료 예약
|--------------------------------------------------------------------------
*/

function scheduleClose(reason) {


    if (!isEndOpen()) {
        
        return;
    }

    if (isClosing()) {
       
        return;
    }

    setClosing(true);

    announce(reason);
    announce("§c1분 후 엔드 차원이 폐쇄됩니다.");

    pendingCloseRun = system.runTimeout(() => {
        pendingCloseRun = undefined;
        closeEnd(reason);
    }, 20 * 60);
}

/*
|--------------------------------------------------------------------------
| 일요일 20시 자동 오픈
|--------------------------------------------------------------------------
*/

function beginEndOpening(openAt = Date.now() + OPENING_LEAD_SEC * 1000) {
    if (isEndOpen() || getOpeningAt() !== undefined) return;
    world.setDynamicProperty(DP_OPENING_AT, openAt);
    renderedOpening = undefined;
    world.sendMessage("§u광장 분수대에 수상한 기운이 감돕니다...");
}

function cancelEndOpening() {
    if (getOpeningAt() === undefined) return;
    world.setDynamicProperty(DP_OPENING_AT, undefined);
    renderedOpening = undefined;
    const mainmap = world.getDimension(MAINMAP_DIMENSION_ID);
    setPortalLights(mainmap, "minecraft:sea_lantern");
    for (const player of mainmap.getPlayers()) syncRaidMainmapFog(player, 0);
    announce("엔드 개방 연출이 취소되었습니다.");
}

function advanceEndOpening(now) {
    const openAt = getOpeningAt();
    if (openAt === undefined || isEndOpen()) return;
    if (now >= openAt) {
        openEnd();
        return;
    }

    if (renderedOpening?.openAt !== openAt) renderedOpening = { openAt, fogStep: 0, lightCount: 0 };
    const second = getOpeningSecond(openAt, now);
    const fogStep = getRaidFogStep(now);
    // The first beacon is placed at second 11, then one per second in the listed order.
    const lightCount = Math.min(PORTAL_LIGHT_POSITIONS.length, Math.max(0, second - OPENING_FOG_SEC));
    if (fogStep === renderedOpening.fogStep && lightCount === renderedOpening.lightCount) return;

    const mainmap = world.getDimension(MAINMAP_DIMENSION_ID);
    if (fogStep !== renderedOpening.fogStep) {
        for (const player of mainmap.getPlayers()) syncRaidMainmapFog(player, fogStep);
        renderedOpening.fogStep = fogStep;
    }
    if (lightCount > renderedOpening.lightCount) {
        const nextLights = PORTAL_LIGHT_POSITIONS.slice(renderedOpening.lightCount, lightCount);
        setPortalLights(mainmap, "minecraft:beacon", nextLights, "beacon.activate");
        renderedOpening.lightCount = lightCount;
    }
}

function tickEndOpening(now) {
    const kst = new Date(now + KST_OFFSET_MS);
    if (kst.getUTCDay() === OPEN_DAY) {
        const scheduledAt = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), OPEN_HOUR, OPEN_MINUTE) - KST_OFFSET_MS;
        if (now >= scheduledAt - OPENING_LEAD_SEC * 1000 && now < scheduledAt + 60000
            && world.getDynamicProperty(DP_LAST_SCHEDULED_OPEN) !== scheduledAt) {
            beginEndOpening(scheduledAt);
            world.setDynamicProperty(DP_LAST_SCHEDULED_OPEN, scheduledAt);
        }
    }
    advanceEndOpening(now);
}

system.runInterval(() => tickEndOpening(Date.now()), 10);

export function isInRaidSafeZone(entity) {
    if (!entity.isValid || entity.dimension.id !== CONFIG.DIMENSION_ID) return false;
    const { x, y, z } = entity.location;
    return (x - RAID_JUMP_PAD.x) ** 2 + (y - RAID_JUMP_PAD.y) ** 2 + (z - RAID_JUMP_PAD.z) ** 2
        <= RAID_SAFE_RADIUS ** 2;
}

world.beforeEvents.entityHurt.subscribe(event => {
    const { hurtEntity, damageSource } = event;
    if (hurtEntity.typeId !== "minecraft:player") return;
    const jumpFall = damageSource.cause === EntityDamageCause.fall
        && hurtEntity.dimension.id === CONFIG.DIMENSION_ID
        && raidJumpLandings.delete(hurtEntity.id);
    if (jumpFall || isInRaidSafeZone(hurtEntity)) event.cancel = true;
});

system.runInterval(() => {
    if (!isEndOpen()) {
        playersOnRaidJumpPad.clear();
        raidJumpLandings.clear();
        return;
    }

    const end = world.getDimension(CONFIG.DIMENSION_ID);
    const tick = system.currentTick;
    for (const [playerId, landing] of raidJumpLandings) {
        const player = world.getEntity(playerId);
        if (!player?.isValid || player.dimension.id !== end.id) {
            raidJumpLandings.delete(playerId);
            continue;
        }
        // Keep protection through the landing tick, even if ground contact is reported first.
        landing.groundedTicks = player.isOnGround && tick >= landing.launchTick + 5
            ? landing.groundedTicks + 1
            : 0;
        if (landing.groundedTicks >= 2) raidJumpLandings.delete(playerId);
    }

    const nearbyPlayers = new Set();
    for (const player of end.getPlayers({ location: RAID_JUMP_PAD, maxDistance: RAID_JUMP_PAD_RADIUS })) {
        nearbyPlayers.add(player.id);
        if (playersOnRaidJumpPad.has(player.id)) continue;

        const yaw = player.getRotation().y * Math.PI / 180;
        const velocity = player.getVelocity();
        player.applyImpulse({
            x: -Math.sin(yaw) * RAID_JUMP_FORWARD_SPEED - velocity.x,
            y: RAID_JUMP_UP_SPEED - velocity.y,
            z: Math.cos(yaw) * RAID_JUMP_FORWARD_SPEED - velocity.z,
        });
        raidJumpLandings.set(player.id, { launchTick: tick, groundedTicks: 0 });
    }
    playersOnRaidJumpPad = nearbyPlayers;
}, 1);

// Reconcile after a restart or when the plaza chunk becomes available.
system.runInterval(() => syncRaidOpenSign(world.getDimension(MAINMAP_DIMENSION_ID)), 40);

/*
|--------------------------------------------------------------------------
| 1시간 제한
|--------------------------------------------------------------------------
*/

system.runInterval(() => {

    if (!isEndOpen()) return;
    if (isClosing()) return;

    const elapsed =
        Date.now() - getOpenTime();

    if (
        elapsed >=
        60 * 60 * 1000
    ) {

        scheduleClose(
            "운영 시간이 종료되었습니다."
        );
    }

}, 20 * 10);

/*
|--------------------------------------------------------------------------
| 드래곤 처치
|--------------------------------------------------------------------------
*/
function getRaidAttacker(damageSource) {
    const { damagingEntity, damagingProjectile } = damageSource;
    if (damagingEntity?.typeId === "minecraft:player") return damagingEntity;

    try {
        const projectile = damagingProjectile ?? damagingEntity;
        const owner = projectile?.getComponent("minecraft:projectile")?.owner;
        if (owner?.typeId === "minecraft:player") return owner;
    } catch {
        // An impact may already have removed the projectile.
    }
}

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource, damage }) => {
    if (!isEndOpen() || hurtEntity.typeId !== "minecraft:ender_dragon" || hurtEntity.dimension.id !== "minecraft:the_end") return;
    if (!Number.isFinite(damage) || damage <= 0) return;

    const attacker = getRaidAttacker(damageSource);
    if (!attacker) return;
    const name = attacker.name;
    damageMap.set(name, (damageMap.get(name) ?? 0) + damage);
});

world.afterEvents.entityDie.subscribe((event) => {
    if (!isEndOpen() || event.deadEntity.typeId !== "minecraft:ender_dragon" || event.deadEntity.dimension.id !== "minecraft:the_end") return;
    world.setDynamicProperty(DP_DRAGON_STARTED_FOR, getOpenTime());

    const overworld =
        world.getDimension(
            "minecraft:overworld"
        );

    const ranking =
        [...damageMap.entries()]
            .sort(
                (a, b) =>
                    b[1] - a[1]
            );

    world.sendMessage(
        "§6===== 엔드 레이드 결과 =====\n\n§r--------------------"
    );

    let place = 1;

    for (const [name, damage] of ranking) {

            if (damage <= MIN_DAMAGE) {

        const player = world.getPlayers({
            name: name
        })[0];

        if (player) {

            player.sendMessage(
                "§c데미지 20을 초과하지 못하여 보상이 주어지지 않습니다.\n§7다음에 다시 도전하세요!"
            );

        }

        continue;
    }

        const money =
            Math.floor(
                damage * 1000
            );

        const gem =
            Math.floor(
                damage * 10
            );

        try {

            overworld.runCommand(
                `scoreboard players add "${name}" Money ${money}`
            );

            overworld.runCommand(
                `scoreboard players add "${name}" Gem ${gem}`
            );

            overworld.runCommand(
                `give "${name}" nether_star 1`
            );

            overworld.runCommand(
                `give "${name}" netherite_ingot 1`
            );

            overworld.runCommand(
                `give "${name}" pa:end_capsule 1`
            );

            const rewardedPlayer = world.getPlayers({ name })[0];
            if (rewardedPlayer) recordMainQuestEvent(rewardedPlayer, "end_raid_reward");


        } catch {}

        let medal = "§7";

        if (place === 1)
            medal = "";

        else if (place === 2)
            medal = "";

        else if (place === 3)
            medal = "";

        world.sendMessage(
            `${medal} §e${place}위 §f${name}\n\n` +
            `§7피해량 §f${damage.toFixed(2)}\n` +
            ` §f+${money}\n` +
            ` §f+${gem} \n` +
            ` §f엔드 보물 상자 x1\n
            --------------------`
        );

        place++;
    }

    damageMap.clear();

    scheduleClose(
        "엔더 드래곤이 처치되었습니다."
    );

});


/*
|--------------------------------------------------------------------------
| 엔드 입장 차단
|--------------------------------------------------------------------------
*/

function raidSpawnCycleTag() {
    return `pa_raid_spawn_${getOpenTime()}`;
}

function spawnRaidCrystals(dimension, ...tags) {
    let count = 0;
    for (const pos of CONFIG.CRYSTAL_POSITIONS) {
        try {
            const location = { x: pos.x + 0.5, y: pos.y, z: pos.z + 0.5 };
            const crystal = dimension.spawnEntity(CONFIG.CRYSTAL_TYPE_ID, location);
            for (const tag of tags) crystal.addTag(tag);
            count++;
        } catch (error) {
            console.warn(`크리스탈 소환 실패 (${pos.x},${pos.y},${pos.z}): ${error}`);
        }
    }
    return count;
}

// Restore any blocks left hidden by the previous portal-switching behavior once.
system.runInterval(() => {
    if (world.getDynamicProperty(DP_EXIT_PORTAL_RESTORED)) return;
    const end = world.getDimension(CONFIG.DIMENSION_ID);
    if (end.getPlayers().length === 0) return;
    try {
        end.fillBlocks(new BlockVolume(EXIT_PORTAL_MIN, EXIT_PORTAL_MAX), "minecraft:end_portal", {
            blockFilter: { includeTypes: ["minecraft:structure_void"] },
        });
        world.setDynamicProperty(DP_EXIT_PORTAL_RESTORED, true);
    } catch (error) {
        if (error.name !== "UnloadedChunksError" && error.name !== "LocationInUnloadedChunkError") {
            console.warn("[EndRaid] 출구 포탈 복구 실패: " + error);
        }
    }
}, 20 * 5);

function isOnEndExitPortal(entity) {
    if (!entity.typeId.startsWith("minecraft:") || EXIT_PORTAL_EXEMPT_TYPES.has(entity.typeId)) return false;
    const { x, y, z } = entity.location;
    const feet = { x: Math.floor(x), y: Math.floor(y - 0.125), z: Math.floor(z) };
    if (feet.x < EXIT_PORTAL_MIN.x || feet.x > EXIT_PORTAL_MAX.x ||
        feet.y < EXIT_PORTAL_MIN.y - 1 || feet.y > EXIT_PORTAL_MAX.y ||
        feet.z < EXIT_PORTAL_MIN.z || feet.z > EXIT_PORTAL_MAX.z) return false;
    try {
        const block = entity.dimension.getBlock(feet);
        return block?.typeId === "minecraft:end_portal" ||
            (Math.floor(y) !== feet.y && entity.dimension.getBlock({ ...feet, y: Math.floor(y) })?.typeId === "minecraft:end_portal");
    } catch (error) {
        if (error.name !== "LocationInUnloadedChunkError") throw error;
        return false;
    }
}

world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
    if (removedEntity.isValid && removedEntity.dimension.id === CONFIG.DIMENSION_ID && isOnEndExitPortal(removedEntity)) {
        exitPortalCandidates.set(removedEntity.id, system.currentTick + 20);
    }
});

system.runInterval(() => {
    const end = world.getDimension(CONFIG.DIMENSION_ID);
    if (!isEndOpen() && exitPortalCandidates.size === 0) return;
    const tick = system.currentTick;
    for (const [id, expiresAt] of exitPortalCandidates) {
        const entity = world.getEntity(id);
        if (entity?.isValid && entity.dimension.id !== end.id) {
            exitPortalCandidates.delete(id);
            entity.remove();
        } else if (tick >= expiresAt || entity?.isValid) {
            exitPortalCandidates.delete(id);
        }
    }
    if (!isEndOpen() || end.getPlayers().length === 0) return;
    for (const entity of end.getEntities({ location: EXIT_PORTAL_CENTER, maxDistance: 10 })) {
        if (entity.isValid && isOnEndExitPortal(entity)) exitPortalCandidates.set(entity.id, tick + 20);
    }
}, 2);

function queueRaidDragon(end) {
    const cycle = getOpenTime();
    if (isClosing() || pendingDragonCycle === cycle || world.getDynamicProperty(DP_DRAGON_STARTED_FOR) === cycle) return;
    pendingDragonCycle = cycle;

    // Give the first entrant time to load the island and any existing dragon.
    system.runTimeout(() => {
        try {
            if (!isEndOpen() || isClosing() || getOpenTime() !== cycle
                || world.getDynamicProperty(DP_DRAGON_STARTED_FOR) === cycle || end.getPlayers().length === 0) return;

            const dragons = end.getEntities({ type: "minecraft:ender_dragon" });
            if (dragons.length === 0) {
                dragons.push(end.spawnEntity("minecraft:ender_dragon", DRAGON_SPAWN));
            }
            for (const dragon of dragons) healRaidDragonOnOpen(dragon);
            world.setDynamicProperty(DP_DRAGON_STARTED_FOR, cycle);
            nextRaidWaveAt = Date.now() + RAID_WAVE_INTERVAL_MS;
            spawnRaidCrystals(end, RAID_SPAWN_TAG, raidSpawnCycleTag());
        } catch (error) {
            console.warn("[EndRaid] 드래곤 소환 확인 실패: " + error);
        } finally {
            if (pendingDragonCycle === cycle) pendingDragonCycle = undefined;
        }
    }, DRAGON_SPAWN_DELAY_TICKS);
}

function getRaidWaveMobs() {
    return JSON.parse(world.getDynamicProperty(DP_RAID_WAVE_MOBS) ?? "{}");
}

system.runInterval(() => {
    if (!isEndOpen() || isClosing() || world.getDynamicProperty(DP_DRAGON_STARTED_FOR) !== getOpenTime()) return;

    const now = Date.now();
    nextRaidWaveAt ??= now + RAID_WAVE_INTERVAL_MS;
    if (now < nextRaidWaveAt) return;
    nextRaidWaveAt = now + RAID_WAVE_INTERVAL_MS;

    const end = world.getDimension(CONFIG.DIMENSION_ID);
    const cycleTag = raidSpawnCycleTag();
    const waveMobs = getRaidWaveMobs();
    if (world.getDynamicProperty(DP_RAID_WAVE_MOBS) === undefined) {
        // Earlier versions did not record which player each wave mob belonged to.
        for (const entity of end.getEntities({ tags: [RAID_SPAWN_TAG], excludeTypes: [CONFIG.CRYSTAL_TYPE_ID] })) {
            entity.remove();
        }
    }

    for (const player of end.getPlayers()) {
        if (player.getGameMode() === GameMode.Creative || isInRaidSafeZone(player)) continue;
        const roll = Math.random();
        const type = roll < 0.6 ? "minecraft:zombie" : roll < 0.95 ? "minecraft:bogged" : "minecraft:ravager";
        try {
            const monster = end.spawnEntity(type, player.location);
            monster.nameTag = "§kaa";
            monster.addTag(RAID_SPAWN_TAG);
            monster.addTag(cycleTag);
            const mobIds = waveMobs[player.id] ??= [];
            mobIds.push(monster.id);
            while (mobIds.length > RAID_WAVE_MOB_LIMIT) {
                const oldest = world.getEntity(mobIds.shift());
                if (oldest?.isValid) oldest.remove();
            }
        } catch (error) {
            console.warn("[EndRaid] 몬스터 소환 실패: " + error);
        }
    }
    world.setDynamicProperty(DP_RAID_WAVE_MOBS, JSON.stringify(waveMobs));
    const cycle = getOpenTime();
    system.runTimeout(() => tryCastRaidFieldMark(end, cycle), RAID_FIELD_MARK_OFFSET_TICKS);
}, 20);

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!deadEntity?.isValid || deadEntity.dimension.id !== CONFIG.DIMENSION_ID || !deadEntity.hasTag(RAID_SPAWN_TAG)) return;
    const waveMobs = getRaidWaveMobs();
    for (const [playerId, mobIds] of Object.entries(waveMobs)) {
        const index = mobIds.indexOf(deadEntity.id);
        if (index === -1) continue;
        mobIds.splice(index, 1);
        if (mobIds.length === 0) delete waveMobs[playerId];
        world.setDynamicProperty(DP_RAID_WAVE_MOBS, JSON.stringify(waveMobs));
        break;
    }
}, { entityTypes: ["minecraft:zombie", "minecraft:bogged", "minecraft:ravager"] });

world.afterEvents.entityItemDrop.subscribe(({ items }) => {
    // Some event payloads do not expose an iterable item list.
    const drops = items?.typeId === "minecraft:item" ? [items] : Array.from(items ?? []);
    for (const item of drops) {
        if (item?.isValid && item.typeId === "minecraft:item") item.remove();
    }
}, { entityFilter: { tags: [RAID_SPAWN_TAG] } });

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (entity.isValid && entity.typeId === "minecraft:enderman" && entity.dimension.id === CONFIG.DIMENSION_ID) {
        entity.remove();
    }
});

world.afterEvents.playerDimensionChange.subscribe((event) => {
    if (event.fromDimension.id === MAINMAP_DIMENSION_ID || event.toDimension.id === MAINMAP_DIMENSION_ID) {
        syncRaidMainmapFog(event.player);
    }

    // 엔드가 아니면 아무것도 하지 않음
    if (event.toDimension.id !== "minecraft:the_end") return;

    if (isEndOpen()) {
        queueRaidDragon(event.toDimension);
        return;
    }

    system.run(() => {
        const { player } = event;
        if (!player.isValid || player.dimension.id !== event.toDimension.id) return;
        if (isEndOpen()) {
            queueRaidDragon(event.toDimension);
            return;
        }

        try {
            player.teleport(MAINMAP_SPAWN, {
                dimension: world.getDimension(MAINMAP_DIMENSION_ID),
                rotation: MAINMAP_ROTATION,
            });
            player.sendMessage(
                "§c현재 엔드는 봉인되어 있습니다.\n§7(매주 일요일 오후 8시에 오픈됩니다.)"
            );

        } catch {}
    });
});

/*
|--------------------------------------------------------------------------
| 엔드 시티 진입 차단
|--------------------------------------------------------------------------
*/

system.runInterval(() => {
    if (!isEndOpen()) return;

    const theEnd = world.getDimension("minecraft:the_end");
    for (const player of theEnd.getPlayers()) {
        const { x, y, z } = player.location;
        const distanceSq = (x - MAIN_ISLAND_CENTER.x) ** 2
            + (y - MAIN_ISLAND_CENTER.y) ** 2
            + (z - MAIN_ISLAND_CENTER.z) ** 2;
        if (distanceSq <= MAIN_ISLAND_RADIUS ** 2) continue;

        player.teleport(END_SPAWN, { dimension: theEnd, keepVelocity: false });
        player.sendMessage("§c엔드 레이드 범위를 벗어나 스폰으로 이동했습니다.");
    }
}, 5);

/*
|--------------------------------------------------------------------------
| 서버 재시작 대응
|--------------------------------------------------------------------------
*/

system.run(() => {

    if (!isEndOpen()) return;

    const elapsed =
        Date.now() - getOpenTime();

    if (
        elapsed >=
        60 * 60 * 1000
    ) {

        scheduleClose(
            "운영 시간이 종료되었습니다."
        );
    }
});

system.run(() => {
    for (const player of world.getPlayers({ tags: ["OP"] })) {
        player.sendMessage(`OPEN=${isEndOpen()}`);
    }
});


world.afterEvents.chatSend.subscribe((event) => {

    if (event.message !== "!endclose") return;

    event.cancel = true;

    if (!event.sender.hasTag("OP")) {
        event.sender.sendMessage("§c권한이 없습니다.");
        return;
    }

    closeEnd("디버그 종료");
});

world.afterEvents.chatSend.subscribe((event) => {

    if (event.message !== "!endopen") return;

    event.cancel = true;

    if (!event.sender.hasTag("OP")) {
        event.sender.sendMessage("§c권한이 없습니다.");
        return;
    }

    beginEndOpening();
});











/*
|--------------------------------------------------------------------------
| 필살기
|--------------------------------------------------------------------------
*/




// ─────────────────────────────
// 설정
// ─────────────────────────────
const CONFIG = {
        DRAGON_TYPE_ID: "minecraft:ender_dragon",
        CRYSTAL_TYPE_ID: "minecraft:ender_crystal",
        CRYSTAL_TAG: "phase2_shield_crystal",
        DIMENSION_ID: "minecraft:the_end",

        PHASE2_HP_RATIO: 0.30,       // 이 비율 이하로 떨어지면 트리거
        SHIELD_RADIUS: 20,           // 보호막 반경
        SHIELD_DURATION_SEC: 40,     // 제한시간
        GROGGY_DURATION_SEC: 15,     // 그로기 지속시간
        GROGGY_DAMAGE_MULT_MIN: 1.5, // 그로기 중 받는 피해 배율
        GROGGY_DAMAGE_MULT_MAX: 2.0,

        FAIL_HP_RECOVER_RATIO: 0.30, // 실패 시 회복량(최대체력 대비 %)
        RETRY_COOLDOWN_SEC: 1,      // 실패 후 재시도 가능까지 쿨다운
        SHIELD_DAMAGE_REDUCTION: 0.05,

        UI_MODE: "bossbar",          // "bossbar" | "actionbar"

        CRYSTAL_POSITIONS: [
            { x: -33, y: 76, z: 24 },
            { x: -11, y: 76, z: 39 },
            { x: 12,  y: 76, z: 39 },
            { x: 33,  y: 76, z: 24 },
            { x: 42,  y: 76, z: 0 },
            { x: 33,  y: 76, z: -24 },
            { x: 12,  y: 76, z: -39 },
            { x: -12, y: 76, z: -39 },
            { x: -33, y: 76, z: -24 },
            { x: -42, y: 76, z: 0 },
            
        ],
        ZOMBIE_TAG: "phase2_shield_zombie",
        ZOMBIE_WITHER_RADIUS: 3,          // 좀비 주위 3칸
        ZOMBIE_WITHER_AMPLIFIER: 1,       // 위더 레벨 2
        ZOMBIE_HIT_SLOW_SEC: 2,           // 공격 시 그로기 지속시간
        ZOMBIE_HIT_SLOW_AMPLIFIER: 255,   // 슬로우니스 255
        MARK_RADIUS: 12,
        MARK_HEIGHT: 4,
        MARK_DELAY_TICKS: 54,
        MARK_DAMAGE: 19,
        get BREATH_RADIUS() { return this.MARK_RADIUS * 0.7; },
        BREATH_DURATION_TICKS: 60,
        BREATH_INTERVAL_TICKS: 20,
        BREATH_DAMAGE: 2,
        LEGACY_POISON_TAG: "phase2_cursed_poison",


        };

        // 드래곤 id -> 세션 상태
        // state: "idle" | "shield" | "groggy" | "cooldown"
        const sessions = new Map();

        function randRange(min, max) {
        return min + Math.random() * (max - min);
        }

        function getHpRatio(entity) {
        const hp = entity.getComponent("minecraft:health");
        if (!hp) return 1;
        return hp.currentValue / hp.effectiveMax;
        }

        function getSession(dragon) {
        let s = sessions.get(dragon.id);
        if (!s) {
            s = {
            state: "idle",
            remainingCrystals: 0,
            sessionTag: null,
            shieldDeadline: 0,
            shieldTicksLeft: 0,
            groggyTicksLeft: 0,
            cooldownTicksLeft: 0,
            originalNameTag: dragon.nameTag,
            lockLocation: null,
            triggeredOnce: false, // 성공 시 영구적으로 다시 안 뜨게
            };
            sessions.set(dragon.id, s);
        }
        return s;
        }

        // ─────────────────────────────
        // 트리거 감시 (0.5초마다)
        // ─────────────────────────────
        system.runInterval(() => {
        if (!isEndOpen()) return;
        const dim = world.getDimension(CONFIG.DIMENSION_ID);
        const dragons = dim.getEntities({ type: CONFIG.DRAGON_TYPE_ID });

        for (const dragon of dragons) {
            if (!dragon.isValid) continue;
            const s = getSession(dragon);

            if (s.state === "cooldown") {
                s.cooldownTicksLeft -= 10;
                if (s.cooldownTicksLeft <= 0) s.state = "idle";
                continue;
            }

            if (s.state === "shield") {
                tickShield(dragon, s);
                continue;
            }

            if (s.state === "groggy") {
                tickGroggy(dragon, s);
                continue;
            }

            if (s.state !== "idle") continue;
            if (s.triggeredOnce) continue;

            const hpRatio = getHpRatio(dragon);
            if (hpRatio <= CONFIG.PHASE2_HP_RATIO) {
                startShieldPattern(dragon, s);
            }
        }
    }, 10);

    // groggy 종료 처리용 함수 추가
    function tickGroggy(dragon, s) {
        s.groggyTicksLeft -= 10;
        if (s.groggyTicksLeft <= 0) {
            s.state = "cooldown";
            s.cooldownTicksLeft = CONFIG.RETRY_COOLDOWN_SEC * 20;
            dragon.nameTag = s.originalNameTag ?? "";
            // 드래곤이 다시 날게 하는 트리거가 필요하면 여기에 추가
            // 예: dragon.triggerEvent("minecraft:start_fly"); (실제 이벤트명은 엔티티 정의에서 확인 필요)
        }
    }

        // ─────────────────────────────
        // 패턴 시작
        // ─────────────────────────────
function holdDragonAtShieldCenter(dragon, session) {
    const dragonId = dragon.id;
    let warned = false;
    const pin = () => {
        try {
            const { x, y, z } = dragon.location;
            if (Math.abs(x - SHIELD_CENTER.x) > 0.01 || Math.abs(y - SHIELD_CENTER.y) > 0.01
                || Math.abs(z - SHIELD_CENTER.z) > 0.01) {
                dragon.teleport(SHIELD_CENTER, { keepVelocity: false });
            } else {
                dragon.clearVelocity();
            }
        } catch (error) {
            if (!warned) console.warn("[EndRaid] 보호막 중앙 고정 실패: " + error);
            warned = true;
        }
    };

    pin();
    const runId = system.runInterval(() => {
        if (!dragon.isValid || sessions.get(dragonId) !== session || session.state !== "shield"
            || Date.now() >= session.shieldDeadline) {
            system.clearRun(runId);
            return;
        }
        pin();
    }, 1);
}

        function startShieldPattern(dragon, s) {
        s.state = "shield";
        s.shieldDeadline = Date.now() + CONFIG.SHIELD_DURATION_SEC * 1000;
        s.shieldTicksLeft = CONFIG.SHIELD_DURATION_SEC * 20;
        s.sessionTag = `phase2_${dragon.id}_${Date.now()}`;
        s.originalNameTag = dragon.nameTag;

        dragon.triggerEvent("minecraft:start_land");
        holdDragonAtShieldCenter(dragon, s);

        // ▼ 무적 부여 ▼
        try {
            dragon.addEffect("resistance", (CONFIG.SHIELD_DURATION_SEC + 5) * 20, {
                amplifier: 4,
                showParticles: false,
            });
        } catch (e) {}
        // ▲ 여기까지 ▲

        const dim = dragon.dimension;

        // Replace remaining opening crystals with the shield pattern's crystals.
        for (const crystal of dim.getEntities({ type: CONFIG.CRYSTAL_TYPE_ID, tags: [RAID_SPAWN_TAG] })) {
            crystal.remove();
        }
        s.remainingCrystals = spawnRaidCrystals(dim, CONFIG.CRYSTAL_TAG, s.sessionTag);

        // 좀비 소환 (엔드에 있는 인원 수만큼, 각자 위치에)
        for (const player of dragon.dimension.getPlayers()) {
            if (isInRaidSafeZone(player)) continue;
            try {
                const zombie = dim.spawnEntity("minecraft:zombie", player.location);
                zombie.addTag(CONFIG.ZOMBIE_TAG);
                zombie.addTag(s.sessionTag);
                zombie.nameTag = "§kAAAAAA";

                zombie.addEffect("resistance", 999999, {
                    amplifier: 4,
                    showParticles: false,
                });
            } catch (e) {
                console.warn(`좀비 소환 실패: ${e}`);
            }
        }

        

        world.sendMessage("§b§l드래곤이 보호막을 전개합니다! 엔드 크리스탈 10개를 파괴하세요!");
}

        function tickShield(dragon, s) {
    const remainingMs = Math.max(0, s.shieldDeadline - Date.now());
    s.shieldTicksLeft = Math.ceil(remainingMs / 50);
    const remainingSec = Math.ceil(remainingMs / 1000);

    const remaining = dragon.dimension.getEntities({
        type: CONFIG.CRYSTAL_TYPE_ID,
        tags: [s.sessionTag],
    }).length;
    s.remainingCrystals = remaining;

    if (remaining <= 0) {
        onShieldSuccess(dragon, s);
        return;
    }

    if (s.shieldTicksLeft <= 0) {
        onShieldFail(dragon, s);
        return;
    }

    const loc = dragon.location;
    const players = dragon.dimension.getPlayers({
        location: loc,
        maxDistance: CONFIG.SHIELD_RADIUS,
    });
    for (const player of players) {
        const dx = player.location.x - loc.x;
        const dz = player.location.z - loc.z;
        const dist = Math.sqrt(dx * dx + dz * dz) || 0.01;
        const nx = dx / dist;
        const nz = dz / dist;
        player.applyKnockback({ x: nx * 1.4, z: nz * 1.4 }, 0.25);
    }

    updateUI(dragon, remainingSec, remaining);

    // 좀비 위더 오라
    const zombies = dragon.dimension.getEntities({
        type: "minecraft:zombie",
        tags: [s.sessionTag],
    });

    const endPlayers = zombies.length > 0 ? dragon.dimension.getPlayers() : [];
    const radiusSq = CONFIG.ZOMBIE_WITHER_RADIUS * CONFIG.ZOMBIE_WITHER_RADIUS;
    const affectedPlayers = new Set();
    for (const zombie of zombies) {
        if (!zombie.isValid) continue;
        const zl = zombie.location;
        for (const p of endPlayers) {
            if (!p.isValid || affectedPlayers.has(p.id)) continue;
            const pl = p.location;
            const dx = pl.x - zl.x, dy = pl.y - zl.y, dz = pl.z - zl.z;
            if (dx * dx + dy * dy + dz * dz <= radiusSq) {
                affectedPlayers.add(p.id);
                try {
                    p.addEffect("wither", 20, {
                        amplifier: CONFIG.ZOMBIE_WITHER_AMPLIFIER,
                        showParticles: true,
                    });
                } catch (e) {}
            }
        }
    }
}


        function updateUI(dragon, remainingSec, remainingCrystals) {
        if (CONFIG.UI_MODE === "bossbar") {
            dragon.nameTag = `§bShield §7: §f${remainingSec}s §7(§c${remainingCrystals}§7/10)`;
        } else {
            for (const player of world.getAllPlayers()) {
            player.onScreenDisplay.setActionBar(
                `§bDragon Shield §7| §f${remainingSec}s §7| 크리스탈 §c${remainingCrystals}§7/10`
            );
            }
        }
        }

        // ─────────────────────────────
        // 성공 -> 그로기 진입
        // ─────────────────────────────
        function onShieldSuccess(dragon, s) {
        s.state = "groggy";
        s.groggyTicksLeft = CONFIG.GROGGY_DURATION_SEC * 20;
        s.lockLocation = { ...dragon.location };
        s.triggeredOnce = true;

        // ▼ 무적 해제 (그로기 중엔 데미지 정상적으로 받아야 하니까) ▼
        try { dragon.removeEffect("resistance"); } catch (e) {}
        // ▲

    

        // ▼▼▼ 좀비 정리 ▼▼▼
        const zombies = dragon.dimension.getEntities({
            type: "minecraft:zombie",
            tags: [s.sessionTag],
        });
        for (const z of zombies) {
            try {
                dragon.dimension.spawnParticle("minecraft:basic_smoke_particle", z.location);
            } catch (e) {}
            z.remove();
        }
        // ▲▲▲ 여기까지 ▲▲▲

        dragon.nameTag = "§e§lGroggy!";
        

        world.sendMessage("§a§l크리스탈 파괴 성공! 드래곤이 그로기 상태에 빠졌습니다!");
    }
        // ─────────────────────────────
        // 실패
        // ─────────────────────────────
        function onShieldFail(dragon, s) {
        s.state = "cooldown";
        s.cooldownTicksLeft = CONFIG.RETRY_COOLDOWN_SEC * 20;

    world.sendMessage("§c§l패턴 실패! §r§c제한 시간 안에 크리스탈을 모두 파괴하지 못했습니다. (남은 크리스탈 " + s.remainingCrystals + "개)");

        // ▼ 무적 해제 ▼
        try { dragon.removeEffect("resistance"); } catch (e) {}
        // ▲

        // 체력 회복
    
    const health = dragon.getComponent("minecraft:health");
    if (health) {
        const max = health.effectiveMax;
        const recover = max * CONFIG.FAIL_HP_RECOVER_RATIO;
        health.setCurrentValue(
            Math.min(max, health.currentValue + recover)
        );
    }

    // 남은 크리스탈 제거
    const leftover = dragon.dimension.getEntities({
        type: CONFIG.CRYSTAL_TYPE_ID,
        tags: [s.sessionTag],
    });
    for (const c of leftover) c.remove();

    // 분신 제거
    const zombies = dragon.dimension.getEntities({
        type: "minecraft:zombie",
        tags: [s.sessionTag],
    });
    for (const z of zombies) {
        try {
            dragon.dimension.spawnParticle("minecraft:basic_smoke_particle", z.location);
        } catch (e) {}
        z.remove();
    }

    castRaidMarks(dragon.dimension);

    dragon.nameTag = s.originalNameTag ?? "";

    try {
        dragon.triggerEvent("minecraft:roar");
    } catch (e) {}
    dragon.dimension.playSound("mob.enderdragon.growl", dragon.location);

    const loc = dragon.location;
    const players = dragon.dimension.getPlayers({ location: loc, maxDistance: 50 });
    for (const player of players) {
        const dx = player.location.x - loc.x;
        const dz = player.location.z - loc.z;
        const dist = Math.sqrt(dx * dx + dz * dz) || 0.01;
        const nx = dx / dist;
        const nz = dz / dist;
        player.applyKnockback({ x: nx * 2, z: nz * 2 }, 0.4);
    }
}

    


function clearLegacyRaidPoison(player) {
    if (!player.hasTag(CONFIG.LEGACY_POISON_TAG)) return;
    player.removeTag(CONFIG.LEGACY_POISON_TAG);
    player.removeEffect("poison");
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) clearLegacyRaidPoison(player);
    syncRaidMainmapFog(player);
});
system.run(() => {
    for (const player of world.getAllPlayers()) {
        clearLegacyRaidPoison(player);
        syncRaidMainmapFog(player);
    }
});

function isRaidMarkTarget(player) {
    if (!player.isValid) return false;
    const mode = player.getGameMode();
    return mode !== GameMode.Creative && mode !== GameMode.Spectator;
}

function isInsideRaidMark(location, center) {
    const dx = location.x - center.x;
    const dz = location.z - center.z;
    return dx * dx + dz * dz <= CONFIG.MARK_RADIUS ** 2
        && Math.abs(location.y - center.y) <= CONFIG.MARK_HEIGHT;
}

function spawnRaidMarkParticle(dimension, particle, location, variables) {
    try {
        dimension.spawnParticle(particle, location, variables);
        return true;
    } catch (error) {
        if (error.name !== "LocationInUnloadedChunkError" && error.name !== "UnloadedChunksError") {
            console.warn(`[EndRaid] 장판 파티클 생성 실패 (${particle}): ${error}`);
        }
        return false;
    }
}

function applyRaidMarkDamage(entity, centers) {
    if (!entity.isValid || (entity.typeId === "minecraft:player" && !isRaidMarkTarget(entity))) return false;
    const location = entity.location;
    if (!centers.some(center => isInsideRaidMark(location, center))) return false;
    return entity.applyDamage(CONFIG.MARK_DAMAGE, { cause: EntityDamageCause.magic });
}

function applyRaidMarkImpact(dimension, centers) {
    // Overlapping marks from the same cast only hit each target once.
    for (const player of dimension.getPlayers()) applyRaidMarkDamage(player, centers);
    const monsters = dimension.getEntities({
        tags: [RAID_SPAWN_TAG, raidSpawnCycleTag()],
        excludeTypes: [CONFIG.CRYSTAL_TYPE_ID],
    });
    for (const monster of monsters) applyRaidMarkDamage(monster, centers);
}

const activeRaidBreaths = new Set();

function isInsideRaidBreath({ x, y, z }, center) {
    return y >= center.y - 0.5 && y <= center.y + 1.5
        && (x - center.x) ** 2 + (z - center.z) ** 2 <= CONFIG.BREATH_RADIUS ** 2;
}

function startRaidBreathDamage(dimension, mark) {
    const { centers, isActive, canWarn } = mark;
    activeRaidBreaths.add(mark);
    for (let delay = CONFIG.BREATH_INTERVAL_TICKS; delay <= CONFIG.BREATH_DURATION_TICKS; delay += CONFIG.BREATH_INTERVAL_TICKS) {
        system.runTimeout(() => {
            if (!isActive()) return;
            for (const player of dimension.getPlayers()) {
                if (!isRaidMarkTarget(player) || !canWarn(player)) continue;
                const location = player.location;
                const touching = centers.some(center => isInsideRaidBreath(location, center));
                if (touching) player.applyDamage(CONFIG.BREATH_DAMAGE, { cause: EntityDamageCause.magic });
            }
        }, delay);
    }
    system.runTimeout(() => activeRaidBreaths.delete(mark), CONFIG.BREATH_DURATION_TICKS);
}

function getRaidFieldMarkCenters(stage) {
    const cross = [[0, 0], [20, 0], [-20, 0], [0, 20], [0, -20]];
    if (stage === 0) {
        return cross.map(([x, z]) => ({ x: RAID_FIELD_CENTER.x + x, y: RAID_FIELD_CENTER.y, z: RAID_FIELD_CENTER.z + z }));
    }

    const radius = stage === 1 ? 27 : 34;
    const ring = Array.from({ length: 8 }, (_, index) => {
        const angle = index * Math.PI / 4;
        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    return (stage === 1 ? ring : [...cross, ...ring]).map(([x, z]) => ({
        x: RAID_FIELD_CENTER.x + x,
        y: RAID_FIELD_CENTER.y,
        z: RAID_FIELD_CENTER.z + z,
    }));
}

function getRaidFieldMarkSurface(dimension, center) {
    const x = Math.floor(center.x);
    const z = Math.floor(center.z);
    try {
        if (!dimension.getBlock({ x, y: center.y, z })) return undefined;
        return center;
    } catch (error) {
        if (error.name !== "LocationInUnloadedChunkError") throw error;
        return undefined;
    }
}

function tryCastRaidFieldMark(dimension, cycle) {
    if (!isEndOpen() || isClosing() || getOpenTime() !== cycle) return;
    const targets = dimension.getPlayers().filter(player => player.getGameMode() !== GameMode.Spectator);
    if (targets.length === 0) return;
    const dragon = dimension.getEntities({ type: CONFIG.DRAGON_TYPE_ID }).find(entity => entity.isValid);
    if (!dragon) return;

    const centers = getRaidFieldMarkCenters(raidFieldMarkLayout)
        .map(center => getRaidFieldMarkSurface(dimension, center))
        .filter(center => center !== undefined);

    const isActive = () => isEndOpen() && !isClosing() && getOpenTime() === cycle
        && dragon.isValid;
    const didCast = playRaidMarkSequence(dimension, centers, targets, isActive, visibleCenters => {
        applyRaidMarkImpact(dimension, visibleCenters);
    });
    if (!didCast) return;
    raidFieldMarkLayout = (raidFieldMarkLayout + 1) % RAID_FIELD_MARK_LAYOUT_COUNT;
}

function castRaidMarks(dimension) {
    if (!isEndOpen() || isClosing() || dimension.id !== CONFIG.DIMENSION_ID) return;
    const targets = dimension.getPlayers().filter(player => player.getGameMode() !== GameMode.Spectator);
    const cycle = getOpenTime();
    const isActive = () => isEndOpen() && !isClosing() && getOpenTime() === cycle;

    playRaidMarkSequence(dimension, targets.map(player => ({ ...player.location })), targets, isActive, centers => {
        applyRaidMarkImpact(dimension, centers);
    });
}

const activeRaidMarks = new Set();

export function isPlayerInRaidMark(player) {
    return isPlayerInRaidArea(player, activeRaidMarks, isInsideRaidMark);
}

export function isPlayerInRaidBreath(player) {
    return isPlayerInRaidArea(player, activeRaidBreaths, isInsideRaidBreath);
}

function isPlayerInRaidArea(player, areas, contains) {
    if (areas.size === 0 || !player.isValid) return false;
    const dimensionId = player.dimension.id;
    const location = player.location;
    for (const mark of areas) {
        if (mark.dimensionId === dimensionId && mark.isActive() && mark.canWarn(player)
            && mark.centers.some(center => contains(location, center))) return true;
    }
    return false;
}

function playRaidMarkSequence(dimension, centers, targets, isActive, onImpact, canWarn = () => true) {
    if (dimension.id === CONFIG.DIMENSION_ID) {
        centers = centers.filter(({ x, y, z }) => {
            const horizontalGap = Math.max(0, Math.hypot(x - RAID_JUMP_PAD.x, z - RAID_JUMP_PAD.z) - CONFIG.MARK_RADIUS);
            const verticalGap = Math.max(0, Math.abs(y - RAID_JUMP_PAD.y) - CONFIG.MARK_HEIGHT);
            return horizontalGap ** 2 + verticalGap ** 2 > RAID_SAFE_RADIUS ** 2;
        });
    }
    if (!isActive()) return false;
    const markVars = new MolangVariableMap();
    markVars.setFloat("variable.mark_duration", CONFIG.MARK_DELAY_TICKS / 20);
    markVars.setFloat("variable.mark_radius", CONFIG.MARK_RADIUS);
    centers = centers.filter(center => {
        const spawnedOuter = spawnRaidMarkParticle(dimension, "pa:raid_mark_fill", { ...center, y: center.y + 0.08 }, markVars);
        if (spawnedOuter) {
            spawnRaidMarkParticle(dimension, "pa:raid_mark_charge", { ...center, y: center.y + 0.11 }, markVars);
        }
        return spawnedOuter;
    });
    if (centers.length === 0) return false;
    const mark = { centers, dimensionId: dimension.id, isActive, canWarn };
    activeRaidMarks.add(mark);
    for (const player of targets) {
        try { player.playSound("note.hat", { pitch: 0.65 }); } catch {}
    }
    system.runTimeout(() => {
        activeRaidMarks.delete(mark);
        if (!isActive()) return;
        const breath = new MolangVariableMap();
        breath.setFloat("variable.cloud_radius", CONFIG.BREATH_RADIUS);
        breath.setFloat("variable.cloud_lifetime", CONFIG.BREATH_DURATION_TICKS / 20);
        breath.setFloat("variable.particle_multiplier", 3);
        for (const center of centers) {
            spawnRaidMarkParticle(dimension, "minecraft:huge_explosion_emitter", center);
            spawnRaidMarkParticle(dimension, "minecraft:dragon_breath_lingering", { ...center, y: center.y + 0.35 }, breath);
            try { dimension.playSound("random.explode", center); } catch {}
        }
        onImpact?.(centers);
        startRaidBreathDamage(dimension, mark);
    }, CONFIG.MARK_DELAY_TICKS);
    return true;
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerCommand({
        name: "custom:낙인테스트",
        description: "발밑에 레이드 낙인 장판과 폭발 효과를 시험합니다.",
        permissionLevel: CommandPermissionLevel.Any,
    }, origin => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player" || !player.hasTag("OP")) {
            return { status: CustomCommandStatus.Failure, message: "OP 태그가 있는 플레이어만 사용할 수 있습니다." };
        }
        system.run(() => {
            if (!player.isValid) return;
            const dimension = player.dimension;
            const isActive = () => player.isValid && player.dimension.id === dimension.id;
            playRaidMarkSequence(dimension, [{ ...player.location }], [player], isActive, centers => {
                if (!isRaidMarkTarget(player)) {
                    player.sendMessage("§e[낙인 테스트] 서바이벌이나 모험 모드에서 피해를 확인할 수 있습니다.");
                    return;
                }
                const damaged = applyRaidMarkDamage(player, centers);
                player.sendMessage(damaged ? "§c[낙인 테스트] 피해가 적용됐습니다." : "§a[낙인 테스트] 피해가 적용되지 않았습니다.");
            }, target => target.id === player.id);
        });
        return { status: CustomCommandStatus.Success };
    });
});

// Clean up raid entities that reload after their raid ends.
world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (!entity.isValid) return;
    if (entity.typeId === "minecraft:ender_dragon" && entity.dimension.id === CONFIG.DIMENSION_ID
        && isEndOpen() && !isClosing()) {
        healRaidDragonOnOpen(entity);
    }
    const expiresAt = exitPortalCandidates.get(entity.id);
    if (expiresAt !== undefined) {
        exitPortalCandidates.delete(entity.id);
        if (system.currentTick < expiresAt && entity.dimension.id !== CONFIG.DIMENSION_ID) {
            entity.remove();
            return;
        }
    }
    if (entity.hasTag(RAID_SPAWN_TAG)) {
        if (!isEndOpen() || entity.dimension.id !== CONFIG.DIMENSION_ID || !entity.hasTag(raidSpawnCycleTag())) {
            entity.remove();
        } else if (
            entity.typeId !== CONFIG.CRYSTAL_TYPE_ID &&
            !Object.values(getRaidWaveMobs()).some(mobIds => mobIds.includes(entity.id))
        ) {
            entity.remove();
        }
        return;
    }
    if (entity.typeId !== "minecraft:zombie" || !entity.hasTag(CONFIG.ZOMBIE_TAG)) return;
    if (entity.dimension.id !== CONFIG.DIMENSION_ID) entity.remove();
});

// Cancel the hit before it can knock back an invulnerable shield zombie.
world.beforeEvents.entityHurt.subscribe(event => {
    const zombie = event.hurtEntity;
    if (!zombie.isValid || zombie.typeId !== "minecraft:zombie" || !zombie.hasTag(CONFIG.ZOMBIE_TAG)) return;

    event.cancel = true;
    system.run(() => {
        if (!zombie.isValid) return;
        zombie.clearVelocity();
        zombie.addEffect("slowness", CONFIG.ZOMBIE_HIT_SLOW_SEC * 20, {
            amplifier: CONFIG.ZOMBIE_HIT_SLOW_AMPLIFIER,
            showParticles: true,
        });
    });
});

export function getRaidShieldRemainingSeconds() {
    if (!isEndOpen()) return 0;
    for (const session of sessions.values()) {
        if (session.state === "shield") {
            const seconds = Math.ceil((session.shieldDeadline - Date.now()) / 1000);
            if (seconds > 0) return seconds;
        }
    }
    return 0;
}


export function getDragonPhase2Info() {
    const dim = world.getDimension(CONFIG.DIMENSION_ID);
    const dragon = dim.getEntities({ type: CONFIG.DRAGON_TYPE_ID })[0];

    if (!dragon || !dragon.isValid) return null;

    const health = dragon.getComponent("minecraft:health");
    const hpRatio = health ? health.currentValue / health.effectiveMax : 0;

    const s = sessions.get(dragon.id);

    return {
        hpRatio,
        state: s?.state ?? "idle",
        shieldTicksLeft: s?.shieldTicksLeft ?? 0,
        shieldDurationTicks: CONFIG.SHIELD_DURATION_SEC * 20,
    };
}







/*
|--------------------------------------------------------------------------
| 엔드 캡슐 오픈
|--------------------------------------------------------------------------
*/

const capsuleCooldown = new Map();
const CAPSULE_COOLDOWN = 5000; // 5초

const CAPSULE_ITEM = "pa:end_capsule";

function hasEmptySlots(player, need = 5) {



    const inv = player
        .getComponent("minecraft:inventory")
        .container;

    let empty = 0;

    for (let i = 0; i < inv.size; i++) {

        if (!inv.getItem(i))
            empty++;

    }

    return empty >= need;



}


function randomGoldNuggets() {

    const r = Math.random() * 100;

    if (r < 55) return 3;
    if (r < 85) return 5;

    return 8;

}

world.beforeEvents.itemUse.subscribe(ev => {

    if (
        ev.itemStack.typeId !==
        CAPSULE_ITEM
    ) return;

    const player = ev.source;

    const last =
        capsuleCooldown.get(player.id) ?? 0;

    const remain =
        CAPSULE_COOLDOWN - (Date.now() - last);

    if (remain > 0) {

        ev.cancel = true;

        

        return;

    }

    if (!hasEmptySlots(player, 5)) {

        ev.cancel = true;

        player.sendMessage(
            "§c가방에 빈 공간이 최소 5칸 이상 필요합니다."
        );

        return;

    }

    // 사용 허용 -> 쿨타임 시작
    capsuleCooldown.set(
        player.id,
        Date.now()
    );

});

world.afterEvents.itemUse.subscribe(ev => {

    if (
        ev.itemStack.typeId !==
        CAPSULE_ITEM
    ) return;

    const player = ev.source;

    const inv =
        player.getComponent(
            "minecraft:inventory"
        ).container;

     // 결과를 먼저 확정
    const nuggets = randomGoldNuggets();
    const star = Math.random() < 0.005; // 비행석 확률 0.5%

    player.sendMessage(
        "§d상자를 개봉합니다..."
    );

        player.runCommand(`clear @s pa:end_capsule 0 1`);

    // 1초
    system.runTimeout(() => {

        inv.addItem(
            new ItemStack(
                "pa:end_feather",
                nuggets
            )
        );

        player.playSound("random.pop");

        player.sendMessage(
            `§7------보상------\n\n§d엔드 깃털 §fx${nuggets}\n\n§7-------------------------`
        );

    }, 20);

    // 3초
    system.runTimeout(() => {

        player.sendMessage(
            "§7마지막 보상..."
        );

    }, 60);

    // 5초
    system.runTimeout(() => {

        if (star) {

            inv.addItem(
                new ItemStack(
                    "pa:levitaion_stone",
                    1
                )
            );

            player.sendMessage(
                "§e축하합니다! §f당신은 엔드 캡슐에서 §d<비행석>§f을 획득하였습니다."
            );

            world.sendMessage(
                "§e축하합니다! §f누군가가 §b0.5%%§f의 행운으로 §d<비행석>§f을 획득했습니다!"
            );

            player.playSound(
                "random.levelup"
            );

        } else {

            player.sendMessage(
                "§7꽝! 추가 보상은 없었습니다."
            );

        }

    }, 100);

});
