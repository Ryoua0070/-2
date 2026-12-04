import { world, system, EquipmentSlot, ItemStack, EntityDamageCause } from "@minecraft/server";
import { SB_ARTIFACT_CR, SB_ARTIFACT_CDM } from "./constants.js";

/* ------------------------------------------------------------
 *  아티팩트 능력 모음
 *  능력이 있는 아티팩트만 여기 등록하면 됩니다. (없으면 등록 안 해도 무방)
 *  각 아티팩트는 필요한 메서드만 골라서 구현하면 됩니다:
 *    onEquip(player, level)             장착 시 1회 호출
 *    onUnequip(player, level)           해제 시 1회 호출
 *    onJoin(player, event, level)       접속 시 (initialSpawn === true)
 *    onRespawn(player, event, level)    리스폰 시 (initialSpawn === false)
 *    onFallDamage(player, event, level) beforeEvents.entityHurt (cause: fall)
 *    onHurt(player, event, level)       afterEvents.entityHurt (피해자: 플레이어)
 *    onKill(player, event, level)       afterEvents.entityDie (공격자: 플레이어)
 *    onDie(player, event, level)        afterEvents.entityDie (사망자: 플레이어)
 *    onTick(player, level)              매 틱 폴링
 *    onMine(player, event, level)       광물 채굴 시 (afterEvents.playerBreakBlock, level = 각인 단계)
 * ------------------------------------------------------------ */

const NON_COMBAT_ENTITY_IDS = new Set([
  "minecraft:armor_stand",
  "minecraft:npc",
  "pa:elytra_preview",
  "pa:trim_preview",
  "pa:mine_ore_marker",
  "pa:end_raid_open_sign",
  "pa:personal_bag_162",
  "pa:shop_temp_storage",
  "pa:trash_bin",
]);

/** 우호적/가축/주민/보조 엔티티 — 심해의 관 적 감지 및 잿빛 용 범위 전파에서 제외 */
const PASSIVE_ENTITY_IDS = new Set([
  "minecraft:villager",
  "minecraft:villager_v2",
  "minecraft:wandering_trader",
  "minecraft:cow",
  "minecraft:mooshroom",
  "minecraft:pig",
  "minecraft:sheep",
  "minecraft:chicken",
  "minecraft:horse",
  "minecraft:donkey",
  "minecraft:mule",
  "minecraft:llama",
  "minecraft:trader_llama",
  "minecraft:cat",
  "minecraft:ocelot",
  "minecraft:parrot",
  "minecraft:rabbit",
  "minecraft:fox",
  "minecraft:panda",
  "minecraft:turtle",
  "minecraft:dolphin",
  "minecraft:axolotl",
  "minecraft:frog",
  "minecraft:tadpole",
  "minecraft:camel",
  "minecraft:sniffer",
  "minecraft:armadillo",
  "minecraft:allay",
  "minecraft:iron_golem",
  "minecraft:snow_golem",
  "minecraft:squid",
  "minecraft:glow_squid",
  "minecraft:cod",
  "minecraft:salmon",
  "minecraft:tropicalfish",
  "minecraft:pufferfish",
  "minecraft:bat",
  "minecraft:strider",
]);

/** 공통 엔티티 기준: 체력이 존재하며 플레이어가 아닌 몹 */
function isValidArtifactMob(entity) {
  if (!entity || entity.typeId === "minecraft:player") return false;
  if (NON_COMBAT_ENTITY_IDS.has(entity.typeId)) return false;
  return Boolean(entity.getComponent("minecraft:health"));
}

/** 적대/전투 대상 몹 판정: 주민·가축·길들인 펫을 제외 */
function isHostileOrCombatMob(entity) {
  if (!isValidArtifactMob(entity)) return false;
  if (PASSIVE_ENTITY_IDS.has(entity.typeId)) return false;
  try {
    if (entity.getComponent("minecraft:is_tamed")) return false;
  } catch {}
  return true;
}

function getTierValue(table, level) {
  const index = Math.min(Math.max(Number(level) || 0, 0), table.length - 1);
  return table[index];
}

// 2번(사냥꾼의 송곳니): 처치 누적 치명타 확률 상태
const DP_HUNTER_FANG_CR = "artifact:hunterFangCr";
const HUNTER_FANG_GAIN = [1, 2, 3, 4, 5]; // 단계별 처치당 CR 증가(%)
const HUNTER_FANG_MAX_CR = 20;

function setArtifactCRScore(player, value) {
  try {
    let objective = world.scoreboard.getObjective(SB_ARTIFACT_CR);
    if (!objective) {
      objective = world.scoreboard.addObjective(SB_ARTIFACT_CR, SB_ARTIFACT_CR);
    }
    objective.setScore(player, Math.max(0, Math.floor(value)));
  } catch {}
}

// 장착 해제 후 사망하는 꼼수로 스택을 보존하지 못하도록 플레이어 사망 시 항상 초기화
world.afterEvents.entityDie.subscribe((event) => {
  const dead = event.deadEntity;
  if (dead?.typeId !== "minecraft:player") return;
  if ((dead.getDynamicProperty(DP_HUNTER_FANG_CR) ?? 0) > 0) {
    dead.setDynamicProperty(DP_HUNTER_FANG_CR, 0);
    setArtifactCRScore(dead, 0);
  }
});

// 3번(마지막 희망): 저체력 이동 속도 보너스 적용 상태 (타 시스템 이동속도 버프를 보존하는 상대 배율 방식)
const LAST_HOPE_SPEED_BONUS = [5, 8, 12, 16, 20]; // %
const lastHopeAppliedBonus = new Map(); // player.id -> 적용 중인 % 보너스

function applyLastHopeSpeedBonus(player, desiredBonus) {
  const prevBonus = lastHopeAppliedBonus.get(player.id) ?? 0;
  if (desiredBonus === prevBonus) return;

  const movement = player.getComponent("minecraft:movement");
  if (!movement) return;

  try {
    const baseSpeed = movement.currentValue / (1 + prevBonus / 100);
    const nextSpeed = desiredBonus > 0 ? baseSpeed * (1 + desiredBonus / 100) : baseSpeed;
    movement.setCurrentValue(Math.max(0.01, nextSpeed));
  } catch {}

  if (desiredBonus > 0) {
    lastHopeAppliedBonus.set(player.id, desiredBonus);
  } else {
    lastHopeAppliedBonus.delete(player.id);
  }
}

function resetLastHopeSpeed(player) {
  applyLastHopeSpeedBonus(player, 0);
}

// 4번(샐러맨더의 비늘): 화염 피해 쿨타임 및 원인 판정
const SALAMANDER_CHANCE = [50, 60, 75, 85, 100]; // %
const SALAMANDER_DURATION_TICKS = 600;   // 30초
const SALAMANDER_COOLDOWN_TICKS = 1200;  // 발동 성공 시 쿨타임: 1분
const SALAMANDER_ROLL_COOLDOWN_TICKS = 60; // 판정(roll) 시도 시 쿨타임: 3초
const FIRE_DAMAGE_CAUSES = new Set([
  "fire",
  "fireTick",
  "lava",
  "magma",
  "campfire",
  "soulCampfire",
]);
const salamanderCooldown = new Map(); // player.id -> readyAtTick

