import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

const NPC_TAG = "gacha_shop";
const COUPON_ID = "pa:gacha_coupon";
const COUPON_GLYPH = "";
const activeShops = new Set();
const SHOP_ITEMS = [
    { id: "minecraft:diamond", name: "다이아몬드", price: 20, icon: "textures/items/diamond" },
    { id: "minecraft:netherite_upgrade_smithing_template", name: "네더라이트 형판", price: 100, icon: "textures/items/netherite_upgrade_smithing_template" },
    { id: "pa:sharttered_flightstone_fragment", name: "비행석 파편", price: 350, icon: "textures/items/pamobile/pa_sharttered_flightstone_fragment" },
    { id: "pa:gacha_capsule01", name: "겉날개 스킨 소환석", price: 500, icon: "textures/items/pamobile/gacha_capsule01" },
];

function getContainer(player) {
    return player.getComponent("minecraft:inventory")?.container;
}

function countItem(container, typeId) {
    let count = 0;
    for (let slot = 0; slot < container.size; slot++) {
        const stack = container.getItem(slot);
        if (stack?.typeId === typeId) count += stack.amount;
    }
    return count;
}

function canFitReward(container, reward) {
    const sample = new ItemStack(reward.id, 1);
    for (let slot = 0; slot < container.size; slot++) {
        const stack = container.getItem(slot);
        if (!stack || (stack.typeId === reward.id && stack.amount < sample.maxAmount)) return true;
    }
    return false;
}

function exchangeOne(player, reward) {
    const container = getContainer(player);
    if (!container) return false;
    const couponCount = countItem(container, COUPON_ID);
    if (couponCount < reward.price) {
        player.sendMessage(`§c가챠 쿠폰이 부족합니다. §f필요 ${reward.price} ${COUPON_GLYPH} / 보유 ${couponCount} ${COUPON_GLYPH}`);
        return false;
    }
    if (!canFitReward(container, reward)) {
        player.sendMessage("§c인벤토리에 보상 아이템을 받을 공간이 없습니다.");
        return false;
    }

    const originalSlots = [];
    let toRemove = reward.price;
    try {
        for (let slot = 0; slot < container.size && toRemove > 0; slot++) {
            const stack = container.getItem(slot);
            if (stack?.typeId !== COUPON_ID) continue;
            originalSlots.push({ slot, stack: stack.clone() });
            const removed = Math.min(toRemove, stack.amount);
            if (removed === stack.amount) container.setItem(slot, undefined);
            else {
                stack.amount -= removed;
                container.setItem(slot, stack);
            }
            toRemove -= removed;
        }
        if (toRemove !== 0) throw new Error("쿠폰 수량이 변경되었습니다.");
        const leftover = container.addItem(new ItemStack(reward.id, 1));
        if (leftover) throw new Error("보상 아이템 지급 공간이 부족합니다.");
        player.sendMessage(`§a[가챠 교환] §f${reward.name} 1개를 교환했습니다. §7(-${reward.price} ${COUPON_GLYPH})`);
        return true;
    } catch (error) {
        for (const saved of originalSlots) container.setItem(saved.slot, saved.stack);
        console.warn(`[GachaShop] 교환 실패: ${error}`);
        player.sendMessage("§c교환에 실패했습니다. 쿠폰은 차감되지 않았습니다.");
        return false;
    }
}

function showShop(player) {
    if (!player.isValid || activeShops.has(player.id)) return;
    activeShops.add(player.id);
    const container = getContainer(player);
    if (!container) {
        activeShops.delete(player.id);
        return;
    }
    const form = new ActionFormData()
        .title("shop")
        .body(`§f    보유 가챠 쿠폰: §e${countItem(container, COUPON_ID)} ${COUPON_GLYPH}`);
    for (const item of SHOP_ITEMS) {
        form.button(`§f${item.name}\n§b${item.price} ${COUPON_GLYPH}`, item.icon);
    }
    form.show(player).then(result => {
        if (!result.canceled && Number.isInteger(result.selection)) {
            const item = SHOP_ITEMS[result.selection];
            if (item) exchangeOne(player, item);
            system.run(() => showShop(player));
        }
    }).catch(error => {
        console.warn(`[GachaShop] 상점 표시 오류: ${error}`);
    }).finally(() => activeShops.delete(player.id));
}

world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    if (event.target.typeId !== "minecraft:npc" || !event.target.hasTag(NPC_TAG)) return;
    event.cancel = true;
    system.run(() => showShop(event.player));
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => activeShops.delete(playerId));
