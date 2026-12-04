import { world, ItemStack , system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import {
  ARTIFACT_ABILITIES,
  cleanupPlayerArtifactState,
  tickPlayerExhaustion,
} from "../contents/artifactAbilities.js";
import { getArtifactCR, getArtifactCDM, getTierCR, getTierCDM, getTierMaxHealthBonus } from "./statAggregator.js";


/** ==========================================================
 *  아티팩트 데이터 상수
 *  새 아티팩트가 추가될 때마다 이 객체에 계속 등록하면 됩니다.
 *  key = 실제 커스텀 아이템의 typeId (namespace:item_name)
 *
 *  category : "survival" | "combat" | "exploration" | "transcendent"
 *  stars    : 최대 각인 단계 수. 초월 등급은 각인 단계(별)가 없으므로 null.
 *  descriptions : 각인 단계별 능력 설명 (1각인 ~ stars각인).
 *                 초월 등급은 각인이 없으므로 고정 효과 설명 1개만 넣습니다.
 * ========================================================== */
export const ARTIFACTS = {
  "pa:artifact01": {
    name: "§e가공된 화염석 반지",
    icon: "textures/items/pamobile/pa_artifact01",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f광물을 채굴했을 때 §e20%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e40%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e60%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e80%§f 확률로 즉시 제련됩니다.",
      "§f광물을 채굴했을 때 §e100%§f 확률로 즉시 제련됩니다.",
    ],
  },

  "pa:artifact02": {
    name: "§e사냥꾼의 송곳니",
    icon: "textures/items/pamobile/pa_artifact02",
    category: "combat",
    stars: 5,
    descriptions: [
      "§f엔티티를 처치할 때마다 치명타 확률이 §e1%§f 증가합니다. (최대 §e+20%§f, 사망 시 초기화)",
      "§f엔티티를 처치할 때마다 치명타 확률이 §e2%§f 증가합니다. (최대 §e+20%§f, 사망 시 초기화)",
      "§f엔티티를 처치할 때마다 치명타 확률이 §e3%§f 증가합니다. (최대 §e+20%§f, 사망 시 초기화)",
      "§f엔티티를 처치할 때마다 치명타 확률이 §e4%§f 증가합니다. (최대 §e+20%§f, 사망 시 초기화)",
      "§f엔티티를 처치할 때마다 치명타 확률이 §e5%§f 증가합니다. (최대 §e+20%§f, 사망 시 초기화)",
    ],
  },

  "pa:artifact03": {
    name: "§e마지막 희망",
    icon: "textures/items/pamobile/pa_artifact03",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f체력이 §c30%§f 미만일 경우 이동 속도가 §e5%§f 증가합니다.",
      "§f체력이 §c30%§f 미만일 경우 이동 속도가 §e8%§f 증가합니다.",
      "§f체력이 §c30%§f 미만일 경우 이동 속도가 §e12%§f 증가합니다.",
      "§f체력이 §c30%§f 미만일 경우 이동 속도가 §e16%§f 증가합니다.",
      "§f체력이 §c30%§f 미만일 경우 이동 속도가 §e20%§f 증가합니다.",
    ],
  },

  "pa:artifact04": {
    name: "§e샐러맨더의 비늘",
    icon: "textures/items/pamobile/pa_artifact04",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f화염 피해를 입으면 §e50%§f 확률로 §6화염 저항 II (30초)§f를 획득합니다. (쿨타임: §e1분§f)",
      "§f화염 피해를 입으면 §e60%§f 확률로 §6화염 저항 II (30초)§f를 획득합니다. (쿨타임: §e1분§f)",
      "§f화염 피해를 입으면 §e75%§f 확률로 §6화염 저항 II (30초)§f를 획득합니다. (쿨타임: §e1분§f)",
      "§f화염 피해를 입으면 §e85%§f 확률로 §6화염 저항 II (30초)§f를 획득합니다. (쿨타임: §e1분§f)",
      "§f화염 피해를 입으면 §e100%§f 확률로 §6화염 저항 II (30초)§f를 획득합니다. (쿨타임: §e1분§f)",
    ],
  },

  "pa:artifact05": {
    name: "§e생명의 브로치",
    icon: "textures/items/pamobile/pa_artifact05",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f의식을 회복(리스폰)했을 때, §e4§f의 보너스 하트(노란 하트)를 얻습니다.",
      "§f의식을 회복(리스폰)했을 때, §e8§f의 보너스 하트(노란 하트)를 얻습니다.",
      "§f의식을 회복(리스폰)했을 때, §e12§f의 보너스 하트(노란 하트)를 얻습니다.",
      "§f의식을 회복(리스폰)했을 때, §e16§f의 보너스 하트(노란 하트)를 얻습니다.",
      "§f의식을 회복(리스폰)했을 때, §e20§f의 보너스 하트(노란 하트)를 얻습니다.",
    ],
  },

  "pa:artifact06": {
    name: "§e흡혈의 반지",
    icon: "textures/items/pamobile/pa_artifact06",
    category: "combat",
    stars: 5,
    descriptions: [
      "§f체력이 존재하는 엔티티를 처치하면 최대 체력의 §e2%§f를 회복합니다. (쿨타임: §e3초§f)",
      "§f체력이 존재하는 엔티티를 처치하면 최대 체력의 §e4%§f를 회복합니다. (쿨타임: §e3초§f)",
      "§f체력이 존재하는 엔티티를 처치하면 최대 체력의 §e6%§f를 회복합니다. (쿨타임: §e3초§f)",
      "§f체력이 존재하는 엔티티를 처치하면 최대 체력의 §e8%§f를 회복합니다. (쿨타임: §e3초§f)",
      "§f체력이 존재하는 엔티티를 처치하면 최대 체력의 §e10%§f를 회복합니다. (쿨타임: §e3초§f)",
    ],
  },

  "pa:artifact08": {
    name: "§e이끌림의 포션",
    icon: "textures/items/pamobile/pa_artifact08",
    category: "exploration",
    stars: 5,
    descriptions: [
      "§f아이템 획득 반경이 §e+1칸§f 증가하여 주변 아이템을 끌어당깁니다. (버린 아이템 30초 예외)",
      "§f아이템 획득 반경이 §e+2칸§f 증가하여 주변 아이템을 끌어당깁니다. (버린 아이템 30초 예외)",
      "§f아이템 획득 반경이 §e+3칸§f 증가하여 주변 아이템을 끌어당깁니다. (버린 아이템 30초 예외)",
      "§f아이템 획득 반경이 §e+4칸§f 증가하여 주변 아이템을 끌어당깁니다. (버린 아이템 30초 예외)",
      "§f아이템 획득 반경이 §e+5칸§f 증가하여 주변 아이템을 끌어당깁니다. (버린 아이템 30초 예외)",
    ],
  },

  "pa:artifact09": {
    name: "§e풍요의 뿔피리",
    icon: "textures/items/pamobile/pa_artifact09",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f허기가 §e100%§f일 때 체력 회복 속도가 §a2배§f로 빨라지지만, 허기짐도 §c2배§f 가속됩니다.",
      "§f허기가 §e100%§f일 때 체력 회복 속도가 §a2.25배§f로 빨라지지만, 허기짐도 §c2배§f 가속됩니다.",
      "§f허기가 §e100%§f일 때 체력 회복 속도가 §a2.5배§f로 빨라지지만, 허기짐도 §c2배§f 가속됩니다.",
      "§f허기가 §e100%§f일 때 체력 회복 속도가 §a2.75배§f로 빨라지지만, 허기짐도 §c2배§f 가속됩니다.",
      "§f허기가 §e100%§f일 때 체력 회복 속도가 §a3배§f로 빨라지지만, 허기짐도 §c2배§f 가속됩니다.",
    ],
  },

  "pa:artifact10": {
    name: "§e얼어붙은 심장",
    icon: "textures/items/pamobile/pa_artifact10",
    category: "survival",
    stars: 5,
    descriptions: [
      "§f동사 데미지를 입을 때 §e20%§f 확률로 무효화합니다.",
      "§f동사 데미지를 입을 때 §e40%§f 확률로 무효화합니다.",
      "§f동사 데미지를 입을 때 §e60%§f 확률로 무효화합니다.",
      "§f동사 데미지를 입을 때 §e80%§f 확률로 무효화합니다.",
      "§f동사 데미지를 입을 때 §e100%§f 확률로 무효화합니다.",
    ],
  },

  "pa:artifact21": {
    name: "§d불멸의 시간",
    icon: "textures/items/pamobile/pa_artifact21",
    category: "transcendent",
    stars: null,
    descriptions: [
      "§f죽음에 이르는 치명적 피해를 입을 시 §d<회생>§f 효과를 부여합니다. (쿨타임: §e30초§f)\n§d<회생>§f: 즉시 체력을 §a100%§f 회복하며, §e5초§f간 §b신속 I§f / §a재생 II§f / §6화염 저항 II§f / §7저항 II§f 효과를 획득합니다.",
    ],
  },

  "pa:artifact22": {
    name: "§d심해의 관",
    icon: "textures/items/pamobile/pa_artifact22",
    category: "transcendent",
    stars: null,
    descriptions: [
      "§f물 속에 있을 시 영구적 §b수중 호흡§f을 부여하고, 수중 이동 속도가 §e50%§f 증가합니다.\n주변 §e8칸§f 내 적이 감지될 시 치명타 피해가 §c30%§f 증가합니다.",
    ],
  },

  "pa:artifact23": {
    name: "§d바람의 펜던트",
    icon: "textures/items/pamobile/pa_artifact23",
    category: "transcendent",
    stars: null,
    descriptions: [
      "§f낙하 데미지의 §e90%를 면제§f하며 §b더블 점프가 활성화§f됩니다. (쿨타임 §e10초§f)\n더블 점프 후 지면에 착지 시 §b이동 속도 20%§f 버프를 획득합니다. (쿨타임 §e10초§f)\n더블 점프 시 겉날개를 소지 중이면 자동으로 착용되며, 착지 시 원래 갑옷으로 복구됩니다.\n이미 겉날개를 착용중인 경우 발동되지 않습니다.",
    ],
  },

  "pa:artifact24": {
    name: "§d대지 신의 풍요",
    icon: "textures/items/pamobile/pa_artifact24",
    category: "transcendent",
    stars: null,
    descriptions: [
      "§f배고픔 게이지가 닳는 속도가 §e80%§f 저하되고, 모든 §2허기·독§f 효과에 면역이 됩니다.\n음식 섭취로 얻는 허기 중 최대치(20) 초과량을 즉시 §a체력§f으로 반환합니다.",
    ],
  },

  "pa:artifact25": {
    name: "§d잿빛 용의 인장",
    icon: "textures/items/pamobile/pa_artifact25",
    category: "transcendent",
    stars: null,
    descriptions: [
      "§f공격 시 가한 데미지의 §e20%§f(치명타 반영)를 주위 §e3칸§f 내 모든 엔티티에게 전파하고, 본인에게 §c<열화>§f 효과를 1스택 부여합니다.\n§c<열화>§f: 3스택이 쌓인 후 엔티티에게 공격을 가할 시 해당 엔티티 위치에 §e5×5 범위 공격§f을 시전합니다. (가한 데미지의 §c150%§f, 치명타 반영)",
    ],
  },
};