// 5번(생명의 브로치): 리스폰 시 노란 하트(absorption) 증폭값 (0=4HP, 1=8HP, 2=12HP, 3=16HP, 4=20HP)
const LIFE_BROOCH_ABSORPTION_AMPLIFIER = [0, 1, 2, 3, 4];
const ABSORPTION_PERMANENT_TICKS = 20000000; // 베드락 최대 지속 시간(소진 시까지 영구 유지)

// 6번(흡혈의 반지): 처치 시 최대 체력 비율 회복
const VAMPIRE_HEAL_PERCENT = [2, 4, 6, 8, 10]; // %
const VAMPIRE_COOLDOWN_TICKS = 60;             // 3초
const vampireCooldown = new Map();             // player.id -> readyAtTick

// 8번(이끌림의 포션): 기본 줍기 반경(1.5) + 1/2/3/4/5칸 자석, Q 드롭 30초 예외
const MAGNET_BASE_RADIUS = 1.5;
const MAGNET_BONUS_RADIUS = [1, 2, 3, 4, 5];         // 총 2.5 / 3.5 / 4.5 / 5.5 / 6.5칸
const MAGNET_DROP_IGNORE_TICKS = 600;          // 30초
const droppedItemIgnoreUntil = new Map();      // itemEntity.id -> expireTick

// 플레이어가 Q로 직접 버린 아이템 감지 (머리 근처 + 시선 방향으로 사출된 아이템)
world.afterEvents.entitySpawn.subscribe((event) => {
  const item = event.entity;
  if (item?.typeId !== "minecraft:item") return;

  try {
    const dim = item.dimension;
    const itemLoc = item.location;
    const vel = item.getVelocity();
    const speedSq = vel.x * vel.x + vel.y * vel.y + vel.z * vel.z;
    if (speedSq < 0.0025) return; // 정지 스폰은 드롭 아님

    const nearbyPlayers = dim.getPlayers({ location: itemLoc, maxDistance: 2.0 });
    for (const player of nearbyPlayers) {
      const head = player.getHeadLocation();
      const dx = itemLoc.x - head.x;
      const dy = itemLoc.y - head.y;
      const dz = itemLoc.z - head.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > 1.44) continue; // 머리에서 1.2칸 이내

      const view = player.getViewDirection();
      const dot = vel.x * view.x + vel.y * view.y + vel.z * view.z;
      if (dot > 0.05) {
        droppedItemIgnoreUntil.set(item.id, system.currentTick + MAGNET_DROP_IGNORE_TICKS);
        return;
      }
    }
  } catch {}
});

// 9번(풍요의 뿔피리): 허기 100%일 때 자연 체력 회복 2 / 2.25 / 2.5 / 2.75 / 3배 + 허기짐 2배 가속
const CORNUCOPIA_HEAL_MULT = [2, 2.25, 2.5, 2.75, 3];
const cornucopiaState = new Map(); // player.id -> { lastHealth }

/** 스크립트 직접 회복(흡혈·대지 신의 풍요·불멸의 시간 등)이 풍요의 뿔피리에 의해 중복 증폭되지 않도록 기준 체력을 동기화 */
function syncCornucopiaHealth(player, newHealth) {
  const st = cornucopiaState.get(player.id);
  if (st) st.lastHealth = newHealth;
}

// 9번(풍요의 뿔피리) ↔ 24번(대지 신의 풍요) 통합 피로도(exhaustion) 조정 상태
const unifiedExhaustionState = new Map(); // player.id -> lastExhaustion

/** 매 틱 슬롯 순회 후 플레이어당 1회 호출: 풍요의 뿔피리(×2)와 대지 신의 풍요(×0.2)를 슬롯 순서와 무관하게 곱연산 적용 */
export function tickPlayerExhaustion(player, hasCornucopia, hasEarthAbundance) {
  if (!hasCornucopia && !hasEarthAbundance) {
    unifiedExhaustionState.delete(player.id);
    return;
  }

  const exhaustion = player.getComponent("minecraft:player.exhaustion");
  const hunger = player.getComponent("minecraft:player.hunger");
  if (!exhaustion || !hunger) return;

  const curEx = exhaustion.currentValue;
  const lastEx = unifiedExhaustionState.get(player.id);
  if (lastEx === undefined) {
    unifiedExhaustionState.set(player.id, curEx);
    return;
  }

  const deltaEx = curEx - lastEx;
  if (deltaEx > 0 && deltaEx < 4) {
    const isFullHunger = hunger.currentValue >= hunger.effectiveMax;
    let mult = 1.0;
    if (hasCornucopia && isFullHunger) mult *= 2.0;
    if (hasEarthAbundance) mult *= 0.2;

    if (mult !== 1.0) {
      const nextEx = Math.min(exhaustion.effectiveMax, Math.max(0, lastEx + deltaEx * mult));
      try { exhaustion.setCurrentValue(nextEx); } catch {}
      unifiedExhaustionState.set(player.id, nextEx);
      return;
    }
  }

  unifiedExhaustionState.set(player.id, curEx);
}

// 10번(얼어붙은 심장): 동사 피해 확률 무효화
const FROZEN_HEART_CHANCE = [20, 40, 60, 80, 100]; // %


const reapplyingFallDamage = new Set(); // 재적용 중인 낙뎀은 다시 가로채지 않기 위한 가드

// 반지(pa:artifact01) 확률 제련 대상 매핑: 원석 블록 typeId → { 드롭되는 원석 아이템 id, 제련 결과 id }
const ORE_SMELT_MAP = {
  "minecraft:iron_ore":             { rawItemId: "minecraft:raw_iron",       smeltedItemId: "minecraft:iron_ingot" },
  "minecraft:deepslate_iron_ore":   { rawItemId: "minecraft:raw_iron",       smeltedItemId: "minecraft:iron_ingot" },
  "minecraft:copper_ore":           { rawItemId: "minecraft:raw_copper",     smeltedItemId: "minecraft:copper_ingot" },
  "minecraft:deepslate_copper_ore": { rawItemId: "minecraft:raw_copper",     smeltedItemId: "minecraft:copper_ingot" },
  "minecraft:gold_ore":             { rawItemId: "minecraft:raw_gold",       smeltedItemId: "minecraft:gold_ingot" },
  "minecraft:deepslate_gold_ore":   { rawItemId: "minecraft:raw_gold",       smeltedItemId: "minecraft:gold_ingot" },
  "minecraft:ancient_debris":       { rawItemId: "minecraft:ancient_debris", smeltedItemId: "minecraft:netherite_scrap" },
};


// 더블 점프 아티팩트 전용 per-player 상태
const doubleJumpState = new Map(); // player.id -> { cooldownReadyAt, wasJumping, wasAirborne, ... }

function getDoubleJumpState(player) {
  let state = doubleJumpState.get(player.id);
  if (!state) {
    state = {
      cooldownReadyAt: 0,
      landingSpeedCooldownReadyAt: 0,
      wasJumping: false,
      wasAirborne: false,
      elytraSlotIndex: null,
      elytraSlotItemId: null,   // 저장 당시 그 슬롯에 있던 원래 아이템의 typeId (복원 검증용)
      groundTicks: 0,           // 지면 판정 흔들림 방지용 디바운스 카운터
      usedThisAirtime: false,
      airborneTicks: 0,
    };
    doubleJumpState.set(player.id, state);
  }
  return state;
}

