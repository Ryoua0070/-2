import { previewTrimSkin } from "./trimPreview.js";
import { syncGoldenClockTime } from "./goldenClockTime.js";
import { syncClockSwords } from "./clockSwordSwap.js";
import { CLOCK_SWORD_ORIGINALS, MOON_SPEAR_TYPES, DRAGON_AXE_TYPES } from "./clockSwordTypes.js";
import { world, system, EquipmentSlot, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

/* ============================================================
 *  설정값
 * ============================================================ */
const PROPERTY = "estex:elytra_skin_index"; // player.json에 정의된 프로퍼티
const SKIN_KEY = "estex:skin"; // 겉날개 아이템 스택에 저장하는 dynamic property 키

// 스킨이 적용됐을 때 붙는 lore 줄의 접두사.
// 이 접두사로 시작하는 줄을 "관리 대상 각인 줄"로 인식해서 교체/제거함.
const SKIN_LORE_PREFIX = "§7스킨 각인됨 - §b";

// 스킨 아이템 identifier → { slug, index, displayName }
// index는 렌더 컨트롤러의 Array.estex_elytra_skins 배열 순서와 반드시 일치해야 함
const SKIN_ITEMS = {
  "pa:elytra_skin_01": { slug: "skin_01", index: 1, displayName: "페어리" },
  "pa:elytra_skin_02": { slug: "skin_02", index: 2, displayName: "프로스트 아쿠아" },
  "pa:elytra_skin_03": { slug: "skin_03", index: 3, displayName: "템페스트 우드" },
  "pa:elytra_skin_04": { slug: "skin_04", index: 4, displayName: "천뢰의 빛" },
  "pa:elytra_skin_05": { slug: "skin_05", index: 5, displayName: "골든 선셋" },
  "pa:elytra_skin_06": { slug: "skin_06", index: 6, displayName: "순록의 계시" },
  "pa:elytra_skin_07": { slug: "skin_07", index: 7, displayName: "스텔라" },
  "pa:elytra_skin_08": { slug: "skin_08", index: 8, displayName: "황금의 시간" },
  "pa:elytra_skin_09": { slug: "skin_09", index: 9, displayName: "한밤의 은빛" },
  "pa:elytra_skin_10": { slug: "skin_10", index: 10, displayName: "오팔 엔젤" },
  "pa:elytra_skin_11": { slug: "skin_11", index: 11, displayName: "푸른 달빛" },
  "pa:elytra_skin_12": { slug: "skin_12", index: 12, displayName: "공허의 흑룡" },
};

const DEBUG = true;
function log(msg) {
  if (DEBUG) console.warn(`[SkinDebug] ${msg}`);
}

/* ============================================================
 *  유틸
 * ============================================================ */
function getEquippable(player) {
  try {
    return player.getComponent("minecraft:equippable");
  } catch {
    return undefined;
  }
}

function findSkinBySlug(slug) {
  return Object.entries(SKIN_ITEMS).find(([, v]) => v.slug === slug);
}

/** 아이템 lore에서 스킨 각인 줄만 교체(또는 추가)한다. 다른 lore 줄은 그대로 둔다. */
function setSkinLore(itemStack, displayName) {
  let lore = [];
  try {
    lore = itemStack.getLore() ?? [];
  } catch {
    lore = [];
  }

  const filtered = lore.filter((line) => !line.startsWith(SKIN_LORE_PREFIX));
  filtered.push(`${SKIN_LORE_PREFIX}${displayName}`);

  itemStack.setLore(filtered);
}

/** 아이템 lore에서 스킨 각인 줄만 제거한다. */
function clearSkinLore(itemStack) {
  let lore = [];
  try {
    lore = itemStack.getLore() ?? [];
  } catch {
    lore = [];
  }

  const filtered = lore.filter((line) => !line.startsWith(SKIN_LORE_PREFIX));
  itemStack.setLore(filtered);
}

/** 사용한 스킨 아이템 1개를 플레이어 손(選択 슬롯)에서 소모 */
function consumeUsedItem(player, typeId) {
  const inv = player.getComponent("minecraft:inventory");
  const container = inv?.container;
  if (!container) return;

  const slotIndex = player.selectedSlotIndex;
  const item = container.getItem(slotIndex);
  if (item && item.typeId === typeId) {
    if (item.amount > 1) {
      item.amount -= 1;
      container.setItem(slotIndex, item);
    } else {
      container.setItem(slotIndex, undefined);
    }
    return;
  }

  // 선택 슬롯에 없으면(오프핸드 등에서 사용된 경우) 인벤토리 전체를 뒤져서 하나 소모
  for (let i = 0; i < container.size; i++) {
    const it = container.getItem(i);
    if (it && it.typeId === typeId) {
      if (it.amount > 1) {
        it.amount -= 1;
        container.setItem(i, it);
      } else {
        container.setItem(i, undefined);
      }
      return;
    }
  }
}

/** 기존 스킨 아이템 1개를 인벤토리로 반환 (자리가 없으면 바닥에 드롭) */
function returnSkinItem(player, typeId) {
  const inv = player.getComponent("minecraft:inventory");
  const container = inv?.container;
  const returnStack = new ItemStack(typeId, 1);

  if (container) {
    const leftover = container.addItem(returnStack);
    if (!leftover) return; // 정상적으로 인벤토리에 들어감
  }

  // 인벤토리가 꽉 찼으면 발밑에 드롭
  try {
    player.dimension.spawnItem(returnStack, player.location);
  } catch (e) {
    log(`반환 아이템 드롭 실패: ${e}`);
  }
}

/* ============================================================
 *  1. 스킨 아이템 사용 감지
 * ============================================================ */
// Shared by rocket boosts and melee hits; matches the RP's 1.6-second (clock) / 2.2-second (moon) spin.
const CLOCK_SPIN_COOLDOWN_TICKS = 32;
const MOON_SPIN_COOLDOWN_TICKS = 44;
const clockSpinReadyAt = new Map();
const moonSpinReadyAt = new Map();
function tryPlayClockSpin(player) {
  if (system.currentTick < (clockSpinReadyAt.get(player.id) ?? 0)) return;
  const chest = getEquippable(player)?.getEquipment(EquipmentSlot.Chest);
  if (chest?.typeId !== "minecraft:elytra" || getSkinIndexFromItem(chest) !== 8) return;
  try {
    const serial = player.getProperty("pa:clock_boost_serial") ?? 0;
    player.setProperty("pa:clock_boost_serial", (serial + 1) % 1000001);
    clockSpinReadyAt.set(player.id, system.currentTick + CLOCK_SPIN_COOLDOWN_TICKS);
  } catch (error) { log(`시계 링 회전 애니메이션 오류: ${error}`); }
}
function tryPlayMoonSpin(player) {
  if (system.currentTick < (moonSpinReadyAt.get(player.id) ?? 0)) return;
  const chest = getEquippable(player)?.getEquipment(EquipmentSlot.Chest);
  if (chest?.typeId !== "minecraft:elytra" || getSkinIndexFromItem(chest) !== 11) return;
  try {
    const serial = player.getProperty("pa:clock_boost_serial") ?? 0;
    player.setProperty("pa:clock_boost_serial", (serial + 1) % 1000001);
    moonSpinReadyAt.set(player.id, system.currentTick + MOON_SPIN_COOLDOWN_TICKS);
  } catch (error) { log(`푸른 달빛 별무리 회전 애니메이션 오류: ${error}`); }
}
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  clockSpinReadyAt.delete(playerId);
  moonSpinReadyAt.delete(playerId);
});
world.afterEvents.itemUse.subscribe(({ source: player, itemStack }) => {
  if (itemStack?.typeId !== "minecraft:firework_rocket" || !player.isGliding) return;
  tryPlayClockSpin(player);
  tryPlayMoonSpin(player);
});

