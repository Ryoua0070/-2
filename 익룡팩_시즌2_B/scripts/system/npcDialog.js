import { ActionFormData } from "@minecraft/server-ui";
import { world, system, GameMode } from "@minecraft/server";

// tools/build_npc_dialog_typewriter.cjs reads these values when rebuilding the UI.
export const NPC_DIALOG_FRAME_COUNT = 80;
export const NPC_DIALOG_DURATION = 3.2;
export const NPC_DIALOG_CHOICE_DELAY = 1;
const activeDialogs = new Set();
const frameCache = new Map();
const FRAME_CACHE_LIMIT = 32;

// Cinemachine-style RPG diagonal two-shot camera settings for NPC dialogues.
const CAM_SIDE_OFFSET = 2.05;
const CAM_BACK_OFFSET = -0.85; // Negative = slightly behind midpoint toward the player.
const CAM_HEIGHT_OFFSET = 0.25;
const CAM_MIN_DISTANCE = 1.05;
const CAM_WALL_MARGIN = 0.35;
const CAM_LOOK_Y_OFFSET = -0.34; // Frame both heads cleanly above the bottom dialog box.
const CAM_ENTER_EASE_SEC = 0.45;
const CAM_EXIT_EASE_SEC = 0.35;
const CAM_RETURN_DEBOUNCE_TICKS = 4;
const CAM_EXIT_CLEAR_TICKS = 8;
const NPC_INTERACT_TTL_TICKS = 40;
const NPC_MAX_FOCUS_DISTANCE = 14;

const lastInteractedNpc = new Map();
const cameraSessions = new Map();

function isDialogNpcEntity(entity) {
    if (!entity) return false;
    if (entity.typeId === "minecraft:npc") return true;
    try {
        return entity.getTags().some(tag => tag.startsWith("job_") || tag.startsWith("npc_"));
    } catch {
        return false;
    }
}

function cancelCameraTimers(session) {
    if (!session) return;
    if (session.returnTimer !== undefined) {
        system.clearRun(session.returnTimer);
        session.returnTimer = undefined;
    }
    if (session.clearTimer !== undefined) {
        system.clearRun(session.clearTimer);
        session.clearTimer = undefined;
    }
}

function clearCameraNow(player) {
    const session = cameraSessions.get(player.id);
    if (!session) return;
    cancelCameraTimers(session);
    cameraSessions.delete(player.id);
    if (!player.isValid) return;
    try { player.camera.clear(); } catch {}
}

function resolveDialogNpc(player, explicitNpc) {
    if (explicitNpc?.isValid && explicitNpc.dimension.id === player.dimension.id) return explicitNpc;
    const active = cameraSessions.get(player.id);
    if (active?.npc?.isValid && active.npc.dimension.id === player.dimension.id) return active.npc;
    const recent = lastInteractedNpc.get(player.id);
    if (!recent || system.currentTick - recent.tick > NPC_INTERACT_TTL_TICKS) return undefined;
    const entity = recent.entity;
    if (!entity?.isValid || entity.dimension.id !== player.dimension.id) return undefined;
    const dx = entity.location.x - player.location.x;
    const dy = entity.location.y - player.location.y;
    const dz = entity.location.z - player.location.z;
    if (Math.hypot(dx, dy, dz) > NPC_MAX_FOCUS_DISTANCE) return undefined;
    return entity;
}

function resolveWallSafeOffset(dimension, origin, offset) {
    const targetDist = Math.hypot(offset.x, offset.y, offset.z);
    if (targetDist <= 0.001) return { location: origin, ratio: 1 };
    const dir = { x: offset.x / targetDist, y: offset.y / targetDist, z: offset.z / targetDist };
    let safeDist = targetDist;
    try {
        const hit = dimension.getBlockFromRay(
            origin,
            dir,
            { maxDistance: targetDist + CAM_WALL_MARGIN, includePassableBlocks: false, includeLiquidBlocks: false }
        );
        if (hit) {
            const hitX = hit.block.location.x + hit.faceLocation.x;
            const hitY = hit.block.location.y + hit.faceLocation.y;
            const hitZ = hit.block.location.z + hit.faceLocation.z;
            const hitDist = Math.hypot(hitX - origin.x, hitY - origin.y, hitZ - origin.z);
            safeDist = Math.max(CAM_MIN_DISTANCE, Math.min(targetDist, hitDist - CAM_WALL_MARGIN));
        }
    } catch {}
    return {
        location: {
            x: origin.x + dir.x * safeDist,
            y: origin.y + dir.y * safeDist,
            z: origin.z + dir.z * safeDist,
        },
        ratio: safeDist / targetDist,
    };
}

