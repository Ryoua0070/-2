"""Restore the existing wearable invisible-armor items and leather dyeing."""
import json
import sys
from pathlib import Path

rp = Path(sys.argv[1])
bp = Path(sys.argv[2])
parts = {'helmet':'head', 'chestplate':'chest', 'leggings':'legs', 'boots':'feet'}
materials = ['leather','copper','iron','chainmail','golden','diamond','netherite']

for material in materials:
    for item, part in parts.items():
        path = rp / f'attachables/{material}_{item}.player.json'
        if not path.exists():
            continue
        d = json.loads(path.read_text(encoding='utf-8-sig'))['minecraft:attachable']['description']
        d['scripts']['pre_animation'] = [
            f"variable.pa_trim_index = context.owning_entity->query.property('pa:trim_{part}');"
        ]
        d['render_controllers'] = [
            'controller.render.pa.as_worn_base',
            {f'controller.render.pa.as_worn_trim_{item}': 'variable.pa_trim_index > 0'}
        ]
        if material == 'leather':
            d['materials']['default'] = 'armor_leather'
            d['materials']['enchanted'] = 'armor_leather_enchanted'
        path.write_text(json.dumps({'format_version':'1.10.0','minecraft:attachable':{'description':d}}, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')

rc_path = rp / 'render_controllers/pa_as_worn_armor.render_controllers.json'
rc = json.loads(rc_path.read_text(encoding='utf-8-sig'))
rc['render_controllers']['controller.render.pa.as_worn_base']['materials'] = [
    {'*':'variable.is_enchanted ? Material.enchanted : Material.default'}
]
for name, controller in rc['render_controllers'].items():
    if name.startswith('controller.render.pa.as_worn_trim_'):
        controller['textures'] = ['Array.pa_trim[math.clamp(variable.pa_trim_index - 1, 0, 179)]']
rc_path.write_text(json.dumps(rc, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')

player_path = bp / 'entities/player.json'
player = json.loads(player_path.read_text(encoding='utf-8-sig'))
player['minecraft:entity']['description']['properties'].pop('estex:hide_armor', None)
player_path.write_text(json.dumps(player, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')

manifest_path = rp / 'manifest.json'
manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
manifest['header']['version'] = [1,0,2]
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print('Restored invisible-armor item rendering and leather armor dye materials.')
