import { world, system, ItemStack, ItemLockMode, EntityInventoryComponent, EquipmentSlot } from "@minecraft/server";




/* ============================================================
 *  무제한 폭죽 매니저
 * ============================================================ */
export const FIREWORK_ID = "minecraft:firework_rocket";
// dynamicProperty는 스택형 아이템(firework_rocket)에 사용 불가하므로
// lore 문자열을 "무제한" 식별 마커로 사용한다.
const UNLIMITED_MARKER = "§7§o[UNLIMITED]";

export const BROKEN_FIREWORK_ID = "pa:u_firework";
const BROKEN_MARKER = "§7§o[BROKEN_FIREWORK]";

// ── 충전(배터리) 시스템 ───────────────────────────────
const CHARGE_PROP = "unlimited_firework_charge";
export const MAX_CHARGE = 100;
export const USE_COST = 5; // 1회 사용 시 소모되는 충전량
const REGEN_AMOUNT = 1; // 1회 충전 시 회복량
const REGEN_INTERVAL_TICKS = 20; // 10초(20틱 * 10)

function getCharge(player) {
  const value = player.getDynamicProperty(CHARGE_PROP);
  return typeof value === "number" ? value : MAX_CHARGE; // 처음엔 100%로 시작
}

function setCharge(player, value) {
  const before = getCharge(player);
  const clamped = Math.max(0, Math.min(MAX_CHARGE, value));
  player.setDynamicProperty(CHARGE_PROP, clamped);

  const wasUsable = before >= USE_COST;
  const isUsable = clamped >= USE_COST;

  if (wasUsable && !isUsable) {
    // 충전이 사용 가능 → 부족 상태로 전환된 순간: 진짜 폭죽 → 고장난 폭죽
    swapFireworksInInventory(player, isUnlimitedFirework, createBrokenFirework);
  } else if (!wasUsable && isUsable) {
    // 충전이 부족 → 사용 가능 상태로 전환된 순간: 고장난 폭죽 → 진짜 폭죽
    swapFireworksInInventory(player, isBrokenFirework, createUnlimitedFirework);
  }
}

/**
 * actionbarinfo.js 등 외부에서 게이지 UI를 그릴 때 쓰는 조회용 함수
 */
export function getFireworkCharge(player) {
  return getCharge(player);
}

/**
 * 이 아이템이 "무제한 폭죽"인지 판별합니다.
 */
export function isUnlimitedFirework(itemStack) {
  if (!itemStack || itemStack.typeId !== FIREWORK_ID) return false;
  const lore = itemStack.getLore();
  return lore.includes(UNLIMITED_MARKER);
}

/**
 * 무제한 폭죽 아이템(ItemStack)을 생성해서 반환합니다.
 */
function createUnlimitedFirework() {
  const item = new ItemStack(FIREWORK_ID, 1);
  item.nameTag = "§b충전형 무제한 폭죽";
  item.setLore([
    "§7사용해도 사라지지 않습니다",
    "§7사용 시 -5%",
    "§7초당 1% 충전",
    UNLIMITED_MARKER, // 실제 식별에 쓰이는 마커 라인
  ]);
  return item;
}


/**
 * 충전 부족 시 대체되는 "고장난 폭죽" (paper 기반, 완전 무해)
 */
function createBrokenFirework() {
  const item = new ItemStack(BROKEN_FIREWORK_ID, 1);
  item.nameTag = "§7고장난 폭죽";
  item.setLore([
    "§7충전이 부족해 사용할 수 없습니다",
    "§7(자동으로 충전되면 복구됩니다)",
    BROKEN_MARKER,
  ]);

  item.lockMode = ItemLockMode.slot;

  return item;
}

/**
 * 이 아이템이 "고장난 폭죽"인지 판별합니다.
 */
export function isBrokenFirework(itemStack) {
  if (!itemStack || itemStack.typeId !== BROKEN_FIREWORK_ID) return false;
  const lore = itemStack.getLore();
  return lore.includes(BROKEN_MARKER);
}

/**
 * 인벤토리 내에서 matchFn을 통과하는 아이템 슬롯을 replaceFn() 결과로 교체
 */
function swapFireworksInInventory(player, matchFn, replaceFn) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (!container) return;

  for (let i = 0; i < container.size; i++) {
    const stack = container.getItem(i);
    if (matchFn(stack)) {
      container.setItem(i, replaceFn());
    }
  }
}


/**
 * 플레이어에게 무제한 폭죽을 지급합니다.
 */
function giveUnlimitedFirework(player) {
  const container = player.getComponent("minecraft:inventory").container;
  const item = createUnlimitedFirework();
  const leftover = container.addItem(item);
  if (leftover) {
    player.dimension.spawnItem(item, player.location);
  }
  setCharge(player, MAX_CHARGE); // 최초 지급 시 100%로 초기화
}