const GROUND_DEBOUNCE_TICKS = 2; // 착지로 인정하기 위해 연속으로 필요한 최소 틱 수
const LANDING_SPEED_DURATION_TICKS = 100; // 착지 이동 속도 20% 버프 지속 시간 (5초)
const LANDING_SPEED_COOLDOWN_TICKS = 200; // 착지 이동 속도 버프 쿨타임 (10초)

// 21번(불멸의 시간): 치명 피해 시 <회생> 쿨타임(30초 = 600틱)
const IMMORTAL_TIME_COOLDOWN_TICKS = 600;
const immortalTimeCooldown = new Map(); // player.id -> readyAtTick

const ARMOR_BYPASS_CAUSES = new Set([
  "void",
  "magic",
  "wither",
  "starve",
  "suffocation",
  "drowning",
  "sonicBoom",
  "fall",
  "freezing",
  "override",
  "suicide",
  "flyIntoWall",
]);

const ARMOR_DEFENSE_POINTS = {
  // Helmet
  "minecraft:leather_helmet": 1, "minecraft:golden_helmet": 2, "minecraft:chainmail_helmet": 2,
  "minecraft:turtle_helmet": 2, "minecraft:iron_helmet": 2, "minecraft:diamond_helmet": 3, "minecraft:netherite_helmet": 3,
  // Chestplate
  "minecraft:leather_chestplate": 3, "minecraft:golden_chestplate": 5, "minecraft:chainmail_chestplate": 5,
  "minecraft:iron_chestplate": 6, "minecraft:diamond_chestplate": 8, "minecraft:netherite_chestplate": 8,
  // Leggings
  "minecraft:leather_leggings": 2, "minecraft:golden_leggings": 3, "minecraft:chainmail_leggings": 4,
  "minecraft:iron_leggings": 5, "minecraft:diamond_leggings": 6, "minecraft:netherite_leggings": 6,
  // Boots
  "minecraft:leather_boots": 1, "minecraft:golden_boots": 1, "minecraft:chainmail_boots": 1,
  "minecraft:iron_boots": 2, "minecraft:diamond_boots": 3, "minecraft:netherite_boots": 3,
};

/** beforeEvents.entityHurt의 원시 피해량에 방어구·보호 인챈트·저항 포션을 반영해 실제 예상 피해를 추정 */
function estimateEffectiveDamage(player, rawDamage, cause) {
  let dmg = rawDamage;
  if (!Number.isFinite(dmg) || dmg <= 0) return 0;

  // 1) 방어구 및 보호 인챈트 감쇄 (방어구 무시 피해 제외)
  if (!ARMOR_BYPASS_CAUSES.has(cause)) {
    try {
      const equip = player.getComponent("minecraft:equippable");
      if (equip) {
        const slots = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet];
        let defense = 0;
        let epf = 0;
        for (const s of slots) {
          const item = equip.getEquipment(s);
          if (!item) continue;
          const normId = item.typeId.replace(/^pa:invisible_/, "minecraft:");
          defense += ARMOR_DEFENSE_POINTS[normId] ?? (normId.includes("netherite") ? 5 : normId.includes("diamond") ? 5 : normId.includes("iron") ? 3 : 0);
          const ench = item.getComponent("minecraft:enchantable");
          if (ench) {
            const prot = ench.getEnchantment("protection")?.level ?? 0;
            epf += prot;
          }
        }
        // 베드락 방어구 감쇄: 포인트당 4% (최대 80%)
        const armorReduction = Math.min(20, defense) * 0.04;
        dmg *= 1 - armorReduction;
        // 보호 인챈트 감쇄: EPF당 4% (최대 80%)
        if (epf > 0) {
          dmg *= 1 - Math.min(20, epf) * 0.04;
        }
      }
    } catch {}
  }

  // 2) 저항(Resistance) 포션 감쇄: 레벨당 20% (공허·자살 제외)
  if (cause !== "void" && cause !== "suicide") {
    try {
      const res = player.getEffect("resistance");
      if (res) {
        const resReduction = Math.min(1, (res.amplifier + 1) * 0.2);
        dmg *= 1 - resReduction;
      }
    } catch {}
  }

  return Math.max(0, dmg);
}

// 22번(심해의 관): 수중 이속 +50% 및 8칸 내 적 감지 시 치명타 피해 +30%
const DEEP_SEA_CDM_BONUS = 30;
const deepSeaState = new Map(); // player.id -> { inWaterBoosted, cdmActive }
const artifactCdmSources = new Map(); // player.id -> Map<sourceKey, number>

function setArtifactCDMSource(player, sourceKey, value) {
  let sources = artifactCdmSources.get(player.id);
  if (!sources) {
    sources = new Map();
    artifactCdmSources.set(player.id, sources);
  }
  if (value > 0) {
    sources.set(sourceKey, value);
  } else {
    sources.delete(sourceKey);
  }

  let total = 0;
  for (const v of sources.values()) total += v;

  try {
    let objective = world.scoreboard.getObjective(SB_ARTIFACT_CDM);
    if (!objective) {
      objective = world.scoreboard.addObjective(SB_ARTIFACT_CDM, SB_ARTIFACT_CDM);
    }
    objective.setScore(player, Math.max(0, Math.floor(total)));
  } catch {}
}

function resetDeepSeaState(player) {
  const st = deepSeaState.get(player.id);
  if (st?.inWaterBoosted) {
    try { player.getComponent("minecraft:underwater_movement")?.resetToDefaultValue(); } catch {}
  }
  if (st?.cdmActive) {
    setArtifactCDMSource(player, "deep_sea", 0);
  }
  deepSeaState.delete(player.id);
}

// 24번(대지 신의 풍요): 배고픔 소모 80% 저하, 허기·독 면역, 초과 허기 체력 반환
const earthAbundanceState = new Map(); // player.id -> { lastHunger, lastSaturation }
const VANILLA_FOOD_NUTRITION = {
  "minecraft:apple": 4,
  "minecraft:baked_potato": 5,
  "minecraft:beef": 3,
  "minecraft:beetroot": 1,
  "minecraft:beetroot_soup": 6,
  "minecraft:bread": 5,
  "minecraft:carrot": 3,
  "minecraft:chicken": 2,
  "minecraft:chorus_fruit": 4,
  "minecraft:cod": 2,
  "minecraft:cooked_beef": 8,
  "minecraft:cooked_chicken": 6,
  "minecraft:cooked_cod": 5,
  "minecraft:cooked_mutton": 6,
  "minecraft:cooked_porkchop": 8,
  "minecraft:cooked_rabbit": 5,
  "minecraft:cooked_salmon": 6,
  "minecraft:cookie": 2,
  "minecraft:dried_kelp": 1,
  "minecraft:enchanted_golden_apple": 4,
  "minecraft:glow_berries": 2,
  "minecraft:golden_apple": 4,
  "minecraft:golden_carrot": 6,
  "minecraft:honey_bottle": 6,
  "minecraft:melon_slice": 2,
  "minecraft:mushroom_stew": 6,
  "minecraft:mutton": 2,
  "minecraft:poisonous_potato": 2,
  "minecraft:porkchop": 3,
  "minecraft:potato": 1,
  "minecraft:pufferfish": 1,
  "minecraft:pumpkin_pie": 8,
  "minecraft:rabbit": 3,
  "minecraft:rabbit_stew": 10,
  "minecraft:rotten_flesh": 4,
  "minecraft:salmon": 2,
  "minecraft:spider_eye": 2,
  "minecraft:suspicious_stew": 6,
  "minecraft:sweet_berries": 2,
  "minecraft:tropical_fish": 1,
};

