import { world, system } from "@minecraft/server";

// Remove every shulker box from player inventories every 10 ticks (0.5s).
system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
        const inventory = player.getComponent("minecraft:inventory")?.container;
        if (!inventory) continue;

        for (let slot = 0; slot < inventory.size; slot++) {
            const item = inventory.getItem(slot);
            if (item?.typeId.startsWith("minecraft:") && item.typeId.endsWith("shulker_box")) {
                inventory.setItem(slot);
            }
        }
    }
}, 10);
