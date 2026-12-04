import { world, system, ItemStack } from "@minecraft/server";

const RADIUS = 20;
const GACHA_DIMENSION_ID = "custom:mainmap";
const CHECK_INTERVAL = 2;
const OWNER_TAG_RADIUS = 3; // 아이템 스폰 시 소유자 추정 반경

function distanceSq(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
}

// 아이템이 스폰되는 순간, 가장 가까운 플레이어를 소유자로 추정해서 태깅
world.afterEvents.entitySpawn.subscribe((event) => {
    const entity = event.entity;
    let dim;
    try {
        if (!entity.isValid || entity.typeId !== "minecraft:item") return;
        dim = entity.dimension;
    } catch {
        // Other spawn listeners can remove an entity before this callback runs.
        return;
    }
    if (dim.id !== GACHA_DIMENSION_ID) return;
    const nearbyPlayers = dim.getPlayers({
        location: entity.location,
        maxDistance: OWNER_TAG_RADIUS
    });

    if (nearbyPlayers.length === 0) return;

    let closest = nearbyPlayers[0];
    let minDist = distanceSq(entity.location, closest.location);

    for (const p of nearbyPlayers) {
        const d = distanceSq(entity.location, p.location);
        if (d < minDist) {
            minDist = d;
            closest = p;
        }
    }

    entity.setDynamicProperty("ownerId", closest.id);
});

system.run(() => {

    system.runInterval(() => {

        const dim = world.getDimension(GACHA_DIMENSION_ID);
        if (dim.getPlayers().length === 0) return;

        for (const itemEntity of dim.getEntities({ type: "minecraft:item" })) {

            if (itemEntity.hasTag("gachaReward") || itemEntity.hasTag("checked"))
                continue;

            const itemComp = itemEntity.getComponent("minecraft:item");
            if (!itemComp) continue;

            const item = itemComp.itemStack;
            const amount = item.amount;

            const block = dim.getBlock(itemEntity.location);
            if (!block || block.typeId !== "minecraft:water")
                continue;

            let found = false;

            for (const stand of dim.getEntities({
                type: "minecraft:armor_stand",
                location: itemEntity.location,
                maxDistance: RADIUS
            })) {
                if (stand.hasTag("wishgacha")) {
                    found = true;
                    break;
                }
            }

            if (!found)
                continue;

            // ===== 코인이 아닌 경우 =====

            if (item.typeId !== "pa:coin") {

                if (itemEntity.hasTag("checked"))
                    continue;

                itemEntity.addTag("checked");

                const ownerId = itemEntity.getDynamicProperty("ownerId");

                if (ownerId) {
                    const owner = dim.getPlayers().find(p => p.id === ownerId);
                    if (owner) {
                        owner.applyDamage(5);
                        owner.sendMessage("§c[경고] §7분수대에 쓰레기를 버리지 마세요.");
                    }
                }

                continue;
            }

            // ===== 코인 처리 =====

            const pos = {
                x: itemEntity.location.x,
                y: itemEntity.location.y,
                z: itemEntity.location.z
            };

            const rewards = new Map();
            let jackpotCount = 0;

            for (let i = 0; i < amount; i++) {

                let rewardId;
                let jackpot = false;

                const r = Math.random() * 100;

                if (r < 83.5) {
                    rewardId = "pa:gacha_coupon";
                }
                else if (r < 96.5) {
                    rewardId = "minecraft:diamond";
                }
                else if (r < 99.0) {
                    rewardId = "minecraft:netherite_upgrade_smithing_template";
                }
                else if (r < 99.7) {
                    rewardId = "pa:sharttered_flightstone_fragment";
                    jackpot = true;
                }
                else {
                    rewardId = "pa:gacha_capsule01";
                    jackpot = true;
                }

                rewards.set(
                    rewardId,
                    (rewards.get(rewardId) ?? 0) + 1
                );

                if (jackpot)
                    jackpotCount++;
            }

            itemEntity.remove();

            for (const [rewardId, count] of rewards) {

                let remain = count;

                while (remain > 0) {

                    const give = Math.min(remain, 64);

                    const reward = dim.spawnItem(
                        new ItemStack(rewardId, give),
                        pos
                    );

                    reward.addTag("gachaReward");

                    remain -= give;
                }
            }

            for (let i = 0; i < jackpotCount; i++) {
                try {
                    dim.runCommand(
                        `summon fireworks_rocket ${pos.x} ${pos.y + 0.2} ${pos.z}`
                    );
                } catch {}
            }
        }

    }, 6);

});
