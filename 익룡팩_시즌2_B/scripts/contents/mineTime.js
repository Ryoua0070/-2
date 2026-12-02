import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

const DIMENSION = "custom:mainmap";
const TICKET = "pa:mine_ticket";
const MINER_LEVEL_OBJECTIVE = "MinerLv";
const MINER_TICKET_REQUIRED_LEVEL = 4;
const TICKET_SECONDS = 5 * 60;
const MAX_SECONDS = 5 * 60 * 60;
const IDLE_TICKS = 120 * 20;
const ENTRANCE = { x: -107.91, y: 81, z: 52.74 };
const MINER_HOUSE = { x: -108.75, y: 82, z: 69.56 };
const WARNINGS = [1800, 600, 300, 180, 60];
const sessions = new Map();
const ticketUses = new Map();
const notices = new Map();
const warningHistory = new Map();

export function isInsideTimedMine(player) {
    if (player.dimension.id !== DIMENSION) return false;
    const { x, y, z } = player.location;
    return x >= 974.62 && x <= 1025.76
        && y >= 78.22 && y <= 150.33
        && z >= 974.55 && z <= 1025.52;
}

function objective() {
    return world.scoreboard.getObjective("minetime")
        ?? world.scoreboard.addObjective("minetime", "광산 잔여 시간(초)");
}

export function getMineSeconds(player) {
    const score = objective().getScore(player) ?? 0;
    return Math.max(0, Math.min(MAX_SECONDS, score));
}

