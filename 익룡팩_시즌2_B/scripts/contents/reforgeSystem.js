/**
 * reforgeSystem.js
 * 무기 재조정 핵심 로직 + 연출 + 예외처리
 */

import { EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { originalSwordType } from './clockSwordTypes.js';
import {
  VALID_WEAPON_TYPES,
  CR_TABLE,
  CDM_TABLE,
  REFORGE_TRIGGER_TAG,
  TOTAL_REFORGE_STEPS,
  STEP_DELAY_TICKS,
  DARKNESS_DURATION_TICKS,
  DP_WEAPON_CR,
  DP_WEAPON_CDM,
  DP_WEAPON_ATTEMPTS
} from "./constants.js";
import { weightedRandom, randomCritChanceCount, buildReforgeLore, stripReforgeLore } from "../system/utils.js";
import { ActionFormData } from "@minecraft/server-ui";






const REFORGE_COST_ITEM = "pa:reforge_coin";
const REFORGE_COST_ITEM_AMOUNT = 1;
const REFORGE_COST_MONEY = 5000;
const MONEY_OBJECTIVE = "Money";

/**
 * 비용 보유 여부 확인 + 충족 시 차감
 * @returns {boolean} 차감 성공 여부
 */
function tryPayReforgeCost(player) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (!inventory) {
    player.sendMessage("§c[재조정] 인벤토리 정보를 확인할 수 없습니다.");
    return false;
  }
  const moneyObjective = world.scoreboard.getObjective(MONEY_OBJECTIVE);
  const currentMoney = moneyObjective?.getScore(player) ?? 0;

  // 재화(코인) 보유 슬롯 탐색
  let coinSlotIndex = -1;
  for (let i = 0; i < inventory.size; i++) {
    const item = inventory.getItem(i);
    if (item?.typeId === REFORGE_COST_ITEM && item.amount >= REFORGE_COST_ITEM_AMOUNT) {
      coinSlotIndex = i;
      break;
    }
  }

  if (coinSlotIndex === -1) {
    player.sendMessage("§c[재조정] 빛나는 강화 코인이 부족합니다.");
    return false;
  }
  if (currentMoney < REFORGE_COST_MONEY) {
    player.sendMessage(`§c[재조정] 골드가 부족합니다. (필요: ${REFORGE_COST_MONEY.toLocaleString()} G)`);
    return false;
  }

  // 차감
  const coinItem = inventory.getItem(coinSlotIndex);
  if (coinItem.amount === REFORGE_COST_ITEM_AMOUNT) {
    inventory.setItem(coinSlotIndex, undefined);
  } else {
    coinItem.amount -= REFORGE_COST_ITEM_AMOUNT;
    inventory.setItem(coinSlotIndex, coinItem);
  }
  moneyObjective.setScore(player, currentMoney - REFORGE_COST_MONEY);

  return true;
}

/**
 * 비용 반환 (실패/중단 시)
 */
function refundReforgeCost(player) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  const moneyObjective = world.scoreboard.getObjective(MONEY_OBJECTIVE);

  const coinStack = new ItemStack(REFORGE_COST_ITEM, REFORGE_COST_ITEM_AMOUNT);
  const leftover = inventory?.addItem(coinStack);
  if (leftover || !inventory) {
    try { player.dimension.spawnItem(leftover ?? coinStack, player.location); } catch {}
  }

  const currentMoney = moneyObjective?.getScore(player) ?? 0;
  moneyObjective?.setScore(player, Math.min(2147483647, currentMoney + REFORGE_COST_MONEY));

  player.sendMessage("§7[재조정] 소모된 재화 및 재료를 반환합니다.");
}






/**
 * 플레이어별 진행중인 재조정 상태 저장
 * key: player.id
 * value: {
 *   originalSlotIndex, hotbarLockIntervalId,
 *   targetItemTypeId, aborted
 * }
 */
const activeReforges = new Map();
const pendingReforgeConfirms = new Set();

/**
 * 재조정 시도 진입점 - 태그 감지 루프에서 호출
 */
