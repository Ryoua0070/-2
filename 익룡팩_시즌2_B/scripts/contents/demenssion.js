import { system, world, GameMode, EntityInitializationCause, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { isInsideTimedMine, getMineSeconds } from "./mineTime.js";
import { BAG_TYPES } from "./personalBagStore.js";

const DIMENSION_ID = "custom:lobby";
const VILLAGE_DIMENSION_ID = "custom:village";
export const MAINMAP_DIMENSION_ID = "custom:mainmap";
export const END_DIMENSION_ID = "minecraft:the_end";
const CASINO_DIMENSION_ID = "custom:casino";

const OVERWORLD_SPAWN = {
    x: 0,
    y: 174,
    z: 0
};

const VILLAGE_SPAWN = {
    x: 0.5,
    y: 100,
    z: 0.5
};

export const MAINMAP_SPAWN = {
    x: -17.62,
    y: 81.50,
    z: 0.44,
};
export const MAINMAP_ROTATION = { x: 0, y: -90 };
// Colored cushion items place a single minecraft:cushion entity type.
const isCushion = (typeId) => typeId === "minecraft:cushion" || typeId?.endsWith("_cushion") === true;
const isBucket = (typeId) => typeId === "minecraft:bucket" || typeId?.endsWith("_bucket") === true;

const MINE_PORTAL_DESTINATION = { x: 1001.35, y: 92, z: 1003.66 };
const MINE_ENTRANCE_DESTINATION = { x: -107.91, y: 81, z: 52.74 };
const playersInsidePortal = new Set();

// Require leaving all anchor radii before another teleport to prevent loops.
system.runInterval(() => {
    const onlinePlayerIds = new Set();
    for (const player of world.getAllPlayers()) {
        onlinePlayerIds.add(player.id);
        const portals = player.dimension.getEntities({
            type: "minecraft:armor_stand",
            location: player.location,
            maxDistance: 2,
        });
        const mainmapPortal = portals.find(portal => portal.hasTag("tp_mainmap"));
        const minePortal = portals.find(portal => portal.hasTag("tp_mine"));
        const mineEntrancePortal = portals.find(portal => portal.hasTag("tp_mine_enter"));
        if (!mainmapPortal && !minePortal && !mineEntrancePortal) {
            playersInsidePortal.delete(player.id);
            continue;
        }
        if (playersInsidePortal.has(player.id)) continue;
        if (!mainmapPortal && mineEntrancePortal) {
            player.teleport(MINE_ENTRANCE_DESTINATION, {
                dimension: world.getDimension(MAINMAP_DIMENSION_ID),
            });
            playersInsidePortal.add(player.id);
            continue;
        }
        if (!mainmapPortal && getMineSeconds(player) <= 0) {
            playersInsidePortal.add(player.id);
            player.sendMessage("§c광산 잔여 시간이 없어 입장할 수 없습니다. \n§e광산 티켓을 사용해 시간을 적립한 뒤 다시 입장해주세요. §7입장권은 <광부의 집>에서 구매할 수 있습니다.");
            continue;
        }
        player.teleport(mainmapPortal ? MAINMAP_SPAWN : MINE_PORTAL_DESTINATION, {
            dimension: mainmapPortal ? world.getDimension(MAINMAP_DIMENSION_ID) : player.dimension,
            rotation: mainmapPortal ? MAINMAP_ROTATION : { x: 0, y: 180 },
        });
        playersInsidePortal.add(player.id);
    }
    for (const playerId of playersInsidePortal) {
        if (!onlinePlayerIds.has(playerId)) playersInsidePortal.delete(playerId);
    }
}, 2);

// mainmap is a protected hub: allow item drops, fireworks, end crystals, armor stands, cushions and NPCs.
const MAINMAP_ALLOWED_SPAWNS = new Set([
    "minecraft:item", "minecraft:fireworks_rocket", "minecraft:ender_crystal",
    "minecraft:armor_stand", "minecraft:npc", "minecraft:arrow", "minecraft:snowball", "pa:ore_golem",
    "pa:trash_bin",
    "pa:mine_ore_marker",
    "pa:end_raid_open_sign",
    "pa:trim_preview", "pa:elytra_preview", ...BAG_TYPES,
]);

// Protect hub armor stands, cushions and mine anchors from player damage.
world.beforeEvents.entityHurt.subscribe(event => {
    const { hurtEntity, damageSource } = event;
    if (hurtEntity.dimension.id !== MAINMAP_DIMENSION_ID) return;
    if (hurtEntity.typeId === "pa:mine_ore_marker") {
        event.cancel = true;
        return;
    }
    if (hurtEntity.typeId !== "minecraft:armor_stand" && !isCushion(hurtEntity.typeId)) return;
    const attacker = damageSource.damagingEntity;
    if (attacker?.typeId !== "minecraft:player"
        || attacker.dimension.id !== MAINMAP_DIMENSION_ID
        || attacker.getGameMode() === GameMode.Creative) return;
    event.cancel = true;
});

world.beforeEvents.playerItemAttackEntity?.subscribe(event => {
    const { player, target } = event;
    if (player.dimension.id !== MAINMAP_DIMENSION_ID || player.getGameMode() === GameMode.Creative) return;
    if (isCushion(target.typeId)) event.cancel = true;
});

world.afterEvents.entitySpawn.subscribe(event => {
    const entity = event.entity;
    let dimensionId;
    let typeId;
    try {
        if (!entity.isValid) return;
        dimensionId = entity.dimension.id;
        typeId = entity.typeId;
    } catch {
        // Another entitySpawn handler may remove the entity before this listener runs.
        return;
    }
    if (dimensionId !== MAINMAP_DIMENSION_ID) return;
    if (event.cause !== EntityInitializationCause.Spawned) return;
    if (MAINMAP_ALLOWED_SPAWNS.has(typeId) || isCushion(typeId)) return;
    system.run(() => {
        try {
            if (entity.isValid) entity.remove();
        } catch { /* The entity may have despawned before this deferred callback. */ }
    });
});

const MINE_BREAKABLE_ORES = new Set([
    "minecraft:coal_ore", "minecraft:deepslate_coal_ore",
    "minecraft:iron_ore", "minecraft:deepslate_iron_ore",
    "minecraft:copper_ore", "minecraft:deepslate_copper_ore",
    "minecraft:gold_ore", "minecraft:deepslate_gold_ore",
    "minecraft:redstone_ore", "minecraft:lit_redstone_ore",
    "minecraft:deepslate_redstone_ore", "minecraft:lit_deepslate_redstone_ore",
    "minecraft:lapis_ore", "minecraft:deepslate_lapis_ore",
    "minecraft:diamond_ore", "minecraft:deepslate_diamond_ore",
    "minecraft:emerald_ore", "minecraft:deepslate_emerald_ore",
    "minecraft:quartz_ore", "minecraft:nether_gold_ore", "minecraft:ancient_debris",
    "pa:saphire_ore", "pa:ruby_ore", "pa:opal_ore",
]);

function hasMapProtection(player) {
    const dimension = player.dimension.id;
    return (dimension === MAINMAP_DIMENSION_ID || dimension === END_DIMENSION_ID)
        && player.getGameMode() !== GameMode.Creative;
}

function isWaterBlock(typeId) {
    return typeId === "minecraft:water" || typeId === "minecraft:flowing_water";
}

// Non-creative players may only mine approved ores inside the paid mine area.
world.beforeEvents.playerBreakBlock.subscribe(event => {
    const { player } = event;
    if (!hasMapProtection(player)) return;
    if (player.dimension.id === MAINMAP_DIMENSION_ID && isInsideTimedMine(player) && isInsideTimedMine(event.block)
        && getMineSeconds(player) > 0 && MINE_BREAKABLE_ORES.has(event.block.typeId)) return;
    event.cancel = true;
});

// Protect the hub and the End from normal block placement.
world.beforeEvents.playerPlaceBlock.subscribe(event => {
    const { player } = event;
    if (!hasMapProtection(player)) return;
    if (player.dimension.id === END_DIMENSION_ID && isWaterBlock(event.permutationToPlace?.type.id)) return;
    event.cancel = true;
});

const MAP_BLOCKED_ITEMS = new Set([
    "minecraft:flint_and_steel", "minecraft:fire_charge", "minecraft:bone_meal",
    "minecraft:diamond_shovel", "minecraft:golden_shovel", "minecraft:iron_shovel",
    "minecraft:stone_shovel", "minecraft:wooden_shovel", "minecraft:netherite_shovel",
    "minecraft:diamond_hoe", "minecraft:golden_hoe", "minecraft:iron_hoe",
    "minecraft:stone_hoe", "minecraft:wooden_hoe", "minecraft:netherite_hoe",
]);
world.beforeEvents.itemUse.subscribe(event => {
    const player = event.source;
    if (player?.typeId !== "minecraft:player") return;
    if (!hasMapProtection(player)) return;
    const typeId = event.itemStack?.typeId;
    // The targeted block event checks what the empty bucket can collect.
    if (player.dimension.id === END_DIMENSION_ID && (typeId === "minecraft:water_bucket" || typeId === "minecraft:bucket")) return;
    if (MAP_BLOCKED_ITEMS.has(typeId) || isBucket(typeId) || isCushion(typeId)) event.cancel = true;
});

// Cancel only interactions that can alter terrain or ignite blocks. Custom
// items that use block targeting (clover, trim tickets, etc.) remain usable.
world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    const { player, itemStack, block } = event;
    if (!hasMapProtection(player)) return;
    const typeId = itemStack?.typeId;
    if (player.dimension.id === END_DIMENSION_ID) {
        if (typeId === "minecraft:water_bucket") return;
        if (typeId === "minecraft:bucket" && (isWaterBlock(block.typeId) || block.isWaterlogged)) return;
    }
    if (MAP_BLOCKED_ITEMS.has(typeId) || isBucket(typeId) || isCushion(typeId)) event.cancel = true;
});

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, itemStack } = event;
    if (!hasMapProtection(player)) return;
    if (isBucket(itemStack?.typeId)) event.cancel = true;
});

