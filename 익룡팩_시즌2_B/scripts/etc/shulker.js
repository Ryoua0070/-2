import { world, system } from "@minecraft/server";

function isShulkerBox(item) {
    return Boolean(item?.typeId.startsWith("minecraft:") && item.typeId.endsWith("shulker_box"));
}

function purgePlayerShulkers(player) {
    if (!player?.isValid) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return;
    for (let slot = 0; slot < inventory.size; slot++) {
        if (isShulkerBox(inventory.getItem(slot))) {
            inventory.setItem(slot, undefined);
        }
    }
}

world.afterEvents.playerInventoryItemChange.subscribe(({ player, itemStack, slot }) => {
    if (!isShulkerBox(itemStack)) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) inventory.setItem(slot, undefined);
});

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) system.run(() => purgePlayerShulkers(player));
});

system.run(() => {
    for (const player of world.getAllPlayers()) purgePlayerShulkers(player);
});
