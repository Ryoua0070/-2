import { world, ItemStack , system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { ARTIFACT_ABILITIES } from "../contents/artifactAbilities.js";


/** ==========================================================
 *  아티팩트 데이터 상수
 *  새 아티팩트가 추가될 때마다 이 객체에 계속 등록하면 됩니다.
 *  key = 실제 커스텀 아이템의 typeId (namespace:item_name)
 *
 *  category : "survival" | "combat" | "exploration" | "transcendent"
 *  stars    : 최대 강화 단계 수. 초월 등급은 강화 단계(별)가 없으므로 null.
 *  descriptions : 강화 단계별 능력 설명 (0강 ~ stars강).
 *                 초월 등급은 강화가 없으므로 고정 효과 설명 1개만 넣습니다.
 * ========================================================== */
export const ARTIFACTS = {
  "pa:artifact01": {
    name: "§e가공된 화염석 반지",
    icon: "textures/items/pamobile/pa_artifact01",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f광물을 채굴했을 때 §e20%%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e40%%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e60%%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e80%%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e100%%§f 확률로 즉시 제련됩니다.",
    ],
  },

  "pa:artifact21": {
    name: "§d바람의 펜던트",
    icon: "textures/items/pamobile/pa_artifact21",
    category: "transcendent",
    stars: null,
    descriptions: [
      "낙하 데미지의 §e90%%를 면제§f하며 §b더블 점프가 활성화§f됩니다. (쿨타임 §e10초§f)\n더블 점프 시 겉날개를 소지 중이면 자동으로 착용되며, 착지 시 원래 갑옷으로 복구됩니다. \n이미 겉날개를 착용중인 경우 발동되지 않습니다.",
    ],
  },

  // 초월 등급 예시 — 강화 단계 없이 고정 효과로 적용됩니다.
  "artifact:echo_of_revival": {
    name: "§d회생의 메아리",
    icon: "textures/items/pamobile/pa_artifact_transcendent01",
    category: "transcendent",
    stars: null,
    descriptions: [
      "치명적인 피해를 받아 사망하는 대신 §d1회§f 부활합니다. (TODO: 재사용 대기시간 등 세부 밸런스 미구현)",
    ],
  },
};

const EMPTY_SLOT_ICON = "textures/items/pamobile/pa_blank";
export const ARTIFACT_SLOT_COUNT = 3;
const DP_PREFIX = "artifact:slot"; // player dynamic property key: artifact:slot1 ~ slot3
const ITEM_ENCHANT_DP = "artifact:enchantLevel"; // itemStack dynamic property key

/* ------------------------------------------------------------
 *  아이템(강화 단계) 데이터 입출력
 *  강화 단계는 플레이어가 아니라 "아이템 자체"에 저장됩니다.
 *  → 같은 종류라도 아이템마다 강화 단계가 독립적이며,
 *    거래/이동해도 그대로 유지됩니다.
 * ------------------------------------------------------------ */
export function getItemEnchantLevel(itemStack) {
  return itemStack.getDynamicProperty(ITEM_ENCHANT_DP) ?? 0;
}

export function setItemEnchantLevel(itemStack, level) {
  itemStack.setDynamicProperty(ITEM_ENCHANT_DP, level);
}

/* ------------------------------------------------------------
 *  슬롯 데이터 입출력 (인벤토리 슬롯 대신 플레이어 Dynamic Property로 저장)
 *  슬롯에는 "artifactId::level" 형식의 문자열을 저장해서
 *  장착 종류와 그 시점의 강화 단계를 함께 기록합니다.
 * ------------------------------------------------------------ */
function getEquippedSlotData(player, slotIndex) {
  const raw = player.getDynamicProperty(`${DP_PREFIX}${slotIndex}`);
  if (!raw) return null;
  const [artifactId, levelStr] = String(raw).split("::");
  return { artifactId, level: Number(levelStr) };
}

function setEquippedSlotData(player, slotIndex, artifactId, level) {
  player.setDynamicProperty(`${DP_PREFIX}${slotIndex}`, `${artifactId}::${level}`);
}

function clearEquippedSlot(player, slotIndex) {
  player.setDynamicProperty(`${DP_PREFIX}${slotIndex}`, undefined);
}



function getInventoryContainer(player) {
  return player.getComponent("minecraft:inventory")?.container ?? null;
}

/** 장착 성공 시 실제로 들고 있던 아이템을 인벤토리에서 1개 제거(clear) */
function consumeHeldItem(player, sourceSlotIndex) {
  const inventory = getInventoryContainer(player);
  if (!inventory || sourceSlotIndex === undefined) return;

  const stack = inventory.getItem(sourceSlotIndex);
  if (!stack) return;

  if (stack.amount > 1) {
    stack.amount -= 1;
    inventory.setItem(sourceSlotIndex, stack);
  } else {
    inventory.setItem(sourceSlotIndex, undefined);
  }
}