world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const usedItem = event.itemStack;
  const skinInfo = SKIN_ITEMS[usedItem.typeId];
  if (!skinInfo) return;

  const eq = getEquippable(player);
  system.run(() => { void showElytraMenu(player, usedItem.typeId, skinInfo); });
});
const openMenus = new Set();
async function showElytraMenu(player, typeId, skinInfo) {
  if (openMenus.has(player.id)) return;
  openMenus.add(player.id);
  try {
    while (player.isValid) {
      const isLegendary = skinInfo.index >= 8;
      const inscriptionName = isLegendary
        ? "§d전설 겉날개 스킨 각인서§f"
        : "§b겉날개 스킨 각인서§f";
      const skinName = `${isLegendary ? "§d" : "§b"}${skinInfo.displayName}§f`;
      const effectText = skinInfo.index === 8
        ? "\n\n§b전설 겉날개 스킨 각인서§f 착용 효과\n§b - 검 외형 변경"
        : skinInfo.index === 11
          ? "\n\n§b전설 겉날개 스킨 각인서§f 착용 효과\n§b - 창 외형 변경 (천상의 창)"
          : skinInfo.index === 12
            ? "\n\n§b전설 겉날개 스킨 각인서§f 착용 효과\n§b - 도끼 외형 변경 (공허의 배틀액스)"
            : "";
      const description =
        `${skinName}\n\n${inscriptionName}를 1장 사용합니다. 사용 후 각인서는 §e인벤토리에서 소모§f되며, §e다른 각인서를 착용 시 다시 인벤토리로 복구§f됩니다. 미리보기에선 각인서를 소모하지 않습니다.${effectText}`;
      const response = await new ActionFormData().title("§f겉날개 스킨 선택")
        .body(description)
        .button("§f거치대 미리보기").button("§f적용").button("§f닫기").show(player);
      if (response.canceled || response.selection === 2) return;
      if (response.selection === 1) {
        const bag = player.getComponent("minecraft:inventory")?.container;
        let owned = false;
        if (bag) for (let i = 0; i < bag.size; i++) if (bag.getItem(i)?.typeId === typeId) { owned = true; break; }
        if (!owned) { player.sendMessage("§c해당 각인서가 필요합니다."); return; }
        applySkin(player, typeId, skinInfo); return;
      }
      if (!await previewTrimSkin(player, {}, skinInfo)) return;
      await new Promise(resolve => system.run(resolve));
    }
  } catch (error) { console.warn("[ElytraPreview] " + error); }
  finally { openMenus.delete(player.id); }
}