const EMPTY_SLOT_ICON = "textures/items/pamobile/pa_blank";
export const ARTIFACT_SLOT_COUNT = 3;
const DP_PREFIX = "artifact:slot"; // player dynamic property key: artifact:slot1 ~ slot3
const ITEM_ENCHANT_DP = "artifact:enchantLevel"; // itemStack dynamic property key

/* ------------------------------------------------------------
 *  아이템(각인 단계) 데이터 입출력
 *  각인 단계는 플레이어가 아니라 "아이템 자체"에 저장됩니다.
 *  → 같은 종류라도 아이템마다 각인 단계가 독립적이며,
 *    거래/이동해도 그대로 유지됩니다.
 * ------------------------------------------------------------ */
export function getItemEnchantLevel(itemStack) {
  return itemStack.getDynamicProperty(ITEM_ENCHANT_DP) ?? 0;
}

export function getExpectedArtifactNameTag(itemStack) {
  const artifact = itemStack ? ARTIFACTS[itemStack.typeId] : null;
  if (!artifact) return undefined;
  if (artifact.stars === null) return `§r§d[초월] ${artifact.name}`;
  const level = Math.max(0, Number(getItemEnchantLevel(itemStack)) || 0);
  return `§r§e[+${level + 1}] ${artifact.name}`;
}

