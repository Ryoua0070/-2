export const CLOCK_SWORD_MATERIALS = ['wooden', 'stone', 'copper', 'iron', 'golden', 'diamond', 'netherite'];
export const CLOCK_SWORD_TYPES = new Map(CLOCK_SWORD_MATERIALS.map(m => [`minecraft:${m}_sword`, `pa:clock_${m}_sword`]));
export const MOON_SPEAR_TYPES = new Map(CLOCK_SWORD_MATERIALS.map(m => [`minecraft:${m}_spear`, `pa:moon_${m}_spear`]));
export const DRAGON_AXE_TYPES = new Map(CLOCK_SWORD_MATERIALS.map(m => [`minecraft:${m}_axe`, `pa:dragon_${m}_axe`]));
export const SKIN_SWORD_MAPS = new Map([
  [8, CLOCK_SWORD_TYPES],
  [11, MOON_SPEAR_TYPES],
  [12, DRAGON_AXE_TYPES],
]);
export const CLOCK_SWORD_ORIGINALS = new Map([
  ...[...CLOCK_SWORD_TYPES].map(([a, b]) => [b, a]),
  ...[...MOON_SPEAR_TYPES].map(([a, b]) => [b, a]),
  ...[...DRAGON_AXE_TYPES].map(([a, b]) => [b, a]),
]);
export function originalSwordType(typeId) { return CLOCK_SWORD_ORIGINALS.get(typeId) ?? typeId; }
