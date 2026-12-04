/**
 * ============================================================
 * 유저상점(User Shop)
 * ------------------------------------------------------------
 * 기능
 *  ├ 다른 상점 구경하기
 *  ├ 내 상점 관리
 *  │   ├ 판매 수량 수정
 *  │   ├ 가격 수정
 *  │   └ 물품 회수
 *  └ 물품 등록
 *
 * 추가 기능
 *  ├ 포션 효과 표시
 *  ├ 마법 부여 표시
 *  ├ 포션 정보 보존
 *  ├ 마법 부여 정보 보존
 *  ├ Dynamic Property 보존
 *  ├ Lore 보존
 *  ├ 닉네임 표시
 *  └ 금액 콤마 표시
 * ============================================================
 */

import {
  world,
  system,
  ItemStack,
  ItemComponentTypes,
  EnchantmentType,
  Potions,
  CustomCommandStatus,
  CommandPermissionLevel,
  CustomCommandParamType
} from "@minecraft/server";

import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

import { ChestFormData, FurnaceFormData } from "../system/extensions/forms.js";
import { custom_content, custom_content_keys, number_of_custom_items } from "../system/extensions/constants.js";
import { typeIdToDataId, typeIdToID, customBlockTypeIdToID } from "../system/extensions/typeIds.js";

function resolveShopIconValue(typeId, enchanted = false) {
  const customBlockId = customBlockTypeIdToID.get(typeId);
  if (customBlockId !== undefined) {
    return String((customBlockId * 65536) + (enchanted ? 32768 : 0));
  }
  const targetTexture = custom_content_keys.has(typeId) ? custom_content[typeId]?.texture : typeId;
  const ID = typeIdToDataId.get(targetTexture) ?? typeIdToID.get(targetTexture);
  if (ID === undefined) return typeof targetTexture === "string" ? targetTexture : "";
  return String(((ID + (ID < 850 ? 0 : number_of_custom_items)) * 65536) + (enchanted ? 32768 : 0));
}

function buildShopHoverRawtext(itemName, lines) {
  const parts = [];
  if (typeof itemName === "string") parts.push({ text: itemName });
  else if (itemName?.rawtext) parts.push(...itemName.rawtext);
  else if (itemName) parts.push(itemName);
  if (lines.length > 0) parts.push({ text: "\n" + lines.join("\n") });
  return { rawtext: parts };
}

/** pa_user_shop_grid의 60~113번 슬롯에 각 칸 우하단 수량 배지 문자열을 채웁니다. */
function appendShopGridCountBadges(form, counts, hasSortButtons = false) {
  if (!hasSortButtons) {
    for (let i = 0; i < 4; i++) form.button("");
  }
  for (let i = 0; i < 54; i++) {
    const val = counts[i];
    form.button(val !== undefined && val !== null && val !== "" ? String(val) : "");
  }
}

import { getDisplayName } from "../system/namesystem.js";
import { CLOCK_SWORD_ORIGINALS } from "./clockSwordTypes.js";
import { copySwordAs } from "./clockSwordSwap.js";

const MONEY_OBJECTIVE = "Money";

const MAX_LISTING = 54;

const SELLER_LIST_KEY = "userShop:sellerList";
const RECENT_TRADE_LIMIT = 5;

function getShopListingStack(stack) {
  const originalType = CLOCK_SWORD_ORIGINALS.get(stack.typeId);
  return originalType ? copySwordAs(stack, originalType) : stack;
}

/* ============================================================
 * 금액 표시
 * ------------------------------------------------------------
 * 1000 → 1,000
 * 10000 → 10,000
 * 1000000 → 1,000,000
 * ============================================================
 */

function formatMoney(amount) {
  const value = Number(amount ?? 0);
  if (!Number.isFinite(value)) {
    return "0";
  }
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatUnitMoney(amount) {
  const rounded = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(rounded)) {
    return "0";
  }
  const whole = Math.trunc(rounded);
  const fraction = Math.round((rounded - whole) * 100);
  return fraction === 0
    ? formatMoney(whole)
    : `${formatMoney(whole)}.${String(fraction).padStart(2, "0")}`;
}

function getShopItemSignature(item) {
  const extras = item.extras ?? {};
  const dynamicProps = Object.fromEntries(
    Object.entries(extras.dynamicProps ?? {}).sort(([a], [b]) => a.localeCompare(b))
  );
  const enchantments = [...(extras.enchantments ?? [])].sort((a, b) =>
    `${a.id}:${a.level}`.localeCompare(`${b.id}:${b.level}`)
  );
  return JSON.stringify({
    typeId: item.typeId,
    nameTag: item.nameTag ?? "",
    dynamicProps,
    lore: extras.lore ?? [],
    potion: extras.potion ?? null,
    enchantments,
    durability: extras.durability ?? 0,
  });
}

function getAmountScopedSetTradeSignature(item) {
  const extras = item.extras ?? {};
  const dynamicProps = Object.fromEntries(
    Object.entries(extras.dynamicProps ?? {}).sort(([a], [b]) => a.localeCompare(b))
  );
  const enchantments = [...(extras.enchantments ?? [])].sort((a, b) =>
    `${a.id}:${a.level}`.localeCompare(`${b.id}:${b.level}`)
  );
  return JSON.stringify({
    typeId: item.typeId,
    amount: item.amount,
    nameTag: item.nameTag ?? "",
    dynamicProps,
    lore: extras.lore ?? [],
    potion: extras.potion ?? null,
    enchantments,
    durability: extras.durability ?? 0,
  });
}

function getRecentTradePropertyId(signature) {
  let first = 0x811c9dc5;
  let second = 0x12345678;
  for (let index = 0; index < signature.length; index++) {
    const code = signature.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x01000193);
  }
  const firstHex = (first >>> 0).toString(16).padStart(8, "0");
  const secondHex = (second >>> 0).toString(16).padStart(8, "0");
  return `userShop:trades:${firstHex}${secondHex}`;
}

function getRecentTradePrices(item) {
  const signature = getShopItemSignature(item);
  let raw = world.getDynamicProperty(getRecentTradePropertyId(signature));
  if (typeof raw !== "string" || raw.length === 0) {
    const legacySignature = getAmountScopedSetTradeSignature(item);
    const legacyRaw = world.getDynamicProperty(
      getRecentTradePropertyId(legacySignature)
    );
    if (typeof legacyRaw !== "string" || legacyRaw.length === 0) {
      return [];
    }
    try {
      const legacyData = JSON.parse(legacyRaw);
      if (legacyData.signature !== legacySignature || !Array.isArray(legacyData.prices)) {
        return [];
      }
      const migratedPrices = legacyData.prices
        .map((price) => Number(price) / Number(item.amount))
        .filter((price) => Number.isFinite(price) && price > 0)
        .slice(0, RECENT_TRADE_LIMIT);
      world.setDynamicProperty(
        getRecentTradePropertyId(signature),
        JSON.stringify({ signature, prices: migratedPrices })
      );
      return migratedPrices;
    } catch {
      return [];
    }
  }
  try {
    const data = JSON.parse(raw);
    if (data.signature !== signature || !Array.isArray(data.prices)) {
      return [];
    }
    return data.prices
      .map(Number)
      .filter((price) => Number.isFinite(price) && price > 0)
      .slice(0, RECENT_TRADE_LIMIT);
  } catch {
    return [];
  }
}

function recordRecentTrade(item, unitPrice) {
  const signature = getShopItemSignature(item);
  const propertyId = getRecentTradePropertyId(signature);
  const prices = getRecentTradePrices(item);
  prices.unshift(Math.round(Number(unitPrice) * 10000) / 10000);
  world.setDynamicProperty(
    propertyId,
    JSON.stringify({ signature, prices: prices.slice(0, RECENT_TRADE_LIMIT) })
  );
}

function getRecentTradeLore(item) {
  const prices = getRecentTradePrices(item);
  const lines = ["§7---최근 거래 내역 (개당)---"];
  for (let index = 0; index < RECENT_TRADE_LIMIT; index++) {
    const price = prices[index];
    lines.push(price === undefined ? "§8-" : `§f${formatUnitMoney(price)} 골드`);
  }
  if (prices.length > 0) {
    const average = Math.round(
      prices.reduce((sum, price) => sum + price, 0) / prices.length
    );
    lines.push(
      `§7최근 ${prices.length}회 동안 평균 개당 §e${formatUnitMoney(average)}골드§7에 매입되었습니다`
    );
  } else {
    lines.push("§7최근 거래 내역이 없습니다.");
  }
  return lines;
}

/* ============================================================
 * 커스텀 아이템 이름
 * ============================================================
 */

const ITEM_NAME_EXCEPTIONS = {
  "pa:elytra_skin_01": "겉날개 스킨 각인서 [페어리]",
  "pa:elytra_skin_02": "겉날개 스킨 각인서 [프로스트 아쿠아]",
  "pa:elytra_skin_03": "겉날개 스킨 각인서 [템페스트 우드]",
  "pa:elytra_skin_04": "겉날개 스킨 각인서 [천뢰의 빛]",
  "pa:elytra_skin_05": "겉날개 스킨 각인서 [골든 선셋]",
  "pa:elytra_skin_06": "겉날개 스킨 각인서 [순록의 계시]",
  "pa:elytra_skin_07": "겉날개 스킨 각인서 [스텔라]",
  "pa:elytra_skin_08": "전설 겉날개 스킨 각인서 [황금의 시간]",
  "pa:elytra_skin_09": "전설 겉날개 스킨 각인서 [한밤의 은빛]",
  "pa:elytra_skin_10": "전설 겉날개 스킨 각인서 [오팔 엔젤]",
  "pa:elytra_skin_11": "전설 겉날개 스킨 각인서 [푸른 달빛]",
  "pa:elytra_skin_12": "전설 겉날개 스킨 각인서 [공허의 흑룡]",
  "pa:reforge_coin": "빛나는 강화 코인",
  "pa:artifact01": "가공된 화염석 반지",
  "pa:artifact02": "사냥꾼의 송곳니",
  "pa:artifact03": "마지막 희망",
  "pa:artifact04": "샐러맨더의 비늘",
  "pa:artifact05": "생명의 브로치",
  "pa:artifact06": "흡혈의 반지",
  "pa:artifact08": "이끌림의 포션",
  "pa:artifact09": "풍요의 뿔피리",
  "pa:artifact10": "얼어붙은 심장",
  "pa:artifact21": "불멸의 시간",
  "pa:artifact22": "심해의 관",
  "pa:artifact23": "바람의 펜던트",
  "pa:artifact24": "대지 신의 풍요",
  "pa:artifact25": "잿빛 용의 인장",
  "pa:prismatic_crystal": "오색빛 결정",
  "minecraft:potion": "물약",
  "minecraft:splash_potion": "투척용 물약",
  "minecraft:lingering_potion": "잔류형 물약",
};