/** 장착 해제 시 강화 단계가 반영된 아이템을 인벤토리로 반환 */
function returnArtifactItem(player, artifactId, level) {
  const returnedItem = new ItemStack(artifactId, 1);
  setItemEnchantLevel(returnedItem, level);

  const inventory = getInventoryContainer(player);
  const leftover = inventory?.addItem(returnedItem);
  if (leftover) {
    // 인벤토리가 가득 찼을 경우 바닥에 드롭
    player.dimension.spawnItem(leftover, player.location);
  }
}


/** 비어있는 슬롯 중 가장 낮은 번호(1→2→3)를 찾음. 없으면 null */
function findEmptySlot(player) {
  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    if (!getEquippedSlotData(player, i)) return i;
  }
  return null;
}



/** 플레이어가 이미 초월 등급 아티팩트를 장착 중인지 확인 */
function hasTranscendentEquipped(player) {
  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    if (!slot) continue;
    if (ARTIFACTS[slot.artifactId]?.category === "transcendent") return true;
  }
  return false;
}

/* ------------------------------------------------------------
 *  아티팩트 장착 / 해제 처리
 * ------------------------------------------------------------ */
export function equipArtifact(player, itemStack, sourceSlotIndex) {
  const artifactId = itemStack.typeId;
  const artifact = ARTIFACTS[artifactId];
  if (!artifact) return false;

  // 동일 종류 중복 장착 방지
  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    if (getEquippedSlotData(player, i)?.artifactId === artifactId) {
      player.sendMessage("§c이미 장착된 아티팩트입니다.");
      return false;
    }
  }

  // 초월 등급은 동시에 1개만 장착 가능
  if (artifact.category === "transcendent" && hasTranscendentEquipped(player)) {
    player.sendMessage("§c초월 등급 아티팩트는 동시에 1개만 장착할 수 있습니다.");
    return false;
  }

  const slot = findEmptySlot(player);
  if (slot === null) {
    player.sendMessage("§c모든 아티팩트 슬롯이 가득 찼습니다.");
    return false;
  }

  const level = getItemEnchantLevel(itemStack);
  setEquippedSlotData(player, slot, artifactId, level);
  consumeHeldItem(player, sourceSlotIndex); // 장착된 아이템은 인벤토리에서 제거(clear)
  player.sendMessage(`§a${artifact.name}§a 아티팩트가 ${slot}번 슬롯에 장착되었습니다.`);
  ARTIFACT_ABILITIES[artifactId]?.onEquip?.(player);
  return true;
}





/** 슬롯에서 아티팩트 해제 → 강화 단계가 반영된 아이템을 인벤토리로 반환 */
export function unequipArtifact(player, slotIndex) {
  const slot = getEquippedSlotData(player, slotIndex);
  if (!slot) return false;
  const artifact = ARTIFACTS[slot.artifactId];
  clearEquippedSlot(player, slotIndex);
  returnArtifactItem(player, slot.artifactId, slot.level);
  ARTIFACT_ABILITIES[slot.artifactId]?.onUnequip?.(player); // ← 추가
  player.sendMessage(`§7${artifact?.name ?? "아티팩트"}§7 장착이 해제되었습니다.`);
  return true;
}


/** 아티팩트 아이템을 우클릭(사용)하면 '아티팩트 정보' UI를 연다 */
world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const itemStack = event.itemStack;
  const artifactId = itemStack?.typeId;
  if (artifactId && ARTIFACTS[artifactId]) {
    const sourceSlotIndex = player.selectedSlotIndex;
    showArtifactInfoForm(player, itemStack, sourceSlotIndex);
  }
});

/* ------------------------------------------------------------
 *  '아티팩트 정보' UI
 *  이름 / 스타 / 현재 능력 / 다음 강화 시 능력 + 강화하기 / 장착하기 버튼
 * ------------------------------------------------------------ */
function buildStarText(level, maxStars) {
  if (maxStars === null) return "§d초월"; // 초월 등급은 강화 단계(별) 없음
  const filled = "★".repeat(level);
  const empty = "☆".repeat(maxStars - level);
  return `§e${filled}${empty}`;
}

