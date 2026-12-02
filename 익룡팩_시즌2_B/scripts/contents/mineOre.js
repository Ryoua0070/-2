import { world, ItemStack, GameMode } from "@minecraft/server";

const CUSTOM_ORE_DROPS = {
    "pa:saphire_ore": "pa:sapphire",
    "pa:ruby_ore": "pa:ruby",
    "pa:opal_ore": "pa:opal"
};

// 광석의 기본 1개 드롭은 블록 루트 테이블에 맡기고 행운 추가분만 처리한다.
world.afterEvents.playerBreakBlock.subscribe((event) => {
    const dropId = CUSTOM_ORE_DROPS[event.brokenBlockPermutation.type.id];
    if (!dropId) return;
    if (event.player.getGameMode() === GameMode.Creative || !world.gameRules.doTileDrops) return;

    const tool = event.itemStackBeforeBreak;
    if (!tool) return;
    const validTool = tool.typeId === "minecraft:diamond_pickaxe"
        || tool.typeId === "minecraft:netherite_pickaxe"
        || (tool.hasTag("minecraft:is_pickaxe")
            && (tool.hasTag("minecraft:diamond_tier") || tool.hasTag("minecraft:netherite_tier")));
    if (!validTool) return;

    const enchantable = tool.getComponent("minecraft:enchantable");
    if (enchantable?.getEnchantment("silk_touch")) return;
    const fortune = enchantable?.getEnchantment("fortune")?.level ?? 0;
    if (fortune <= 0) return;

    // 바닐라 광석 행운 보너스 분포: 0개는 2/(레벨+2), 1..레벨개는 각 1/(레벨+2).
    const bonus = Math.max(0, Math.floor(Math.random() * (fortune + 2)) - 1);
    if (bonus === 0) return;
    const { x, y, z } = event.block.location;
    event.dimension.spawnItem(new ItemStack(dropId, bonus), {
        x: x + 0.5, y: y + 0.5, z: z + 0.5
    });
});