function computeDiagonalTwoShotPose(player, npc) {
    const pHead = player.getHeadLocation();
    const nHead = npc.getHeadLocation();
    let dx = nHead.x - pHead.x;
    let dz = nHead.z - pHead.z;
    let dist = Math.hypot(dx, dz);
    if (dist < 0.05) {
        const yawRad = (player.getRotation().y * Math.PI) / 180;
        dx = -Math.sin(yawRad);
        dz = Math.cos(yawRad);
        dist = 1;
    }
    const fx = dx / dist;
    const fz = dz / dist;
    // Perpendicular right-hand vector of the Player -> NPC line.
    const rx = -fz;
    const rz = fx;

    const anchor = {
        x: pHead.x + dx * 0.56,
        y: (pHead.y + nHead.y) * 0.5,
        z: pHead.z + dz * 0.56,
    };

    // Try right-diagonal first; if blocked by a wall, prefer whichever side has more room.
    const rightCandidate = resolveWallSafeOffset(npc.dimension, anchor, {
        x: rx * CAM_SIDE_OFFSET + fx * CAM_BACK_OFFSET,
        y: CAM_HEIGHT_OFFSET,
        z: rz * CAM_SIDE_OFFSET + fz * CAM_BACK_OFFSET,
    });
    let chosen = rightCandidate;
    if (rightCandidate.ratio < 0.95) {
        const leftCandidate = resolveWallSafeOffset(npc.dimension, anchor, {
            x: -rx * CAM_SIDE_OFFSET + fx * CAM_BACK_OFFSET,
            y: CAM_HEIGHT_OFFSET,
            z: -rz * CAM_SIDE_OFFSET + fz * CAM_BACK_OFFSET,
        });
        if (leftCandidate.ratio > rightCandidate.ratio) chosen = leftCandidate;
    }

    return {
        location: chosen.location,
        facingLocation: {
            x: anchor.x,
            y: anchor.y + CAM_LOOK_Y_OFFSET,
            z: anchor.z,
        },
    };
}

function focusNpcCamera(player, explicitNpc) {
    if (!player?.isValid) return;
    const npc = resolveDialogNpc(player, explicitNpc);
    if (!npc) return;

    const existing = cameraSessions.get(player.id);
    if (existing) {
        cancelCameraTimers(existing);
        if (existing.npcId === npc.id && !existing.returning) return;
    }

    try {
        // Turn the NPC to face the player once when the dialogue camera begins.
        if (!existing || existing.npcId !== npc.id || existing.returning) {
            try { npc.teleport(npc.location, { facingLocation: player.location }); } catch {}
        }
        const { location, facingLocation } = computeDiagonalTwoShotPose(player, npc);
        player.camera.setCamera("minecraft:free", {
            location,
            facingLocation,
            easeOptions: { easeTime: CAM_ENTER_EASE_SEC, easeType: "InOutSine" },
        });
        cameraSessions.set(player.id, {
            npcId: npc.id,
            npc,
            returning: false,
            returnTimer: undefined,
            clearTimer: undefined,
        });
    } catch {}
}

function scheduleCameraReturn(player) {
    const session = cameraSessions.get(player.id);
    if (!session) return;
    cancelCameraTimers(session);
    // Debounce briefly so chained dialog lines stay seamlessly locked on the NPC.
    session.returnTimer = system.runTimeout(() => {
        session.returnTimer = undefined;
        if (activeDialogs.has(player.id)) return;
        if (!player.isValid) {
            cameraSessions.delete(player.id);
            return;
        }
        session.returning = true;
        try {
            player.camera.setCamera("minecraft:free", {
                location: player.getHeadLocation(),
                rotation: player.getRotation(),
                easeOptions: { easeTime: CAM_EXIT_EASE_SEC, easeType: "InOutSine" },
            });
        } catch {
            clearCameraNow(player);
            return;
        }
        session.clearTimer = system.runTimeout(() => {
            session.clearTimer = undefined;
            if (activeDialogs.has(player.id)) return;
            clearCameraNow(player);
        }, CAM_EXIT_CLEAR_TICKS);
    }, CAM_RETURN_DEBOUNCE_TICKS);
}

