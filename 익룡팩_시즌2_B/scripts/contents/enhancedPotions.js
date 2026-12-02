import { world } from "@minecraft/server";

// 강화 포션 효과 정의 (amplifier = 레벨 - 1, 20틱 = 1초, 즉시 효과는 duration 1틱)
const ENHANCED_POTIONS = Object.freeze({
    "pa:potion_strength_3": [
        { effect: "strength", duration: 75 * 20, amplifier: 2 },          // 힘 III (1:15)
    ],
    "pa:potion_swiftness_3": [
        { effect: "speed", duration: 75 * 20, amplifier: 2 },             // 신속 III (1:15)
    ],
    "pa:potion_leaping_3": [
        { effect: "jump_boost", duration: 75 * 20, amplifier: 2 },        // 점프 강화 III (1:15)
    ],
    "pa:potion_regeneration_3": [
        { effect: "regeneration", duration: 18 * 20, amplifier: 2 },      // 재생 III (0:18)
    ],
    "pa:potion_healing_3": [
        { effect: "instant_health", duration: 1, amplifier: 2 },          // 즉시 회복 III
    ],
    "pa:potion_harming_3": [
        { effect: "instant_damage", duration: 1, amplifier: 2 },          // 즉시 피해 III
    ],
    "pa:potion_poison_3": [
        { effect: "poison", duration: 18 * 20, amplifier: 2 },            // 독 III (0:18)
    ],
    "pa:potion_slowness_5": [
        { effect: "slowness", duration: 17 * 20, amplifier: 4 },          // 구속 V (0:17)
    ],
    "pa:potion_turtle_master_3": [
        { effect: "slowness", duration: 17 * 20, amplifier: 6 },          // 구속 VII (0:17)
        { effect: "resistance", duration: 17 * 20, amplifier: 4 },        // 저항 V (0:17)
    ],
});

world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
    if (!source?.isValid || source.typeId !== "minecraft:player" || !itemStack) return;
    const effects = ENHANCED_POTIONS[itemStack.typeId];
    if (!effects) return;
    for (const spec of effects) {
        try {
            source.addEffect(spec.effect, spec.duration, {
                amplifier: spec.amplifier,
                showParticles: true,
            });
        } catch (error) {
            console.warn(`[EnhancedPotions] 효과 적용 실패 (${itemStack.typeId}/${spec.effect}): ${error}`);
        }
    }
});
