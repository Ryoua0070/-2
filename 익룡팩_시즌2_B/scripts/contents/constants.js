/**
 * constants.js
 * 재조정 시스템 관련 상수 정의
 * - 대상 무기, 확률 가중치 테이블은 여기서만 수정하면 됨
 */

// ─────────────────────────────────────────────
// 재조정 대상 무기 (typeId 기준)
// 나중에 커스텀 아이템 추가 시 이 배열에만 추가하면 됨
// ─────────────────────────────────────────────
import { CLOCK_SWORD_TYPES, MOON_SPEAR_TYPES, DRAGON_AXE_TYPES } from './clockSwordTypes.js';
export const VALID_WEAPON_TYPES = [
  ...CLOCK_SWORD_TYPES.values(), ...MOON_SPEAR_TYPES.values(), ...DRAGON_AXE_TYPES.values(), 'minecraft:copper_sword', 'minecraft:copper_axe',
  "minecraft:wooden_sword", "minecraft:stone_sword", "minecraft:iron_sword",
  "minecraft:golden_sword", "minecraft:diamond_sword", "minecraft:netherite_sword",
  "minecraft:wooden_axe", "minecraft:stone_axe", "minecraft:iron_axe",
  "minecraft:golden_axe", "minecraft:diamond_axe", "minecraft:netherite_axe",
  "minecraft:wooden_spear", "minecraft:stone_spear", "minecraft:copper_spear",
  "minecraft:iron_spear", "minecraft:golden_spear", "minecraft:diamond_spear",
  "minecraft:netherite_spear",
  "minecraft:trident",
  // TODO: 커스텀 무기 typeId 추가 자리
  // "namespace:custom_sword_01",
];

// ─────────────────────────────────────────────
// 무기별 기본 공격력 (바닐라 크리 제거 후 재계산용)
// 실제 값은 바닐라 데미지 테이블 참고해서 채워 넣을 것 (프로토타입용 예시치)
// ─────────────────────────────────────────────
export const BASE_WEAPON_DAMAGE = {
  "minecraft:wooden_sword": 5,
  "minecraft:stone_sword": 6,
  "minecraft:copper_sword": 6,
  "minecraft:iron_sword": 7,
  "minecraft:golden_sword": 5,
  "minecraft:diamond_sword": 8,
  "minecraft:netherite_sword": 9,
  "minecraft:wooden_axe": 7,
  "minecraft:stone_axe": 9,
  "minecraft:copper_axe": 9,
  "minecraft:iron_axe": 9,
  "minecraft:golden_axe": 7,
  "minecraft:diamond_axe": 9,
  "minecraft:netherite_axe": 10,
  "minecraft:trident": 9,
};
for (const [original, cosmetic] of CLOCK_SWORD_TYPES) BASE_WEAPON_DAMAGE[cosmetic] = BASE_WEAPON_DAMAGE[original];
for (const [original, cosmetic] of MOON_SPEAR_TYPES) if (BASE_WEAPON_DAMAGE[original] !== undefined) BASE_WEAPON_DAMAGE[cosmetic] = BASE_WEAPON_DAMAGE[original];
for (const [original, cosmetic] of DRAGON_AXE_TYPES) if (BASE_WEAPON_DAMAGE[original] !== undefined) BASE_WEAPON_DAMAGE[cosmetic] = BASE_WEAPON_DAMAGE[original];

// ─────────────────────────────────────────────
// 치명타 확률(CR) 강화 등급 - 계단형 가중치 (임의 설정, 추후 재분배)
// weight가 높을수록 잘 나옴
// ─────────────────────────────────────────────
export const CR_TABLE = [
  { value: 2, weight: 40 },
  { value: 4, weight: 28 },
  { value: 6, weight: 18 },
  { value: 8, weight: 10 },
  { value: 10, weight: 4 },
];

// ─────────────────────────────────────────────
// 치명타 피해(CDM) 강화 등급 - 계단형 가중치 (임의 설정, 추후 재분배)
// ─────────────────────────────────────────────
export const CDM_TABLE = [
  { value: 3, weight: 45 },
  { value: 5, weight: 30 },
  { value: 7, weight: 17 },
  { value: 10, weight: 8 },
];

// ─────────────────────────────────────────────
// 재조정 트리거 태그
// ─────────────────────────────────────────────
export const REFORGE_TRIGGER_TAG = "weapon_reforge_try";

// ─────────────────────────────────────────────
// 재조정 진행 관련 타이밍 (tick 단위, 20tick = 1초)
// ─────────────────────────────────────────────
export const TOTAL_REFORGE_STEPS = 10;
export const STEP_DELAY_TICKS = 18; // 강화 1회 시도 사이 텀
export const DARKNESS_DURATION_TICKS = TOTAL_REFORGE_STEPS * STEP_DELAY_TICKS + 20;

// ─────────────────────────────────────────────
// dynamicProperty 키 (ItemStack에 저장되는 무기 고유값)
// ─────────────────────────────────────────────
export const DP_WEAPON_CR = "reforge_cr";
export const DP_WEAPON_CDM = "reforge_cdm";

// ─────────────────────────────────────────────
// 스코어보드 objective (아티팩트 등 플레이어 귀속 스탯용, 추후 확장)
// ─────────────────────────────────────────────
export const SB_ARTIFACT_CR = "artifact_cr"; // 정수, ×100 스케일 아님. 정수 % 그대로 저장
export const SB_ARTIFACT_CDM = "artifact_cdm";

//강화 횟수
export const DP_WEAPON_ATTEMPTS = "reforge_attempts";