/* ============================================================
 * 포션 효과 이름
 * ============================================================
 */

const POTION_EFFECT_NAMES = {
  "minecraft:water": "물",
  "minecraft:awkward": "어색한",
  "minecraft:mundane": "평범한",
  "minecraft:thick": "진한",
  "minecraft:fire_resistance": "화염 저항",
  "minecraft:harming": "즉시 피해",
  "minecraft:healing": "치유",
  "minecraft:infested": "감염",
  "minecraft:invisibility": "투명화",
  "minecraft:leaping": "도약",
  "minecraft:night_vision": "야간 투시",
  "minecraft:oozing": "점액화",
  "minecraft:poison": "독",
  "minecraft:regeneration": "재생",
  "minecraft:slow_falling": "느린 낙하",
  "minecraft:slowness": "구속",
  "minecraft:strength": "힘",
  "minecraft:swiftness": "신속",
  "minecraft:turtle_master": "거북 도사",
  "minecraft:water_breathing": "수중 호흡",
  "minecraft:weakness": "나약함",
  "minecraft:weaving": "방적",
  "minecraft:wind_charged": "돌풍",
  "minecraft:wither": "시듦",
  "minecraft:absorption": "흡수",
  "minecraft:blindness": "실명",
  "minecraft:conduit_power": "전달체의 힘",
  "minecraft:darkness": "어둠",
  "minecraft:dolphins_grace": "돌고래의 우아함",
  "minecraft:haste": "성급함",
  "minecraft:health_boost": "생명력 강화",
  "minecraft:hunger": "허기",
  "minecraft:jump_boost": "점프 강화",
  "minecraft:levitation": "부유",
  "minecraft:mining_fatigue": "채굴 피로",
  "minecraft:nausea": "멀미",
  "minecraft:saturation": "포화",
  "minecraft:speed": "신속",
  "minecraft:resistance": "저항",
};

/* ============================================================
 * 마법 부여 이름
 * ============================================================
 */

const ENCHANTMENT_NAMES = {
  "minecraft:protection": "보호",
  "minecraft:fire_protection": "화염 보호",
  "minecraft:feather_falling": "가벼운 착지",
  "minecraft:blast_protection": "폭발 보호",
  "minecraft:projectile_protection": "발사체 보호",
  "minecraft:respiration": "호흡",
  "minecraft:aqua_affinity": "친수성",
  "minecraft:thorns": "가시",
  "minecraft:depth_strider": "물갈퀴",
  "minecraft:frost_walker": "차가운 걸음",
  "minecraft:soul_speed": "영혼 가속",
  "minecraft:swift_sneak": "신속한 잠행",
  "minecraft:binding": "귀속 저주",
  "minecraft:vanishing": "소실 저주",
  "minecraft:sharpness": "날카로움",
  "minecraft:smite": "강타",
  "minecraft:bane_of_arthropods": "살충",
  "minecraft:knockback": "밀치기",
  "minecraft:fire_aspect": "발화",
  "minecraft:looting": "약탈",
  "minecraft:sweeping": "휩쓸기",
  "minecraft:efficiency": "효율",
  "minecraft:silk_touch": "섬세한 손길",
  "minecraft:unbreaking": "내구성",
  "minecraft:fortune": "행운",
  "minecraft:power": "힘",
  "minecraft:punch": "밀어내기",
  "minecraft:flame": "화염",
  "minecraft:infinity": "무한",
  "minecraft:luck_of_the_sea": "바다의 행운",
  "minecraft:lure": "미끼",
  "minecraft:loyalty": "충성",
  "minecraft:impaling": "찌르기",
  "minecraft:riptide": "급류",
  "minecraft:channeling": "집전",
  "minecraft:multishot": "다중 발사",
  "minecraft:quick_charge": "빠른 장전",
  "minecraft:piercing": "관통",
  "minecraft:density": "밀도",
  "minecraft:breach": "격파",
  "minecraft:wind_burst": "돌풍",
  "minecraft:mending": "수선",
};

/* ============================================================
 * 로마 숫자
 * ============================================================
 */

function getRomanLevel(level) {
  const romans = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  return romans[level] ?? String(level);
}

/* ============================================================
 * 포션 이름
 * ============================================================
 */

function getPotionDisplayName(effectId, deliveryId) {
  if (!effectId) {
    if (
      deliveryId === "minecraft:splash" ||
      deliveryId === "splash" ||
      deliveryId === "minecraft:splash_potion" ||
      deliveryId === "splash_potion"
    ) {
      return "투척용 물약";
    }
    if (
      deliveryId === "minecraft:lingering" ||
      deliveryId === "lingering" ||
      deliveryId === "minecraft:lingering_potion" ||
      deliveryId === "lingering_potion"
    ) {
      return "잔류형 물약";
    }
    return "물약";
  }
  let baseId = String(effectId)
    .trim()
    .toLowerCase()
    .replace(/^minecraft:/, "");
  let suffix = "";
  if (baseId.startsWith("long_")) {
    baseId = baseId.substring(5);
    suffix = " (연장)";
  }
  if (baseId.startsWith("strong_")) {
    baseId = baseId.substring(7);
    suffix = " II";
  }
  const baseName = POTION_EFFECT_NAMES[`minecraft:${baseId}`];
  if (!baseName) {
    return "물약";
  }
  if (baseId === "water") {
    if (
      deliveryId === "minecraft:splash" ||
      deliveryId === "splash" ||
      deliveryId === "minecraft:splash_potion" ||
      deliveryId === "splash_potion"
    ) {
      return "투척용 물병";
    }
    if (
      deliveryId === "minecraft:lingering" ||
      deliveryId === "lingering" ||
      deliveryId === "minecraft:lingering_potion" ||
      deliveryId === "lingering_potion"
    ) {
      return "잔류형 물병";
    }
    return "물병";
  }
  let prefix = "";
  if (
    deliveryId === "minecraft:splash" ||
    deliveryId === "splash" ||
    deliveryId === "minecraft:splash_potion" ||
    deliveryId === "splash_potion"
  ) {
    prefix = "투척용 ";
  }
  if (
    deliveryId === "minecraft:lingering" ||
    deliveryId === "lingering" ||
    deliveryId === "minecraft:lingering_potion" ||
    deliveryId === "lingering_potion"
  ) {
    prefix = "잔류형 ";
  }
  return `${prefix}${baseName}의 물약${suffix}`;
}

/* ============================================================
 * 인챈트 이름
 * ============================================================
 */

function getEnchantmentDisplayName(enchantment) {
  const id = enchantment?.type?.id ?? "";
  const normalizedId = String(id)
    .trim()
    .toLowerCase()
    .replace(/^minecraft:/, "");
  return (
    ENCHANTMENT_NAMES[`minecraft:${normalizedId}`] ??
    ENCHANTMENT_NAMES[normalizedId] ??
    "알 수 없는 마법 부여"
  );
}

/* ============================================================
 * Lore
 * ============================================================
 */

function formatLoreLines(loreArray) {
  if (!Array.isArray(loreArray) || loreArray.length === 0) {
    return [];
  }
  return loreArray.map((line) => (line.startsWith("§") ? line : `§5§o${line}`));
}

/* ============================================================
 * typeId → translate
 * ============================================================
 */

const itemLocalizationKeyCache = new Map();

function resolveLocalizationKey(typeId) {
  if (itemLocalizationKeyCache.has(typeId)) {
    return itemLocalizationKeyCache.get(typeId);
  }
  let key = "";
  try {
    const proto = new ItemStack(typeId, 1);
    if (proto.localizationKey) {
      key = proto.localizationKey;
    }
  } catch {
    key = "";
  }
  if (!key) {
    const id = typeId.startsWith("minecraft:") ? typeId.replace("minecraft:", "") : typeId;
    key = customBlockTypeIdToID.has(typeId) ? `tile.${id}.name` : `item.${id}.name`;
  }
  itemLocalizationKeyCache.set(typeId, key);
  return key;
}

function toItemTranslateKey(typeId) {
  if (ITEM_NAME_EXCEPTIONS[typeId]) {
    return ITEM_NAME_EXCEPTIONS[typeId];
  }
  return {
    rawtext: [
      {
        translate: resolveLocalizationKey(typeId),
      },
    ],
  };
}

/* ============================================================
 * 실제 아이템 이름
 * ============================================================
 */

function getLiveItemDisplayName(stack) {
  if (stack.nameTag && stack.nameTag.length > 0) {
    return stack.nameTag;
  }
  try {
    const potion = stack.getComponent(ItemComponentTypes.Potion);
    if (potion) {
      return getPotionDisplayName(potion.potionEffectType?.id, potion.potionDeliveryType?.id);
    }
  } catch {
    // fallback
  }
  if (ITEM_NAME_EXCEPTIONS[stack.typeId]) {
    return ITEM_NAME_EXCEPTIONS[stack.typeId];
  }
  try {
    if (stack.localizationKey) {
      return {
        rawtext: [
          {
            translate: stack.localizationKey,
          },
        ],
      };
    }
  } catch {
    // fallback
  }
  return toItemTranslateKey(stack.typeId);
}