export async function tryStartReforge(player) {
  if (activeReforges.has(player.id) || pendingReforgeConfirms.has(player.id)) return;

  const equippable = player.getComponent("minecraft:equippable");
  const weapon = equippable?.getEquipment(EquipmentSlot.Mainhand);

  if (!weapon || !VALID_WEAPON_TYPES.includes(weapon.typeId)) {
    player.sendMessage("§c[재조정] 해당 아이템은 재조정할 수 없습니다.");
    return;
  }

  // 이미 재조정된 무기인지 확인
  const existingCR = weapon.getDynamicProperty(DP_WEAPON_CR) ?? 0;
  const existingCDM = weapon.getDynamicProperty(DP_WEAPON_CDM) ?? 0;
  const existingAttempts = weapon.getDynamicProperty(DP_WEAPON_ATTEMPTS) ?? 0;

  let targetWeapon = weapon;
  if (existingAttempts > 0) {
    pendingReforgeConfirms.add(player.id);
    let confirmed = false;
    try {
      confirmed = await showReforgeConfirm(player, existingCR, existingCDM, existingAttempts);
    } finally {
      pendingReforgeConfirms.delete(player.id);
    }
    if (!confirmed || !player.isValid) {
      if (player.isValid) player.sendMessage("§7[재조정] 취소되었습니다.");
      return; // 재화 손 안 댐
    }
    const latestWeapon = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
    if (!latestWeapon || originalSwordType(latestWeapon.typeId) !== originalSwordType(weapon.typeId)) {
      player.sendMessage("§c[재조정] 확인 중 무기가 변경되어 취소되었습니다.");
      return;
    }
    targetWeapon = latestWeapon;
  }

  if (activeReforges.has(player.id)) return;
  if (!tryPayReforgeCost(player)) {
    return;
  }

  startReforgeSequence(player, targetWeapon);
}

/**
 * 이미 강화된 무기 재조정 시 확인창 표시
 * @returns {Promise<boolean>} 재조정 진행 여부
 */
async function showReforgeConfirm(player, cr, cdm, attempts) {
  const form = new ActionFormData()
    .title("무기 재조정")
    .body(
      `§f해당 아이템은 이미 강화된 상태입니다. 재조정 하시겠습니까?\n\n` +
      `§7--현재 스탯--\n` +
      `§b치명타 확률 §f- ${cr}%\n` +
      `§c치명타 피해 §f- ${cdm}%\n\n` +
      `§7( 총 시도 횟수 : ${attempts}번 )\n\n\n`
    )
    .button("재조정 하기")
    .button("취소");

  const response = await form.show(player);

  if (response.canceled) return false; // ESC 등으로 닫힘
  return response.selection === 0; // 0번 버튼("재조정 하기") 선택 시만 true
}

/**
 * 재조정 시작 - 상태 등록 + 연출 시작 + 진행 루프 시작
 */
function startReforgeSequence(player, weapon) {
  const state = {
    originalSlotIndex: player.selectedSlotIndex,
    targetItemTypeId: originalSwordType(weapon.typeId),
    hotbarLockIntervalId: undefined,
    aborted: false,
  };
  activeReforges.set(player.id, state);

  // 연출: 어둠 부여
  player.addEffect("darkness", DARKNESS_DURATION_TICKS, { amplifier: 0, showParticles: false });

  // 연출: HUD 숨김 (핫바 포함 전체)
  player.onScreenDisplay.hideAllExcept([]);

  // 핫바 슬롯 고정 (강제 원복 인터벌)
  state.hotbarLockIntervalId = system.runInterval(() => {
    if (!player.isValid) return; // 유효성 체크
    if (player.selectedSlotIndex !== state.originalSlotIndex) {
      player.selectedSlotIndex = state.originalSlotIndex;
    }
  }, 1);

  player.sendMessage("§e[재조정] 강화를 시작합니다...");

  runReforgeSteps(player, state);
}

/**
 * 10회 강화 진행 - 계산은 즉시 하되, 연출은 순차 재생
 */
function runReforgeSteps(player, state) {
  const critChanceCount = randomCritChanceCount(); // 3~7
  const critDamageCount = TOTAL_REFORGE_STEPS - critChanceCount; // 나머지 (3~7)

  // 시도 순서 배열 생성 (치확/치피 순서를 섞어서 연출 - 필요 없으면 순서대로 둬도 무방)
  const stepTypes = [
    ...Array(critChanceCount).fill("CR"),
    ...Array(critDamageCount).fill("CDM"),
  ];
  shuffleArray(stepTypes);

  let crTotal = 0;
  let cdmTotal = 0;
  let stepIndex = 0;

    // 강화 시작 효과음 (한 번만)
  player.playSound("ominous_item_spawner.about_to_spawn_item", {
    location: player.location,
    volume: 1,
    pitch: 1,
  });

  const runStep = () => {
    // 중단 여부 체크 (사망/로그아웃/무기 이탈 등)
    if (state.aborted) return;

    if (stepIndex >= stepTypes.length) {
      finishReforge(player, state, crTotal, cdmTotal);
      return;
    }

    // 무기가 여전히 메인핸드에 있는지 매 스텝 검증 (이미 스텝이 진행된 후 이탈 시 무료 리롤 방지 위해 환불 안 함)
    if (!isWeaponStillEquipped(player, state)) {
      abortReforge(
        player,
        state,
        stepIndex > 0
          ? "§c[재조정] 진행 중 무기가 이동되어 강화가 취소되었습니다. (진행된 강화 비용은 반환되지 않습니다.)"
          : "§c[재조정] 무기가 이동되어 강화가 취소되었습니다.",
        stepIndex === 0
      );
      return;
    }

    const type = stepTypes[stepIndex];
    let resultText;

    if (type === "CR") {
      const value = weightedRandom(CR_TABLE);
      crTotal += value;
      resultText = `§b치명타 확률 §f+${value}%`;
    } else {
      const value = weightedRandom(CDM_TABLE);
      cdmTotal += value;
      resultText = `§c치명타 피해 §f+${value}%`;
    }

    // 연출: totem_particle
    player.dimension.spawnParticle("minecraft:totem_particle", player.getHeadLocation());

    // 연출: 사운드
    player.playSound("ominous_item_spawner.spawn_item", { location: player.location, volume: 1, pitch: 1 });

    // 연출: 진행 tellraw
    player.sendMessage(`§7[${stepIndex + 1}/${TOTAL_REFORGE_STEPS}] ${resultText}`);

    stepIndex++;
    system.runTimeout(runStep, STEP_DELAY_TICKS);
  };

  runStep();
}

