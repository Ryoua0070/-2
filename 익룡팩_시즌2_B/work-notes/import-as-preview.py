"""Adapt the supplied A&S SP2 armor assets to the private trim preview entity.

Usage: python import-as-preview.py path/to/A&S.zip resource_pack_path
Only preview assets are changed; source pack assets remain in the archive.
"""
import copy
import io
import json
import sys
import zipfile
from pathlib import Path
from PIL import Image

archive = zipfile.ZipFile(sys.argv[1])
rp = Path(sys.argv[2])
names = set(archive.namelist())
prefixes = ['A&S/subpacks/SP2/', 'A&S/']

def source(path):
    for prefix in prefixes:
        if prefix + path in names:
            return archive.read(prefix + path)
    raise FileNotFoundError(path)

def png(path):
    return Image.open(io.BytesIO(source(path))).convert('RGBA')

def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

geometries = {}
attachments = {}
for prefix in reversed(prefixes):
    for name in sorted(names):
        if not name.startswith(prefix) or not name.endswith('.json'):
            continue
        relative = name[len(prefix):]
        if relative.startswith('models/'):
            data = json.loads(archive.read(name))
            for geo in data.get('minecraft:geometry', []):
                geometries[geo['description']['identifier']] = geo
        elif relative.startswith('attachables/'):
            data = json.loads(archive.read(name))
            desc = data.get('minecraft:attachable', {}).get('description', {})
            attachments[desc.get('identifier')] = desc

client_path = rp / 'entity/trim_preview.entity.json'
rc_path = rp / 'render_controllers/pa_trim_preview.render_controllers.json'
client = json.loads(client_path.read_text(encoding='utf-8-sig'))
controllers = json.loads(rc_path.read_text(encoding='utf-8-sig'))
desc = client['minecraft:client_entity']['description']
rcs = controllers['render_controllers']
armors = ['leather', 'copper', 'iron', 'chainmail', 'golden', 'diamond', 'netherite']
parts = {'head': 'helmet', 'chest': 'chestplate', 'legs': 'leggings', 'feet': 'boots'}
anchors = {'head': [0,24,0], 'body': [0,24,0], 'leftarm': [5,22,0],
           'rightarm': [-5,22,0], 'leftleg': [1.9,12,0], 'rightleg': [-1.9,12,0]}
models = []
records = []

def translate(vector, offset):
    return [round(a+b, 6) for a,b in zip(vector, offset)]

def adapt(geo_id, new_id, overlay=False, leather_base=False):
    geo = copy.deepcopy(geometries[geo_id])
    geo['description'].update(identifier=new_id, visible_bounds_width=4,
        visible_bounds_height=4, visible_bounds_offset=[0,1,0])
    bones = geo['bones']
    by_name = {b['name']: b for b in bones}
    def anchor(b):
        if b['name'] in anchors:
            return anchors[b['name']]
        return anchor(by_name[b['parent']]) if b.get('parent') else [0,0,0]
    for bone in bones:
        offset = anchor(bone)
        bone.pop('binding', None)
        bone['pivot'] = translate(bone.get('pivot', [0,0,0]), offset)
        if not bone.get('parent'):
            bone['parent'] = 'root'
        # A&S's ordinary leather controller shows only these child bones.
        if leather_base and not bone['name'].startswith('d62l96j'):
            bone.pop('cubes', None)
        for cube in bone.get('cubes', []):
            cube['origin'] = translate(cube['origin'], offset)
            if 'pivot' in cube:
                cube['pivot'] = translate(cube['pivot'], offset)
            if overlay:
                cube['inflate'] = cube.get('inflate', 0) + 0.025
    geo['bones'] = [{'name': 'root', 'pivot': [0,0,0]}] + bones
    return geo

for part, item in parts.items():
    aliases = [[], []]
    textures = []
    for armor in armors:
        attach = attachments[f'minecraft:{armor}_{item}.player']
        tex = attach['textures']['uuzfpo' if armor == 'leather' else 'armor']
        target = f'textures/pa/trim_preview/as/{armor}'
        dest = rp / (target + '.png')
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(source(tex + '.png'))
        tex_alias = f'as_{armor}'
        desc['textures'][tex_alias] = target
        textures.append('Texture.' + tex_alias)
        for overlay in (False, True):
            key = ('mocaaj' if armor == 'leather' else 'ttywjo') if overlay else 'default'
            alias = f'as_{part}_{armor}' + ('_trim' if overlay else '')
            identifier = 'geometry.pa.trim_preview.' + alias
            models.append(adapt(attach['geometry'][key], identifier, overlay, armor == 'leather' and not overlay))
            desc['geometry'][alias] = identifier
            aliases[int(overlay)].append('Geometry.' + alias)
            records.append({'part':part, 'armor':armor, 'trim':overlay, 'source':attach['geometry'][key], 'target':identifier})
    for overlay in (False, True):
        controller = rcs[f'controller.render.pa.trim_preview_{part}' + ('_trim' if overlay else '')]
        controller.setdefault('arrays', {})['geometries'] = {'Array.as_models': aliases[int(overlay)]}
        controller['geometry'] = "Array.as_models[math.clamp(query.property('pa:preview_armor'), 0, 6)]"
        if not overlay:
            controller['arrays']['textures']['Array.armors'] = textures

# Bake A&S's own trim atlas using the existing 18-pattern, 10-material indices.
palette_path = 'textures/trims/color_palettes/trim_palette.png'
try:
    palette = png(palette_path)
except FileNotFoundError:
    palette = Image.open(Path(__file__).parent / 'trim-sources' / palette_path).convert('RGBA')
palette_colors = list(palette.getdata())
patterns = ['sentry','dune','coast','wild','ward','eye','vex','tide','snout','rib','spire','silence','wayfinder','raiser','shaper','host','flow','bolt']
minerals = ['iron','copper','gold','lapis','emerald','diamond','netherite','redstone','amethyst','quartz']
for pattern in patterns:
    for suffix in ('', '_leggings'):
        atlas = png(f'textures/trims/{pattern}{suffix}.png')
        for mineral in minerals:
            colors = list(png(f'textures/trims/color_palettes/{mineral}.png').getdata())
            if len(colors) != len(palette_colors):
                raise ValueError('Palette length mismatch: ' + mineral)
            mapping = {p[:3]: c[:3] for p,c in zip(palette_colors, colors)}
            out = atlas.copy()
            # A&S fills unused atlas cells with half-transparent white for its
            # shader. Keep only palette pixels for our ordinary alpha material.
            out.putdata([(*mapping[p[:3]], p[3]) if p[:3] in mapping and p[3]
                         else (0,0,0,0) for p in atlas.getdata()])
            alias = f'{pattern}_{mineral}{suffix}'
            target = f'textures/pa/trim_preview/as/trims/{alias}'
            dest = rp / (target + '.png')
            dest.parent.mkdir(parents=True, exist_ok=True)
            out.save(dest)
            desc['textures'][alias] = target

write_json(rp / 'models/entity/pa_as_preview.geo.json', {'format_version':'1.12.0', 'minecraft:geometry': models})
write_json(client_path, client)
write_json(rc_path, controllers)
write_json(Path(__file__).parent / 'as-preview-sources.json', records)
print(f'Imported {len(models)} preview geometries, 7 armor atlases and 360 trim textures from A&S SP2.')