/* ============================================================
 * 실제 아이템 채팅 이름
 * ============================================================
 */

function getLiveItemChatName(stack) {
  if (stack.nameTag && stack.nameTag.length > 0) {
    return stack.nameTag;
  }
  try {
    const potion = stack.getComponent(ItemComponentTypes.Potion);
    if (potion) {
      return getPotionDisplayName(potion.potionEffectType?.id, potion.potionDeliveryType?.id);
    }
  } catch {
    // fallback
  }
  if (ITEM_NAME_EXCEPTIONS[stack.typeId]) {
    return ITEM_NAME_EXCEPTIONS[stack.typeId];
  }
  try {
    if (stack.localizationKey) {
      return {
        translate: stack.localizationKey,
      };
    }
  } catch {
    // fallback
  }
  return toItemTranslateKey(stack.typeId);
}

/* ============================================================
 * 저장된 아이템 이름
 * ============================================================
 */

function getShopItemDisplayName(item) {
  if (item.nameTag && item.nameTag.length > 0) {
    return item.nameTag;
  }
  if (item.extras?.potion) {
    return getPotionDisplayName(item.extras.potion.effectId, item.extras.potion.deliveryId);
  }
  if (ITEM_NAME_EXCEPTIONS[item.typeId]) {
    return ITEM_NAME_EXCEPTIONS[item.typeId];
  }
  if (item.extras?.localizationKey) {
    return {
      rawtext: [
        {
          translate: item.extras.localizationKey,
        },
      ],
    };
  }
  return toItemTranslateKey(item.typeId);
}

/* ============================================================
 * 저장된 아이템 채팅 이름
 * ============================================================
 */

function getShopItemChatName(item) {
  if (item.nameTag && item.nameTag.length > 0) {
    return item.nameTag;
  }
  if (item.extras?.potion) {
    return getPotionDisplayName(item.extras.potion.effectId, item.extras.potion.deliveryId);
  }
  if (ITEM_NAME_EXCEPTIONS[item.typeId]) {
    return ITEM_NAME_EXCEPTIONS[item.typeId];
  }
  if (item.extras?.localizationKey) {
    return {
      translate: item.extras.localizationKey,
    };
  }
  return toItemTranslateKey(item.typeId);
}

/* ============================================================
 * 실제 아이템 로어
 * ============================================================
 */

function getItemInfoLore(stack) {
  const lines = [];
  lines.push(...formatLoreLines(stack.getLore()));
  try {
    const potion = stack.getComponent(ItemComponentTypes.Potion);
    if (potion) {
      if (lines.length > 0) {
        lines.push("");
      }
      const effectId = potion.potionEffectType?.id ?? "";
      const deliveryId = potion.potionDeliveryType?.id ?? "";
      lines.push(`§7효과: §f${getPotionDisplayName(effectId, deliveryId)}`);
      if (
        deliveryId === "minecraft:splash" ||
        deliveryId === "splash" ||
        deliveryId === "minecraft:splash_potion" ||
        deliveryId === "splash_potion"
      ) {
        lines.push("§7사용 방식: §f투척");
      } else if (
        deliveryId === "minecraft:lingering" ||
        deliveryId === "lingering" ||
        deliveryId === "minecraft:lingering_potion" ||
        deliveryId === "lingering_potion"
      ) {
        lines.push("§7사용 방식: §f잔류");
      }
    }
  } catch {
    // 포션 아님
  }
  try {
    const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
    if (enchantable) {
      const enchantments = enchantable.getEnchantments();
      if (enchantments.length > 0) {
        if (lines.length > 0) {
          lines.push("");
        }
        lines.push("§7마법 부여:");
        for (const enchantment of enchantments) {
          lines.push(
            `§d${getEnchantmentDisplayName(enchantment)} ${getRomanLevel(enchantment.level)}`,
          );
        }
      }
    }
  } catch {
    // 인챈트 없음
  }
  return lines;
}

/* ============================================================
 * 저장된 상점 아이템 로어
 * ============================================================
 */

function getShopItemInfoLore(item) {
  const lines = [];
  lines.push(...formatLoreLines(item.extras?.lore));
  const damage = Number(item.extras?.durability);
  let maxDurability = Number(item.extras?.durabilityMax);
  if (Number.isFinite(damage)) {
    if (!Number.isFinite(maxDurability) || maxDurability <= 0) {
      try {
        const durability = new ItemStack(item.typeId).getComponent(
          ItemComponentTypes.Durability
        );
        maxDurability = durability?.maxDurability ?? 0;
      } catch {
        maxDurability = 0;
      }
    }
    if (maxDurability > 0) {
      if (lines.length > 0) {
        lines.push("");
      }
      const remaining = Math.max(0, maxDurability - damage);
      const percent = Math.round((remaining / maxDurability) * 100);
      lines.push(`§7내구도: §b${remaining}/${maxDurability} (${percent}%%)`);
    }
  }
  if (item.extras?.potion) {
    if (lines.length > 0) {
      lines.push("");
    }
    const effectId = item.extras.potion.effectId ?? "";
    const deliveryId = item.extras.potion.deliveryId ?? "";
    lines.push(`§7효과: §f${getPotionDisplayName(effectId, deliveryId)}`);
    if (
      deliveryId === "minecraft:splash" ||
      deliveryId === "splash" ||
      deliveryId === "minecraft:splash_potion" ||
      deliveryId === "splash_potion"
    ) {
      lines.push("§7사용 방식: §f투척");
    } else if (
      deliveryId === "minecraft:lingering" ||
      deliveryId === "lingering" ||
      deliveryId === "minecraft:lingering_potion" ||
      deliveryId === "lingering_potion"
    ) {
      lines.push("§7사용 방식: §f잔류");
    }
  }
  const enchantments = item.extras?.enchantments ?? [];
  if (enchantments.length > 0) {
    if (lines.length > 0) {
      lines.push("");
    }
    lines.push("§7마법 부여:");
    for (const enchantment of enchantments) {
      const rawId = String(enchantment?.id ?? "")
        .trim()
        .toLowerCase();
      const normalizedId = rawId.replace(/^minecraft:/, "");
      const name =
        ENCHANTMENT_NAMES[`minecraft:${normalizedId}`] ??
        ENCHANTMENT_NAMES[normalizedId] ??
        "알 수 없는 마법 부여";
      lines.push(`§d${name} ${getRomanLevel(Number(enchantment.level))}`);
    }
  }
  return lines;
}

/* ============================================================
 * 아이템 extras 저장
 * ============================================================
 */

function serializeItemExtras(stack) {
  const dynamicProps = {};
  for (const id of stack.getDynamicPropertyIds()) {
    dynamicProps[id] = stack.getDynamicProperty(id);
  }
  const lore = stack.getLore();
  let localizationKey = "";
  try {
    localizationKey = stack.localizationKey ?? "";
  } catch {
    localizationKey = "";
  }
  let potion = null;
  try {
    const potionComponent = stack.getComponent(ItemComponentTypes.Potion);
    if (potionComponent) {
      potion = {
        effectId: potionComponent.potionEffectType?.id ?? "",
        deliveryId: potionComponent.potionDeliveryType?.id ?? "",
      };
    }
  } catch {
    potion = null;
  }
  let enchantments = [];
  try {
    const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
    if (enchantable) {
      enchantments = enchantable.getEnchantments().map((enchantment) => ({
        id: enchantment.type.id,
        level: enchantment.level,
      }));
    }
  } catch {
    enchantments = [];
  }
  let durability = null;
  let durabilityMax = null;
  try {
    const durabilityComponent = stack.getComponent(ItemComponentTypes.Durability);
    if (durabilityComponent) {
      durability = durabilityComponent.damage;
      durabilityMax = durabilityComponent.maxDurability;
    }
  } catch {
    durability = null;
  }
  return {
    dynamicProps,
    lore,
    localizationKey,
    potion,
    enchantments,
    durability,
    durabilityMax,
  };
}

/* ============================================================
 * extras 복원
 * ============================================================
 */

function applyItemExtras(stack, extras) {
  if (!extras) {
    return stack;
  }
  if (extras.dynamicProps) {
    for (const [key, value] of Object.entries(extras.dynamicProps)) {
      stack.setDynamicProperty(key, value);
    }
  }
  if (Array.isArray(extras.lore) && extras.lore.length > 0) {
    stack.setLore(extras.lore);
  }
  if (Array.isArray(extras.enchantments) && extras.enchantments.length > 0) {
    try {
      const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
      if (enchantable) {
        for (const data of extras.enchantments) {
          if (!data?.id || !Number.isInteger(Number(data.level))) {
            continue;
          }
          try {
            enchantable.addEnchantment({
              type: new EnchantmentType(data.id),
              level: Number(data.level),
            });
          } catch {
            // 적용 불가능한 인챈트 무시
          }
        }
      }
    } catch {
      // Enchantable 없음
    }
  }
  if (Number.isFinite(Number(extras.durability))) {
    try {
      const durability = stack.getComponent(ItemComponentTypes.Durability);
      if (durability) {
        durability.damage = Math.max(
          0,
          Math.min(durability.maxDurability, Number(extras.durability))
        );
      }
    } catch {
      // Durability component unavailable
    }
  }
  return stack;
}

/* ============================================================
 * 저장된 상점 아이템 → ItemStack
 * ============================================================
 */

function createShopItemStack(item, amount) {
  let stack;
  const potion = item.extras?.potion;
  if (potion?.effectId && potion?.deliveryId) {
    try {
      stack = Potions.resolve(potion.effectId, potion.deliveryId);
      stack.amount = amount;
    } catch {
      stack = new ItemStack(item.typeId, amount);
    }
  } else {
    stack = new ItemStack(item.typeId, amount);
  }
  if (item.nameTag) {
    stack.nameTag = item.nameTag;
  }
  applyItemExtras(stack, item.extras);
  return stack;
}

/* ============================================================
 * 커스텀 명령어
 * ============================================================
 */

