import { ItemStack, EquipmentSlot, system } from '@minecraft/server';
import { SKIN_SWORD_MAPS, CLOCK_SWORD_ORIGINALS, originalSwordType } from './clockSwordTypes.js';

// Always copy LIVE state, never a snapshot from before combat/reforging.
// Build completely before replacing the source slot. A failed copy leaves it intact.
export function copySwordAs(source, typeId) {
  const target = new ItemStack(typeId, source.amount);
  if (source.nameTag !== undefined) target.nameTag = source.nameTag;
  target.setLore(source.getLore());
  target.lockMode = source.lockMode;
  target.keepOnDeath = source.keepOnDeath;
  target.setCanDestroy(source.getCanDestroy());
  target.setCanPlaceOn(source.getCanPlaceOn());
  const from = source.getComponent('minecraft:durability');
  const to = target.getComponent('minecraft:durability');
  if (!from || !to || from.maxDurability !== to.maxDurability) {
    throw new Error(`Durability mismatch: ${source.typeId} (${from?.maxDurability}) -> ${typeId} (${to?.maxDurability})`);
  }
  to.damage = from.damage;
  const enchants = source.getComponent('minecraft:enchantable')?.getEnchantments() ?? [];
  const enchantable = target.getComponent('minecraft:enchantable');
  if (!enchantable) throw new Error(`Missing enchantable: ${typeId}`);
  for (const enchant of enchants) enchantable.addEnchantment(enchant);
  for (const key of source.getDynamicPropertyIds()) target.setDynamicProperty(key, source.getDynamicProperty(key));
  return target;
}

const reported = new Set();
export function syncClockSwords(player, equipment, skinIndex) {
  const inventory = player.getComponent('minecraft:inventory')?.container;
  if (!inventory) return;
  try {
    const activeMap = SKIN_SWORD_MAPS.get(skinIndex);
    for (let slot = 0; slot < inventory.size; slot++) {
      const item = inventory.getItem(slot);
      if (!item) continue;
      const selected = slot === player.selectedSlotIndex && activeMap;
      const orig = originalSwordType(item.typeId);
      const targetType = selected ? activeMap.get(orig) : CLOCK_SWORD_ORIGINALS.get(item.typeId);
      if (targetType && targetType !== item.typeId) inventory.setItem(slot, copySwordAs(item, targetType));
    }
    const offhand = equipment?.getEquipment(EquipmentSlot.Offhand);
    const type = offhand && CLOCK_SWORD_ORIGINALS.get(offhand.typeId);
    if (type) equipment.setEquipment(EquipmentSlot.Offhand, copySwordAs(offhand, type));
    reported.delete(player.id);
  } catch (error) {
    if (!reported.has(player.id)) {
      reported.add(player.id);
      console.warn(`[ClockSword] Conversion stopped without replacing the failed item: ${error}`);
      player.sendMessage('§c전용 검 전환에 실패했습니다. 원본 아이템을 보존했습니다. 콘텐츠 로그를 확인해주세요.');
    }
  }
}

system.beforeEvents.startup.subscribe(({ itemComponentRegistry }) => {
  itemComponentRegistry.registerCustomComponent('pa:clock_sword_wear', {
    // Engine applies durability chance/Unbreaking. Sword attacks cost one use.
    onBeforeDurabilityDamage(event) { event.durabilityDamage = Math.min(event.durabilityDamage, 1); },
    onMineBlock(event) {
      const player = event.source;
      if (player?.typeId !== 'minecraft:player' || player.getGameMode() === 'Creative') return;
      const eq = player.getComponent('minecraft:equippable');
      const item = eq?.getEquipment(EquipmentSlot.Mainhand);
      if (!item || item.typeId !== event.itemStack?.typeId) return;
      const durability = item.getComponent('minecraft:durability');
      const level = item.getComponent('minecraft:enchantable')?.getEnchantment('unbreaking')?.level ?? 0;
      let loss = 0;
      for (let i=0;i<2;i++) if (Math.random() < 1/(level+1)) loss++;
      if (!loss) return;
      if (durability.damage + loss >= durability.maxDurability) {
        eq.setEquipment(EquipmentSlot.Mainhand, undefined);
        player.playSound('random.break');
      } else {
        durability.damage += loss;
        eq.setEquipment(EquipmentSlot.Mainhand, item);
      }
    }
  });
});