// Survival players use the add-on's custom dialogue UI; suppress the vanilla NPC screen.
world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    if (isDialogNpcEntity(event.target)) {
        lastInteractedNpc.set(event.player.id, { entity: event.target, tick: system.currentTick });
    }
    if (event.target.typeId !== "minecraft:npc") return;
    if (event.player.getGameMode() !== GameMode.Survival) return;
    event.cancel = true;
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    lastInteractedNpc.delete(playerId);
    const session = cameraSessions.get(playerId);
    if (session) {
        cancelCameraTimers(session);
        cameraSessions.delete(playerId);
    }
});

world.afterEvents.playerDimensionChange.subscribe(({ player }) => {
    lastInteractedNpc.delete(player.id);
    clearCameraNow(player);
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId !== "minecraft:player") return;
    clearCameraNow(deadEntity);
});

/** Build prefixes without splitting Minecraft formatting codes or surrogate pairs. */
export function createDialogueFrames(text, preserveFormatting = false) {
    text = preserveFormatting
        ? String(text).replace(/([^\s])!/gu, "$1 !")
        : normalizeDialogueText(text);
    const cached = frameCache.get(text);
    if (cached) return cached;
    const characters = Array.from(text);
    const prefixes = [];
    let prefix = "";
    for (let index = 0; index < characters.length; index++) {
        const character = characters[index];
        if (character === "§" && index + 1 < characters.length) {
            prefix += "§" + characters[++index];
            continue;
        }
        prefix += character;
        // Line breaks and combining marks belong to the preceding glyph.
        if (character === "\n" || character === "\r" || /[\u0300-\u036f\ufe00-\ufe0f]/u.test(character)) {
            if (prefixes.length) prefixes[prefixes.length - 1] = prefix;
            continue;
        }
        prefixes.push(prefix);
    }
    if (prefixes.length) prefixes[prefixes.length - 1] = prefix;
    // Short lines finish early; long lines reveal groups within the UI timeline.
    const frames = Object.freeze(Array.from({ length: NPC_DIALOG_FRAME_COUNT }, (_, index) => {
        if (!prefixes.length) return text;
        const count = Math.max(1, Math.min(prefixes.length, (index + 1) * Math.ceil(prefixes.length / NPC_DIALOG_FRAME_COUNT)));
        return prefixes[count - 1];
    }));
    if (frameCache.size >= FRAME_CACHE_LIMIT) frameCache.delete(frameCache.keys().next().value);
    frameCache.set(text, frames);
    return frames;
}

/** Keep dialogue white and remove caller-supplied formatting before prefixing. */
export function normalizeDialogueText(text) {
    return String(text).replace(/§./gu, "").replace(/([^\s])!/gu, "$1 !");
}

/** Slots 0..6 retain the original dialogue/portrait/name/choice indices. */
export async function showNpcDialog(player, { text, portrait, name, choices, preserveFormatting = false, npc = undefined }) {
    if (activeDialogs.has(player.id)) return { canceled: true };
    if (choices.length > 4) throw new RangeError("NPC dialogues support up to four choices.");
    activeDialogs.add(player.id);
    focusNpcCamera(player, npc);
    try {
        const formattedName = name ? `§h${String(name).replace(/§./gu, "")}` : "";
        const form = new ActionFormData()
            .title("npc_dialog")
            .button(preserveFormatting ? String(text).replace(/([^\s])!/gu, "$1 !") : normalizeDialogueText(text), "")
            .button("", portrait)
            .button(formattedName, "");
        // Keep short choice lists aligned to the bottom of the four UI slots.
        const firstChoiceSlot = 4 - choices.length;
        for (let index = 0; index < 4; index++) {
            form.button(index >= firstChoiceSlot ? choices[index - firstChoiceSlot] : "");
        }
        const frames = createDialogueFrames(text, preserveFormatting);
        for (const frame of frames) form.button(frame);
        const result = await form.show(player);
        if (result.canceled) return result;
        // JSON UI gates the choices; local skip can reveal them immediately.
        if (!Number.isInteger(result.selection)
            || result.selection < 3 + firstChoiceSlot || result.selection > 6) return { canceled: true };
        return { ...result, selection: result.selection - firstChoiceSlot };
    } finally {
        activeDialogs.delete(player.id);
        scheduleCameraReturn(player);
    }
}

/** Tutorial lines advance through the standard NPC choice button. */
export async function showNpcNarration(player, { text, name, portrait = "", choice = "<다음>", npc = undefined }) {
    return showNpcDialog(player, { text, name, portrait, choices: [choice], npc });
}