export function getExpectedArtifactLore(itemStack) {
  const artifact = itemStack ? ARTIFACTS[itemStack.typeId] : null;
  if (!artifact) return [];
  const level = getItemEnchantLevel(itemStack);
  return [buildStarText(level, artifact.stars)];
}

export function applyArtifactItemDisplay(itemStack) {
  const artifact = itemStack ? ARTIFACTS[itemStack.typeId] : null;
  if (!artifact) return itemStack;
  itemStack.nameTag = getExpectedArtifactNameTag(itemStack);
  itemStack.setLore(getExpectedArtifactLore(itemStack));
  return itemStack;
}

export function setItemEnchantLevel(itemStack, level) {
  itemStack.setDynamicProperty(ITEM_ENCHANT_DP, level);
  applyArtifactItemDisplay(itemStack);
}

/* ------------------------------------------------------------
 *  슬롯 데이터 입출력 (인벤토리 슬롯 대신 플레이어 Dynamic Property로 저장)
 *  슬롯에는 "artifactId::level" 형식의 문자열을 저장해서
 *  장착 종류와 그 시점의 각인 단계를 함께 기록합니다.
 * ------------------------------------------------------------ */
const equippedSlotCache = new Map(); // player.id -> Array<slot | null | undefined>

function getEquippedSlotData(player, slotIndex) {
  let slots = equippedSlotCache.get(player.id);
  if (!slots) {
    slots = new Array(ARTIFACT_SLOT_COUNT + 1);
    equippedSlotCache.set(player.id, slots);
  }
  if (slots[slotIndex] !== undefined) return slots[slotIndex];
  const raw = player.getDynamicProperty(`${DP_PREFIX}${slotIndex}`);
  if (!raw) {
    slots[slotIndex] = null;
    return null;
  }
  const [artifactId, levelStr] = String(raw).split("::");
  const parsed = { artifactId, level: Number(levelStr) };
  slots[slotIndex] = parsed;
  return parsed;
}

function setEquippedSlotData(player, slotIndex, artifactId, level) {
  player.setDynamicProperty(`${DP_PREFIX}${slotIndex}`, `${artifactId}::${level}`);
  let slots = equippedSlotCache.get(player.id);
  if (!slots) {
    slots = new Array(ARTIFACT_SLOT_COUNT + 1);
    equippedSlotCache.set(player.id, slots);
  }
  slots[slotIndex] = { artifactId, level: Number(level) };
}

function clearEquippedSlot(player, slotIndex) {
  player.setDynamicProperty(`${DP_PREFIX}${slotIndex}`, undefined);
  const slots = equippedSlotCache.get(player.id);
  if (slots) slots[slotIndex] = null;
}



function getInventoryContainer(player) {
  return player.getComponent("minecraft:inventory")?.container ?? null;
}

/** 장착 성공 시 실제로 들고 있던 아이템을 검증 후 인벤토리에서 1개 제거(clear) */
function consumeHeldItem(player, sourceSlotIndex, expectedArtifactId, expectedLevel) {
  const inventory = getInventoryContainer(player);
  if (!inventory || sourceSlotIndex === undefined) return false;

  const stack = inventory.getItem(sourceSlotIndex);
  if (!stack || stack.typeId !== expectedArtifactId) return false;
  if (expectedLevel !== undefined && getItemEnchantLevel(stack) !== expectedLevel) return false;

  if (stack.amount > 1) {
    stack.amount -= 1;
    inventory.setItem(sourceSlotIndex, stack);
  } else {
    inventory.setItem(sourceSlotIndex, undefined);
  }
  return true;
}

/** 장착 해제 시 각인 단계가 반영된 아이템을 인벤토리로 반환 */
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
  // UI 대기 중 인벤토리에서 아티팩트가 이동/삭제/교체되었는지 재검증 후 소비
  if (!consumeHeldItem(player, sourceSlotIndex, artifactId, level)) {
    player.sendMessage("§c인벤토리에서 해당 아티팩트를 찾을 수 없습니다. 다시 시도해 주세요.");
    return false;
  }

  setEquippedSlotData(player, slot, artifactId, level);
  player.sendMessage(`§a${artifact.name}§a 아티팩트가 ${slot}번 슬롯에 장착되었습니다.`);
  ARTIFACT_ABILITIES[artifactId]?.onEquip?.(player, level);
  return true;
}