function applySkin(player, usedItemTypeId, skinInfo) {
  const eq = getEquippable(player);
  const currentChest = eq?.getEquipment(EquipmentSlot.Chest);

  // 그 사이 겉날개를 벗었을 수 있으니 재확인
  if (!currentChest || currentChest.typeId !== "minecraft:elytra") {
    player.sendMessage("§c겉날개가 착용되어 있지 않아 취소되었습니다.");
    return;
  }

  // 이미 소지 중인 스킨 아이템이 남아있는지(그 사이 손에서 사라졌을 수도 있음) 확인 없이,
  // 폼을 띄운 시점 기준으로 소모하는 걸 원칙으로 함 (엄격하게 하려면 여기서 재검사 추가 가능)

  // 기존 스킨이 있으면 반환
  let prevSlug;
  try {
    prevSlug = currentChest.getDynamicProperty(SKIN_KEY);
  } catch {
    prevSlug = undefined;
  }

  if (typeof prevSlug === "string") {
    const prevEntry = findSkinBySlug(prevSlug);
    if (prevEntry) {
      const [prevTypeId] = prevEntry;
      returnSkinItem(player, prevTypeId);
      log(`기존 스킨 반환: ${prevTypeId}`);
    }
  }

  // 새 스킨 적용
  const newChest = currentChest.clone();
  newChest.setDynamicProperty(SKIN_KEY, skinInfo.slug);
  setSkinLore(newChest, skinInfo.displayName); // "§7스킨 각인됨 - §b스킨이름" lore 추가/교체
  eq.setEquipment(EquipmentSlot.Chest, newChest);

  // 사용한 스킨 아이템 1개 소모
  consumeUsedItem(player, usedItemTypeId);

  player.onScreenDisplay.setActionBar(`§b${skinInfo.displayName} 스킨이 적용되었습니다!`);
  log(`스킨 적용 완료: ${skinInfo.slug}`);
}