// 25번(잿빛 용의 인장): 공격 시 20% 3칸 전파 + <열화> 3스택 시 5x5 범위 150%
const ashDragonStacks = new Map(); // player.id -> stack count (0..3)
const applyingAshDragonDamage = new Set(); // 재귀 방지 가드

/** combatSystem.js 등에서 잿빛 용의 인장 자체 전파/폭발 피해 여부를 확인할 때 사용 */
export function isApplyingAshDragonDamage(playerId) {
  return applyingAshDragonDamage.has(playerId);
}

/** 플레이어 퇴장 시 런타임 상태 정리 및 임시 스왑(겉날개 등) 안전 복구 */
export function cleanupPlayerArtifactState(player) {
  if (!player) return;
  const pid = player.id;

  const djState = doubleJumpState.get(pid);
  if (djState && djState.elytraSlotIndex !== null) {
    try { restoreChest(player, djState); } catch {}
  }
  doubleJumpState.delete(pid);

  resetLastHopeSpeed(player);
  resetDeepSeaState(player);
  artifactCdmSources.delete(pid);
  cornucopiaState.delete(pid);
  unifiedExhaustionState.delete(pid);
  earthAbundanceState.delete(pid);
  ashDragonStacks.delete(pid);
  applyingAshDragonDamage.delete(pid);
  reapplyingFallDamage.delete(pid);
  salamanderCooldown.delete(pid);
  vampireCooldown.delete(pid);
  immortalTimeCooldown.delete(pid);
}

// Q-드롭 무시 테이블의 만료 항목을 10초마다 정리해 메모리 누수 방지
system.runInterval(() => {
  if (droppedItemIgnoreUntil.size === 0) return;
  const now = system.currentTick;
  for (const [id, until] of droppedItemIgnoreUntil) {
    if (now >= until) droppedItemIgnoreUntil.delete(id);
  }
}, 200);

/** 두 지점 사이에 화염 전파 선(트레일) 파티클 생성 */
function spawnAshLinkTrail(dim, fromLoc, toLoc) {
  const steps = 6;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const px = fromLoc.x + (toLoc.x - fromLoc.x) * t;
    const py = fromLoc.y + 0.9 + (toLoc.y - fromLoc.y) * t;
    const pz = fromLoc.z + (toLoc.z - fromLoc.z) * t;
    try {
      dim.spawnParticle("minecraft:basic_flame_particle", { x: px, y: py, z: pz });
    } catch {}
  }
  try {
    dim.spawnParticle("minecraft:lava_particle", { x: toLoc.x, y: toLoc.y + 1.0, z: toLoc.z });
  } catch {}
}

/** 플레이어 주변에 <열화> 스택 누적 오라 연출 */
function spawnAshStackAura(player, stackCount) {
  try {
    const dim = player.dimension;
    const loc = player.location;
    const points = stackCount >= 3 ? 16 : stackCount * 5;
    const radius = stackCount >= 3 ? 1.15 : 0.85;
    for (let i = 0; i < points; i++) {
      const a = (i * Math.PI * 2) / points;
      const px = loc.x + Math.cos(a) * radius;
      const py = loc.y + 0.4 + (stackCount >= 3 ? (i % 3) * 0.45 : 0.4);
      const pz = loc.z + Math.sin(a) * radius;
      dim.spawnParticle("minecraft:basic_flame_particle", { x: px, y: py, z: pz });
      if (stackCount >= 3 && i % 2 === 0) {
        dim.spawnParticle("minecraft:basic_smoke_particle", { x: px, y: py + 0.2, z: pz });
      }
    }
    const pitch = stackCount === 1 ? 0.9 : stackCount === 2 ? 1.15 : 1.45;
    player.playSound("mob.blaze.shoot", { volume: 0.45, pitch });
    if (stackCount >= 3) {
      player.playSound("random.orb", { volume: 0.7, pitch: 1.5 });
    }
  } catch {}
}

/** 3스택 <열화> 폭발 시 엔티티 중앙에서 5×5 범위(반경 2.5칸)까지 퍼지는 파장 연출 */
function spawnAshShockwave(dim, center, player) {
  // 중앙 폭발 + 잿빛 용 사운드
  try {
    dim.spawnParticle("minecraft:large_explosion", { x: center.x, y: center.y + 1.0, z: center.z });
    dim.spawnParticle("minecraft:lava_particle", { x: center.x, y: center.y + 1.1, z: center.z });
    player.playSound("random.explode", { volume: 0.8, pitch: 1.15 });
    player.playSound("mob.blaze.death", { volume: 0.55, pitch: 0.75 });
  } catch {}

  // 4단계 확장 파장 (0틱 → 2틱 → 4틱 → 6틱, 반경 0.7 → 1.3 → 1.9 → 2.5칸)
  const rings = [
    { delay: 0, radius: 0.7, count: 12, yOff: 0.5 },
    { delay: 2, radius: 1.3, count: 16, yOff: 0.45 },
    { delay: 4, radius: 1.9, count: 22, yOff: 0.35 },
    { delay: 6, radius: 2.5, count: 28, yOff: 0.25 },
  ];

  for (const ring of rings) {
    system.runTimeout(() => {
      for (let i = 0; i < ring.count; i++) {
        const angle = (i * Math.PI * 2) / ring.count;
        const px = center.x + Math.cos(angle) * ring.radius;
        const py = center.y + ring.yOff;
        const pz = center.z + Math.sin(angle) * ring.radius;
        try {
          dim.spawnParticle("minecraft:basic_flame_particle", { x: px, y: py, z: pz });
          if (i % 2 === 0) {
            dim.spawnParticle("minecraft:basic_smoke_particle", { x: px, y: py + 0.15, z: pz });
          }
          if (ring.radius >= 1.9 && i % 4 === 0) {
            dim.spawnParticle("minecraft:lava_particle", { x: px, y: py + 0.2, z: pz });
          }
        } catch {}
      }
    }, ring.delay);
  }
}

