$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$bp = [IO.Path]::GetFullPath((Join-Path $root '../익룡의놀이터시즌2콘'))
$rp = [IO.Path]::GetFullPath((Join-Path $root '../../development_resource_packs/익룡의놀이터시즌2콘'))
function Write-Json($path, $value) {
    New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
    [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 80) + "`n", [Text.UTF8Encoding]::new($false))
}
$patterns = @('sentry','dune','coast','wild','ward','eye','vex','tide','snout','rib','spire','silence','wayfinder','raiser','shaper','host','flow','bolt')
$minerals = @('iron','copper','gold','lapis','emerald','diamond','netherite','redstone','amethyst','quartz')
$parts = @('head','chest','legs','feet')
$armors = @('leather','copper','iron','chain','gold','diamond','netherite')
$props = [ordered]@{'pa:preview_visible'=@{type='bool';default=$false;client_sync=$true}}
$props['pa:preview_armor']=@{type='int';range=@(0,6);default=5;client_sync=$true}
foreach ($part in $parts) { $props["pa:trim_$part"]=@{type='int';range=@(0,180);default=0;client_sync=$true} }
Write-Json (Join-Path $bp 'entities/trim_preview.json') @{
    format_version='1.21.0'
    'minecraft:entity'=@{
        description=@{identifier='pa:trim_preview';is_spawnable=$false;is_summonable=$true;properties=$props}
        components=@{
            'minecraft:type_family'=@{family=@('pa_trim_preview')}
            'minecraft:collision_box'=@{width=0.0;height=0.0}
            'minecraft:physics'=@{has_gravity=$false;has_collision=$false}
            'minecraft:pushable'=@{is_pushable=$false;is_pushable_by_piston=$false}
            'minecraft:damage_sensor'=@{triggers=@(@{cause='all';deals_damage='no'})}
            'minecraft:fire_immune'=@{}
        }
        component_groups=@{
            'pa:expired'=@{'minecraft:instant_despawn'=@{}}
            'pa:preview_lifetime'=@{'minecraft:timer'=@{looping=$false;time=30;time_down_event=@{event='pa:expire';target='self'}}}
        }
        events=@{
            'minecraft:entity_spawned'=@{add=@{component_groups=@('pa:preview_lifetime')}}
            'pa:keep_preview'=@{sequence=@(@{remove=@{component_groups=@('pa:preview_lifetime')}},@{add=@{component_groups=@('pa:preview_lifetime')}})}
            'pa:expire'=@{add=@{component_groups=@('pa:expired')}}
        }
    }
}

$textures=[ordered]@{stand='textures/entity/armor_stand';armor='textures/pa/trim_preview/armor/diamond_1';leggings='textures/pa/trim_preview/armor/diamond_2'}
foreach($armor in $armors){
    $textures["armor_$armor"]="textures/pa/trim_preview/armor/${armor}_1"
    $textures["leggings_$armor"]="textures/pa/trim_preview/armor/${armor}_2"
}
$geometry=[ordered]@{stand='geometry.armor_stand'}
$controllers=[ordered]@{}
$renderList=@()
$visible="query.property('pa:preview_visible')"
$controllers['controller.render.pa.trim_preview_stand']=@{geometry='Geometry.stand';materials=@(@{'*'='Material.default'});textures=@('Texture.stand')}
$renderList+=@{'controller.render.pa.trim_preview_stand'=$visible}

