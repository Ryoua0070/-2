import { world, system, InputButton, ButtonState, InputPermissionCategory } from "@minecraft/server";
import { syncGoldenClockTime } from "./goldenClockTime.js";

export const TRIM_PREVIEW = Object.freeze({
    dimension: "custom:mainmap",
    // Supplied player coordinates are feet coordinates; raise the camera to eye level.
    camera: { x: 505.49, y: 53.62, z: 500.48 },
    stand: { x: 500.36, y: 52.00, z: 500.46 },
    sneakExitTicks: 60,
});
export const PREVIEW_ARMORS = ["가죽", "구리", "철", "사슬", "금", "다이아", "네더라이트"];
const TYPE = "pa:trim_preview";
const AREA = "pa_trim_preview";
const RECOVERY = "pa:trim_preview_recovery";
const PARTS = ["head", "chest", "legs", "feet"];
const LOCKED_INPUTS = [InputPermissionCategory.Camera, InputPermissionCategory.LateralMovement,
    InputPermissionCategory.Jump, InputPermissionCategory.Mount, InputPermissionCategory.Dismount];
const sessions = new Map();
export function isTrimPreviewActive(player) { return sessions.has(player.id); }
const delay = ticks => new Promise(resolve => system.runTimeout(resolve, ticks));
let regionReady;

function releaseRegion() {
    if (sessions.size) return;
    try { world.getDimension(TRIM_PREVIEW.dimension).runCommand(`tickingarea remove ${AREA}`); } catch { /* Already absent. */ }
    regionReady = undefined;
}