/** 슬롯에서 아티팩트 해제 → 각인 단계가 반영된 아이템을 인벤토리로 반환 */
export function unequipArtifact(player, slotIndex) {
  const slot = getEquippedSlotData(player, slotIndex);
  if (!slot) return false;
  const artifact = ARTIFACTS[slot.artifactId];
  clearEquippedSlot(player, slotIndex);
  returnArtifactItem(player, slot.artifactId, slot.level);
  ARTIFACT_ABILITIES[slot.artifactId]?.onUnequip?.(player, slot.level);
  player.sendMessage(`§7${artifact?.name ?? "아티팩트"}§7 장착이 해제되었습니다.`);
  return true;
}

/** 장착 중인 모든 아티팩트를 한 번에 해제하고 인벤토리로 반환 */
export function unequipAllArtifacts(player) {
  let count = 0;
  for (let slotIndex = 1; slotIndex <= ARTIFACT_SLOT_COUNT; slotIndex++) {
    const slot = getEquippedSlotData(player, slotIndex);
    if (!slot) continue;
    clearEquippedSlot(player, slotIndex);
    returnArtifactItem(player, slot.artifactId, slot.level);
    ARTIFACT_ABILITIES[slot.artifactId]?.onUnequip?.(player, slot.level);
    count++;
  }
  if (count === 0) {
    player.sendMessage("§7장착 중인 아티팩트가 없습니다.");
  } else {
    player.sendMessage(`§7장착 중인 아티팩트 ${count}개를 모두 해제했습니다.`);
  }
  return count;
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
 *  이름 / 스타 / 현재 능력 / 다음 각인 시 능력 + 각인하기 / 장착하기 버튼
 * ------------------------------------------------------------ */
const STAR_FILLED_GLYPH = "\uE300";
const STAR_EMPTY_GLYPH = "\uE301";
const TRANSCENDENT_STAR_GLYPH = "\uE400";

function buildStarText(level, maxStars) {
  if (maxStars === null) return `§f${TRANSCENDENT_STAR_GLYPH}`; // 초월 등급은 각인 단계(별) 없음
  // level은 0-based (0 = 기본 1성, maxStars - 1 = 최대 각인 maxStars성)
  const filledCount = Math.max(1, Math.min((Number(level) || 0) + 1, maxStars));
  const filled = STAR_FILLED_GLYPH.repeat(filledCount);
  const empty = STAR_EMPTY_GLYPH.repeat(maxStars - filledCount);
  return `§f${filled}${empty}`;
}

function buildArtifactDetailForm(artifact, level, actionLabel) {
  const maxLevel = artifact.stars !== null ? artifact.stars - 1 : null;
  const isMax = maxLevel !== null && level >= maxLevel;
  const currentAbility = artifact.descriptions[level] ?? artifact.descriptions[artifact.descriptions.length - 1] ?? "§7-";

  let nextAbilityText;
  if (artifact.category === "transcendent") {
    nextAbilityText = "§7-";
  } else if (isMax) {
    nextAbilityText = "§7최대 각인입니다.";
  } else {
    nextAbilityText = artifact.descriptions[level + 1] ?? artifact.descriptions[artifact.descriptions.length - 1] ?? "§7-";
  }

  const enhanceBtnLabel =
    artifact.category === "transcendent"
      ? "각인 불가"
      : isMax
        ? "최대 각인"
        : "각인";

  return new ActionFormData()
    .title("pa_artifact_detail")
    .button(String(artifact.name), artifact.icon) // 0: 아티팩트 이름 + 아이콘
    .button(buildStarText(level, artifact.stars)) // 1: 별 / 초월 글리프
    .button(String(currentAbility)) // 2: 현재 각인 능력
    .button(String(nextAbilityText)) // 3: 다음 각인 능력
    .button(enhanceBtnLabel) // 4: 각인 버튼 ('각인' | '최대 각인' | '각인 불가')
    .button(actionLabel); // 5: 장착하기 / 해제하기 버튼
}

export function showArtifactInfoForm(player, itemStack, sourceSlotIndex) {
  const artifactId = itemStack.typeId;
  const artifact = ARTIFACTS[artifactId];
  if (!artifact) return;

  const level = getItemEnchantLevel(itemStack);
  const form = buildArtifactDetailForm(artifact, level, "장착하기");

  form.show(player).then(async (response) => {
    if (response.canceled || response.selection === undefined) return;

    if (response.selection === 4) {
      await openHeldArtifactEngrave(player, itemStack, sourceSlotIndex);
      const inv = getInventoryContainer(player);
      const latestStack =
        inv && sourceSlotIndex !== undefined ? inv.getItem(sourceSlotIndex) : null;
      if (latestStack?.typeId === artifactId) {
        showArtifactInfoForm(player, latestStack, sourceSlotIndex);
      }
    } else if (response.selection === 5) {
      equipArtifact(player, itemStack, sourceSlotIndex);
    }
  });
}

/* ------------------------------------------------------------
 *  아티팩트 각인 시스템 (마법진 UI + 재료/제물 선택 + 확률 테이블)
 * ------------------------------------------------------------ */
const ENGRAVE_MATERIAL_ID = "pa:prismatic_crystal";
const ENGRAVE_MATERIAL_NAME = "오색빛 결정";
const ENGRAVE_MATERIAL_ICON = "textures/items/pa_prismatic_crystal";
const ENGRAVE_BASE_CHANCES = [80, 60, 30, 10]; // +1→+2: 80%, +2→+3: 60%, +3→+4: 30%, +4→+5: 10%
const ENGRAVE_MAX_CATALYSTS = 3;

const ENGRAVE_CATALYSTS = [
  { id: "minecraft:iron_ingot", name: "철 주괴", bonus: 2, icon: "textures/items/iron_ingot" },
  { id: "minecraft:gold_ingot", name: "금 주괴", bonus: 3, icon: "textures/items/gold_ingot" },
  { id: "minecraft:diamond", name: "다이아몬드", bonus: 4, icon: "textures/items/diamond" },
  { id: "pa:sapphire", name: "사파이어", bonus: 5, icon: "textures/items/pa_sapphire" },
  { id: "pa:ruby", name: "루비", bonus: 6, icon: "textures/items/pa_ruby" },
  { id: "pa:opal", name: "오팔", bonus: 8, icon: "textures/items/pa_opal" },
];
const ENGRAVE_CATALYST_MAP = Object.fromEntries(ENGRAVE_CATALYSTS.map((c) => [c.id, c]));

function countInventoryItem(player, typeId) {
  const inv = getInventoryContainer(player);
  if (!inv) return 0;
  let total = 0;
  for (let i = 0; i < inv.size; i++) {
    const stack = inv.getItem(i);
    if (stack?.typeId === typeId) total += stack.amount;
  }
  return total;
}

function consumeInventoryItem(player, typeId, amount) {
  const inv = getInventoryContainer(player);
  if (!inv || amount <= 0) return true;
  if (countInventoryItem(player, typeId) < amount) return false;
  let remaining = amount;
  for (let i = 0; i < inv.size && remaining > 0; i++) {
    const stack = inv.getItem(i);
    if (stack?.typeId !== typeId) continue;
    if (stack.amount > remaining) {
      stack.amount -= remaining;
      inv.setItem(i, stack);
      remaining = 0;
    } else {
      remaining -= stack.amount;
      inv.setItem(i, undefined);
    }
  }
  return remaining === 0;
}

async function openMaterialPicker(player, materialSelected) {
  const owned = countInventoryItem(player, ENGRAVE_MATERIAL_ID);
  const remain = Math.max(0, owned - (materialSelected ? 1 : 0));
  const canInsert = !materialSelected && remain > 0;

  const form = new ActionFormData()
    .title("pa_artifact_picker")
    .button("재료 선택") // 0: 헤더
    .button(
      materialSelected
        ? `§a등록됨: §f${ENGRAVE_MATERIAL_NAME} (1/1)  §7| 보유 ${owned}개`
        : `§7필요 재료: §f${ENGRAVE_MATERIAL_NAME} 1개  §7| 보유 ${owned}개`
    ); // 1: 상태 안내

  // 2~7: 그리드 카드 6칸 (0번 칸에 오색빛 결정 항상 표시, 보유량 0도 표시)
  const cardLabel = canInsert ? ENGRAVE_MATERIAL_NAME : `§7${ENGRAVE_MATERIAL_NAME}`;
  form.button(cardLabel, ENGRAVE_MATERIAL_ICON);
  for (let i = 1; i < 6; i++) form.button("");

  // 8: 빈 안내 문구 (항상 표시하므로 비움)
  form.button("");
  // 9: 하단 좌측 버튼 (빼기)
  form.button(materialSelected ? `${ENGRAVE_MATERIAL_NAME} 빼기` : "");
  // 10: 하단 우측 버튼 (미사용)
  form.button("");
  // 11~16: 각 칸 우하단 보유 수량 배지 (0도 표시)
  form.button(remain > 0 ? String(remain) : "§c0");
  for (let i = 1; i < 6; i++) form.button("");

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return materialSelected;
  if (res.selection === 2) {
    if (materialSelected) {
      player.sendMessage("§7이미 재료가 등록되어 있습니다.");
      return materialSelected;
    }
    if (remain <= 0) {
      player.sendMessage("§c보유 재료가 없습니다.");
      return materialSelected;
    }
    return true;
  }
  if (res.selection === 9 && materialSelected) return false;
  return materialSelected;
}

async function openCatalystPicker(player, selectedCatalysts) {
  const selectedCounts = {};
  for (const id of selectedCatalysts) {
    selectedCounts[id] = (selectedCounts[id] || 0) + 1;
  }

  const options = ENGRAVE_CATALYSTS.map((c) => {
    const remain = Math.max(0, countInventoryItem(player, c.id) - (selectedCounts[c.id] || 0));
    return { ...c, remain };
  });

  const bonusNow = selectedCatalysts.reduce((sum, id) => sum + (ENGRAVE_CATALYST_MAP[id]?.bonus ?? 0), 0);
  const statusText =
    selectedCatalysts.length > 0
      ? `§f등록 제물 (${selectedCatalysts.length}/${ENGRAVE_MAX_CATALYSTS})  §a+${bonusNow}%`
      : `§7광물·보석 제물을 최대 ${ENGRAVE_MAX_CATALYSTS}개까지 넣을 수 있습니다.`;

  const form = new ActionFormData()
    .title("pa_artifact_picker")
    .button("제물 선택") // 0: 헤더
    .button(statusText); // 1: 상태 안내

  // 2~7: 6종 제물 항상 표시 (보유량 0도 표시)
  for (let i = 0; i < 6; i++) {
    const opt = options[i];
    if (opt) {
      const label =
        opt.remain > 0
          ? `${opt.name}\n§a+${opt.bonus}%`
          : `§7${opt.name}\n§8+${opt.bonus}%`;
      form.button(label, opt.icon);
    } else {
      form.button("");
    }
  }

  // 8: 빈 안내 문구 (항상 6종 표시하므로 비움)
  form.button("");

  // 9~10: 하단 버튼 (마지막 빼기 / 모두 비우기)
  form.button(selectedCatalysts.length > 0 ? "마지막 제물 빼기" : "");
  form.button(selectedCatalysts.length > 0 ? "모두 비우기" : "");

  // 11~16: 각 칸 우하단 보유 수량 배지 (0도 표시)
  for (let i = 0; i < 6; i++) {
    const opt = options[i];
    if (opt) {
      form.button(opt.remain > 0 ? String(opt.remain) : "§c0");
    } else {
      form.button("");
    }
  }

  const res = await form.show(player);
  if (res.canceled || res.selection === undefined) return selectedCatalysts;

  if (res.selection >= 2 && res.selection <= 7) {
    const opt = options[res.selection - 2];
    if (!opt) return selectedCatalysts;
    if (selectedCatalysts.length >= ENGRAVE_MAX_CATALYSTS) {
      player.sendMessage(`§c제물은 최대 ${ENGRAVE_MAX_CATALYSTS}개까지 넣을 수 있습니다.`);
      return selectedCatalysts;
    }
    if (opt.remain <= 0) {
      player.sendMessage("§c보유 재료가 없습니다.");
      return selectedCatalysts;
    }
    return [...selectedCatalysts, opt.id];
  } else if (res.selection === 9 && selectedCatalysts.length > 0) {
    return selectedCatalysts.slice(0, -1);
  } else if (res.selection === 10 && selectedCatalysts.length > 0) {
    return [];
  }
  return selectedCatalysts;
}

async function openArtifactEngraveFlow(player, artifact, level, applySuccessLevel, validateTarget) {
  if (artifact.category === "transcendent") {
    player.sendMessage("§c초월 등급 아티팩트는 각인할 수 없습니다.");
    return false;
  }
  if (level >= artifact.stars - 1) {
    player.sendMessage("§c이미 최대 각인입니다.");
    return false;
  }

  let materialSelected = false;
  let selectedCatalysts = [];

  while (true) {
    const baseChance = ENGRAVE_BASE_CHANCES[level] ?? ENGRAVE_BASE_CHANCES[ENGRAVE_BASE_CHANCES.length - 1];
    const bonusChance = selectedCatalysts.reduce((sum, id) => sum + (ENGRAVE_CATALYST_MAP[id]?.bonus ?? 0), 0);
    const totalChance = Math.min(100, baseChance + bonusChance);

    const chanceText =
      bonusChance > 0
        ? `§e${baseChance}% §a( +${bonusChance}% )`
        : `§e${baseChance}% §7( +0% )`;

    const matText = materialSelected ? "1" : "";
    const matIcon = materialSelected ? ENGRAVE_MATERIAL_ICON : undefined;
    const catText = selectedCatalysts.length > 0 ? `${selectedCatalysts.length}/${ENGRAVE_MAX_CATALYSTS}` : "";
    const catIcon = selectedCatalysts.length > 0 ? ENGRAVE_CATALYST_MAP[selectedCatalysts[0]]?.icon : undefined;
    const catIcon2 = selectedCatalysts.length > 1 ? ENGRAVE_CATALYST_MAP[selectedCatalysts[1]]?.icon : undefined;
    const catIcon3 = selectedCatalysts.length > 2 ? ENGRAVE_CATALYST_MAP[selectedCatalysts[2]]?.icon : undefined;

    const form = new ActionFormData()
      .title("pa_artifact_engrave")
      .button(`${artifact.name}  §7(+${level + 1} → +${level + 2})`, artifact.icon) // 0: 중앙 아티팩트
      .button(chanceText) // 1: 기본강화률 ( +추가강화률 )
      .button(matText, matIcon) // 2: 왼쪽 재료 슬롯
      .button(catText, catIcon) // 3: 오른쪽 제물 슬롯 (첫 번째 제물 아이콘)
      .button(materialSelected ? "각인하기" : "재료를 넣어주세요") // 4: 하단 각인하기 버튼
      .button("", catIcon2) // 5: 두 번째 제물 보조 슬롯
      .button("", catIcon3); // 6: 세 번째 제물 보조 슬롯

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return false;

    if (res.selection === 2) {
      materialSelected = await openMaterialPicker(player, materialSelected);
      continue;
    }

    if (res.selection === 3 || res.selection === 5 || res.selection === 6) {
      selectedCatalysts = await openCatalystPicker(player, selectedCatalysts);
      continue;
    }

    if (res.selection === 4) {
      if (!materialSelected) continue;

      const needMap = {};
      for (const id of selectedCatalysts) needMap[id] = (needMap[id] || 0) + 1;

      const hasAllMaterials = () => {
        if (countInventoryItem(player, ENGRAVE_MATERIAL_ID) < 1) return false;
        for (const [id, need] of Object.entries(needMap)) {
          if (countInventoryItem(player, id) < need) return false;
        }
        return true;
      };

      if (!hasAllMaterials()) {
        player.sendMessage("§c보유 재료가 부족합니다. 다시 선택해 주세요.");
        materialSelected = countInventoryItem(player, ENGRAVE_MATERIAL_ID) >= 1;
        selectedCatalysts = [];
        continue;
      }

      // 실패 시 같은 재료로 '다시 시도' 가능하도록 반복 루프
      while (true) {
        if (validateTarget && !validateTarget()) {
          player.sendMessage("§c대상 아티팩트가 이동되거나 변경되어 각인이 취소되었습니다.");
          return false;
        }
        if (!hasAllMaterials()) {
          player.sendMessage("§c보유 재료가 부족하여 다시 시도할 수 없습니다.");
          return false;
        }

        // 재료 + 제물 소모
        consumeInventoryItem(player, ENGRAVE_MATERIAL_ID, 1);
        for (const [id, need] of Object.entries(needMap)) {
          consumeInventoryItem(player, id, need);
        }

        // 확률 판정
        const success = Math.random() * 100 < totalChance;
        const newLevel = success ? level + 1 : level;
        if (success) {
          applySuccessLevel(newLevel);
        }

        // 사운드 연출: 시작 시 마력 집결 → 0.75초(15틱) 번쩍 시점에 성공/실패 사운드
        try { player.playSound("beacon.power", { pitch: 1.2, volume: 0.7 }); } catch {}
        system.runTimeout(() => {
          try {
            if (success) {
              player.playSound("random.levelup", { pitch: 1.15, volume: 1.0 });
              player.playSound("firework.twinkle", { pitch: 1.2, volume: 0.8 });
            } else {
              player.playSound("random.break", { pitch: 0.8, volume: 1.0 });
              player.playSound("note.bass", { pitch: 0.6, volume: 0.9 });
            }
          } catch {}
        }, 15);

        // 수렴 + 번쩍 + 성공/실패 결과 연출 화면 표시
        const fxTitle = success ? "pa_artifact_engrave_success" : "pa_artifact_engrave_fail";
        const fxDetail = success
          ? `${buildStarText(newLevel, artifact.stars)}\n${artifact.name}  §e+${level + 1} → +${newLevel + 1}`
          : `${buildStarText(level, artifact.stars)}\n${artifact.name}  §7(성공 확률 ${totalChance}%)`;

        const fxForm = new ActionFormData()
          .title(fxTitle)
          .button(artifact.name, artifact.icon) // 0: 중앙 아티팩트
          .button(fxDetail) // 1: 결과 별 & 수치
          .button("", ENGRAVE_MATERIAL_ICON) // 2: 왼쪽 재료 아이콘 (중앙으로 수렴)
          .button("", catIcon) // 3: 오른쪽 제물 아이콘 (중앙으로 수렴)
          .button("확인"); // 4: 확인 버튼 (우측)
        if (!success) {
          fxForm.button("다시 시도"); // 5: 실패 시 좌측 재시도 버튼
        }

        const fxRes = await fxForm.show(player);

        if (success) {
          player.sendMessage(`§a각인에 성공했습니다! (+${level + 1} → +${newLevel + 1}, 확률 ${totalChance}%)`);
          return true;
        }

        player.sendMessage(`§c각인에 실패했습니다... (성공 확률 ${totalChance}%)`);
        if (!fxRes.canceled && fxRes.selection === 5) {
          // 같은 재료로 다시 한번 더 시도 (다음 루프에서 재료 검사 실패 시 취소)
          continue;
        }
        return false;
      }
    }
  }
}

async function openHeldArtifactEngrave(player, itemStack, sourceSlotIndex) {
  const artifactId = itemStack.typeId;
  const artifact = ARTIFACTS[artifactId];
  if (!artifact) return;
  const level = getItemEnchantLevel(itemStack);

  const validateTarget = () => {
    const inv = getInventoryContainer(player);
    if (!inv || sourceSlotIndex === undefined) return false;
    const currentStack = inv.getItem(sourceSlotIndex);
    return Boolean(currentStack && currentStack.typeId === artifactId && getItemEnchantLevel(currentStack) === level);
  };

  await openArtifactEngraveFlow(
    player,
    artifact,
    level,
    (newLevel) => {
      const inv = getInventoryContainer(player);
      if (inv && sourceSlotIndex !== undefined) {
        const currentStack = inv.getItem(sourceSlotIndex);
        if (currentStack?.typeId === artifactId) {
          setItemEnchantLevel(currentStack, newLevel);
          inv.setItem(sourceSlotIndex, currentStack);
        }
      }
    },
    validateTarget
  );
}





/* ------------------------------------------------------------
 *  아직 미구현 / 추후 연동 예정 함수들
 * ------------------------------------------------------------ */
const playTimePending = new Map(); // player.id -> accumulated ticks not yet flushed

function flushPlayTime(player) {
  const pending = playTimePending.get(player.id);
  if (!pending) return;
  playTimePending.delete(player.id);
  try {
    const current = player.getDynamicProperty("playTime") ?? 0;
    player.setDynamicProperty("playTime", current + pending);
  } catch {}
}

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const next = (playTimePending.get(player.id) ?? 0) + 20;
    if (next >= 1200) {
      playTimePending.set(player.id, next);
      flushPlayTime(player);
    } else {
      playTimePending.set(player.id, next);
    }
  }
}, 20);