const MAP_BLOCKED_INTERACTIONS = new Set([
    "minecraft:barrel", "minecraft:brewing_stand", "minecraft:chest", "minecraft:trapped_chest",
    "minecraft:dispenser", "minecraft:dropper", "minecraft:hopper", "minecraft:shulker_box",
    "minecraft:undyed_shulker_box", "minecraft:ender_chest", "minecraft:furnace",
    "minecraft:blast_furnace", "minecraft:smoker", "minecraft:anvil",
    "minecraft:chipped_anvil", "minecraft:damaged_anvil", "minecraft:lectern", "minecraft:loom",
    "minecraft:cartography_table", "minecraft:stonecutter_block", "minecraft:grindstone",
    "minecraft:smithing_table", "minecraft:enchanting_table", "minecraft:composter",
    "minecraft:beehive", "minecraft:bee_nest", "minecraft:decorated_pot", "minecraft:crafter",
    "minecraft:fence_gate", "minecraft:trapdoor", "minecraft:sign",
]);
world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    const { player, block } = event;
    if (!hasMapProtection(player)) return;
    const typeId = block.typeId;
    if (MAP_BLOCKED_INTERACTIONS.has(typeId)
        || typeId.endsWith("_fence_gate")
        || typeId.endsWith("_trapdoor")
        || typeId.endsWith("_sign")
        || typeId.endsWith("_shulker_box")) event.cancel = true;
});

