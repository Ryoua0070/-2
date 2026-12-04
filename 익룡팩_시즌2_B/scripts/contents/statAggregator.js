/**
 * statAggregator.js
 * CR/CDM 최종 합산 지점.
 * 전투 로직은 이 파일의 getTotalCR / getTotalCDM 만 호출하면 됨.
 * 나중에 아티팩트 등 새 소스가 생기면 이 파일에만 한 줄 추가하면 확장 가능.
 */

import { EquipmentSlot, world } from "@minecraft/server";
import { DP_WEAPON_CR, DP_WEAPON_CDM, SB_ARTIFACT_CR, SB_ARTIFACT_CDM } from "./constants.js";
import { getTierBonusStats, normalizeTierLevel } from "./tierConfig.js";

/** 플레이어 메인핸드 무기의 재조정 CR 값 조회 */
export function getWeaponCR(player) {
  const item = getMainhandItem(player);
  if (!item) return 0;
  return item.getDynamicProperty(DP_WEAPON_CR) ?? 0;
}

/** 플레이어 메인핸드 무기의 재조정 CDM 값 조회 */
export function getWeaponCDM(player) {
  const item = getMainhandItem(player);
  if (!item) return 0;
  return item.getDynamicProperty(DP_WEAPON_CDM) ?? 0;
}

/**
 * 아티팩트 등 플레이어 귀속 CR (스코어보드 기반)
 * TODO: 아티팩트 시스템 구현 시 이 함수 내부만 채우면 됨. 지금은 placeholder.
 */
export function getArtifactCR(player) {
  return readScoreSafe(SB_ARTIFACT_CR, player);
}

/** 아티팩트 등 플레이어 귀속 CDM (스코어보드 기반) */
export function getArtifactCDM(player) {
  return readScoreSafe(SB_ARTIFACT_CDM, player);
}

/** 티어 누적 치명타 확률(%) */
export function getTierCR(player) {
  return getTierBonusStats(normalizeTierLevel(readScoreSafe("Level", player))).cr;
}

/** 티어 누적 치명타 피해(%) */
export function getTierCDM(player) {
  return getTierBonusStats(normalizeTierLevel(readScoreSafe("Level", player))).cdm;
}

/** 티어 누적 영구 최대 체력 보너스 */
export function getTierMaxHealthBonus(player) {
  return getTierBonusStats(normalizeTierLevel(readScoreSafe("Level", player))).maxHealth;
}

/**
 * 최종 CR 합산 - 전투 로직은 이 함수만 호출
 */
export function getTotalCR(player) {
  return getWeaponCR(player) + getArtifactCR(player) + getTierCR(player);
  // 나중에 소스 추가 시: + getEnchantCR(player) 등으로 이어붙이기
}

/** 기본 치명타 피해(%) — 무기·아티팩트·티어 추가 능력치 외에 기본 적용 */
export const BASE_CDM = 50;

/**
 * 최종 CDM 합산 - 전투 로직은 이 함수만 호출
 */
export function getTotalCDM(player) {
  return BASE_CDM + getWeaponCDM(player) + getArtifactCDM(player) + getTierCDM(player);
}

// ─────────────────────────────────────────────
// 내부 헬퍼
// ─────────────────────────────────────────────

function getMainhandItem(player) {
  const equippable = player.getComponent("minecraft:equippable");
  if (!equippable) return undefined;
  return equippable.getEquipment(EquipmentSlot.Mainhand);
}

function readScoreSafe(objectiveName, player) {
  try {
    const objective = world.scoreboard.getObjective(objectiveName);
    if (!objective) return 0;
    return objective.getScore(player) ?? 0;
  } catch {
    // objective 없거나 플레이어 점수 없음
    return 0;
  }
}