/* ------------------------------------------------------------
 *  아티팩트 능력 디스패처 — 장착된 슬롯을 순회하며 해당 이벤트를 호출
 * ------------------------------------------------------------ */
world.beforeEvents.entityHurt.subscribe((event) => {
  const player = event.hurtEntity;
  if (player?.typeId !== "minecraft:player") return;

  const isFall = event.damageSource?.cause === "fall";
  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    if (!ability) continue;
    if (isFall) {
      ability.onFallDamage?.(player, event, slot.level);
    }
    ability.onBeforeHurt?.(player, event, slot.level);
  }
});

world.afterEvents.itemCompleteUse.subscribe((event) => {
  const player = event.source;
  if (player?.typeId !== "minecraft:player") return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onItemCompleteUse?.(player, event, slot.level);
  }
});

world.afterEvents.entityHurt.subscribe((event) => {
  const player = event.hurtEntity;
  if (player?.typeId !== "minecraft:player") return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onHurt?.(player, event, slot.level);
  }
});

world.afterEvents.entityDie.subscribe((event) => {
  const deadEntity = event.deadEntity;
  if (deadEntity?.typeId === "minecraft:player") {
    for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
      const slot = getEquippedSlotData(deadEntity, i);
      const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
      ability?.onDie?.(deadEntity, event, slot.level);
    }
  }

  const killer = event.damageSource?.damagingEntity;
  if (killer?.typeId === "minecraft:player") {
    for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
      const slot = getEquippedSlotData(killer, i);
      const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
      ability?.onKill?.(killer, event, slot.level);
    }
  }
});