/* ============================================================
 *  2. 플레이어 프로퍼티 동기화 (가슴 슬롯의 겉날개 → 렌더용 인덱스)
 * ============================================================ */
function isElytra(item) {
  return item?.typeId === "minecraft:elytra";
}

function getSkinIndexFromItem(item) {
  if (!isElytra(item)) return 0;
  try {
    const slug = item.getDynamicProperty(SKIN_KEY);
    if (typeof slug !== "string") return 0;
    const found = Object.values(SKIN_ITEMS).find((s) => s.slug === slug);
    return found ? found.index : 0;
  } catch {
    return 0;
  }
}

const lastSynced = new Map();
const RAPIER_PROPERTY = "pa:golden_rapier_active";
const RAPIER_SWORDS = new Set([
  "minecraft:wooden_sword", "minecraft:stone_sword", "minecraft:copper_sword",
  "minecraft:iron_sword", "minecraft:golden_sword", "minecraft:diamond_sword",
  "minecraft:netherite_sword"
]);
let rapierPropertyErrorReported = false;

// Read-only runtime diagnostics for the equipped cosmetic; no item replacement.
system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "pa:clock_rapier_status") return;
  const player = event.sourceEntity;
  if (player?.typeId !== "minecraft:player") return;
  const eq = getEquippable(player);
  const chest = eq?.getEquipment(EquipmentSlot.Chest);
  const main = eq?.getEquipment(EquipmentSlot.Mainhand);
  const index = getSkinIndexFromItem(chest);
  let property;
  try { property = player.getProperty(RAPIER_PROPERTY); }
  catch (error) { property = `프로퍼티 읽기 실패: ${error}`; }
  player.sendMessage(
    `§e[황금의 시간 검 진단 v1]\n§f가슴: ${chest?.typeId ?? "없음"}` +
    `\n스킨: ${chest?.getDynamicProperty(SKIN_KEY) ?? "없음"} (번호 ${index})` +
    `\n메인핸드: ${main?.typeId ?? "없음"}` +
    `\n검 판정: ${RAPIER_SWORDS.has(main?.typeId) || CLOCK_SWORD_ORIGINALS.has(main?.typeId)}` +
    `\n서버 모델 전환 값: ${String(property)}`
  );
});

function syncRapierState(player, equipment, skinIndex) {
  syncClockSwords(player, equipment, skinIndex);
  const mainHand = equipment?.getEquipment(EquipmentSlot.Mainhand);
  const active = skinIndex === 8 && (RAPIER_SWORDS.has(mainHand?.typeId) || CLOCK_SWORD_ORIGINALS.has(mainHand?.typeId));
  try {
    if (player.getProperty(RAPIER_PROPERTY) !== active) {
      player.setProperty(RAPIER_PROPERTY, active);
    }
  } catch (error) {
    if (!rapierPropertyErrorReported) {
      log(`전용 검 프로퍼티를 적용하지 못했습니다. 월드 재시작이 필요합니다: ${error}`);
      rapierPropertyErrorReported = true;
    }
  }
}

// Read actual chest equipment at impact so equipping/removing the skin takes effect immediately.
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
  if (damagingEntity.typeId !== "minecraft:player" || !hitEntity.isValid) return;
  const chest = getEquippable(damagingEntity)?.getEquipment(EquipmentSlot.Chest);
  const skinIndex = getSkinIndexFromItem(chest);
  if (skinIndex === 11) {
    tryPlayMoonSpin(damagingEntity);
    try {
      const feet = hitEntity.location;
      const head = hitEntity.getHeadLocation();
      const hitPos = { x: feet.x, y: feet.y + Math.max(0.2, (head.y - feet.y) * 0.65), z: feet.z };
      hitEntity.dimension.spawnParticle("pa:moon_spear_frost_trail", hitPos);
      hitEntity.dimension.spawnParticle("pa:moon_spear_frost_mist", hitPos);
    } catch (error) {
      log(`푸른 달빛 타격 파티클 오류: ${error}`);
    }
    return;
  }
  if (skinIndex !== 8) return;
  tryPlayClockSpin(damagingEntity);
  try {
    const feet = hitEntity.location;
    const head = hitEntity.getHeadLocation();
    hitEntity.dimension.spawnParticle("pa:golden_clock_hit", {
      x: feet.x, y: feet.y + Math.max(0.15, (head.y - feet.y) * 0.65), z: feet.z
    });
  } catch (error) {
    log(`황금의 시간 타격 파티클 오류: ${error}`);
  }
});

