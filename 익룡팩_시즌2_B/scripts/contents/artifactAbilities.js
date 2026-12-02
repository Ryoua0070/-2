import { system, EquipmentSlot, ItemStack } from "@minecraft/server";

/* ------------------------------------------------------------
 *  아티팩트 능력 모음
 *  능력이 있는 아티팩트만 여기 등록하면 됩니다. (없으면 등록 안 해도 무방)
 *  각 아티팩트는 필요한 메서드만 골라서 구현하면 됩니다:
 *    onEquip(player)              장착 시 1회 호출
 *    onUnequip(player)            해제 시 1회 호출
 *    onFallDamage(player, event)  beforeEvents.entityHurt (cause: fall)
 *    onTick(player)               매 틱 폴링
 *    onMine(player, event, level) 광물 채굴 시 (afterEvents.playerBreakBlock, level = 강화 단계)
 *    onDie(player, event)         사망 시
 * ------------------------------------------------------------ */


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

export const ARTIFACT_ABILITIES = {

  "pa:artifact01": {
    onMine(player, event, level) {
      const oreId = event.brokenBlockPermutation?.type?.id;
      player.sendMessage(`§7[디버그] 채굴 감지: ${oreId}, 강화레벨: ${level}`);

      const smeltInfo = ORE_SMELT_MAP[oreId];
      if (!smeltInfo) {
        player.sendMessage(`§c[디버그] 매핑에 없는 블록입니다.`);
        return;
      }

      // 실크 손길 장비 시엔 발동하지 않음
      const equippable = player.getComponent("minecraft:equippable");
      const tool = equippable?.getEquipment(EquipmentSlot.Mainhand);
      const enchantable = tool?.getComponent("minecraft:enchantable");
      try {
        if (enchantable?.hasEnchantment("silk_touch")) {
          player.sendMessage(`§c[디버그] 실크터치라서 취소`);
          return;
        }
      } catch {}

      const percent = Math.min(level, 4) * 20 + 20; // 0강 20% ~ 4강 이상 100%
      const roll = Math.random() * 100;
      player.sendMessage(`§7[디버그] 확률판정: roll=${roll.toFixed(1)} / 기준=${percent}`);
      if (roll >= percent) {
        player.sendMessage(`§c[디버그] 확률 실패`);
        return;
      }

      const location = event.block.location;
      const dimension = player.dimension;
      const center = { x: location.x + 0.5, y: location.y + 0.5, z: location.z + 0.5 };

      system.run(() => {
        const nearbyItems = dimension.getEntities({
          location: center,
          maxDistance: 2,
          type: "minecraft:item",
        });

        let closest = null;
        let closestDistSq = Infinity;
        for (const itemEntity of nearbyItems) {
          const stack = itemEntity.getComponent("minecraft:item")?.itemStack;
          if (!stack || stack.typeId !== smeltInfo.rawItemId) continue;

          const loc = itemEntity.location;
          const distSq =
            (loc.x - center.x) ** 2 +
            (loc.y - center.y) ** 2 +
            (loc.z - center.z) ** 2;

          if (distSq < closestDistSq) {
            closestDistSq = distSq;
            closest = { entity: itemEntity, amount: stack.amount };
          }
        }

        if (closest) {
          player.sendMessage(`§a[디버그] 월드에서 원석 아이템 발견, 개수: ${closest.amount}`);
          closest.entity.remove();
          dimension.spawnItem(new ItemStack(smeltInfo.smeltedItemId, closest.amount), location);
          return;
        }

        player.sendMessage(`§e[디버그] 월드에서 못 찾음, 인벤토리 확인 중`);

        const inventory = player.getComponent("minecraft:inventory")?.container;
        if (!inventory) return;

        for (let i = 0; i < inventory.size; i++) {
          const stack = inventory.getItem(i);
          if (stack?.typeId !== smeltInfo.rawItemId) continue;

          if (stack.amount > 1) {
            stack.amount -= 1;
            inventory.setItem(i, stack);
          } else {
            inventory.setItem(i, undefined);
          }

          player.sendMessage(`§a[디버그] 인벤토리에서 원석 1개 찾아서 교체`);
          dimension.spawnItem(new ItemStack(smeltInfo.smeltedItemId, 1), location);
          break;
        }
      });
    },
  },

  "artifact:echo_of_revival": {
    // TODO: 재사용 대기시간 등 세부 밸런스 포함해서 사망 취소 로직 연결 예정
    onDie(player, event) {},
  },

  "pa:artifact21": {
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

      const reducedDamage = event.damage * 0.09; // 90% 면제 → 10%만 적용
      event.cancel = true;

      reapplyingFallDamage.add(player.id);
      system.run(() => {
        player.applyDamage(reducedDamage, { cause: "fall" });
        reapplyingFallDamage.delete(player.id);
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