world.afterEvents.playerSpawn.subscribe((event) => {
  const player = event.player;
  if (!player) return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    if (event.initialSpawn) {
      ability?.onJoin?.(player, event, slot.level);
    } else {
      ability?.onRespawn?.(player, event, slot.level);
    }
  }
});

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    let hasCornucopia = false;
    let hasEarthAbundance = false;
    for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
      const slot = getEquippedSlotData(player, i);
      if (!slot) continue;
      if (slot.artifactId === "pa:artifact09") hasCornucopia = true;
      if (slot.artifactId === "pa:artifact24") hasEarthAbundance = true;
      const ability = ARTIFACT_ABILITIES[slot.artifactId];
      ability?.onTick?.(player, slot.level);
    }
    tickPlayerExhaustion(player, hasCornucopia, hasEarthAbundance);
  }
}, 1);

world.afterEvents.effectAdd.subscribe((event) => {
  const player = event.entity;
  if (player?.typeId !== "minecraft:player") return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onEffectAdd?.(player, event, slot.level);
  }
});

world.beforeEvents.playerLeave.subscribe((event) => {
  const player = event.player;
  if (!player) return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onLeave?.(player, slot.level);
  }
  flushPlayTime(player);
  equippedSlotCache.delete(player.id);
  cleanupPlayerArtifactState(player);
});