function formatTime(seconds) {
    return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// The shared HUD reads the once-per-second cache instead of querying the scoreboard.
export function getMineTimeActionBar(player) {
    if (!isInsideTimedMine(player)) return null;
    return sessions.get(player.id)?.hud ?? "§b광산 잔여 시간 확인 중…";
}

function markActive(player) {
    const session = sessions.get(player.id);
    if (session) session.lastActive = system.currentTick;
}

function showExpiredNotice(player, notice) {
    if (!player.isValid || notices.get(player.id) !== notice) return;
    new ActionFormData()
        .title("§e안내")
        .body("\n§f잔여 시간이 모두 소진되어 광산 입구로 이동되었습니다. 추가 입장권을 구매하기 위해 §b<광부의 집>§f 으로 이동하겠습니까?\n\n\n ")
        .button("네")
        .button("아니오")
        .show(player)
        .then(result => {
            if (!player.isValid || notices.get(player.id) !== notice) return;
            if (result.canceled && result.cancelationReason === "UserBusy" && notice.retries++ < 30) {
                system.runTimeout(() => showExpiredNotice(player, notice), 20);
                return;
            }
            notices.delete(player.id);
            if (!result.canceled && result.selection === 0) {
                player.teleport(MINER_HOUSE, { dimension: world.getDimension(DIMENSION) });
            }
        })
        .catch(error => {
            if (notices.get(player.id) === notice) notices.delete(player.id);
            if (player.isValid) console.warn(`[MineTime] 안내 폼: ${error}`);
        });
}

function leaveMine(player, expired) {
    player.teleport(ENTRANCE, { dimension: world.getDimension(DIMENSION) });
    sessions.delete(player.id);
    player.onScreenDisplay.setActionBar("");
    if (!expired) {
        player.sendMessage("§e2분간 입력 및 이동이 없어 광산 입구로 이동되었습니다. 남은 광산 시간은 보존됩니다.");
        return;
    }
    objective().setScore(player, 0);
    if (notices.has(player.id)) return;
    const notice = { retries: 0 };
    notices.set(player.id, notice);
    system.run(() => showExpiredNotice(player, notice));
}

function queueTicketUse(event, player) {
    if (event.itemStack?.typeId !== TICKET) return;
    event.cancel = true;
    const now = system.currentTick;
    if (now - (ticketUses.get(player.id) ?? -100) < 10) return;
    ticketUses.set(player.id, now);
    const identity = player.scoreboardIdentity;
    const minerLevel = identity
        ? (world.scoreboard.getObjective(MINER_LEVEL_OBJECTIVE)?.getScore(identity) ?? 0)
        : 0;
    if (minerLevel < MINER_TICKET_REQUIRED_LEVEL) {
        player.sendMessage(`§c광산 티켓은 광부 Lv.${MINER_TICKET_REQUIRED_LEVEL}부터 사용할 수 있습니다.`);
        return;
    }
    const slot = player.selectedSlotIndex;
    system.run(() => {
        if (!player.isValid || player.selectedSlotIndex !== slot) return;
        const container = player.getComponent("minecraft:inventory")?.container;
        const item = container?.getItem(slot);
        if (item?.typeId !== TICKET) return;
        const seconds = getMineSeconds(player);
        if (seconds + TICKET_SECONDS > MAX_SECONDS) {
            player.sendMessage("§c광산 시간은 최대 5시간까지 저장할 수 있습니다.");
            return;
        }
        // Re-read the selected stack before consuming; never clear all matching tickets.
        const previousItem = item.clone();
        if (item.amount === 1) container.setItem(slot, undefined);
        else {
            item.amount--;
            container.setItem(slot, item);
        }
        try {
            objective().setScore(player, seconds + TICKET_SECONDS);
        } catch (error) {
            container.setItem(slot, previousItem);
            throw error;
        }
        notices.delete(player.id);
        const warned = warningHistory.get(player.id);
        if (warned) {
            for (const threshold of WARNINGS) {
                if (seconds + TICKET_SECONDS > threshold) warned.delete(threshold);
            }
        }
        markActive(player);
        player.sendMessage(`§b광산 시간 5분이 적립되었습니다. §f(잔여 시간: ${formatTime(seconds + TICKET_SECONDS)})`);
    });
}

world.beforeEvents.itemUse.subscribe(event => queueTicketUse(event, event.source));
world.beforeEvents.playerInteractWithBlock.subscribe(event => queueTicketUse(event, event.player));
world.beforeEvents.playerInteractWithEntity.subscribe(event => queueTicketUse(event, event.player));

// Input events catch short actions between the one-second movement samples.
world.afterEvents.playerButtonInput.subscribe(event => markActive(event.player));
world.afterEvents.playerSwingStart.subscribe(event => markActive(event.player));
world.beforeEvents.playerBreakBlock.subscribe(event => markActive(event.player));
world.beforeEvents.playerInteractWithBlock.subscribe(event => markActive(event.player));
world.beforeEvents.playerInteractWithEntity.subscribe(event => markActive(event.player));
world.beforeEvents.itemUse.subscribe(event => markActive(event.source));
world.afterEvents.playerPlaceBlock.subscribe(event => markActive(event.player));
world.beforeEvents.chatSend.subscribe(event => markActive(event.sender));

system.run(() => objective());

system.runInterval(() => {
    const scores = objective();
    for (const player of world.getAllPlayers()) {
        try {
            if (!isInsideTimedMine(player)) {
                sessions.delete(player.id);
                continue;
            }
            let remaining = getMineSeconds(player);
            if (remaining <= 0) {
                leaveMine(player, true);
                continue;
            }
            const now = system.currentTick;
            const location = { ...player.location };
            const rotation = { ...player.getRotation() };
            let session = sessions.get(player.id);
            if (!session) {
                if (!warningHistory.has(player.id)) warningHistory.set(player.id, new Set());
                session = { lastActive: now, lastCharge: now, location, rotation, warned: warningHistory.get(player.id) };
                sessions.set(player.id, session);
            }
            const movement = player.inputInfo.getMovementVector();
            const moved = Math.hypot(location.x - session.location.x, location.y - session.location.y, location.z - session.location.z) > 0.01;
            const looked = Math.abs(rotation.x - session.rotation.x) > 0.1 || Math.abs(rotation.y - session.rotation.y) > 0.1;
            if (moved || looked || Math.hypot(movement.x, movement.y) > 0.01) session.lastActive = now;
            session.location = location;
            session.rotation = rotation;
            // Charge exactly one second every 20 ticks while present in the cuboid.
            const previous = remaining;
            if (now - session.lastCharge >= 20) {
                remaining--;
                scores.setScore(player, remaining);
                session.lastCharge = now;
            }
            if (remaining <= 0) {
                leaveMine(player, true);
                continue;
            }
            for (const threshold of WARNINGS) {
                if (remaining > threshold) session.warned.delete(threshold);
                if (previous >= threshold && remaining <= threshold && !session.warned.has(threshold)) {
                    player.sendMessage(`§e잔여 시간이 ${threshold / 60}분 남았습니다`);
                    session.warned.add(threshold);
                }
            }
            if (now - session.lastActive >= IDLE_TICKS) {
                leaveMine(player, false);
                continue;
            }
            session.hud = `§b광산 잔여 시간 §f${formatTime(remaining)}`;
        } catch (error) {
            if (player.isValid) console.warn(`[MineTime] ${player.name}: ${error}`);
        }
    }
}, 20);

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    sessions.delete(playerId);
    ticketUses.delete(playerId);
    notices.delete(playerId);
    warningHistory.delete(playerId);
});