function syncPlayer(player) {
  const eq = getEquippable(player);
  const chestItem = eq?.getEquipment(EquipmentSlot.Chest);

  const index = getSkinIndexFromItem(chestItem);
  // This must run before the skin-index cache: switching weapons doesn't change the skin.
  syncRapierState(player, eq, index);
  if (index === 8) syncGoldenClockTime(player);
  if (lastSynced.get(player.id) === index) return;

  try {
    player.setProperty(PROPERTY, index);
    lastSynced.set(player.id, index);
  } catch (e) {
    log(`프로퍼티 설정 실패: ${e}`);
  }
}

system.runInterval(() => {
  for (const player of world.getPlayers()) syncPlayer(player);
}, 5);



/* ============================================================
 *  3. 푸른 달빛 & 전용 창 상시 얼음 서리 트레일 (대기/이동/돌진 모두 적용)
 * ============================================================ */
const MOON_SPEAR_SET = new Set(MOON_SPEAR_TYPES.values());
const moonSpearCharging = new Map();

world.afterEvents.itemStartUse.subscribe(({ source: player, itemStack }) => {
  if (player?.typeId !== "minecraft:player") return;
  if (MOON_SPEAR_SET.has(itemStack?.typeId)) {
    moonSpearCharging.set(player.id, true);
  }
});

world.afterEvents.itemStopUse.subscribe(({ source: player }) => {
  if (player) moonSpearCharging.delete(player.id);
});

world.afterEvents.itemReleaseUse.subscribe(({ source: player }) => {
  if (player) moonSpearCharging.delete(player.id);
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  moonSpearCharging.delete(playerId);
});

system.runInterval(() => {
  for (const player of world.getPlayers()) {
    if (!player?.isValid) continue;
    const eq = getEquippable(player);
    const chest = eq?.getEquipment(EquipmentSlot.Chest);
    const main = eq?.getEquipment(EquipmentSlot.Mainhand);
    const wearingMoon = getSkinIndexFromItem(chest) === 11;
    const holdingSpear = MOON_SPEAR_SET.has(main?.typeId);
    if (!wearingMoon && !holdingSpear) {
      moonSpearCharging.delete(player.id);
      continue;
    }

    const isCharging = holdingSpear && moonSpearCharging.has(player.id);
    try {
      const dim = player.dimension;
      const head = player.getHeadLocation();
      const view = player.getViewDirection();
      const loc = player.location;
      const vel = player.getVelocity();
      const speed = Math.hypot(vel.x, vel.y, vel.z);

      // 몸 뒤쪽 / 주변 서리 트레일 (가만히 있어도 은은하게, 움직이면 궤적으로 이어짐)
      const trailPos = {
        x: loc.x - view.x * 0.45,
        y: loc.y + 0.9,
        z: loc.z - view.z * 0.45,
      };
      dim.spawnParticle("pa:moon_spear_frost_trail", trailPos);
      dim.spawnParticle("pa:moon_spear_frost_mist", {
        x: loc.x - view.x * 0.35,
        y: loc.y + 0.55,
        z: loc.z - view.z * 0.35,
      });

      // 전용 창을 들고 있거나 빠르게 이동/돌진 중이면 창끝에도 서리 결정 추가
      if (holdingSpear && (isCharging || speed > 0.12)) {
        dim.spawnParticle("pa:moon_spear_frost_trail", {
          x: head.x + view.x * 1.45,
          y: head.y + view.y * 1.45 - 0.22,
          z: head.z + view.z * 1.45,
        });
      }
    } catch {
      // ignore unloaded chunk / invalid dim
    }
  }
}, 3);