export const ARTIFACT_ABILITIES = {

  "pa:artifact01": {
    onMine(player, event, level) {
      const oreId = event.brokenBlockPermutation?.type?.id;
      const smeltInfo = ORE_SMELT_MAP[oreId];
      if (!smeltInfo) return;

      // 실크 손길 장비 시엔 발동하지 않음
      const equippable = player.getComponent("minecraft:equippable");
      const tool = equippable?.getEquipment(EquipmentSlot.Mainhand);
      const enchantable = tool?.getComponent("minecraft:enchantable");
      try {
        if (enchantable?.hasEnchantment("silk_touch")) return;
      } catch {}

      const percent = Math.min(level, 4) * 20 + 20; // 1각인 20% ~ 5각인 100%
      if (Math.random() * 100 >= percent) return;

      const location = event.block.location;
      const dimension = player.dimension;
      const center = { x: location.x + 0.5, y: location.y + 0.5, z: location.z + 0.5 };

      // 1틱 내 이끌림의 포션 등으로 인벤토리에 바로 흡수된 원석 개수를 정확히 추적하기 위해 채굴 직전 보유량 기록
      const countRawInInv = () => {
        const inv = player.getComponent("minecraft:inventory")?.container;
        if (!inv) return 0;
        let total = 0;
        for (let i = 0; i < inv.size; i++) {
          const st = inv.getItem(i);
          if (st?.typeId === smeltInfo.rawItemId) total += st.amount;
        }
        return total;
      };
      const beforeRawCount = countRawInInv();

      system.run(() => {
        try {
          // 1) 월드에 드롭된 원석 엔티티를 모두 합산해 제련 (행운 인챈트 다중 드롭 지원)
          const nearbyItems = dimension.getEntities({
            location: center,
            maxDistance: 2.5,
            type: "minecraft:item",
          });

          let worldSmeltedCount = 0;
          for (const itemEntity of nearbyItems) {
            const stack = itemEntity.getComponent("minecraft:item")?.itemStack;
            if (!stack || stack.typeId !== smeltInfo.rawItemId) continue;
            worldSmeltedCount += stack.amount;
            try { itemEntity.remove(); } catch {}
          }

          if (worldSmeltedCount > 0) {
            dimension.spawnItem(new ItemStack(smeltInfo.smeltedItemId, worldSmeltedCount), center);
          }

          // 2) 1틱 사이에 플레이어 인벤토리로 이미 흡수된 증가분도 제련 (이끌림의 포션 호환)
          const inv = player.getComponent("minecraft:inventory")?.container;
          if (!inv) return;
          const afterRawCount = countRawInInv();
          let pickedUpCount = Math.max(0, afterRawCount - beforeRawCount);
          if (pickedUpCount <= 0) return;

          let remainingToRemove = pickedUpCount;
          for (let i = 0; i < inv.size && remainingToRemove > 0; i++) {
            const stack = inv.getItem(i);
            if (stack?.typeId !== smeltInfo.rawItemId) continue;
            if (stack.amount > remainingToRemove) {
              stack.amount -= remainingToRemove;
              inv.setItem(i, stack);
              remainingToRemove = 0;
            } else {
              remainingToRemove -= stack.amount;
              inv.setItem(i, undefined);
            }
          }

          const actuallyRemoved = pickedUpCount - remainingToRemove;
          if (actuallyRemoved > 0) {
            const leftover = inv.addItem(new ItemStack(smeltInfo.smeltedItemId, actuallyRemoved));
            if (leftover) {
              dimension.spawnItem(leftover, player.location);
            }
          }
        } catch {}
      });
    },
  },

  // 2번: 사냥꾼의 송곳니 — 엔티티 처치마다 CR +1/2/5% (최대 +20%, 사망 시 초기화)
  "pa:artifact02": {
    onEquip(player) {
      const current = Number(player.getDynamicProperty(DP_HUNTER_FANG_CR) ?? 0);
      setArtifactCRScore(player, current);
    },

    onJoin(player) {
      const current = Number(player.getDynamicProperty(DP_HUNTER_FANG_CR) ?? 0);
      setArtifactCRScore(player, current);
    },

    onUnequip(player) {
      setArtifactCRScore(player, 0);
    },

    onKill(player, event, level) {
      if (!isValidArtifactMob(event.deadEntity)) return;

      const current = Number(player.getDynamicProperty(DP_HUNTER_FANG_CR) ?? 0);
      if (current >= HUNTER_FANG_MAX_CR) return;

      const gain = getTierValue(HUNTER_FANG_GAIN, level);
      const next = Math.min(HUNTER_FANG_MAX_CR, current + gain);
      player.setDynamicProperty(DP_HUNTER_FANG_CR, next);
      setArtifactCRScore(player, next);
    },

    onDie(player) {
      player.setDynamicProperty(DP_HUNTER_FANG_CR, 0);
      setArtifactCRScore(player, 0);
    },
  },

  // 3번: 마지막 희망 — 체력 30% 미만일 때 이동 속도 +5/8/12/16/20%
  "pa:artifact03": {
    onTick(player, level) {
      const health = player.getComponent("minecraft:health");
      if (!health || health.effectiveMax <= 0) return;

      const isLowHp = health.currentValue > 0 && health.currentValue < health.effectiveMax * 0.3;
      const desiredBonus = isLowHp ? getTierValue(LAST_HOPE_SPEED_BONUS, level) : 0;
      applyLastHopeSpeedBonus(player, desiredBonus);
    },

    onUnequip(player) {
      resetLastHopeSpeed(player);
    },

    onDie(player) {
      resetLastHopeSpeed(player);
    },
  },

  // 4번: 샐러맨더의 비늘 — 화염 피해 시 50/70/100% 확률로 화염 저항 II (30초), 판정 쿨 3초 / 발동 쿨 1분
  "pa:artifact04": {
    onHurt(player, event, level) {
      const cause = event.damageSource?.cause;
      if (!FIRE_DAMAGE_CAUSES.has(cause)) return;

      const now = system.currentTick;
      if (now < (salamanderCooldown.get(player.id) ?? 0)) return;

      const chance = getTierValue(SALAMANDER_CHANCE, level);
      if (Math.random() * 100 >= chance) {
        salamanderCooldown.set(player.id, now + SALAMANDER_ROLL_COOLDOWN_TICKS);
        return;
      }

      salamanderCooldown.set(player.id, now + SALAMANDER_COOLDOWN_TICKS);
      player.addEffect("fire_resistance", SALAMANDER_DURATION_TICKS, { amplifier: 1 });
    },
  },

  // 5번: 생명의 브로치 — 리스폰 시 노란 하트(absorption) 4/8/12/16/20 (소진 시까지 유지, 해제 시 회수)
  "pa:artifact05": {
    onRespawn(player, _event, level) {
      const amplifier = getTierValue(LIFE_BROOCH_ABSORPTION_AMPLIFIER, level);
      system.run(() => {
        try {
          player.addEffect("absorption", ABSORPTION_PERMANENT_TICKS, { amplifier });
        } catch {}
      });
    },

    onUnequip(player) {
      // 리스폰 후 탈착 스왑 악용 방지: 브로치가 부여한 영구 흡수(duration > 100000)만 회수
      try {
        const eff = player.getEffect("absorption");
        if (eff && eff.duration > 100000) {
          player.removeEffect("absorption");
        }
      } catch {}
    },
  },

  // 6번: 흡혈의 반지 — 유효 몹 처치 시 최대 체력의 2/4/6/8/10% 회복 (쿨타임 3초)
  "pa:artifact06": {
    onKill(player, event, level) {
      if (!isValidArtifactMob(event.deadEntity)) return;

      const health = player.getComponent("minecraft:health");
      if (!health || health.effectiveMax <= 0 || health.currentValue >= health.effectiveMax) return;

      const now = system.currentTick;
      if (now < (vampireCooldown.get(player.id) ?? 0)) return;

      const percent = getTierValue(VAMPIRE_HEAL_PERCENT, level);
      const healAmount = health.effectiveMax * (percent / 100);
      vampireCooldown.set(player.id, now + VAMPIRE_COOLDOWN_TICKS);
      const nextHp = Math.min(health.effectiveMax, health.currentValue + healAmount);
      health.setCurrentValue(nextHp);
      syncCornucopiaHealth(player, nextHp);
    },
  },

  // 8번: 이끌림의 포션 — 기본 줍기 반경(1.5) + 1/3/5칸 내 아이템 끌어당김 (Q 드롭 30초 예외)
  "pa:artifact08": {
    onTick(player, level) {
      const now = system.currentTick;
      if (now % 2 !== 0) return; // 2틱 주기로 부하 경감

      const radius = MAGNET_BASE_RADIUS + getTierValue(MAGNET_BONUS_RADIUS, level);
      const pLoc = player.location;
      const target = { x: pLoc.x, y: pLoc.y + 0.5, z: pLoc.z };

      let items;
      try {
        items = player.dimension.getEntities({
          type: "minecraft:item",
          location: pLoc,
          maxDistance: radius,
        });
      } catch {
        return;
      }

      for (const item of items) {
        const ignoreUntil = droppedItemIgnoreUntil.get(item.id);
        if (ignoreUntil !== undefined) {
          if (now < ignoreUntil) continue;
          droppedItemIgnoreUntil.delete(item.id);
        }

        try {
          const iLoc = item.location;
          const dx = target.x - iLoc.x;
          const dy = target.y - iLoc.y;
          const dz = target.z - iLoc.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 0.35) continue;

          const desiredSpeed = Math.min(0.45, Math.max(0.18, dist * 0.14));
          const curVel = item.getVelocity();
          item.applyImpulse({
            x: (dx / dist) * desiredSpeed - curVel.x,
            y: (dy / dist) * desiredSpeed - curVel.y + 0.04,
            z: (dz / dist) * desiredSpeed - curVel.z,
          });
        } catch {}
      }
    },
  },

  // 9번: 풍요의 뿔피리 — 허기 100%일 때 자연 체력 회복 2/2.25/2.5/2.75/3배, 허기짐 2배 가속(통합 exhaustion 처리)
  "pa:artifact09": {
    onUnequip(player) {
      cornucopiaState.delete(player.id);
    },

    onDie(player) {
      cornucopiaState.delete(player.id);
    },

    onTick(player, level) {
      const health = player.getComponent("minecraft:health");
      const hunger = player.getComponent("minecraft:player.hunger");
      if (!health || !hunger) return;

      const curHealth = health.currentValue;
      const prev = cornucopiaState.get(player.id);

      if (!prev) {
        cornucopiaState.set(player.id, { lastHealth: curHealth });
        return;
      }

      let nextHealth = curHealth;
      const isFullHunger = hunger.currentValue >= hunger.effectiveMax;
      if (isFullHunger && curHealth > 0) {
        // 바닐라 자연 회복(틱당 최대 1.0 HP)만 증폭하고, 치유 포션·재생 효과·스크립트 회복 폭힐은 제외
        const healed = curHealth - prev.lastHealth;
        const hasRegen = Boolean(player.getEffect("regeneration"));
        if (healed > 0 && healed <= 1.05 && !hasRegen && curHealth < health.effectiveMax) {
          const healMult = getTierValue(CORNUCOPIA_HEAL_MULT, level);
          nextHealth = Math.min(health.effectiveMax, curHealth + healed * (healMult - 1));
          health.setCurrentValue(nextHealth);
        }
      }

      prev.lastHealth = nextHealth;
    },
  },

  // 10번: 얼어붙은 심장 — 동사 데미지 20/40/60/100% 확률로 무효화
  "pa:artifact10": {
    onBeforeHurt(_player, event, level) {
      if (event.damageSource?.cause !== "freezing") return;

      const chance = getTierValue(FROZEN_HEART_CHANCE, level);
      if (Math.random() * 100 < chance) {
        event.cancel = true;
      }
    },
  },

  // 21번: 불멸의 시간 — 치명 피해 시 <회생> 발동 (쿨타임 30초, 탈착으로 쿨타임 초기화 불가)
  "pa:artifact21": {
    onBeforeHurt(player, event) {
      const health = player.getComponent("minecraft:health");
      if (!health || health.currentValue <= 0) return;

      const cause = event.damageSource?.cause;
      const effectiveDamage = estimateEffectiveDamage(player, event.damage, cause);
      if (effectiveDamage < health.currentValue) return;

      const now = system.currentTick;
      if (now < (immortalTimeCooldown.get(player.id) ?? 0)) return;

      immortalTimeCooldown.set(player.id, now + IMMORTAL_TIME_COOLDOWN_TICKS);
      event.cancel = true;

      system.run(() => {
        try {
          const hp = player.getComponent("minecraft:health");
          if (hp) {
            hp.setCurrentValue(hp.effectiveMax);
            syncCornucopiaHealth(player, hp.effectiveMax);
          }
          player.addEffect("speed", 100, { amplifier: 0 });          // 신속 I (5초)
          player.addEffect("regeneration", 100, { amplifier: 1 });   // 재생 II (5초)
          player.addEffect("fire_resistance", 100, { amplifier: 1 }); // 화염 저항 II (5초)
          player.addEffect("resistance", 100, { amplifier: 1 });     // 저항 II (5초)
          player.playSound("random.totem", { volume: 1.0, pitch: 1.05 });
          player.sendMessage("§d[불멸의 시간] §f<회생> 효과가 발동되었습니다! §7(쿨타임 30초)");
        } catch {}
      });
    },
  },

  // 22번: 심해의 관 — 수중 호흡 + 수중 이속 50% 증가 + 주변 8칸 내 적 감지 시 치명타 피해 +30%
  "pa:artifact22": {
    onTick(player) {
      let st = deepSeaState.get(player.id);
      if (!st) {
        st = { inWaterBoosted: false, cdmActive: false };
        deepSeaState.set(player.id, st);
      }

      const inWater = Boolean(player.isInWater || player.isSwimming);
      if (inWater) {
        if (system.currentTick % 10 === 0) {
          try {
            player.addEffect("water_breathing", 40, { amplifier: 0, showParticles: false });
          } catch {}
        }
        if (!st.inWaterBoosted) {
          try {
            const uwMove = player.getComponent("minecraft:underwater_movement");
            if (uwMove && uwMove.defaultValue > 0) {
              uwMove.setCurrentValue(uwMove.defaultValue * 1.5);
              st.inWaterBoosted = true;
            }
          } catch {}
        }
      } else if (st.inWaterBoosted) {
        try { player.getComponent("minecraft:underwater_movement")?.resetToDefaultValue(); } catch {}
        st.inWaterBoosted = false;
      }

      // 주변 8칸 내 적(주민·가축·펫 제외) 감지는 5틱마다 체크해 성능 부담 최소화
      if (system.currentTick % 5 === 0) {
        let enemyNearby = false;
        try {
          const nearby = player.dimension.getEntities({
            location: player.location,
            maxDistance: 8,
          });
          for (const ent of nearby) {
            if (isHostileOrCombatMob(ent)) {
              enemyNearby = true;
              break;
            }
          }
        } catch {}

        if (enemyNearby !== st.cdmActive) {
          st.cdmActive = enemyNearby;
          setArtifactCDMSource(player, "deep_sea", enemyNearby ? DEEP_SEA_CDM_BONUS : 0);
        }
      }
    },

    onUnequip(player) {
      resetDeepSeaState(player);
    },

    onDie(player) {
      resetDeepSeaState(player);
    },
  },

  // 23번: 바람의 펜던트 — 낙하 피해 90% 면제 + 더블 점프 + 착지 이속 20% (쿨타임 10초)
  "pa:artifact23": {
    onUnequip(player) {
      const state = doubleJumpState.get(player.id);
      // 아티팩트를 벗을 때 겉날개가 아직 장비된 상태라면, 상태를 지우기 전에 먼저 복원 시도
      if (state && state.elytraSlotIndex !== null) {
        restoreChest(player, state);
      }
      doubleJumpState.delete(player.id);
    },

    onFallDamage(player, event) {
      if (reapplyingFallDamage.has(player.id)) return; // 아래에서 재적용한 데미지는 그대로 통과

      const reducedDamage = event.damage * 0.1; // 90% 면제 → 10%만 적용
      event.cancel = true;
      if (reducedDamage < 0.05) return;

      reapplyingFallDamage.add(player.id);
      system.run(() => {
        try {
          player.applyDamage(reducedDamage, { cause: EntityDamageCause.fall });
        } catch {} finally {
          reapplyingFallDamage.delete(player.id);
        }
      });
    },

    onTick(player) {
      const state = getDoubleJumpState(player);
      const airborne = !player.isOnGround;
      const isJumpingNow = player.isJumping;

      if (!airborne) {
        // 지면 판정이 계단/카펫 등에서 매 틱 깜빡이는 것을 막기 위해
        // 일정 틱 이상 연속으로 땅에 붙어있을 때만 "진짜 착지"로 인정
        state.groundTicks++;

        if (state.wasAirborne && state.groundTicks >= GROUND_DEBOUNCE_TICKS) {
          if (state.usedThisAirtime) {
            const now = system.currentTick;
            if (now >= state.landingSpeedCooldownReadyAt) {
              state.landingSpeedCooldownReadyAt = now + LANDING_SPEED_COOLDOWN_TICKS;
              // 신속 I (amplifier: 0) = 이동 속도 +20%
              player.addEffect("speed", LANDING_SPEED_DURATION_TICKS, { amplifier: 0 });
            }
          }
          state.usedThisAirtime = false;
          if (state.elytraSlotIndex !== null) {
            restoreChest(player, state);
          }
          state.airborneTicks = 0;
          state.wasAirborne = false; // 착지 처리 완료로 확정
        }
      } else {
        state.groundTicks = 0;

        // 공중에 최소 2틱 이상 떠 있었던 상태에서 새로 점프 입력이 들어왔을 때만 인정
        // (땅을 막 떠나는 바로 그 틱은 제외 → 평범한 첫 점프와 구분)
        if (
          isJumpingNow &&
          !state.wasJumping &&
          !player.isGliding &&
          !state.usedThisAirtime &&
          state.airborneTicks >= 2
        ) {
          const now = system.currentTick;
          if (now >= state.cooldownReadyAt) {
            state.cooldownReadyAt = now + 200; // 10초 = 200틱
            state.usedThisAirtime = true;
            const v = player.getVelocity();
            player.applyImpulse({ x: v.x, y: 1.6 - v.y, z: v.z });
            equipElytraFromInventory(player, state);
          }
        }
        state.airborneTicks++;
        state.wasAirborne = true;
      }

      state.wasJumping = isJumpingNow;
    },
  },

  // 24번: 대지 신의 풍요 — 배고픔 소모 80% 저하(통합 exhaustion 처리), 허기·독 면역, 초과 허기 체력 반환
  "pa:artifact24": {
    onEffectAdd(player, event) {
      const typeId = event.effect?.typeId;
      if (typeId === "hunger" || typeId === "poison") {
        system.run(() => {
          try { player.removeEffect(typeId); } catch {}
        });
      }
    },

    onTick(player) {
      try {
        player.removeEffect("hunger");
        player.removeEffect("poison");
      } catch {}

      const hungerComp = player.getComponent("minecraft:player.hunger");
      const satComp = player.getComponent("minecraft:player.saturation");
      if (!hungerComp) return;

      let st = earthAbundanceState.get(player.id);
      if (!st) {
        st = {
          lastHunger: hungerComp.currentValue,
          lastSaturation: satComp?.currentValue ?? 0,
        };
        earthAbundanceState.set(player.id, st);
        return;
      }

      st.lastHunger = hungerComp.currentValue;
      if (satComp) st.lastSaturation = satComp.currentValue;
    },

    onItemCompleteUse(player, event) {
      const itemStack = event.itemStack;
      if (!itemStack) return;

      const st = earthAbundanceState.get(player.id);
      const hungerComp = player.getComponent("minecraft:player.hunger");
      const satComp = player.getComponent("minecraft:player.saturation");
      const prevHunger = st?.lastHunger ?? hungerComp?.currentValue ?? 20;
      const prevSat = st?.lastSaturation ?? satComp?.currentValue ?? 0;

      let nutrition = 0;
      try {
        const foodComp = itemStack.getComponent("minecraft:food");
        if (foodComp && typeof foodComp.nutrition === "number") {
          nutrition = foodComp.nutrition;
        }
      } catch {}
      if (nutrition <= 0) {
        nutrition = VANILLA_FOOD_NUTRITION[itemStack.typeId] ?? 0;
      }

      const healOverflow = (overflowAmount) => {
        if (overflowAmount <= 0) return;
        try {
          const hp = player.getComponent("minecraft:health");
          if (hp && hp.currentValue < hp.effectiveMax) {
            const nextHp = Math.min(hp.effectiveMax, hp.currentValue + overflowAmount);
            hp.setCurrentValue(nextHp);
            syncCornucopiaHealth(player, nextHp);
          }
        } catch {}
      };

      if (nutrition > 0) {
        const overflow = Math.max(0, prevHunger + nutrition - 20);
        if (overflow > 0) {
          system.run(() => healOverflow(overflow));
        }
        return;
      }

      // 커스텀 음식(파머스 딜라이트 등)에서 minecraft:food가 노출되지 않는 경우:
      // 포션류를 제외하고 섭취 직후 포화도(saturation) 증가분으로 영양치를 추정해 초과 허기 체력 반환
      if (itemStack.typeId.includes("potion") || itemStack.typeId.includes("bottle")) return;
      system.run(() => {
        try {
          const afterHunger = player.getComponent("minecraft:player.hunger")?.currentValue ?? prevHunger;
          const afterSat = player.getComponent("minecraft:player.saturation")?.currentValue ?? prevSat;
          const satDelta = afterSat - prevSat;
          if (afterHunger >= 20 && satDelta > 0.5) {
            const estNutrition = Math.max(1, Math.round(satDelta / 1.2));
            const overflow = Math.max(0, prevHunger + estNutrition - 20);
            healOverflow(overflow);
          }
        } catch {}
      });
    },

    onUnequip(player) {
      earthAbundanceState.delete(player.id);
    },
  },

  // 25번: 잿빛 용의 인장 — 공격 시 20% 3칸 전파 + <열화> 3스택 시 5×5 범위 150% 공격
  "pa:artifact25": {
    onAttack(player, target, finalDamage) {
      if (!target || !isValidArtifactMob(target)) return;
      if (applyingAshDragonDamage.has(player.id)) return;

      const curStacks = ashDragonStacks.get(player.id) ?? 0;
      applyingAshDragonDamage.add(player.id);

      try {
        const dim = target.dimension;
        const center = { x: target.location.x, y: target.location.y, z: target.location.z };

        if (curStacks >= 3) {
          // <열화> 3스택 발동: 5×5 범위 (반경 2.5칸), 가한 데미지의 150%
          ashDragonStacks.set(player.id, 0);
          const burstDamage = finalDamage * 1.5;
          const targets = dim.getEntities({ location: center, maxDistance: 2.5 });
          for (const ent of targets) {
            // 직접 타격한 대상 본체는 허용하되, 주변 휩쓸림 대상에서는 주민·가축·길들인 펫을 제외
            if (ent.id !== target.id && !isHostileOrCombatMob(ent)) continue;
            if (ent.id === target.id && !isValidArtifactMob(ent)) continue;
            try {
              const hp = ent.getComponent("minecraft:health");
              if (hp && hp.currentValue > 0) {
                ent.applyDamage(burstDamage, {
                  cause: EntityDamageCause.override,
                  damagingEntity: player,
                });
                dim.spawnParticle("minecraft:critical_hit_emitter", {
                  x: ent.location.x,
                  y: ent.location.y + 1.0,
                  z: ent.location.z,
                });
              }
            } catch {}
          }
          spawnAshShockwave(dim, center, player);
          try {
            player.onScreenDisplay.setActionBar(`§c§l<열화> §e폭발! §f(${burstDamage.toFixed(1)} 범위 피해)`);
          } catch {}
        } else {
          // 기본 공격 전파: 가한 데미지의 20%를 주위 3칸 내 다른 적대/전투 엔티티에게 전파 + <열화> 1스택
          const nextStacks = curStacks + 1;
          ashDragonStacks.set(player.id, nextStacks);
          const splashDamage = finalDamage * 0.2;
          const nearby = dim.getEntities({ location: center, maxDistance: 3 });
          for (const ent of nearby) {
            if (ent.id === target.id || !isHostileOrCombatMob(ent)) continue;
            try {
              const hp = ent.getComponent("minecraft:health");
              if (hp && hp.currentValue > 0) {
                ent.applyDamage(splashDamage, {
                  cause: EntityDamageCause.override,
                  damagingEntity: player,
                });
                spawnAshLinkTrail(dim, center, ent.location);
              }
            } catch {}
          }
          spawnAshStackAura(player, nextStacks);
          try {
            const dots = "§c●".repeat(nextStacks) + "§8●".repeat(3 - nextStacks);
            player.onScreenDisplay.setActionBar(
              nextStacks >= 3
                ? `§c§l<열화> ${dots} §e최대! §f다음 공격 시 범위 폭발`
                : `§c<열화> ${dots} §7(${nextStacks}/3)`
            );
          } catch {}
        }
      } finally {
        applyingAshDragonDamage.delete(player.id);
      }
    },

    onUnequip(player) {
      ashDragonStacks.delete(player.id);
    },

    onDie(player) {
      ashDragonStacks.delete(player.id);
    },
  },
};

