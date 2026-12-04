// HUD protocol and icon table adapted from kazuya's DurabilityHUD v1.1.0.
// Rendering uses the supplied resource-pack UI; transport is shared with currency.js.
import { EquipmentSlot, PlatformType, system } from "@minecraft/server";
import { CELL_ICONS, FALLBACK, NO_ICON } from "./durabilityHudIcons.js";

const SLOTS = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs,
  EquipmentSlot.Feet, EquipmentSlot.Offhand, EquipmentSlot.Mainhand];
const ICONS = CELL_ICONS.map(names => new Set(names));
const HUD_ENABLED_PROPERTY = "pa:durability_hud_enabled";

export function isDurabilityHudEnabled(player) {
  return player.getDynamicProperty(HUD_ENABLED_PROPERTY) !== false;
}

export function setDurabilityHudEnabled(player, enabled) {
  player.setDynamicProperty(HUD_ENABLED_PROPERTY, enabled);
}

function iconFor(item, index) {
  const name = item.typeId.replace(/^minecraft:|^pa:invisible_|^pa:(?:clock|moon|dragon)_/, "");
  return ICONS[index].has(name) ? name : FALLBACK[index];
}

export function buildDurabilityHudFields(player, state) {
  const enabled = isDurabilityHudEnabled(player);
  const eq = enabled ? player.getComponent("minecraft:equippable") : undefined;
  if (state.hudPlatform === undefined) {
    state.hudPlatform = player.clientSystemInfo.platformType === PlatformType.Mobile ? "mobile" : "desktop";
  }
  const fields = [["dhudL:", state.hudPlatform]];
  state.durabilityNumbers ??= [];
  for (let index = 0; index < 7; index++) {
    let icon = NO_ICON;
    let number = "#" + (state.durabilityNumbers[index] ?? "§f-");
    if (enabled && index < 6) {
      const item = eq?.getEquipment(SLOTS[index]);
      const durability = item?.getComponent("minecraft:durability");
      if (durability && durability.maxDurability > 0) {
        const max = durability.maxDurability;
        const left = Math.max(0, max - durability.damage);
        const ratio = left / max;
        const color = ratio > 0.5 ? "§a" : ratio > 0.25 ? "§e" : "§c";
        icon = iconFor(item, index);
        number = `${color}${left}/${max} (${Math.ceil(ratio * 100)}%)${ratio <= 0.1 ? "!" : ""}`;
      }
    } else if (enabled) {
      const hand = eq?.getEquipment(EquipmentSlot.Mainhand);
      if (hand?.typeId === "minecraft:bow" || hand?.typeId === "minecraft:crossbow") {
        const now = system.currentTick;
        if (state.arrowCount === undefined || now - (state.arrowCheckedTick ?? -100) >= 10) {
          let count = 0;
          const inventory = player.getComponent("minecraft:inventory")?.container;
          for (let slot = 0; slot < (inventory?.size ?? 0); slot++) {
            const item = inventory.getItem(slot);
            if (item?.typeId === "minecraft:arrow") count += item.amount;
          }
          const offhand = eq?.getEquipment(EquipmentSlot.Offhand);
          if (offhand?.typeId === "minecraft:arrow") count += offhand.amount;
          state.arrowCount = count;
          state.arrowCheckedTick = now;
        }
        const count = state.arrowCount;
        icon = "arrow";
        number = `${count === 0 ? "§c" : count < 16 ? "§e" : "§f"}${count}${count === 0 ? "!" : ""}`;
      }
    }
    if (icon !== NO_ICON) state.durabilityNumbers[index] = number;
    fields.push([`dhudT${index}:`, icon], [`dhudN${index}:`, number]);
  }
  return fields;
}