/**
 * 지급 테스트용: 커맨드블록이나 op가
 * /scriptevent myaddon:give_unlimited_firework 실행 시 지급됨
 */
system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "myaddon:give_unlimited_firework") return;
  const player = event.sourceEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  giveUnlimitedFirework(player);
});

// ── 사용 전 게이트: 충전 부족하면 아예 사용 취소 ───────────
function gateCharge(event, player, itemStack) {
  if (!isUnlimitedFirework(itemStack)) return;
  if (getCharge(player) < USE_COST) {
    event.cancel = true;
    system.run(() => {
      player.onScreenDisplay.setActionBar("§c충전이 부족합니다!");
    });
  }
}

world.beforeEvents.itemUse.subscribe((event) => {
  gateCharge(event, event.source, event.itemStack);
});

world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  gateCharge(event, event.player, event.itemStack);
});

const refillPending = new Set(); // 같은 사용 건 중복 처리 방지용


// ── 사용 후: 진짜 소모됐을 때만 1개로 리필 + 충전 차감 ──────
function handleUnlimitedRefill(player, itemStack) {
  if (!isUnlimitedFirework(itemStack)) return;

  // 같은 사용 건에 대해 itemUse/playerInteractWithBlock이 동시에 발동해도 한 번만 처리
  if (refillPending.has(player.id)) return;
  refillPending.add(player.id);

  const slot = player.selectedSlotIndex;
  const container = player.getComponent("minecraft:inventory").container;

  system.run(() => {
    refillPending.delete(player.id); // 처리 완료 즉시 해제 → 다음 실제 사용은 바로 다음 틱이어도 정상 처리됨

    const current = container.getItem(slot);

    if (!current) {
      // 진짜로 소모되어 슬롯이 비어있는 경우에만 채워주고 충전 차감
      const fresh = itemStack.clone();
      fresh.amount = 1;
      container.setItem(slot, fresh);
      setCharge(player, getCharge(player) - USE_COST);
      return;
    }

    if (isUnlimitedFirework(current)) {
      // 원본이 그대로 있음 = 실제로는 소모되지 않은 이벤트 -> 아무 것도 안 함
      return;
    }

    // 그 사이 다른 아이템이 슬롯을 차지한 경우에만 바닥에 드랍 + 충전 차감
    const fresh = itemStack.clone();
    fresh.amount = 1;
    player.dimension.spawnItem(fresh, player.location);
    setCharge(player, getCharge(player) - USE_COST);
  });
}

// 허공에 대고 사용했을 때 (블록을 조준하지 않은 경우)
world.afterEvents.itemUse.subscribe((event) => {
  handleUnlimitedRefill(event.source, event.itemStack);
});

// 블록(땅 등)을 조준한 채로 사용했을 때
world.afterEvents.playerInteractWithBlock.subscribe((event) => {
  handleUnlimitedRefill(event.player, event.beforeItemStack);
});

const MENDING_ARMOR_SLOTS = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet];

function restoreMendingDurability(item) {
  const enchantable = item?.getComponent("minecraft:enchantable");
  if (!enchantable?.hasEnchantment("minecraft:mending") && !enchantable?.hasEnchantment("mending")) return false;

  const durability = item.getComponent("minecraft:durability");
  if (!durability || durability.damage <= 0) return false;

  durability.damage = Math.max(0, durability.damage - 1);
  return true;
}

// 인벤토리와 갑옷칸의 수선 장비는 3초마다 내구도 1포인트를 회복한다.
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (container) {
      for (let slot = 0; slot < container.size; slot++) {
        try {
          const item = container.getItem(slot);
          if (restoreMendingDurability(item)) container.setItem(slot, item);
        } catch {
          // 건너뛴 슬롯 때문에 나머지 장비의 수선이 중단되지 않도록 한다.
        }
      }
    }

    const equipment = player.getComponent("minecraft:equippable");
    if (!equipment) continue;
    for (const slot of MENDING_ARMOR_SLOTS) {
      try {
        const item = equipment.getEquipment(slot);
        if (restoreMendingDurability(item)) equipment.setEquipment(slot, item);
      } catch {
        // 쓸 수 없는 장비 슬롯은 건너뛴다.
      }
    }
  }
}, 60);

// ── 자동 충전: 10초마다 1%씩 회복 ──────────────────────
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    const current = getCharge(player);
    if (current < MAX_CHARGE) {
      setCharge(player, current + REGEN_AMOUNT);
    }
  }
}, REGEN_INTERVAL_TICKS);