world.afterEvents.playerBreakBlock.subscribe((event) => {
  const player = event.player;
  if (!player) return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(player, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onMine?.(player, event, slot.level);
  }
});

/** combatSystem.js에서 치명타가 반영된 최종 근접 데미지 확정 후 호출 */
export function dispatchArtifactAttack(attacker, target, finalDamage) {
  if (!attacker || attacker.typeId !== "minecraft:player") return;
  if (!Number.isFinite(finalDamage) || finalDamage <= 0) return;

  for (let i = 1; i <= ARTIFACT_SLOT_COUNT; i++) {
    const slot = getEquippedSlotData(attacker, i);
    const ability = slot && ARTIFACT_ABILITIES[slot.artifactId];
    ability?.onAttack?.(attacker, target, finalDamage, slot.level);
  }
}




/** 아티팩트로 얻는 최대 체력 보너스(흡수 하트 제외). 추후 최대 체력 증가 아티팩트 추가 시 여기서 합산. */
export function getArtifactMaxHealthBonus(_player) {
  return 0;
}

/** 프로필 '추가 옵션' 영역에 표시할 아티팩트·티어 부가 능력치(최대 체력[흡수 제외], 치명타 확률, 치명타 피해) 텍스트 */
export function getArtifactBonusStatsText(player) {
  const maxHealthBonus = getArtifactMaxHealthBonus(player) + getTierMaxHealthBonus(player);
  const crBonus = getArtifactCR(player) + getTierCR(player);
  const cdmBonus = getArtifactCDM(player) + getTierCDM(player);

  return [
    `§h최대 체력 +${maxHealthBonus}`,
    `§h치명타 확률 +${crBonus}%`,
    `§h치명타 피해 +${cdmBonus}%`,
  ].join("  §h|  ");
}