/* ------------------------------------------------------------
 *  더블 점프 시 겉날개 자동 장비 / 착지 시 복구 헬퍼
 * ------------------------------------------------------------ */
function normalizeChestId(typeId) {
  return typeof typeId === "string" ? typeId.replace(/^pa:invisible_/, "minecraft:") : null;
}

function equipElytraFromInventory(player, state) {
  // 이미 스왑이 진행 중(아직 복원 안 됨)이라면 중복 스왑 방지
  if (state.elytraSlotIndex !== null) return;

  const inventory = player.getComponent("minecraft:inventory")?.container;
  const equippable = player.getComponent("minecraft:equippable");
  if (!inventory || !equippable) return;

  const currentChest = equippable.getEquipment(EquipmentSlot.Chest) ?? undefined;
  // 이미 겉날개를 입고 있다면 스왑 불필요
  if (currentChest?.typeId === "minecraft:elytra") return;

  let elytraSlot = -1;
  for (let i = 0; i < inventory.size; i++) {
    if (inventory.getItem(i)?.typeId === "minecraft:elytra") {
      elytraSlot = i;
      break;
    }
  }
  if (elytraSlot === -1) return; // 겉날개 없으면 점프만 하고 종료

  const elytraItem = inventory.getItem(elytraSlot);

  // 갑옷칸 ↔ 인벤토리 슬롯 맞교환
  inventory.setItem(elytraSlot, currentChest);
  equippable.setEquipment(EquipmentSlot.Chest, elytraItem);

  // 착지 시 같은 자리로 되돌리기 위해 기억 + 검증용으로 원래 아이템 정보도 저장
  state.elytraSlotIndex = elytraSlot;
  state.elytraSlotItemId = normalizeChestId(currentChest?.typeId);
}