/**
 * 강화 완료 - 결과를 무기에 저장하고 상태 정리
 */
function finishReforge(player, state, crTotal, cdmTotal) {

  player.playSound("random.anvil_use", {
    location: player.location,
    volume: 1,
    pitch: 1,
  });


  const equippable = player.getComponent("minecraft:equippable");
  const weapon = equippable?.getEquipment(EquipmentSlot.Mainhand);

  

  if (weapon && originalSwordType(weapon.typeId) === state.targetItemTypeId) {
  const attempts = (weapon.getDynamicProperty(DP_WEAPON_ATTEMPTS) ?? 0) + 1;

  weapon.setDynamicProperty(DP_WEAPON_CR, crTotal);
  weapon.setDynamicProperty(DP_WEAPON_CDM, cdmTotal);
  weapon.setDynamicProperty(DP_WEAPON_ATTEMPTS, attempts); // 추가

  const existingLore = stripReforgeLore(weapon.getLore());
  weapon.setLore([...existingLore, ...buildReforgeLore(crTotal, cdmTotal)]);
  

    equippable.setEquipment(EquipmentSlot.Mainhand, weapon);

    player.sendMessage(
      `§a[재조정] 완료!
§b치명타 확률 : §7+${crTotal}% §f
§c치명타 피해 : §7+${cdmTotal}%`
    );
  } else {
    player.sendMessage("§c[재조정] 무기 정보를 확인할 수 없어 결과가 적용되지 않았습니다.");
  }

  cleanupReforgeState(player, state);
}

/**
 * 강화 중단 (예외/이탈 발생 시)
 */
function abortReforge(player, state, message, shouldRefund = true) {
  state.aborted = true;
  if (player.isValid && message) {
    player.sendMessage(message);
  }
  if (shouldRefund) {
    refundReforgeCost(player);
  }
  cleanupReforgeState(player, state);
}

/**
 * 상태/인터벌/연출 정리
 */
function cleanupReforgeState(player, state) {
  if (state.hotbarLockIntervalId !== undefined) {
    system.clearRun(state.hotbarLockIntervalId);
  }
  if (player?.isValid) {
    player.onScreenDisplay.resetHudElementsVisibility?.(); // 버전에 따라 API명 상이할 수 있음, HUD 복원
  }
  activeReforges.delete(player.id);
}

function isWeaponStillEquipped(player, state) {
  const equippable = player.getComponent("minecraft:equippable");
  const current = equippable?.getEquipment(EquipmentSlot.Mainhand);
  return !!current && originalSwordType(current.typeId) === state.targetItemTypeId;
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}



// ─────────────────────────────────────────────
// 예외처리 훅 (플레이어 이탈/사망/디멘션 이동 시 강제 정리)
// ─────────────────────────────────────────────

world.beforeEvents.playerLeave.subscribe((event) => {
  const state = activeReforges.get(event.player.id);
  if (state) {
    state.aborted = true;
    if (state.hotbarLockIntervalId !== undefined) {
      system.clearRun(state.hotbarLockIntervalId);
    }
    activeReforges.delete(event.player.id);
  }
});

world.afterEvents.entityDie.subscribe((event) => {
  const player = event.deadEntity;
  if (player?.typeId !== "minecraft:player") return;
  const state = activeReforges.get(player.id);
  if (state) {
    abortReforge(player, state, "§c[재조정] 사망으로 인해 강화가 취소되었습니다.");
  }
});

world.afterEvents.playerDimensionChange.subscribe((event) => {
  const player = event.player;
  const state = activeReforges.get(player.id);
  if (state) {
    abortReforge(player, state, "§c[재조정] 차원 이동으로 인해 강화가 취소되었습니다.");
  }
});

// ─────────────────────────────────────────────
// 태그 감지 루프 (매 tick 전체 플레이어 순회)
// ─────────────────────────────────────────────

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    if (player.hasTag(REFORGE_TRIGGER_TAG)) {
      player.removeTag(REFORGE_TRIGGER_TAG); // 중복 실행 방지
      tryStartReforge(player);
    }
  }
}, 5); // 5tick마다 체크 (필요 시 1로 조정 가능)