export function showArtifactInfoForm(player, itemStack, sourceSlotIndex) {
  const artifactId = itemStack.typeId;
  const artifact = ARTIFACTS[artifactId];
  if (!artifact) return;

  const level = getItemEnchantLevel(itemStack);
  const isMax = artifact.stars !== null && level >= artifact.stars;
  const currentAbility = artifact.descriptions[level] ?? artifact.descriptions[artifact.descriptions.length - 1];

  let nextAbilityText;
  if (artifact.category === "transcendent") {
    nextAbilityText = "§7-";
  } else if (isMax) {
    nextAbilityText = "§7최대 강화입니다.";
  } else {
    nextAbilityText = artifact.descriptions[level + 1];
  }

  const form = new ActionFormData()
    .title(artifact.name)
    .body(
      `\n§f아티펙트 스타  : ${buildStarText(level, artifact.stars)}\n\n` +
      `§7현재 능력\n§b${currentAbility}\n\n` +
      `                       ▼      \n\n` +
      `§7다음 강화 시 능력\n§b${nextAbilityText}\n\n `
    )
    .button("강화하기")
    .button("장착하기");

    form.show(player).then((response) => {
        if (response.canceled || response.selection === undefined) return;

        if (response.selection === 0) {
        showEnhanceConfirmForm(player, itemStack, sourceSlotIndex);
        } else if (response.selection === 1) {
        equipArtifact(player, itemStack, sourceSlotIndex);
        }
    });
}

/* ------------------------------------------------------------
 *  강화 확인 UI
 *  TODO: 강화 재료 / 비용 / 성공 확률 / 강화 연출(이펙트·사운드) 추후 연동
 * ------------------------------------------------------------ */
function showEnhanceConfirmForm(player, itemStack) {
  const artifactId = itemStack.typeId;
  const artifact = ARTIFACTS[artifactId];
  const level = getItemEnchantLevel(itemStack);

  if (artifact.category === "transcendent") {
    player.sendMessage("§c초월 등급 아티팩트는 강화할 수 없습니다.");
    return;
  }

  if (level >= artifact.stars) {
    player.sendMessage("§c이미 최대 강화입니다.");
    return;
  }

  const form = new ActionFormData()
    .title("강화하기")
    .body(
      `§f${artifact.name}§f을(를) 강화하시겠습니까?\n\n` +
      `§7(TODO: 강화 재료 / 비용 / 성공 확률 / 연출 추후 추가 예정)`
    )
    .button("강화 진행")
    .button("취소");

  form.show(player).then((response) => {
    if (response.canceled || response.selection !== 0) return;

    // TODO: 강화 재료 소모 및 성공/실패 판정 추가 예정. 현재는 항상 성공 처리.
    setItemEnchantLevel(itemStack, level + 1);
    player.sendMessage(`§a강화에 성공했습니다! (${level}강 → ${level + 1}강)`);
  });
}





/* ------------------------------------------------------------
 *  아직 미구현 / 추후 연동 예정 함수들
 * ------------------------------------------------------------ */
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const current = player.getDynamicProperty("playTime") ?? 0;
    player.setDynamicProperty("playTime", current + 20); // 20틱 = 1초
  }
}, 20); // 1초(20틱)마다 실행



/* ------------------------------------------------------------
 *  아티팩트 능력 디스패처 — 장착된 슬롯을 순회하며 해당 이벤트를 호출
 * ------------------------------------------------------------ */
world.beforeEvents.entityHurt.subscribe((event) => {
  if (event.damageSource.cause !== "fall") return;
  const player = event.hurtEntity;
  if (player.typeId !== "minecraft:player") return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onFallDamage?.(player, event);
  }
});

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
      const slot = getEquippedSlotData(player, i);
      const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
      ability?.onTick?.(player);
    }
  }
}, 1);

world.afterEvents.playerBreakBlock.subscribe((event) => {
  const player = event.player;
  if (!player) return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onMine?.(player, event, slot.level);
  }
});




/** Clover 프로필에 표시할 아티펙트 슬롯 버튼의 라벨/아이콘 데이터 */
export function getArtifactProfileButton(player, slotIndex) {
  const slot = getEquippedSlotData(player, slotIndex);
  const artifact = slot ? ARTIFACTS[slot.artifactId] : null;
  return {
    label: artifact
      ? `${artifact.name}\n${buildStarText(slot.level, artifact.stars)}`
      : `§8슬롯 ${slotIndex}\n비어 있음`,
    icon: artifact ? artifact.icon : EMPTY_SLOT_ICON,
  };
}

/** Clover 프로필의 아티펙트 버튼 액션만 처리하고, 완료 후 프로필 복귀는 호출자에게 맡깁니다. */
export async function handleArtifactProfileButton(player, slotIndex, onReturn) {
  const slot = getEquippedSlotData(player, slotIndex);
  if (!slot) {
    player.sendMessage(`§7해당 슬롯은 비어 있습니다.\n(아티펙트를 손에 든 상태로 우클릭하면 정보 창이 열립니다.)`);
    onReturn?.();
    return;
  }
  const artifact = ARTIFACTS[slot.artifactId];

  const form = new ActionFormData()
    .title(artifact.name)
    .body(`§f${slotIndex}번 슬롯 : ${buildStarText(slot.level, artifact.stars)}\n\n장착을 해제하시겠습니까?`)
    .button("해제하기")
    .button("취소");

  const response = await form.show(player);
  if (!response.canceled && response.selection === 0) {
    unequipArtifact(player, slotIndex);
  }
  onReturn?.();
}
