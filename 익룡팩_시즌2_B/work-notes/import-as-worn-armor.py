"""Connect worn player armor to the same A&S SP2 assets as the preview."""
import copy
import json
import sys
import zipfile
from pathlib import Path

rp = Path(sys.argv[2])
z = zipfile.ZipFile(sys.argv[1])
geos = {}
attachments = {}
for name in z.namelist():
    if not name.startswith('A&S/subpacks/SP2/') or not name.endswith('.json'):
        continue
    if '/models/' in name:
        for geo in json.loads(z.read(name)).get('minecraft:geometry', []):
            geos[geo['description']['identifier']] = geo
    elif '/attachables/' in name:
        d = json.loads(z.read(name))['minecraft:attachable']['description']
        attachments[d['identifier']] = d

def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')

parts = {'helmet':'head', 'chestplate':'chest', 'leggings':'legs', 'boots':'feet'}
armors = ['leather','copper','iron','chainmail','golden','diamond','netherite']
models = []
controllers = {}
for armor in armors:
    for item, part in parts.items():
        path = rp / f'attachables/{armor}_{item}.player.json'
        template = path if path.exists() else rp / f'attachables/iron_{item}.player.json'
        data = json.loads(template.read_text(encoding='utf-8-sig'))
        d = data['minecraft:attachable']['description']
        d['identifier'] = f'minecraft:{armor}_{item}.player'
        d['item'] = {f'minecraft:{armor}_{item}': "query.is_owner_identifier_any('minecraft:player')"}
        src = attachments[d['identifier']]
        # Retain the local item matching rule, offset animation and parent setup.
        for overlay in (False, True):
            key = ('mocaaj' if armor == 'leather' else 'ttywjo') if overlay else 'default'
            geo = copy.deepcopy(geos[src['geometry'][key]])
            identifier = f'geometry.pa.as_worn.{armor}_{item}' + ('_trim' if overlay else '')
            geo['description']['identifier'] = identifier
            for bone in geo['bones']:
                if armor == 'leather' and not overlay and not bone['name'].startswith('d62l96j'):
                    bone.pop('cubes', None)
                if overlay:
                    for cube in bone.get('cubes', []):
                        cube['inflate'] = cube.get('inflate', 0) + 0.025
            models.append(geo)
            d['geometry']['pa_trim' if overlay else 'default'] = identifier
        d['textures']['default'] = f'textures/pa/trim_preview/as/{armor}'
        for alias, value in list(d['textures'].items()):
            if alias.startswith('pa_') and value.startswith('textures/pa/trim_skins/'):
                d['textures'][alias] = value.replace('textures/pa/trim_skins/', 'textures/pa/trim_preview/as/trims/')
        # Baked leather atlas already contains its brown base color.
        d['scripts']['pre_animation'] = [
            f"variable.pa_trim_index = context.owning_entity->query.property('pa:trim_{part}');"
        ]
        d['render_controllers'] = [
            'controller.render.pa.as_worn_base',
            {f'controller.render.pa.as_worn_trim_{item}': 'variable.pa_trim_index > 0'}
        ]
        write(path, data)

old = json.loads((rp / 'render_controllers/pa_trim_skins.render_controllers.json').read_text(encoding='utf-8-sig'))['render_controllers']
controllers['controller.render.pa.as_worn_base'] = {
    'geometry':'Geometry.default',
    'textures':['Texture.default', 'Texture.enchanted'],
    'materials':[{'*':'variable.is_enchanted ? Material.enchanted : Material.default'}]
}
for item in parts:
    controller = copy.deepcopy(old[f'controller.render.pa.trim_{item}'])
    controller['textures'] = ['Array.pa_trim[math.clamp(variable.pa_trim_index - 1, 0, 179)]']
    controllers[f'controller.render.pa.as_worn_trim_{item}'] = controller
write(rp / 'models/entity/pa_as_worn_armor.geo.json', {'format_version':'1.12.0', 'minecraft:geometry':models})
write(rp / 'render_controllers/pa_as_worn_armor.render_controllers.json', {'format_version':'1.8.0','render_controllers':controllers})
print('Connected 28 worn armor attachables, 56 geometries and owner-synchronized trim/hide properties.')
