import { system, world } from "@minecraft/server";

// Objectives found in the supplied world but not referenced by the current pack.
// Keep this list explicit so the cleanup event cannot remove unrelated objectives.
const UNUSED_SCOREBOARD_OBJECTIVES = [
  "airSupply", "amountChest", "amountFeet", "amountHead", "amountLegs",
  "amountMainhand", "amountOffhand", "applyKBV", "applyKBX", "applyKBZ",
  "blockBreakX", "blockBreakY", "blockBreakZ",
  "blockInteractX", "blockInteractY", "blockInteractZ",
  "blockPlaceX", "blockPlaceY", "blockPlaceZ",
  "currentDurabilityChest", "currentDurabilityFeet", "currentDurabilityHead",
  "currentDurabilityLegs", "currentDurabilityMainhand", "currentDurabilityOffhand",
  "damageDealt", "damageTaken",
  "disable_break_block", "disable_hurt_with_entity",
  "disable_interact_with_block", "disable_interact_with_entity",
  "disable_item_pickup", "disable_message", "disable_place_block",
  "durabilityChest", "durabilityFeet", "durabilityHead", "durabilityLegs",
  "durabilityMainhand", "durabilityOffhand", "farmer:events", "farmer:timer",
  "health", "hitBlockX", "hitBlockY", "hitBlockZ", "hunger",
  "knockbackX", "knockbackY", "level", "lunge:level",
  "maxDurabilityChest", "maxDurabilityFeet", "maxDurabilityHead",
  "maxDurabilityLegs", "maxDurabilityMainhand", "maxDurabilityOffhand",
  "minecraft:night_vision:amplifier", "minecraft:night_vision:duration",
  "moonPhase", "playerUUID", "riderSeat", "selectedSlot",
  "spawnX", "spawnY", "spawnZ", "totalXpNeededToNextLevel",
  "tpX", "tpY", "tpZ", "velocity", "viewX", "viewY", "viewZ",
  "world", "x", "xpEarnedCurrentLevel", "xpNeededToNextLevel", "y", "z",
];

const ACTIVE_SCOREBOARD_OBJECTIVES = new Set([
  "Debt", "FarmerExp", "FarmerLv", "Gem", "MinerExp", "MinerLv", "Money", "Seal", "minetime", "pa_online_list",
]);

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "pa:unused_scoreboards_list" && event.id !== "pa:unused_scoreboards_remove") return;

  const player = event.sourceEntity?.typeId === "minecraft:player" ? event.sourceEntity : undefined;
  const report = (message) => player ? player.sendMessage(message) : world.sendMessage(message);

  if (event.id === "pa:unused_scoreboards_list") {
    report(`§e[스코어보드 정리] 삭제 후보 ${UNUSED_SCOREBOARD_OBJECTIVES.length}개 / 유지 ${ACTIVE_SCOREBOARD_OBJECTIVES.size}개`);
    for (let i = 0; i < UNUSED_SCOREBOARD_OBJECTIVES.length; i += 8) {
      report(`§7${UNUSED_SCOREBOARD_OBJECTIVES.slice(i, i + 8).join(", ")}`);
    }
    report(`§a유지: ${[...ACTIVE_SCOREBOARD_OBJECTIVES].join(", ")}`);
    return;
  }

  system.run(() => {
    let removed = 0;
    const missing = [];
    const protectedNames = [];

    for (const objectiveName of UNUSED_SCOREBOARD_OBJECTIVES) {
      if (ACTIVE_SCOREBOARD_OBJECTIVES.has(objectiveName)) {
        protectedNames.push(objectiveName);
        continue;
      }

      try {
        const objective = world.scoreboard.getObjective(objectiveName);
        if (!objective) continue;
        if (world.scoreboard.removeObjective(objective)) removed++;
      } catch (error) {
        missing.push(`${objectiveName} (${error})`);
      }
    }

    report(`§a[스코어보드 정리 완료] ${removed}개 삭제했습니다. 없는 목표는 건너뛰었습니다.`);
    if (protectedNames.length) report(`§c안전 보호로 제외: ${protectedNames.join(", ")}`);
    if (missing.length) report(`§c처리 오류: ${missing.join(", ")}`);
  });
});