/* ============================================================
 *  4. 공허의 흑룡(skin_12) 발걸음 보라색 파장 이펙트
 * ============================================================ */
const voidFootState = new Map();
const VOID_STEP_STRIDE = 0.78;

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  voidFootState.delete(playerId);
});

system.runInterval(() => {
  for (const player of world.getPlayers()) {
    if (!player?.isValid) continue;
    const eq = getEquippable(player);
    const chest = eq?.getEquipment(EquipmentSlot.Chest);
    if (getSkinIndexFromItem(chest) !== 12) {
      voidFootState.delete(player.id);
      continue;
    }

    const loc = player.location;
    const onGround = player.isOnGround;
    const prev = voidFootState.get(player.id);
    if (!prev) {
      voidFootState.set(player.id, { x: loc.x, y: loc.y, z: loc.z, dist: 0, side: 1, wasOnGround: onGround });
      continue;
    }

    const dx = loc.x - prev.x;
    const dz = loc.z - prev.z;
    const stepDist = Math.hypot(dx, dz);
    prev.x = loc.x;
    prev.y = loc.y;
    prev.z = loc.z;

    // 텔레포트 등 급격한 이동은 무시
    if (stepDist > 4.0) {
      prev.dist = 0;
      prev.wasOnGround = onGround;
      continue;
    }

    // 착지 순간 파장
    if (!prev.wasOnGround && onGround && !player.isInWater) {
      try {
        const pos = { x: loc.x, y: loc.y + 0.04, z: loc.z };
        player.dimension.spawnParticle("pa:void_dragon_foot_ripple", pos);
        player.dimension.spawnParticle("pa:void_dragon_foot_sparks", pos);
      } catch {}
      prev.dist = 0;
      prev.wasOnGround = true;
      continue;
    }
    prev.wasOnGround = onGround;

    if (!onGround || player.isInWater || stepDist < 0.02) continue;

    prev.dist += stepDist;
    if (prev.dist >= VOID_STEP_STRIDE) {
      prev.dist -= VOID_STEP_STRIDE;
      prev.side = -prev.side;
      // 진행 방향의 좌/우 발 위치로 살짝 오프셋 (±0.16블록)
      const inv = 1 / Math.max(stepDist, 0.0001);
      const rx = -dz * inv;
      const rz = dx * inv;
      const footPos = {
        x: loc.x + rx * 0.16 * prev.side,
        y: loc.y + 0.04,
        z: loc.z + rz * 0.16 * prev.side,
      };
      try {
        player.dimension.spawnParticle("pa:void_dragon_foot_ripple", footPos);
        player.dimension.spawnParticle("pa:void_dragon_foot_sparks", footPos);
      } catch {}
    }
  }
}, 2);

/* ============================================================
 *  5. 공허의 배틀액스 스윙 시 날 각도(왼쪽 위) 동기화 신호 (A&S 모션 유지)
 * ============================================================ */
const DRAGON_AXE_SET = new Set(DRAGON_AXE_TYPES.values());
const dragonAxeSwingTick = new Map();

function notifyDragonAxeSwing(player) {
  if (!player?.isValid || player.typeId !== "minecraft:player") return;
  if (system.currentTick < (dragonAxeSwingTick.get(player.id) ?? 0)) return;
  const main = getEquippable(player)?.getEquipment(EquipmentSlot.Mainhand);
  if (!DRAGON_AXE_SET.has(main?.typeId)) return;
  try {
    const serial = player.getProperty("pa:clock_boost_serial") ?? 0;
    player.setProperty("pa:clock_boost_serial", (serial + 1) % 1000001);
    dragonAxeSwingTick.set(player.id, system.currentTick + 6);
  } catch {}
}

world.afterEvents.playerSwingStart?.subscribe(({ player }) => notifyDragonAxeSwing(player));
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => notifyDragonAxeSwing(damagingEntity));
world.afterEvents.entityHitBlock.subscribe(({ damagingEntity }) => notifyDragonAxeSwing(damagingEntity));
world.afterEvents.playerLeave.subscribe(({ playerId }) => dragonAxeSwingTick.delete(playerId));
