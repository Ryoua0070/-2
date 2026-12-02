import { EnchantmentType, EquipmentSlot, ItemStack, system, world } from "@minecraft/server";

const PROPERTY = "estex:hide_armor";
const SNAPSHOT = "pa:armor_hide_snapshot";
const PERSISTENT_PROPERTY = "pa:armor_hidden_setting";
const LEGACY_SOURCE_MARKER = "pa:armor_hide_source";
const LEGACY_TOKEN_MARKER = "pa:armor_hide_token";
const ARMOR_SLOTS = [
  [EquipmentSlot.Head, "helmet"],
  [EquipmentSlot.Chest, "chestplate"],
  [EquipmentSlot.Legs, "leggings"],
  [EquipmentSlot.Feet, "boots"],
];
const HIDE_TYPES = new Map();
for (const material of ["leather", "copper", "iron", "chainmail", "golden", "diamond", "netherite"]) {
  for (const part of ["helmet", "chestplate", "leggings", "boots"]) {
    HIDE_TYPES.set(`minecraft:${material}_${part}`, `pa:invisible_${material}_${part}`);
  }
}
const VISIBLE_TYPES = new Map([...HIDE_TYPES].map(([visible, hidden]) => [hidden, visible]));

function captureItem(item) {
  const data = { typeId: item.typeId };
  try { if (item.nameTag !== undefined) data.nameTag = item.nameTag; } catch {}
  try { data.lore = item.getLore(); } catch {}
  try { data.lockMode = item.lockMode; } catch {}
  try { data.keepOnDeath = item.keepOnDeath; } catch {}
  try { data.canDestroy = item.getCanDestroy(); } catch {}
  try { data.canPlaceOn = item.getCanPlaceOn(); } catch {}
  try {
    const durability = item.getComponent("minecraft:durability");
    if (durability) data.damage = durability.damage;
  } catch {}
  try {
    const enchantable = item.getComponent("minecraft:enchantable");
    data.enchantments = (enchantable?.getEnchantments() ?? []).map(({ type, level }) => ({
      id: type.id,
      level,
    }));
  } catch {}
  try {
    const dyeable = item.getComponent("minecraft:dyeable");
    if (dyeable?.color) data.dyeColor = dyeable.color;
  } catch {}
  try {
    data.dynamicProperties = Object.fromEntries(
      item.getDynamicPropertyIds().map(id => [id, item.getDynamicProperty(id)])
    );
  } catch {}
  return data;
}

function restoreItem(data) {
  const item = new ItemStack(data.typeId, 1);
  try { if (data.nameTag !== undefined) item.nameTag = data.nameTag; } catch {}
  try { if (Array.isArray(data.lore) && data.lore.length) item.setLore(data.lore); } catch {}
  try { if (data.lockMode !== undefined) item.lockMode = data.lockMode; } catch {}
  try { if (data.keepOnDeath !== undefined) item.keepOnDeath = data.keepOnDeath; } catch {}
  try { if (data.canDestroy?.length) item.setCanDestroy(data.canDestroy); } catch {}
  try { if (data.canPlaceOn?.length) item.setCanPlaceOn(data.canPlaceOn); } catch {}
  try {
    const durability = item.getComponent("minecraft:durability");
    if (durability && Number.isInteger(data.damage)) durability.damage = Math.min(data.damage, durability.maxDurability);
  } catch {}
  try {
    const enchantable = item.getComponent("minecraft:enchantable");
    for (const enchantment of data.enchantments ?? []) {
      try { enchantable?.addEnchantment({ type: new EnchantmentType(enchantment.id), level: enchantment.level }); } catch {}
    }
  } catch {}
  try {
    if (data.dyeColor) {
      const dyeable = item.getComponent("minecraft:dyeable");
      if (dyeable) dyeable.color = data.dyeColor;
    }
  } catch {}
  try { item.setDynamicProperties(data.dynamicProperties ?? {}); } catch {}
  return item;
}

function restoreHiddenStack(hidden) {
  if (!hidden || !VISIBLE_TYPES.has(hidden.typeId)) return undefined;
  try {
    const raw = hidden.getDynamicProperty(SNAPSHOT);
    if (typeof raw !== "string") return undefined;
    const data = JSON.parse(raw);
    if (data.typeId !== VISIBLE_TYPES.get(hidden.typeId)) return undefined;
    return restoreItem(data);
  } catch {
    return undefined;
  }
}

function makeHiddenItem(original, hiddenType) {
  const data = captureItem(original);
  const hidden = new ItemStack(hiddenType, 1);
  try {
    const from = original.getComponent("minecraft:durability");
    const to = hidden.getComponent("minecraft:durability");
    if (from && to) to.damage = Math.min(from.damage, to.maxDurability);
  } catch {}
  try {
    const from = original.getComponent("minecraft:enchantable");
    const to = hidden.getComponent("minecraft:enchantable");
    for (const enchantment of from?.getEnchantments() ?? []) {
      try { to?.addEnchantment(enchantment); } catch {}
    }
  } catch {}
  hidden.setDynamicProperty(SNAPSHOT, JSON.stringify(data));
  return hidden;
}

function hideArmor(player, equippable) {
  const swaps = ARMOR_SLOTS.flatMap(([slot]) => {
    const original = equippable.getEquipment(slot);
    const hiddenType = original && HIDE_TYPES.get(original.typeId);
    return hiddenType ? [{ slot, original, hidden: makeHiddenItem(original, hiddenType) }] : [];
  });
  const changed = [];
  try {
    for (const swap of swaps) {
      equippable.setEquipment(swap.slot, swap.hidden);
      changed.push(swap);
    }
    return true;
  } catch (error) {
    for (const swap of changed.reverse()) {
      try { equippable.setEquipment(swap.slot, swap.original); } catch {}
    }
    player.sendMessage(`§c갑옷을 숨기지 못했습니다: ${error.message ?? error}`);
    return false;
  }
}