/** Clover 프로필에 표시할 아티펙트 슬롯 버튼의 라벨/아이콘 데이터 */
export function getArtifactProfileButton(player, slotIndex) {
  const slot = getEquippedSlotData(player, slotIndex);
  const artifact = slot ? ARTIFACTS[slot.artifactId] : null;
  const plainName = artifact ? artifact.name.replace(/§./g, "") : "";
  return {
    label: artifact
      ? `§0${plainName}\n${buildStarText(slot.level, artifact.stars)}`
      : `§8슬롯 ${slotIndex}\n비어 있음`,
    icon: artifact ? artifact.icon : EMPTY_SLOT_ICON,
  };
}

/** Clover 프로필의 아티펙트 버튼 액션만 처리하고, 완료 후 프로필 복귀는 호출자에게 맡깁니다. */
export async function handleArtifactProfileButton(player, slotIndex, onReturn) {
  const initialSlot = getEquippedSlotData(player, slotIndex);
  if (!initialSlot) {
    player.sendMessage(`§7해당 슬롯은 비어 있습니다.\n(아티펙트를 손에 든 상태로 우클릭하면 정보 창이 열립니다.)`);
    onReturn?.();
    return;
  }

  while (true) {
    const slot = getEquippedSlotData(player, slotIndex);
    const artifact = slot ? ARTIFACTS[slot.artifactId] : null;
    if (!slot || !artifact) break;

    const form = buildArtifactDetailForm(artifact, slot.level, "해제하기");
    const response = await form.show(player);
    if (response.canceled) break;

    if (response.selection === 4) {
      await openArtifactEngraveFlow(
        player,
        artifact,
        slot.level,
        (newLevel) => {
          setEquippedSlotData(player, slotIndex, slot.artifactId, newLevel);
        },
        () => {
          const latest = getEquippedSlotData(player, slotIndex);
          return Boolean(latest && latest.artifactId === slot.artifactId && latest.level === slot.level);
        }
      );
      continue;
    }

    if (response.selection === 5) {
      unequipArtifact(player, slotIndex);
      break;
    }
  }
  onReturn?.();
}