system.beforeEvents.startup.subscribe(
  ({
    customCommandRegistry,
  }) => {

    customCommandRegistry.registerEnum(
      "custom:유저상점Action",
      [
        "등록",
      ]
    );


    customCommandRegistry.registerCommand(

      {
        name:
          "custom:유저상점",

        description:
          "유저상점 메뉴를 엽니다.",

        permissionLevel:
          CommandPermissionLevel.Any,

        optionalParameters: [

          {
            name:
              "custom:유저상점Action",

            type:
              CustomCommandParamType.Enum,
          },

          {
            name:
            "세트가격",

            type:
              CustomCommandParamType.Integer,
          },

          {
            name:
              "수량",

            type:
              CustomCommandParamType.Integer,
          },

        ],
      },

      (
        origin,
        action,
        price,
        amount
      ) => {

        const player =
          origin.sourceEntity;


        if (!player) {

          return {
            status:
              CustomCommandStatus.Failure,
          };
        }


        system.run(() => {

          /*
           * /유저상점 등록 <가격> <수량>
           */

          if (
            action === "등록"
          ) {

            registerHeldItemShop(
              player,
              price,
              amount
            );

            return;
          }


          /*
           * /유저상점
           */

          showUserShopMainMenu(
            player
          );

        });


        return {
          status:
            CustomCommandStatus.Success,
        };
      }
    );

    customCommandRegistry.registerCommand(
      {
        name: "custom:유상테스트",
        description: "테스트용 가짜 유저상점을 지정한 개수만큼 생성합니다.",
        permissionLevel: CommandPermissionLevel.GameDirectors,
        optionalParameters: [
          {
            name: "개수",
            type: CustomCommandParamType.Integer,
          },
        ],
      },
      (origin, count) => {
        const player = origin.sourceEntity;
        system.run(() => {
          spawnTestUserShops(player, count);
        });
        return { status: CustomCommandStatus.Success };
      }
    );

    customCommandRegistry.registerCommand(
      {
        name: "custom:유상테스트제거",
        description: "생성된 테스트용 유저상점을 모두 제거합니다.",
        permissionLevel: CommandPermissionLevel.GameDirectors,
      },
      (origin) => {
        const player = origin.sourceEntity;
        system.run(() => {
          clearTestUserShops(player);
        });
        return { status: CustomCommandStatus.Success };
      }
    );
  }
);

const TEST_SHOP_ID_PREFIX = "pa_test_shop_";

const TEST_SHOP_SAMPLE_POOL = [
  {
    typeId: "minecraft:diamond_sword",
    amount: 1,
    basePrice: 12000,
    nameTag: "§b테스트 명검",
    extras: {
      lore: ["§7유저상점 테스트용 인챈트 검"],
      enchantments: [
        { id: "sharpness", level: 5 },
        { id: "unbreaking", level: 3 },
        { id: "mending", level: 1 },
      ],
    },
  },
  {
    typeId: "minecraft:diamond",
    amount: 16,
    basePrice: 8000,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:golden_apple",
    amount: 8,
    basePrice: 4500,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:oak_planks",
    amount: 64,
    basePrice: 1200,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:netherite_ingot",
    amount: 2,
    basePrice: 25000,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "farmersdelight:cooking_pot",
    amount: 1,
    basePrice: 6500,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "farmersdelight:cutting_board",
    amount: 2,
    basePrice: 3200,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "farmersdelight:stove",
    amount: 1,
    basePrice: 5800,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:emerald",
    amount: 32,
    basePrice: 9600,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:iron_ingot",
    amount: 64,
    basePrice: 3000,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:cooked_beef",
    amount: 32,
    basePrice: 1600,
    nameTag: "",
    extras: {},
  },
  {
    typeId: "minecraft:ender_pearl",
    amount: 16,
    basePrice: 5000,
    nameTag: "",
    extras: {},
  },
];

function clearTestUserShops(player, silent = false) {
  const list = getSellerList();
  const kept = [];
  let removed = 0;
  for (const seller of list) {
    if (typeof seller?.id === "string" && seller.id.startsWith(TEST_SHOP_ID_PREFIX)) {
      world.setDynamicProperty(`userShop:items:${seller.id}`, undefined);
      removed++;
    } else {
      kept.push(seller);
    }
  }
  setSellerList(kept);
  if (!silent && player?.isValid) {
    player.sendMessage(
      removed > 0
        ? `§e테스트 유저상점 ${removed}개를 모두 제거했습니다.`
        : "§7제거할 테스트 유저상점이 없습니다."
    );
  }
  return removed;
}

function spawnTestUserShops(player, rawCount) {
  const parsed = Number.isInteger(rawCount) ? rawCount : 5;
  const count = Math.max(1, Math.min(30, parsed));
  clearTestUserShops(player, true);

  for (let i = 1; i <= count; i++) {
    const sellerId = `${TEST_SHOP_ID_PREFIX}${i}`;
    const sellerName = `테스트상인 ${i}`;
    addSeller(sellerId, sellerName, sellerName);

    const itemCount = 6 + (i % 5);
    const items = [];
    for (let j = 0; j < itemCount; j++) {
      const sample = TEST_SHOP_SAMPLE_POOL[(i * 3 + j) % TEST_SHOP_SAMPLE_POOL.length];
      const priceFactor = 0.8 + ((i * 7 + j * 13) % 9) * 0.08;
      const price = Math.max(100, Math.round((sample.basePrice * priceFactor) / 100) * 100);
      items.push({
        typeId: sample.typeId,
        amount: sample.amount,
        price,
        priceMode: "set",
        nameTag: sample.nameTag,
        extras: {
          lore: sample.extras?.lore ?? [],
          enchantments: sample.extras?.enchantments ?? [],
          potion: null,
          dynamicProps: {},
          durability: 0,
        },
      });
    }
    setShopItemsById(sellerId, items);
  }

  if (player?.isValid) {
    player.sendMessage(
      `§a테스트 유저상점 §f${count}개§a를 생성했습니다. (§7/유저상점§a 으로 확인, §7/유상테스트제거§a 로 삭제)`
    );
  }
}

/* ============================================================
 * 데이터 레이어
 * ============================================================
 */

function getShopItemsById(playerId) {
  const raw = world.getDynamicProperty(`userShop:items:${playerId}`);
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  try {
    const items = JSON.parse(raw);
    let migrated = false;
    for (const item of items) {
      if (item.priceMode === "set") {
        continue;
      }
      const oldUnitPrice = Number(item.price);
      const amount = Number(item.amount);
      if (Number.isFinite(oldUnitPrice) && Number.isFinite(amount) && amount > 0) {
        item.price = Math.trunc(oldUnitPrice * amount);
      }
      item.priceMode = "set";
      migrated = true;
    }
    if (migrated) {
      setShopItemsById(playerId, items);
    }
    return items;
  } catch {
    return [];
  }
}

function setShopItemsById(playerId, items) {
  world.setDynamicProperty(`userShop:items:${playerId}`, JSON.stringify(items));
}

function getShopItems(player) {
  return getShopItemsById(player.id);
}

function setShopItems(player, items) {
  setShopItemsById(player.id, items);
}