function Cube($origin,$size,$uv,$inflate) { return @{origin=$origin;size=$size;uv=$uv;inflate=$inflate} }
$models=@()
foreach($part in $parts) {
    foreach($overlay in @($false,$true)) {
        $suffix=if($overlay){'_trim'}else{''}
        $inflate=if($part -eq 'legs'){0.5}else{1.0}
        if($overlay){$inflate+=0.025}
        $cubes=switch($part){
            'head' { @( (Cube @(-4,24,-4) @(8,8,8) @(0,0) $inflate) ) }
            'chest' { @(
                (Cube @(-4,12,-2) @(8,12,4) @(16,16) $inflate),
                (Cube @(-8,12,-2) @(4,12,4) @(40,16) $inflate),
                (Cube @(4,12,-2) @(4,12,4) @(40,16) $inflate)
            ) }
            'legs' { @(
                (Cube @(-4,12,-2) @(8,12,4) @(16,16) $inflate),
                (Cube @(-4,0,-2) @(4,12,4) @(0,16) $inflate),
                (Cube @(0,0,-2) @(4,12,4) @(0,16) $inflate)
            ) }
            'feet' { @(
                (Cube @(-4,0,-2) @(4,12,4) @(0,16) $inflate),
                (Cube @(0,0,-2) @(4,12,4) @(0,16) $inflate)
            ) }
        }
        # Mirror the left limb UVs to match the vanilla armor layout.
        if($part -ne 'head'){$cubes[-1]['mirror']=$true}
        $id="geometry.pa.trim_preview.$part$suffix"
        $models+=@{description=@{identifier=$id;texture_width=64;texture_height=32;visible_bounds_width=3;visible_bounds_height=3;visible_bounds_offset=@(0,1,0)};bones=@(@{name='root';pivot=@(0,0,0);cubes=@($cubes)})}
        $geometry["$part$suffix"]=$id
    }
    $texturePrefix=if($part -eq 'legs'){'leggings'}else{'armor'}
    $armorArray=@($armors | ForEach-Object {"Texture.${texturePrefix}_$_"})
    $name="controller.render.pa.trim_preview_$part"
    $controllers[$name]=@{
        geometry="Geometry.$part";materials=@(@{'*'='Material.default'})
        arrays=@{textures=@{'Array.armors'=$armorArray}}
        textures=@("Array.armors[math.clamp(query.property('pa:preview_armor'), 0, 6)]")
    }
    $renderList+=@{$name=$visible}
    $array=@()
    foreach($pattern in $patterns){foreach($mineral in $minerals){
        $textureSuffix=if($part -eq 'legs'){'_leggings'}else{''}
        $alias="${pattern}_${mineral}$textureSuffix"
        $textures[$alias]="textures/pa/trim_skins/$alias"
        $array+="Texture.$alias"
    }}
    $name="controller.render.pa.trim_preview_${part}_trim"
    $controllers[$name]=@{
        geometry="Geometry.${part}_trim";materials=@(@{'*'='Material.default'})
        arrays=@{textures=@{'Array.skins'=$array}}
        textures=@("Array.skins[math.clamp(query.property('pa:trim_$part') - 1, 0, 179)]")
    }
    $renderList+=@{$name="$visible && query.property('pa:trim_$part') > 0"}
}
Write-Json (Join-Path $rp 'entity/trim_preview.entity.json') @{
    format_version='1.10.0';'minecraft:client_entity'=@{description=@{
        identifier='pa:trim_preview';materials=@{default='entity_alphatest'}
        textures=$textures;geometry=$geometry;render_controllers=$renderList
        animations=@{preview_rotate='animation.pa.trim_preview.rotate'}
        enable_attachables=$false;scripts=@{
            scale="query.property('pa:preview_visible') ? 1.0 : 0.0"
            animate=@(@{preview_rotate="query.property('pa:preview_visible')"})
        }
    }}
}
Write-Json (Join-Path $rp 'render_controllers/pa_trim_preview.render_controllers.json') @{format_version='1.8.0';render_controllers=$controllers}
Write-Json (Join-Path $rp 'models/entity/pa_trim_preview.geo.json') @{format_version='1.12.0';'minecraft:geometry'=$models}
Write-Json (Join-Path $rp 'animations/pa_trim_preview.animation.json') @{
    format_version='1.8.0';animations=@{
        'animation.pa.trim_preview.rotate'=@{
            loop=$true;animation_length=20.0
            # Armor/trim roots and the vanilla stand root share one client animation clock.
            bones=@{
                root=@{rotation=@(0,'query.anim_time * 18.0',0)}
                baseplate=@{rotation=@(0,'query.anim_time * 18.0',0)}
            }
        }
    }
}
Write-Output 'Generated private preview entity, 8 armor geometries and 9 visibility-gated render controllers.'