function restoreChest(player, state) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  const equippable = player.getComponent("minecraft:equippable");
  if (!inventory || !equippable) {
    // 컴포넌트를 못 가져와도 상태는 반드시 초기화 (다음 사이클이 꼬이지 않도록)
    state.elytraSlotIndex = null;
    state.elytraSlotItemId = null;
    return;
  }
  if (state.elytraSlotIndex === null) return;

  const slotIndex = state.elytraSlotIndex;
  const wornChest = equippable.getEquipment(EquipmentSlot.Chest); // 지금 갑옷칸에 있는 아이템
  const itemInSlot = inventory.getItem(slotIndex); // 그 슬롯에 지금 들어있는 아이템

  const isWornStillElytra = wornChest?.typeId === "minecraft:elytra";
  // armorVisibility.js가 인벤토리의 투명 갑옷(pa:invisible_*)을 minecraft:*로 복원하므로 정규화 후 비교
  const isSlotStillOriginal =
    (state.elytraSlotItemId === null && itemInSlot === undefined) ||
    (normalizeChestId(itemInSlot?.typeId) === state.elytraSlotItemId);

  if (isWornStillElytra && isSlotStillOriginal) {
    // 예상했던 상태 그대로일 때만 안전하게 맞교환
    inventory.setItem(slotIndex, wornChest);
    equippable.setEquipment(EquipmentSlot.Chest, itemInSlot);
  } else {
    // 슬롯 내용이 바뀌었거나(다른 아이템이 채워짐, 인벤토리 정리 등)
    // 갑옷칸이 더 이상 겉날개가 아니라면 강제 맞교환을 포기.
    // 주의: itemInSlot을 갑옷칸에 넣으면 인벤토리와 갑옷칸에 동시에 남아 복제되므로
    // 갑옷칸은 반드시 비우고(undefined) 겉날개만 빈 슬롯으로 안전 이동한다.
    if (isWornStillElytra) {
      const emptySlot = inventory.firstEmptySlot?.() ?? -1;
      if (emptySlot !== -1) {
        equippable.setEquipment(EquipmentSlot.Chest, undefined);
        inventory.setItem(emptySlot, wornChest);
      }
      // 빈 슬롯도 없으면 그냥 겉날개를 착용한 채로 둔다 (증발/복제보다 안전).
    }
  }

  state.elytraSlotIndex = null;
  state.elytraSlotItemId = null;
}