function getSellerList() {
  const raw = world.getDynamicProperty(SELLER_LIST_KEY);
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function setSellerList(list) {
  world.setDynamicProperty(SELLER_LIST_KEY, JSON.stringify(list));
}

function addSeller(playerId, displayName, accountName) {
  const list = getSellerList();
  const existing = list.find((s) => s.id === playerId);
  if (existing) {
    existing.name = displayName;
    existing.displayName = displayName;
    if (accountName) existing.accountName = accountName;
  } else {
    list.push({
      id: playerId,
      name: displayName,
      displayName,
      accountName: accountName ?? displayName,
    });
  }
  setSellerList(list);
}

function getSellerDisplayName(seller) {
  if (!seller) return "";
  const online = world.getPlayers().find((p) => p.id === seller.id);
  if (online) {
    const liveName = getDisplayName(online);
    if (seller.displayName !== liveName || seller.accountName !== online.name) {
      seller.displayName = liveName;
      seller.name = liveName;
      seller.accountName = online.name;
      addSeller(online.id, liveName, online.name);
    }
    return liveName;
  }
  return seller.displayName || seller.name || "";
}

function removeSeller(playerId) {
  const list = getSellerList().filter((s) => s.id !== playerId);
  setSellerList(list);
}

/* ============================================================
 * 메인 메뉴
 * ============================================================
 */


function registerHeldItemShop(
  player,
  price,
  amount
) {

  /*
   * 가격 확인
   */

  if (
    !Number.isInteger(price)
    || price <= 0
  ) {

    player.sendMessage(
      "§c가격은 1 이상의 숫자여야 합니다."
    );

    return;
  }


  /*
   * 수량 확인
   */

  if (
    !Number.isInteger(amount)
    || amount <= 0
  ) {

    player.sendMessage(
      "§c수량은 1개 이상이어야 합니다."
    );

    return;
  }


  /*
   * 손에 든 아이템
   */

  const inv =
    player
      .getComponent(
        "minecraft:inventory"
      )
      .container;


  const slot =
    player.selectedSlotIndex;


  const stack =
    inv.getItem(
      slot
    );


  if (!stack) {

    player.sendMessage(
      "§c손에 아이템을 들고 있어야 합니다."
    );

    return;
  }


  /*
   * 수량 확인
   */

  if (
    stack.amount < amount
  ) {

    player.sendMessage(
      `§c손에 든 아이템의 수량이 부족합니다. 현재 ${stack.amount}개입니다.`
    );

    return;
  }

  const listingStack = getShopListingStack(stack);


  /*
   * 상점 등록 개수 확인
   */

  const items =
    getShopItems(
      player
    );


  if (
    items.length >=
    MAX_LISTING
  ) {

    player.sendMessage(
      `§c상점에는 최대 ${MAX_LISTING}개까지만 등록할 수 있습니다.`
    );

    return;
  }


  /*
   * 손에 든 아이템 차감
   */

  if (price > 2147483647) {
    player.sendMessage("§c가격은 2,147,483,647 이하로 입력해주세요.");
    return;
  }

  const prevSlotStack = stack.clone();
  if (
    stack.amount === amount
  ) {
    inv.setItem(slot, undefined);
  } else {
    stack.amount -= amount;
    inv.setItem(slot, stack);
  }

  /*
   * 상점 등록 (32KB 저장 한도 초과 시 인벤토리 원복)
   */

  items.push({
    typeId: listingStack.typeId,
    amount: amount,
    price: price,
    priceMode: "set",
    nameTag: listingStack.nameTag ?? "",
    extras: serializeItemExtras(listingStack),
  });

  try {
    setShopItems(player, items);
  } catch (error) {
    items.pop();
    try { inv.setItem(slot, prevSlotStack); } catch {}
    console.warn(`[UserShop] 등록 저장 실패 (롤백됨): ${error}`);
    player.sendMessage("§c상점 저장 용량 한도를 초과하여 등록할 수 없습니다. 기존 물품을 정리한 뒤 다시 시도해주세요.");
    return;
  }


  /*
   * 판매자 등록
   */

  addSeller(
    player.id,
    getDisplayName(
      player
    ),
    player.name
  );


  /*
   * 안내 메시지
   */

  player.sendMessage([

    "§a",

    getLiveItemChatName(
      stack
    ),

    ` §f${amount}개 세트를 총 §e${formatMoney(price)} §f에 등록했습니다.`,

  ]);
}


const USER_SHOP_LIST_MAX_SLOTS = 30;
const USER_SHOP_SEARCH_BTN_INDEX = 5 + USER_SHOP_LIST_MAX_SLOTS; // 35

const SEARCH_KO_KEYWORDS = [
  ["다이아몬드", "diamond"], ["다이아", "diamond"], ["네더라이트", "netherite"],
  ["에메랄드", "emerald"], ["철", "iron"], ["금", "gold"], ["구리", "copper"],
  ["석탄", "coal"], ["청금석", "lapis"], ["레드스톤", "redstone"], ["석영", "quartz"],
  ["자수정", "amethyst"], ["잔디", "grass"], ["흙", "dirt"], ["조약돌", "cobblestone"],
  ["돌", "stone"], ["원목", "log"], ["판자", "planks"], ["나무", "wood|log|planks"],
  ["유리", "glass"], ["모래", "sand"], ["양털", "wool"], ["마법", "enchanted_book"],
  ["인챈트", "enchanted_book"], ["책", "book"], ["검", "sword"], ["칼", "sword"],
  ["곡괭이", "pickaxe"], ["도끼", "axe"], ["삽", "shovel"], ["괭이", "hoe"],
  ["석궁", "crossbow"], ["활", "bow"], ["삼지창", "trident"], ["철퇴", "mace"],
  ["방패", "shield"], ["투구", "helmet"], ["갑옷", "chestplate"], ["흉갑", "chestplate"],
  ["레깅스", "leggings"], ["부츠", "boots"], ["신발", "boots"], ["겉날개", "elytra"],
  ["물약", "potion"], ["포션", "potion"], ["화살", "arrow"], ["토템", "totem"],
  ["엔더", "ender"], ["신호기", "beacon"], ["셜커", "shulker"], ["사과", "apple"],
  ["빵", "bread"], ["고기", "beef|porkchop|mutton|chicken"], ["밀", "wheat"],
  ["당근", "carrot"], ["감자", "potato"], ["수박", "melon"], ["호박", "pumpkin"],
  ["사탕수수", "sugar_cane"], ["대나무", "bamboo"], ["와트", "nether_wart"],
  ["블레이즈", "blaze"], ["화약", "gunpowder"], ["슬라임", "slime"], ["뼈", "bone"],
  ["실", "string"], ["가죽", "leather"], ["깃털", "feather"], ["계단", "stairs"],
  ["반블록", "slab"], ["울타리", "fence"], ["상자", "chest"], ["호퍼", "hopper"],
  ["모루", "anvil"], ["폭죽", "firework"], ["메아리", "echo"], ["강화", "reforge|potion_"],
];

function itemMatchesSearchQuery(item, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const idLower = String(item.typeId ?? "").toLowerCase();
  const customName = String(ITEM_NAME_EXCEPTIONS[item.typeId] ?? "").toLowerCase();
  const nameTag = String(item.nameTag ?? "").replace(/§./gu, "").toLowerCase();
  const loreText = getShopItemInfoLore(item).join(" ").replace(/§./gu, "").toLowerCase();
  const potionName = item.extras?.potion?.effectId
    ? String(POTION_EFFECT_NAMES[item.extras.potion.effectId] ?? "").toLowerCase()
    : "";
  const haystack = `${idLower} ${customName} ${nameTag} ${loreText} ${potionName}`;

  return tokens.every((tok) => {
    if (haystack.includes(tok)) return true;
    for (const [ko, enPattern] of SEARCH_KO_KEYWORDS) {
      if (ko.includes(tok) || tok.includes(ko)) {
        if (enPattern.split("|").some((en) => idLower.includes(en))) return true;
      }
    }
    return false;
  });
}

function showUserShopSearchPrompt(player) {
  const form = new ModalFormData()
    .title("유저상점 아이템 검색")
    .textField("검색할 아이템 이름 (한글/영문)", "예: 다이아, 마법, 겉날개, 물약", { defaultValue: "" })
    .submitButton("검색");
  form.show(player).then((res) => {
    if (res.canceled || !res.formValues) {
      showUserShopMainMenu(player);
      return;
    }
    const query = String(res.formValues[0] ?? "").trim();
    if (!query) {
      showUserShopMainMenu(player);
      return;
    }
    showUserShopSearchResultsGrid(player, query);
  });
}

function showUserShopSearchResultsGrid(player, query) {
  const sellers = getSellerList().filter((s) => s.id !== player.id);
  const groups = new Map();

  for (const seller of sellers) {
    const items = getShopItemsById(seller.id);
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];
      if (!itemMatchesSearchQuery(item, query)) continue;
      const groupKey = `${item.typeId}|${item.extras?.potion?.effectId ?? ""}|${item.nameTag ?? ""}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          sampleItem: item,
          bySeller: new Map(),
          listings: [],
          globalMinUnit: Infinity,
          globalMinSet: Infinity,
        };
        groups.set(groupKey, group);
      }
      const unitPrice = item.price / Math.max(1, item.amount);
      if (unitPrice < group.globalMinUnit) group.globalMinUnit = unitPrice;
      if (item.price < group.globalMinSet) group.globalMinSet = item.price;

      group.listings.push({ seller, itemIndex, item, unitPrice });

      let sEntry = group.bySeller.get(seller.id);
      if (!sEntry) {
        sEntry = { seller, items: [], minSetPrice: Infinity, minUnitPrice: Infinity };
        group.bySeller.set(seller.id, sEntry);
      }
      sEntry.items.push(item);
      if (item.price < sEntry.minSetPrice) sEntry.minSetPrice = item.price;
      if (unitPrice < sEntry.minUnitPrice) sEntry.minUnitPrice = unitPrice;
    }
  }

  const groupList = [...groups.values()].slice(0, 54);
  if (groupList.length === 0) {
    player.sendMessage(`§c[유저상점] '${query}' 검색 결과가 없습니다.`);
    showUserShopMainMenu(player);
    return;
  }

  const form = new ActionFormData()
    .title("pa_user_shop_grid")
    .button(" ") // 0: 뒤로
    .button(`검색 결과: "${query}" (${groupList.length}종)`); // 1: 헤더

  for (const group of groupList) {
    const item = group.sampleItem;
    const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
    const hoverText = buildShopHoverRawtext(getShopItemDisplayName(item), [
      `§7매물 수: §f${group.listings.length}건 (${group.bySeller.size}개 상점)`,
      `§7최저 세트 가격: §e${formatMoney(group.globalMinSet)} `,
      `§7최저 개당 가격: §e${formatUnitMoney(group.globalMinUnit)} `,
      "§a클릭하여 매물 모음 보기",
    ]);
    form.button(hoverText, resolveShopIconValue(item.typeId, hasEnchant));
  }
  for (let i = groupList.length; i < 54; i++) form.button("");
  appendShopGridCountBadges(form, groupList.map((g) => g.listings.length), false);

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      showUserShopMainMenu(player);
      return;
    }
    const group = groupList[res.selection - 2];
    if (!group) return;
    showUserShopSellersForItem(player, query, group);
  });
}

const SHOP_GRID_SORT_MODES = [
  {
    label: "싼 순",
    compare: (a, b) => a.unitPrice - b.unitPrice || a.item.price - b.item.price,
  },
  {
    label: "비싼 순",
    compare: (a, b) => b.unitPrice - a.unitPrice || b.item.price - a.item.price,
  },
  {
    label: "많은 순",
    compare: (a, b) => b.item.amount - a.item.amount || a.unitPrice - b.unitPrice,
  },
  {
    label: "적은 순",
    compare: (a, b) => a.item.amount - b.item.amount || a.unitPrice - b.unitPrice,
  },
];

function showUserShopSellersForItem(player, query, group, sortIdx = 0) {
  const mode = SHOP_GRID_SORT_MODES[sortIdx % SHOP_GRID_SORT_MODES.length];
  const listings = [...(group.listings ?? [])]
    .sort(mode.compare)
    .slice(0, 54);

  if (listings.length === 0) {
    player.sendMessage("§7현재 판매 중인 매물이 없습니다.");
    showUserShopSearchResultsGrid(player, query);
    return;
  }

  const form = new ActionFormData()
    .title("pa_user_shop_grid")
    .button(" ") // 0: 뒤로 (검색 결과 그리드로)
    .button(`"${query}" (${listings.length}건)`); // 1: 헤더

  for (const listing of listings) {
    const item = listing.item;
    const sellerName = getSellerDisplayName(listing.seller);
    const loreLines = getShopItemInfoLore(item);
    const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
    const hoverText = buildShopHoverRawtext(getShopItemDisplayName(item), [
      ...loreLines,
      `§7판매자: §f${sellerName}`,
      `§7수량: §f${item.amount}개`,
      `§7세트 가격: §e${formatMoney(item.price)}  §7(개당 ${formatUnitMoney(listing.unitPrice)} )`,
      "§a클릭하여 구매하기",
    ]);
    form.button(hoverText, resolveShopIconValue(item.typeId, hasEnchant));
  }
  for (let i = listings.length; i < 54; i++) form.button("");
  for (let i = 0; i < SHOP_GRID_SORT_MODES.length; i++) {
    const label = SHOP_GRID_SORT_MODES[i].label;
    form.button(i === sortIdx ? `§e▸ ${label}` : `§7${label}`);
  }
  appendShopGridCountBadges(form, listings.map((l) => l.item.amount), true);

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      showUserShopSearchResultsGrid(player, query);
      return;
    }
    if (res.selection >= 56 && res.selection < 56 + SHOP_GRID_SORT_MODES.length) {
      showUserShopSellersForItem(player, query, group, res.selection - 56);
      return;
    }
    const listing = listings[res.selection - 2];
    if (!listing) return;
    showBuyModal(player, listing.seller, listing.itemIndex, listing.item);
  });
}

function showUserShopMainMenu(player) {
  const sellers = getSellerList()
    .filter((s) => s.id !== player.id)
    .map((seller) => ({ seller, count: getShopItemsById(seller.id).length }))
    .filter((entry) => entry.count > 0)
    .slice(0, USER_SHOP_LIST_MAX_SLOTS);

  const form = new ActionFormData()
    .title("pa_user_shop_list")
    .button(" ") // 0: 좌상단 나가기 버튼
    .button("내 상점 관리") // 1
    .button("물품 등록") // 2
    .button("유저상점 목록") // 3: 헤더
    .button(sellers.length === 0 ? "현재 운영 중인 다른 상점이 없습니다." : ""); // 4: 빈 목록 안내

  for (let i = 0; i < USER_SHOP_LIST_MAX_SLOTS; i++) {
    const entry = sellers[i];
    if (entry) {
      form.button(`§f${getSellerDisplayName(entry.seller)}§7님의 상점\n§7등록된 물품: §e${entry.count}개`);
    } else {
      form.button("");
    }
  }
  form.button("검색"); // 35: 검색 버튼

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined || res.selection === 0) {
      return;
    }
    if (res.selection === 1) {
      showMyShopChest(player);
      return;
    }
    if (res.selection === 2) {
      showRegisterItemChest(player);
      return;
    }
    if (res.selection === USER_SHOP_SEARCH_BTN_INDEX) {
      showUserShopSearchPrompt(player);
      return;
    }
    const entry = sellers[res.selection - 5];
    if (entry) {
      showOtherShopChest(player, entry.seller);
    }
  });
}

/* ============================================================
 * 물품 등록 - 아이템 선택
 * ============================================================
 */

function showRegisterItemChest(player) {
  const inv = player.getComponent("minecraft:inventory").container;
  const form = new ActionFormData()
    .title("pa_user_shop_grid")
    .button(" ") // 0: 좌상단 뒤로/나가기
    .button("등록할 아이템 선택"); // 1: 헤더
  const slotMap = [];
  const slotCounts = [];
  for (let i = 0; i < inv.size && slotMap.length < 54; i++) {
    const stack = inv.getItem(i);
    if (!stack) continue;
    const loreLines = getItemInfoLore(stack);
    const hasEnchant = (stack.getComponent(ItemComponentTypes.Enchantable)?.getEnchantments()?.length ?? 0) > 0;
    const hoverText = buildShopHoverRawtext(getLiveItemDisplayName(stack), [
      ...loreLines,
      `§7보유 수량: §f${stack.amount}개`,
      "§a클릭하여 등록",
    ]);
    form.button(hoverText, resolveShopIconValue(stack.typeId, hasEnchant));
    slotMap.push(i);
    slotCounts.push(stack.amount);
  }
  for (let i = slotMap.length; i < 54; i++) form.button("");
  appendShopGridCountBadges(form, slotCounts, false);

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      showUserShopMainMenu(player);
      return;
    }
    const inventorySlot = slotMap[res.selection - 2];
    if (inventorySlot === undefined) return;
    const stack = inv.getItem(inventorySlot);
    if (!stack) {
      player.sendMessage("§c선택한 아이템을 찾을 수 없습니다.");
      return;
    }
    showRegisterPriceModal(player, inventorySlot, stack);
  });
}

/* ============================================================
 * 등록 가격/수량
 * ============================================================
 */

function showRegisterPriceModal(player, inventorySlot, stack) {
  const loreLines = getItemInfoLore(stack);
  const recentTradeLines = getRecentTradeLore({
    typeId: stack.typeId,
    amount: stack.amount,
    nameTag: stack.nameTag ?? "",
    extras: serializeItemExtras(stack),
  });
  const itemName = getLiveItemDisplayName(stack);
  const hasEnchant = (stack.getComponent(ItemComponentTypes.Enchantable)?.getEnchantments()?.length ?? 0) > 0;
  const leftDetails = [
    ...loreLines,
    ...(loreLines.length > 0 ? [""] : []),
    ...recentTradeLines,
  ].join("\n");

  const form = new ModalFormData()
    .title("pa_user_shop_detail")
    .label(resolveShopIconValue(stack.typeId, hasEnchant)) // 0: 좌측 아이콘
    .label(itemName) // 1: 좌측 이름
    .label(leftDetails || "§7추가 정보가 없습니다.") // 2: 좌측 인챈트/치명타/시세
    .label("판매 정보 입력") // 3: 우측 헤더
    .slider(`판매 수량 (보유 ${stack.amount}개)`, 1, stack.amount, {
      valueStep: 1,
      defaultValue: stack.amount,
    })
    .textField("세트 가격 ()", "예: 10000", {
      defaultValue: "",
    })
    .submitButton("등록");
  form.show(player).then((res) => {
    /*
     * 등록 가격폼을 닫으면
     * 다시 등록할 아이템 목록으로 돌아감
     */

    if (res.canceled || !res.formValues) {
      showRegisterItemChest(player);
      return;
    }
    const [sellAmount, priceInput] = res.formValues.slice(-2);
    const price = Number(priceInput);
    if (!Number.isInteger(price) || price <= 0 || price > 2147483647) {
      player.sendMessage("§c가격은 1 이상 2,147,483,647 이하의 숫자로 입력해주세요.");
      return;
    }
    const items = getShopItems(player);
    if (items.length >= MAX_LISTING) {
      player.sendMessage(`§c상점에는 최대 ${MAX_LISTING}개까지만 등록할 수 있습니다.`);
      return;
    }
    const inv = player.getComponent("minecraft:inventory").container;
    const current = inv.getItem(inventorySlot);
    if (!current || current.typeId !== stack.typeId || current.amount < sellAmount) {
      player.sendMessage("§c아이템 수량이 변경되어 등록에 실패했습니다.");
      return;
    }

    const listingStack = getShopListingStack(current);

    /*
     * 인벤토리 차감 (32KB 저장 한도 초과 시 인벤토리 원복)
     */

    const prevSlotStack = current.clone();
    if (current.amount === sellAmount) {
      inv.setItem(inventorySlot, undefined);
    } else {
      current.amount -= sellAmount;
      inv.setItem(inventorySlot, current);
    }

    /*
     * 등록
     */

    items.push({
      typeId: listingStack.typeId,
      amount: sellAmount,
      price: price,
      priceMode: "set",
      nameTag: listingStack.nameTag ?? "",
      extras: serializeItemExtras(listingStack),
    });
    try {
      setShopItems(player, items);
    } catch (error) {
      items.pop();
      try { inv.setItem(inventorySlot, prevSlotStack); } catch {}
      console.warn(`[UserShop] 등록 저장 실패 (롤백됨): ${error}`);
      player.sendMessage("§c상점 저장 용량 한도를 초과하여 등록할 수 없습니다. 기존 물품을 정리한 뒤 다시 시도해주세요.");
      return;
    }

    /*
     * 닉네임 저장
     */

    addSeller(player.id, getDisplayName(player), player.name);

    /*
     * 안내 메시지
     */

    player.sendMessage([
      "§a",
      getLiveItemChatName(listingStack),
      ` §f${sellAmount}개 세트를 총 §e${formatMoney(price)} §f에 등록했습니다.`,
    ]);

    /*
     * 등록 후 다시 등록창
     */

    system.run(() => {
      showRegisterItemChest(player);
    });
  });
}

/* ============================================================
 * 다른 상점 목록
 * ============================================================
 */

function showOtherShopsList(player) {
  const sellers = getSellerList().filter((s) => s.id !== player.id);
  if (sellers.length === 0) {
    player.sendMessage("§7현재 등록된 다른 상점이 없습니다.");
    return;
  }
  const form = new ActionFormData().title("다른 상점 구경하기").body("§7구경할 상점을 선택하세요.");
  sellers.forEach((seller) => {
    const itemCount = getShopItemsById(seller.id).length;
    form.button(`§b${seller.name}§f님의 상점\n§7등록된 물품: ${itemCount}개`);
  });
  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) {
      return;
    }
    const seller = sellers[res.selection];
    if (!seller) {
      return;
    }
    showOtherShopChest(player, seller);
  });
}

/* ============================================================
 * 다른 상점 물품
 * ============================================================
 */

function showOtherShopChest(player, seller, sortIdx = 0) {
  const items = getShopItemsById(seller.id);
  if (items.length === 0) {
    player.sendMessage("§7이 상점에는 등록된 물품이 없습니다.");
    removeSeller(seller.id);
    return;
  }
  const mode = SHOP_GRID_SORT_MODES[sortIdx % SHOP_GRID_SORT_MODES.length];
  const entries = items
    .map((item, origIndex) => ({
      item,
      origIndex,
      unitPrice: item.price / Math.max(1, item.amount),
    }))
    .sort(mode.compare)
    .slice(0, 54);

  const sellerDisplayName = getSellerDisplayName(seller);
  const form = new ActionFormData()
    .title("pa_user_shop_grid")
    .button(" ") // 0: 좌상단 뒤로/나가기
    .button(`${sellerDisplayName}님의 상점`); // 1: 헤더
  for (const entry of entries) {
    const item = entry.item;
    const displayName = getShopItemDisplayName(item);
    const loreLines = getShopItemInfoLore(item);
    const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
    const hoverText = buildShopHoverRawtext(displayName, [
      ...loreLines,
      `§7수량: §f${item.amount}개`,
      `§7세트 가격: §e${formatMoney(item.price)} `,
      "§a클릭하여 상세 보기",
    ]);
    form.button(hoverText, resolveShopIconValue(item.typeId, hasEnchant));
  }
  for (let i = entries.length; i < 54; i++) form.button("");
  for (let i = 0; i < SHOP_GRID_SORT_MODES.length; i++) {
    const label = SHOP_GRID_SORT_MODES[i].label;
    form.button(i === sortIdx ? `§e▸ ${label}` : `§7${label}`);
  }
  appendShopGridCountBadges(form, entries.map((e) => e.item.amount), true);

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      showUserShopMainMenu(player);
      return;
    }
    if (res.selection >= 56 && res.selection < 56 + SHOP_GRID_SORT_MODES.length) {
      showOtherShopChest(player, seller, res.selection - 56);
      return;
    }
    const entry = entries[res.selection - 2];
    if (!entry) return;
    showBuyModal(player, seller, entry.origIndex, entry.item);
  });
}

/* ============================================================
 * 구매
 * ============================================================
 */

function showBuyModal(player, seller, itemIndex, item) {
  /*
   * 구매 폼 표시용 데이터
   */

  const displayItem = {
    ...item,
    extras: {
      ...(item.extras ?? {}),
      enchantments: (item.extras?.enchantments ?? []).map((enchantment) => {
        const rawId = String(enchantment?.id ?? "")
          .trim()
          .toLowerCase();
        const normalizedId = rawId.replace(/^minecraft:/, "");
        return {
          ...enchantment,
          id: `minecraft:${normalizedId}`,
        };
      }),
    },
  };
  const loreLines = getShopItemInfoLore(displayItem);
  const recentTradeLines = getRecentTradeLore(item);
  const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
  const leftDetails = [
    ...loreLines,
    ...(loreLines.length > 0 ? [""] : []),
    ...recentTradeLines,
  ].join("\n");
  const form = new ModalFormData()
    .title("pa_user_shop_detail")
    .label(resolveShopIconValue(item.typeId, hasEnchant)) // 0: 좌측 아이콘
    .label(getShopItemDisplayName(item)) // 1: 좌측 이름
    .label(leftDetails || "§7추가 정보가 없습니다.") // 2: 좌측 인챈트/치명타/시세
    .label("구매하기") // 3: 우측 헤더
    .header(`§7판매자: §f${getSellerDisplayName(seller)}\n§7세트 수량: §f${item.amount}개\n§7세트 총액: §e${formatMoney(item.price)} \n§7보유 골드: §f${formatMoney(getMoney(player))} `)
    .submitButton("구매하기");
  form.show(player).then((res) => {
    /*
     * 구매폼을 닫거나 취소하면
     * 다시 물품 목록으로 돌아감
     */

    if (res.canceled || !res.formValues) {
      showOtherShopChest(player, seller);
      return;
    }
    const buyAmount = item.amount;
    const totalPrice = item.price;

    /*
     * 돈 확인
     */

    if (getMoney(player) < totalPrice) {
      player.sendMessage(`§c가 부족합니다. 필요 금액: §e${formatMoney(totalPrice)} `);
      return;
    }

    /*
     * 최신 재고 확인
     */

    const latestItems = getShopItemsById(seller.id);
    const latestItem = latestItems[itemIndex];
    if (
      !latestItem ||
      latestItem.typeId !== item.typeId ||
      getShopItemSignature(latestItem) !== getShopItemSignature(item) ||
      latestItem.amount !== item.amount ||
      latestItem.price !== item.price
    ) {
      player.sendMessage("§c상품 정보가 변경되어 구매에 실패했습니다. 상품을 다시 선택해주세요.");
      return;
    }

    /*
     * 인벤토리
     */

    const inv = player.getComponent("minecraft:inventory").container;

    /*
     * 아이템 복원
     */

    const onlineSellerCheck = world.getPlayers().find((p) => p.id === seller.id);
    if (onlineSellerCheck && getMoney(onlineSellerCheck) + totalPrice > 2147483647) {
      player.sendMessage("§c판매자의 보유 골드 한도를 초과하여 구매할 수 없습니다.");
      return;
    }

    const giveStack = createShopItemStack(latestItem, buyAmount);
    if (!tryAddItemAtomic(inv, giveStack)) {
      player.sendMessage("§c인벤토리 공간이 부족합니다.");
      return;
    }

    /*
     * 재고 차감
     */

    if (latestItem.amount === buyAmount) {
      latestItems.splice(itemIndex, 1);
    } else {
      latestItem.amount -= buyAmount;
    }
    setShopItemsById(seller.id, latestItems);

    /*
     * 판매 물품이 전부 없어지면
     * 판매자 목록 제거
     */

    if (latestItems.length === 0) {
      removeSeller(seller.id);
    }

    /*
     * 돈
     */

    addMoney(player, -totalPrice);
    const onlineSeller = world.getPlayers().find((p) => p.id === seller.id);
    if (onlineSeller) {
      addMoney(onlineSeller, totalPrice);
    } else {
      queueOfflineShopPayout(seller.id, totalPrice);
    }
    recordRecentTrade(latestItem, item.price / item.amount);

    /*
     * 구매 완료
     */

    player.sendMessage([
      "§a",
      getShopItemChatName(latestItem),
      ` §f${buyAmount}개를 §e${formatMoney(totalPrice)} §f에 구매했습니다.`,
    ]);

    /*
     * 구매 성공 후
     * 남은 물품 목록으로 돌아감
     */

    if (latestItems.length > 0) {
      system.run(() => {
        showOtherShopChest(player, seller);
      });
    }
  });
}

/* ============================================================
 * 내 상점 관리
 * ============================================================
 */

function showMyShopChest(player) {
  const items = getShopItems(player);
  if (items.length === 0) {
    player.sendMessage("§7등록된 물품이 없습니다. 먼저 물품을 등록해주세요.");
    showUserShopMainMenu(player);
    return;
  }
  const form = new ActionFormData()
    .title("pa_user_shop_grid")
    .button(" ") // 0: 좌상단 뒤로/나가기
    .button("내 상점 관리"); // 1: 헤더
  const count = Math.min(items.length, 54);
  for (let index = 0; index < count; index++) {
    const item = items[index];
    const displayName = getShopItemDisplayName(item);
    const loreLines = getShopItemInfoLore(item);
    const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
    const hoverText = buildShopHoverRawtext(displayName, [
      ...loreLines,
      `§7수량: §f${item.amount}개`,
      `§7세트 가격: §e${formatMoney(item.price)} `,
      "§a클릭하여 관리",
    ]);
    form.button(hoverText, resolveShopIconValue(item.typeId, hasEnchant));
  }
  for (let i = count; i < 54; i++) form.button("");
  appendShopGridCountBadges(form, items.slice(0, count).map((it) => it.amount), false);

  form.show(player).then((res) => {
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      showUserShopMainMenu(player);
      return;
    }
    const itemIndex = res.selection - 2;
    const item = items[itemIndex];
    if (!item) return;
    showManageItemModal(player, itemIndex, item);
  });
}

/* ============================================================
 * 물품 관리
 * ============================================================
 */

function showManageItemModal(player, itemIndex, item) {
  const loreLines = getShopItemInfoLore(item);
  const recentTradeLines = getRecentTradeLore(item);
  const hasEnchant = (item.extras?.enchantments?.length ?? 0) > 0;
  const leftDetails = [
    ...loreLines,
    ...(loreLines.length > 0 ? [""] : []),
    ...recentTradeLines,
  ].join("\n");
  const form = new ModalFormData()
    .title("pa_user_shop_detail")
    .label(resolveShopIconValue(item.typeId, hasEnchant)) // 0: 좌측 아이콘
    .label(getShopItemDisplayName(item)) // 1: 좌측 이름
    .label(leftDetails || "§7추가 정보가 없습니다.") // 2: 좌측 인챈트/치명타/시세
    .label("물품 관리") // 3: 우측 헤더
    .slider(`판매 수량 (현재 ${item.amount}개)`, 1, Math.max(1, item.amount), {
      valueStep: 1,
      defaultValue: item.amount,
    })
    .textField("수정된 세트 가격 ()", "예: 10000", {
      defaultValue: String(item.price),
    })
    .toggle("§c물품 회수하기", {
      defaultValue: false,
      tooltip: "토글을 켜면 이 물품을 상점에서 제거하고 등록된 물량을 전부 돌려받습니다.",
    })
    .submitButton("수정");
  form.show(player).then((res) => {
    if (res.canceled || !res.formValues) {
      return;
    }
    const values = res.formValues;
    const recover = values.at(-1);
    const priceInput = values.at(-2);
    const newAmount = values.at(-3);
    if (
      typeof recover !== "boolean" ||
      typeof priceInput !== "string" ||
      typeof newAmount !== "number"
    ) {
      player.sendMessage("§c입력값을 읽지 못했습니다.");
      return;
    }

    /*
     * 회수
     */

    if (recover) {
      recoverShopItem(player, itemIndex, item);
      return;
    }

    /*
     * 가격
     */

    const newPrice = Number(priceInput);
    if (!Number.isInteger(newPrice) || newPrice <= 0) {
      player.sendMessage("§c가격은 1 이상의 숫자로 입력해주세요.");
      return;
    }

    /*
     * 수량
     */

    if (!Number.isInteger(newAmount) || newAmount <= 0) {
      player.sendMessage("§c판매 수량은 1개 이상이어야 합니다.");
      return;
    }
    updateShopItem(player, itemIndex, item, newAmount, newPrice);
  });
}

/* ============================================================
 * 물품 수정
 * ============================================================
 */

function updateShopItem(player, itemIndex, item, newAmount, newPrice) {
  const latestItems = getShopItems(player);
  const latestItem = latestItems[itemIndex];
  if (
    !latestItem ||
    latestItem.typeId !== item.typeId ||
    latestItem.amount !== item.amount ||
    latestItem.price !== item.price ||
    getShopItemSignature(latestItem) !== getShopItemSignature(item)
  ) {
    player.sendMessage("§c상점 정보가 변경되어 수정에 실패했습니다. 다시 시도해주세요.");
    return;
  }
  const oldAmount = latestItem.amount;
  const difference = newAmount - oldAmount;
  const inv = player.getComponent("minecraft:inventory").container;
  if (difference > 0) {
    const requiredAmount = difference;
    const available = countMatchingItems(inv, latestItem.typeId, latestItem);
    if (available < requiredAmount) {
      player.sendMessage(`§c수량을 늘리려면 같은 물품이 ${requiredAmount}개 더 필요합니다.`);
      return;
    }
    const removed = removeMatchingItems(inv, latestItem.typeId, latestItem, requiredAmount);
    if (!removed) {
      player.sendMessage("§c인벤토리에서 아이템을 차감하지 못했습니다.");
      return;
    }
  }
  if (difference < 0) {
    const returnAmount = Math.abs(difference);
    const returnStack = createShopItemStack(latestItem, returnAmount);
    if (!tryAddItemAtomic(inv, returnStack)) {
      player.sendMessage("§c인벤토리 공간이 부족하여 수량을 수정할 수 없습니다.");
      return;
    }
  }
  latestItem.amount = newAmount;
  latestItem.price = newPrice;
  setShopItems(player, latestItems);
  player.sendMessage([
    "§a",
    getShopItemChatName(latestItem),
    " §f물품 정보를 수정했습니다.\n",
    `§7수량: §f${oldAmount}개 §7→ §f${newAmount}개\n`,
    `§7세트 가격: §e${formatMoney(item.price)}  §7→ §e${formatMoney(newPrice)} `,
  ]);
}

/* ============================================================
 * 물품 회수
 * ============================================================
 */

function recoverShopItem(player, itemIndex, item) {
  const latestItems = getShopItems(player);
  const latestItem = latestItems[itemIndex];
  if (
    !latestItem ||
    latestItem.typeId !== item.typeId ||
    latestItem.amount !== item.amount ||
    latestItem.price !== item.price ||
    getShopItemSignature(latestItem) !== getShopItemSignature(item)
  ) {
    player.sendMessage("§c상점 정보가 변경되어 회수에 실패했습니다. 다시 시도해주세요.");
    return;
  }
  const inv = player.getComponent("minecraft:inventory").container;
  const recoverStack = createShopItemStack(latestItem, latestItem.amount);
  if (!tryAddItemAtomic(inv, recoverStack)) {
    player.sendMessage("§c인벤토리 공간이 부족하여 물품을 회수할 수 없습니다.");
    return;
  }

  /*
   * 상점에서 제거
   */

  latestItems.splice(itemIndex, 1);
  setShopItems(player, latestItems);

  /*
   * 상점이 비었으면 판매자 제거
   */

  if (latestItems.length === 0) {
    removeSeller(player.id);
  }
  player.sendMessage([
    "§a",
    getShopItemChatName(latestItem),
    ` §f${latestItem.amount}개를 회수했습니다.`,
  ]);
}

/* ============================================================
 * 인벤토리 동일 아이템 수량
 * ============================================================
 */

function countMatchingItems(inv, typeId, shopItem) {
  let total = 0;
  for (let i = 0; i < inv.size; i++) {
    const stack = inv.getItem(i);
    if (!stack || stack.typeId !== typeId) {
      continue;
    }
    if (!isSameShopItem(stack, shopItem)) {
      continue;
    }
    total += stack.amount;
  }
  return total;
}

/* ============================================================
 * 인벤토리 동일 아이템 제거
 * ============================================================
 */

function removeMatchingItems(inv, typeId, shopItem, amount) {
  let remaining = amount;
  for (let i = 0; i < inv.size && remaining > 0; i++) {
    const stack = inv.getItem(i);
    if (!stack || stack.typeId !== typeId) {
      continue;
    }
    if (!isSameShopItem(stack, shopItem)) {
      continue;
    }
    const removeAmount = Math.min(stack.amount, remaining);
    if (removeAmount >= stack.amount) {
      inv.setItem(i, undefined);
    } else {
      stack.amount -= removeAmount;
      inv.setItem(i, stack);
    }
    remaining -= removeAmount;
  }
  return remaining === 0;
}

/* ============================================================
 * 동일 아이템 확인
 * ============================================================
 */

function isSameShopItem(stack, shopItem) {
  /*
   * 이름
   */

  if ((stack.nameTag ?? "") !== (shopItem.nameTag ?? "")) {
    return false;
  }

  /*
   * 내구도
   */

  const expectedDurability = Number(shopItem.extras?.durability ?? 0);
  try {
    const durability = stack.getComponent(ItemComponentTypes.Durability);
    if (durability) {
      if (durability.damage !== expectedDurability) {
        return false;
      }
    } else if (shopItem.extras?.durability != null) {
      return false;
    }
  } catch {
    if (shopItem.extras?.durability != null) {
      return false;
    }
  }

  /*
   * Dynamic Property
   */

  const shopDynamicProps = shopItem.extras?.dynamicProps ?? {};
  for (const [key, expectedValue] of Object.entries(shopDynamicProps)) {
    const actualValue = stack.getDynamicProperty(key);
    if (actualValue !== expectedValue) {
      return false;
    }
  }

  /*
   * Lore
   */

  const shopLore = shopItem.extras?.lore ?? [];
  const stackLore = stack.getLore();
  if (shopLore.length !== stackLore.length) {
    return false;
  }
  for (let i = 0; i < shopLore.length; i++) {
    if (shopLore[i] !== stackLore[i]) {
      return false;
    }
  }

  /*
   * 포션
   */

  const shopPotion = shopItem.extras?.potion;
  if (shopPotion) {
    try {
      const potion = stack.getComponent(ItemComponentTypes.Potion);
      if (!potion) {
        return false;
      }
      const actualEffectId = potion.potionEffectType?.id ?? "";
      const actualDeliveryId = potion.potionDeliveryType?.id ?? "";
      if (actualEffectId !== shopPotion.effectId) {
        return false;
      }
      if (actualDeliveryId !== shopPotion.deliveryId) {
        return false;
      }
    } catch {
      return false;
    }
  }

  /*
   * 인챈트
   */

  const shopEnchantments = shopItem.extras?.enchantments ?? [];
  try {
    const enchantable = stack.getComponent(ItemComponentTypes.Enchantable);
    const actualEnchantments = enchantable ? enchantable.getEnchantments() : [];
    if (actualEnchantments.length !== shopEnchantments.length) {
      return false;
    }
    for (const saved of shopEnchantments) {
      const savedId = String(saved.id ?? "")
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, "");
      const actual = actualEnchantments.find((enchantment) => {
        const actualId = String(enchantment?.type?.id ?? "")
          .trim()
          .toLowerCase()
          .replace(/^minecraft:/, "");
        return actualId === savedId;
      });
      if (!actual) {
        return false;
      }
      if (Number(actual.level) !== Number(saved.level)) {
        return false;
      }
    }
  } catch {
    if (shopEnchantments.length > 0) {
      return false;
    }
  }
  return true;
}

/* ============================================================
 * 화폐
 * ============================================================
 */

export function getMoney(player) {
  const objective = world.scoreboard.getObjective(MONEY_OBJECTIVE);
  if (!objective) {
    return 0;
  }
  try {
    return objective.getScore(player) ?? 0;
  } catch {
    return 0;
  }
}

export function addMoney(player, amount) {
  const objective = world.scoreboard.getObjective(MONEY_OBJECTIVE);
  if (!objective) {
    return;
  }
  objective.setScore(player, getMoney(player) + amount);
}



/* ============================================================
 * 인벤토리 원자적 삽입 및 오프라인 판매자 대금 정산
 * ============================================================ */

const SHOP_PENDING_GOLD_PREFIX = "userShop:pendingGold:";

function tryAddItemAtomic(inv, stack) {
  const snapshot = [];
  for (let i = 0; i < inv.size; i++) {
    const cur = inv.getItem(i);
    snapshot.push(cur ? cur.clone() : undefined);
  }
  const leftover = inv.addItem(stack);
  if (leftover) {
    for (let i = 0; i < inv.size; i++) {
      inv.setItem(i, snapshot[i]);
    }
    return false;
  }
  return true;
}

function queueOfflineShopPayout(sellerId, amount) {
  if (!sellerId || !Number.isFinite(amount) || amount <= 0) return;
  const key = SHOP_PENDING_GOLD_PREFIX + sellerId;
  const current = Number(world.getDynamicProperty(key) ?? 0);
  world.setDynamicProperty(key, Math.min(2147483647, Math.max(0, current) + amount));
}

function flushOfflineShopPayout(player) {
  if (!player?.isValid) return;
  const key = SHOP_PENDING_GOLD_PREFIX + player.id;
  const pending = Number(world.getDynamicProperty(key) ?? 0);
  if (!Number.isFinite(pending) || pending <= 0) return;
  const currentMoney = getMoney(player);
  const payable = Math.min(pending, Math.max(0, 2147483647 - currentMoney));
  if (payable <= 0) return;
  addMoney(player, payable);
  const remaining = pending - payable;
  world.setDynamicProperty(key, remaining > 0 ? remaining : undefined);
  player.sendMessage(`§a[유저상점] 오프라인 중 판매된 수익 §e${formatMoney(payable)} §a이(가) 지급되었습니다.`);
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) system.run(() => flushOfflineShopPayout(player));
});