function showArmor(player, equippable, container) {
  const swaps = [];
  for (const [slot] of ARMOR_SLOTS) {
    const hidden = equippable.getEquipment(slot);
    if (!hidden || !VISIBLE_TYPES.has(hidden.typeId)) continue;
    const raw = hidden.getDynamicProperty(SNAPSHOT);
    try {
      if (typeof raw === "string") {
        const data = JSON.parse(raw);
        if (VISIBLE_TYPES.get(hidden.typeId) !== data.typeId) continue;
        swaps.push({ slot, hidden, original: restoreItem(data) });
        continue;
      }

      // Restore items hidden by the previous inventory-stash implementation.
      const token = hidden.getDynamicProperty(LEGACY_TOKEN_MARKER);
      if (typeof token !== "string" || !container) continue;
      for (let i = 0; i < container.size; i++) {
        const stashed = container.getItem(i);
        if (stashed?.getDynamicProperty(LEGACY_SOURCE_MARKER) !== token) continue;
        const original = stashed.clone();
        original.setDynamicProperty(LEGACY_SOURCE_MARKER, undefined);
        swaps.push({ slot, hidden, original, stashedSlot: i });
        break;
      }
    } catch (error) {
      console.warn(`[ArmorVisibility] 원래 갑옷 복구 데이터 오류: ${error}`);
    }
  }

  const changed = [];
  try {
    for (const swap of swaps) {
      equippable.setEquipment(swap.slot, swap.original);
      if (swap.stashedSlot !== undefined) container.setItem(swap.stashedSlot, undefined);
      changed.push(swap);
    }
    return true;
  } catch (error) {
    for (const swap of changed.reverse()) {
      try { equippable.setEquipment(swap.slot, swap.hidden); } catch {}
    }
    player.sendMessage(`§c원래 갑옷을 복구하지 못했습니다: ${error.message ?? error}`);
    return false;
  }
}

export function setArmorHidden(player, hidden) {
  const equippable = player.getComponent("minecraft:equippable");
  const container = player.getComponent("minecraft:inventory")?.container;
  if (!equippable || !container) return false;
  const succeeded = hidden
    ? hideArmor(player, equippable)
    : showArmor(player, equippable, container);
  if (succeeded) {
    player.setProperty(PROPERTY, hidden);
    player.setDynamicProperty(PERSISTENT_PROPERTY, hidden);
  }
  return succeeded;
}

// Player entity properties reset on a fresh join; retain this preference on the player data.
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  system.run(() => {
    try {
      const saved = player.getDynamicProperty(PERSISTENT_PROPERTY);
      const hidden = typeof saved === "boolean" ? saved : player.getProperty(PROPERTY) === true;
      if (typeof saved !== "boolean") player.setDynamicProperty(PERSISTENT_PROPERTY, hidden);
      setArmorHidden(player, hidden);
    } catch (error) {
      console.warn(`[ArmorVisibility] 접속 시 설정 복구 실패: ${error}`);
    }
  });
});

// Re-hide vanilla armor when it is equipped while the preference is enabled.
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    try {
      const hidden = player.getDynamicProperty(PERSISTENT_PROPERTY) === true
        || player.getProperty(PROPERTY) === true;
      if (!hidden) continue;
      const equippable = player.getComponent("minecraft:equippable");
      if (equippable) hideArmor(player, equippable);
    } catch (error) {
      console.warn(`[ArmorVisibility] 장착 갑옷 숨김 동기화 실패: ${error}`);
    }
  }
}, 5);

// If a hidden armor piece is moved into the regular inventory, replace it with its saved original.
world.afterEvents.playerInventoryItemChange.subscribe(({ player, slot, itemStack }) => {
  if (!restoreHiddenStack(itemStack)) return;
  system.run(() => {
    try {
      const container = player.getComponent("minecraft:inventory")?.container;
      const current = container?.getItem(slot);
      const restored = restoreHiddenStack(current);
      if (restored) container.setItem(slot, restored);
    } catch (error) {
      console.warn(`[ArmorVisibility] 인벤토리 갑옷 복구 실패: ${error}`);
    }
  });
});

// Replace hidden drops immediately so nearby hoppers cannot collect the custom item first.
world.afterEvents.entityItemDrop.subscribe((event) => {
  let droppedItems = event?.items;
  if (!droppedItems || typeof droppedItems.length !== "number") {
    // Some Bedrock builds expose the drop event without its documented items array.
    const source = event?.entity;
    try {
      const nearbyItems = source?.dimension?.getEntities({
        type: "minecraft:item",
        location: source.location,
        maxDistance: 3,
      });
      droppedItems = nearbyItems && typeof nearbyItems.length === "number" ? nearbyItems : [];
    } catch {
      droppedItems = [];
    }
  }
  for (let index = 0; index < droppedItems.length; index++) {
    const dropped = droppedItems[index];
    try {
      const hidden = dropped.getComponent("minecraft:item")?.itemStack;
      const restored = restoreHiddenStack(hidden);
      if (!restored) continue;
      const replacement = dropped.dimension.spawnItem(restored, dropped.location);
      try { replacement.setVelocity(dropped.getVelocity()); } catch {}
      dropped.remove();
    } catch (error) {
      console.warn(`[ArmorVisibility] 버린 갑옷 복구 실패: ${error}`);
    }
  }
});