// ── 안전장치: 접속 시 상태 불일치 보정 + amount > 1인 무제한 폭죽 정리 ─────────
world.afterEvents.playerSpawn.subscribe((event) => {
  const { player, initialSpawn } = event;
  if (!initialSpawn) return;

  system.run(() => {
    const container = player.getComponent("minecraft:inventory").container;

    for (let i = 0; i < container.size; i++) {
      const stack = container.getItem(i);

      // 충전 상태와 아이템 상태가 어긋나 있으면 보정
      if (isBrokenFirework(stack) && getCharge(player) >= USE_COST) {
        container.setItem(i, createUnlimitedFirework());
        continue;
      }
      if (isUnlimitedFirework(stack) && getCharge(player) < USE_COST) {
        container.setItem(i, createBrokenFirework());
        continue;
      }

      // amount > 1인 무제한 폭죽 정리
      if (isUnlimitedFirework(stack) && stack.amount > 1) {
        const fixed = stack.clone();
        fixed.amount = 1;
        container.setItem(i, fixed);
      }
    }
  });
});













/* ============================================================
 *  스킨 각인서 뽑기
 * ============================================================ */

const CAPSULE = "pa:gacha_capsule01";

const REWARDS = [
    "pa:elytra_skin_01",
    "pa:elytra_skin_02",
    "pa:elytra_skin_03",
    "pa:elytra_skin_04",
    "pa:elytra_skin_05",
    "pa:elytra_skin_06",
    "pa:elytra_skin_07",
    "pa:elytra_skin_08",
    "pa:elytra_skin_09",
    "pa:elytra_skin_10"
];

world.afterEvents.itemUse.subscribe((event) => {
    const player = event.source;
    const item = event.itemStack;

    // 가챠 캡슐이 아니면 무시
    if (item.typeId !== CAPSULE) return;

    const inventory = player.getComponent(
        EntityInventoryComponent.componentId
    );

    if (!inventory?.container) return;

    const container = inventory.container;

    // 빈 슬롯 3칸 이상인지 확인
    let emptySlots = 0;

    for (let i = 0; i < container.size; i++) {
        if (!container.getItem(i)) {
            emptySlots++;
        }
    }

    // 빈 슬롯이 3칸 미만이면 가챠 불가
    if (emptySlots < 3) {
        player.sendMessage("§c인벤토리에 빈 공간이 부족하여 사용이 취소되었습니다.")
        player.playSound("note.bass", {
            pitch: 0.8,
            volume: 0.7
        });
        return;
    }

    // 현재 들고 있는 슬롯
    const slot = player.selectedSlotIndex;
    const capsuleSlot = container.getSlot(slot);

    // 혹시 슬롯의 실제 아이템이 캡슐이 아니면 중단
    if (!capsuleSlot.hasItem || capsuleSlot.typeId !== CAPSULE) {
        return;
    }

    // 우클릭 즉시 효과음
    player.playSound("step.wood", {
        pitch: 0.9,
        volume: 1
    });

    // 캡슐 1개 제거
    if (capsuleSlot.amount > 1) {
        capsuleSlot.amount -= 1;
    } else {
        // 1개뿐이면 amount를 0으로 만들지 않고 슬롯 자체를 비움
        capsuleSlot.setItem(undefined);
    }

    // 10틱 후 보상 지급
    system.runTimeout(() => {
        try {
            if (!player.isValid) return;

            const rewardId =
                REWARDS[Math.floor(Math.random() * REWARDS.length)];

            const reward = new ItemStack(rewardId, 1);

            // 보상 추가
            const leftover = container.addItem(reward);

            // 혹시 추가 실패한 경우 바닥에 드롭
            if (leftover) {
                player.dimension.spawnItem(
                    leftover,
                    player.location
                );
            }

        } catch (error) {
            console.warn(`Gacha error: ${error}`);
        }
    }, 5);
});


const GACHA_CAPSULE_LORE = [
  "§f우클릭 시 아래 아이템 중 하나를 획득합니다.",
  "§7- 페어리",
  "§7- 프로스트 아쿠아",
  "§7- 템페스트 우드",
  "§7- 천뢰의 빛",
  "§7- 골든 선셋",
  "§7- 순록의 계시",
  "§7- 스텔라"
];

const LORE_TARGET_ITEMS = {
  "pa:gacha_capsule01": GACHA_CAPSULE_LORE
  // 다른 아이템 추가되면 여기에 typeId: lore배열 형태로 계속 추가
};

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const inv = player.getComponent("minecraft:inventory");
    if (!inv) continue;
    const container = inv.container;
    if (!container) continue;

    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item) continue;

      const targetLore = LORE_TARGET_ITEMS[item.typeId];
      if (!targetLore) continue;

      const currentLore = item.getLore();
      if (currentLore.length === 0) {
        item.setLore(targetLore);
        container.setItem(slot, item);
      }
    }
  }
}, 40); // 2초마다 스캔
