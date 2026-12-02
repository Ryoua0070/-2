import { ButtonState, InputButton, system, world } from "@minecraft/server";

const preference = "pa:bgm_enabled";
const playing = new Set();
const waitingForMovement = new Map();

export function isBgmEnabled(player) {
    return player.getDynamicProperty(preference) ?? true;
}

function syncEndBgm(player) {
    const shouldPlay = player.dimension.id === "minecraft:the_end"
        && !waitingForMovement.has(player.id) && isBgmEnabled(player);
    if (shouldPlay === playing.has(player.id)) return;

    if (shouldPlay) {
        player.playMusic("pa.bgm.shaded_heart", { loop: true, fade: 0 });
        playing.add(player.id);
    } else {
        player.stopMusic();
        playing.delete(player.id);
    }
}

export function setBgmEnabled(player, enabled) {
    player.setDynamicProperty(preference, enabled);
    syncEndBgm(player);
}

function beginVisit(player) {
    if (player.dimension.id === "minecraft:the_end") {
        waitingForMovement.set(player.id, player);
    } else {
        waitingForMovement.delete(player.id);
    }
    syncEndBgm(player);
}

world.afterEvents.playerDimensionChange.subscribe(({ player }) => beginVisit(player));
world.afterEvents.playerSpawn.subscribe(({ player }) => beginVisit(player));
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    playing.delete(playerId);
    waitingForMovement.delete(playerId);
});
system.run(() => world.getAllPlayers().forEach(beginVisit));

system.runInterval(() => {
    for (const [id, player] of waitingForMovement) {
        if (!player.isValid) {
            waitingForMovement.delete(id);
            continue;
        }
        const input = player.inputInfo;
        const movement = input.getMovementVector();
        if (Math.abs(movement.x) <= 0.01 && Math.abs(movement.y) <= 0.01
            && input.getButtonState(InputButton.Jump) !== ButtonState.Pressed) continue;

        waitingForMovement.delete(id);
        syncEndBgm(player);
    }
}, 1);