// Preserve raid damage while preventing explosions from damaging the map.
world.beforeEvents.explosion.subscribe(event => {
    if (event.dimension.id === END_DIMENSION_ID) event.setImpactedBlocks([]);
});

const CASINO_SPAWN = {
    x: 0,
    y: 100,
    z: 0
};

// 서버 시작 시 차원 등록
system.beforeEvents.startup.subscribe((event) => {
    event.dimensionRegistry.registerCustomDimension(DIMENSION_ID);
    event.dimensionRegistry.registerCustomDimension(VILLAGE_DIMENSION_ID);
    event.dimensionRegistry.registerCustomDimension(MAINMAP_DIMENSION_ID);
    event.dimensionRegistry.registerCustomDimension(CASINO_DIMENSION_ID);

    event.customCommandRegistry.registerCommand({
        name: "custom:광장",
        description: "광장(mainmap)으로 이동합니다.",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
    }, (origin) => {
        const player = origin.sourceEntity;
        if (player?.typeId !== "minecraft:player") {
            return { status: CustomCommandStatus.Failure, message: "플레이어만 사용할 수 있습니다." };
        }

        system.run(() => {
            const dimension = world.getDimension(MAINMAP_DIMENSION_ID);
            player.setSpawnPoint({ ...MAINMAP_SPAWN, dimension });
            player.teleport(MAINMAP_SPAWN, { dimension, rotation: MAINMAP_ROTATION });
        });
        return { status: CustomCommandStatus.Success };
    });
});

// !lobby 입력 시 이동
world.beforeEvents.chatSend.subscribe((event) => {

    if (event.message === "!lobby") {
        event.cancel = true;

        system.run(() => {
            const dimension = world.getDimension(DIMENSION_ID);

            event.sender.teleport(
                {
                    x: 0.5,
                    y: 100,
                    z: 0.5,
                },
                {
                    dimension,
                }
            );
        });
        return;
    }

    if (event.message === "!casino") {
        event.cancel = true;

        system.run(() => {
            const dimension = world.getDimension(CASINO_DIMENSION_ID);

            event.sender.teleport(
                CASINO_SPAWN,
                {
                    dimension,
                }
            );
        });
        return;
    }
});