function loadRegion() {
    if (!regionReady) regionReady = (async () => {
        const dimension = world.getDimension(TRIM_PREVIEW.dimension);
        try { dimension.runCommand(`tickingarea remove ${AREA}`); } catch { /* First use. */ }
        dimension.runCommand(`tickingarea add circle 500 52 500 1 ${AREA} true`);
        for (let attempt = 0; attempt < 50; attempt++) {
            try {
                if (dimension.getBlock({ x: 500, y: 51, z: 500 })) return dimension;
            } catch { /* Wait for the region to finish loading. */ }
            await delay(2);
        }
        throw new Error("전시 구역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    })();
    return regionReady;
}

function restorePlayer(player) {
    if (!player.isValid) return;
    const raw = player.getDynamicProperty(RECOVERY);
    if (typeof raw !== "string") return;
    const saved = JSON.parse(raw);
    player.camera.clear();
    for (const [category, enabled] of saved.inputs) {
        player.inputPermissions.setPermissionCategory(category, enabled);
    }
    player.onScreenDisplay.setActionBar("");
    player.setDynamicProperty(RECOVERY, undefined);
}

function finish(session, completed = false) {
    if (session.finished) return;
    session.finished = true;
    session.completed = completed;
    if (session.interval !== undefined) system.clearRun(session.interval);
    try {
        if (session.player.isValid && session.entity?.isValid) {
            session.player.clearPropertyOverridesForEntity(session.entity);
        }
    } catch (error) { console.warn(`[TrimPreview] override cleanup: ${error}`); }
    try { if (session.entity?.isValid) session.entity.remove(); }
    catch (error) { console.warn(`[TrimPreview] entity cleanup: ${error}`); }
    try { restorePlayer(session.player); }
    catch (error) { console.warn(`[TrimPreview] restoration pending: ${error}`); }
    sessions.delete(session.player.id);
    if (!session.initializing) releaseRegion();
    session.resolve?.(completed);
}

export function cancelTrimPreview(player) {
    const session = sessions.get(player.id);
    if (session) finish(session);
    else restorePlayer(player);
}

export async function previewTrimSkin(player, skins, elytraSkin = null) {
    if (player.dimension.id !== TRIM_PREVIEW.dimension) {
        player.sendMessage("§e거치대 미리보기는 광장(mainmap)에서 사용할 수 있습니다.");
        return false;
    }
    if (sessions.has(player.id)) return false;
    const session = { player, initializing: true, finished: false, sneakButtonDown: false };
    sessions.set(player.id, session);
    try {
        const dimension = await loadRegion();
        if (session.finished || !player.isValid || player.dimension.id !== TRIM_PREVIEW.dimension) return false;
        session.entity = dimension.spawnEntity(elytraSkin ? "pa:elytra_preview" : TYPE, TRIM_PREVIEW.stand);
        session.entity.setRotation({ x: 0, y: -90 }); // Face the fixed camera.
        // Default visibility remains false on the server, including for new arrivals.
        for (const part of (elytraSkin ? [] : PARTS)) {
            const value = skins[part] ?? 0;
            if (!Number.isInteger(value) || value < 0 || value > 180) throw new Error("올바르지 않은 트림 설정입니다.");
            player.setPropertyOverrideForEntity(session.entity, `pa:trim_${part}`, value);
        }
        player.setPropertyOverrideForEntity(session.entity, "pa:preview_visible", true);
        if (elytraSkin) player.setPropertyOverrideForEntity(session.entity, "estex:elytra_skin_index", elytraSkin.index);
        if (elytraSkin?.index === 8) syncGoldenClockTime(session.entity);
        let armorIndex = 5;
        player.setPropertyOverrideForEntity(session.entity, "pa:preview_armor", armorIndex);
        const inputs = [...LOCKED_INPUTS, InputPermissionCategory.Sneak].map(category => [category, player.inputPermissions.isPermissionCategoryEnabled(category)]);
        // Save restoration data before changing camera/input, including across reload/disconnect.
        player.setDynamicProperty(RECOVERY, JSON.stringify({ inputs }));
        for (const category of LOCKED_INPUTS) player.inputPermissions.setPermissionCategory(category, false);
        player.inputPermissions.setPermissionCategory(InputPermissionCategory.Sneak, true);
        const dx = TRIM_PREVIEW.stand.x - TRIM_PREVIEW.camera.x;
        const dz = TRIM_PREVIEW.stand.z - TRIM_PREVIEW.camera.z;
        const pitch = Math.atan2(TRIM_PREVIEW.camera.y - (TRIM_PREVIEW.stand.y + 1), Math.hypot(dx, dz)) * 180 / Math.PI;
        player.camera.setCamera("minecraft:free", {
            location: TRIM_PREVIEW.camera,
            rotation: { x: pitch, y: 90 },
        });
        session.initializing = false;
        let elapsed = 0;
        let sneakTicks = 0;
        
        // Raw movement uses +X for left and -X for right, even with movement disabled.
        const horizontalStep = () => {
            const x = player.inputInfo.getMovementVector().x;
            return x >= 0.5 ? -1 : x <= -0.5 ? 1 : 0;
        };
        let lastDirection = horizontalStep();
        const result = new Promise(resolve => { session.resolve = resolve; });
        session.interval = system.runInterval(() => {
            try {
                if (!player.isValid || player.dimension.id !== TRIM_PREVIEW.dimension || !session.entity.isValid) {
                    finish(session); return;
                }
                elapsed += 2;
                if (elytraSkin?.index === 8) syncGoldenClockTime(session.entity);
                // Renew the native cleanup timer while the session is alive.
                if (elapsed % 100 === 0) session.entity.triggerEvent("pa:keep_preview");
                const sneakHeld = player.isSneaking || session.sneakButtonDown || player.inputInfo.getButtonState(InputButton.Sneak) === ButtonState.Pressed;
                sneakTicks = sneakHeld ? sneakTicks + 2 : 0;
                if (sneakTicks >= TRIM_PREVIEW.sneakExitTicks) { finish(session, true); return; }
                const direction = horizontalStep();
                if (!elytraSkin && direction !== 0 && direction !== lastDirection) {
                    const next = (armorIndex + direction + PREVIEW_ARMORS.length) % PREVIEW_ARMORS.length;
                    if (next !== armorIndex) {
                        armorIndex = next;
                        player.setPropertyOverrideForEntity(session.entity, "pa:preview_armor", armorIndex);
                        player.runCommand("execute at @s run playsound random.click @s ~ ~ ~ 200 1");
                    }
                }
                // Small joystick noise must not count as releasing the direction.
                if (direction !== 0 || Math.abs(player.inputInfo.getMovementVector().x) < 0.2) lastDirection = direction;
                const centerLabel = sneakTicks > 0
                    ? `§e종료까지 ${((TRIM_PREVIEW.sneakExitTicks - sneakTicks) / 20).toFixed(1)}초`
                    : `§b${PREVIEW_ARMORS[armorIndex]} §7(${armorIndex + 1}/7)`;
                player.onScreenDisplay.setActionBar(elytraSkin ? (sneakTicks > 0 ? centerLabel : elytraSkin.displayName + " | 웅크리기 3초: 돌아가기") : `§f◀  ${centerLabel}  §f▶`);
            } catch (error) {
                console.warn(`[TrimPreview] ${error}`);
                finish(session);
            }
        }, 2);
        return await result;
    } catch (error) {
        console.warn(`[TrimPreview] ${error}`);
        if (player.isValid) player.sendMessage(`§c미리보기를 시작하지 못했습니다: ${error.message ?? error}`);
        return false;
    } finally {
        session.initializing = false;
        finish(session);
        releaseRegion();
    }
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    const session = sessions.get(playerId);
    if (session) finish(session);
});
world.afterEvents.playerButtonInput.subscribe(({ player, button, newButtonState }) => {
    if (button !== InputButton.Sneak) return;
    const session = sessions.get(player.id);
    if (!session || session.finished) return;
    session.sneakButtonDown = newButtonState === ButtonState.Pressed;
});
world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
    const session = sessions.get(hurtEntity.id);
    if (session) finish(session);
});
world.afterEvents.playerSpawn.subscribe(({ player }) => {
    system.run(() => {
        try { cancelTrimPreview(player); }
        catch (error) { console.warn(`[TrimPreview] spawn recovery: ${error}`); }
    });
});
// Recover interrupted sessions after /reload. Native entity timers also remove stale mannequins.
system.run(() => {
    for (const player of world.getAllPlayers()) {
        try { restorePlayer(player); } catch (error) { console.warn(`[TrimPreview] reload recovery: ${error}`); }
    }
    releaseRegion();
    try {
        for (const type of [TYPE, "pa:elytra_preview"]) {
            for (const entity of world.getDimension(TRIM_PREVIEW.dimension).getEntities({ type })) entity.remove();
        }
    } catch { /* Preview dimension may not be ready yet. */ }
});

