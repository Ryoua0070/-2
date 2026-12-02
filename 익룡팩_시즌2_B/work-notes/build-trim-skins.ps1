$ErrorActionPreference = 'Stop'
$trimRoot = Split-Path $PSScriptRoot -Parent
$trimBP = [IO.Path]::GetFullPath((Join-Path $trimRoot '../익룡의놀이터시즌2콘'))
$trimRP = [IO.Path]::GetFullPath((Join-Path $trimRoot '../../development_resource_packs/익룡의놀이터시즌2콘'))
$cache = Join-Path $PSScriptRoot 'trim-sources'
New-Item -ItemType Directory -Force $cache | Out-Null
$patterns = @('sentry','dune','coast','wild','ward','eye','vex','tide','snout','rib','spire','silence','wayfinder','raiser','shaper','host','flow','bolt')
$minerals = @('iron','copper','gold','lapis','emerald','diamond','netherite','redstone','amethyst','quartz')
$parts = [ordered]@{helmet='head';chestplate='chest';leggings='legs';boots='feet'}
$materials = @('leather','chainmail','iron','golden','diamond','netherite')
$sourceFile = Join-Path $cache 'revision.txt'
if (Test-Path $sourceFile) { $revision = (Get-Content $sourceFile -Raw).Trim() }
else {
    $revision = (Invoke-RestMethod 'https://api.github.com/repos/Mojang/bedrock-samples/commits/main').sha
    [IO.File]::WriteAllText($sourceFile, $revision)
}
$files = @('textures/trims/color_palettes/trim_palette.png')
foreach ($pattern in $patterns) { $files += "textures/trims/$pattern.png", "textures/trims/${pattern}_leggings.png" }
foreach ($mineral in $minerals) { $files += "textures/trims/color_palettes/$mineral.png" }
foreach ($material in $materials) {
    foreach ($part in $parts.Keys) { $files += "attachables/${material}_${part}.player.json" }
}
$files += 'attachables/turtle_shell_helmet.player.json'
$files | ForEach-Object -Parallel {
    $destination = Join-Path $using:cache $_
    if (!(Test-Path $destination)) {
        New-Item -ItemType Directory -Force (Split-Path $destination) | Out-Null
        Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Mojang/bedrock-samples/$using:revision/resource_pack/$_" -OutFile $destination
    }
} -ThrottleLimit 8

function Write-Json($path, $value) {
    New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
    [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 80) + "`n", [Text.UTF8Encoding]::new($false))
}

# Bake the vanilla palette replacements so selection requires no item trim data.
Add-Type -AssemblyName System.Drawing
$palette = [Drawing.Bitmap]::new((Join-Path $cache 'textures/trims/color_palettes/trim_palette.png'))
$textureDir = Join-Path $trimRP 'textures/pa/trim_skins'
New-Item -ItemType Directory -Force $textureDir | Out-Null
try {
    foreach ($mineral in $minerals) {
        $colors = [Drawing.Bitmap]::new((Join-Path $cache "textures/trims/color_palettes/$mineral.png"))
        try {
            $lookup = @{}
            for ($x = 0; $x -lt $palette.Width; $x++) { $lookup[$palette.GetPixel($x,0).ToArgb()] = $colors.GetPixel($x,0) }
            foreach ($pattern in $patterns) {
                foreach ($suffix in @('', '_leggings')) {
                    $source = [Drawing.Bitmap]::new((Join-Path $cache "textures/trims/$pattern$suffix.png"))
                    $output = [Drawing.Bitmap]::new($source.Width, $source.Height)
                    try {
                        for ($y = 0; $y -lt $source.Height; $y++) {
                            for ($x = 0; $x -lt $source.Width; $x++) {
                                $pixel = $source.GetPixel($x,$y)
                                if ($pixel.A -gt 0 -and $lookup.ContainsKey($pixel.ToArgb())) {
                                    $color = $lookup[$pixel.ToArgb()]
                                    $pixel = [Drawing.Color]::FromArgb($pixel.A,$color.R,$color.G,$color.B)
                                }
                                $output.SetPixel($x,$y,$pixel)
                            }
                        }
                        $output.Save((Join-Path $textureDir "${pattern}_${mineral}$suffix.png"), [Drawing.Imaging.ImageFormat]::Png)
                    } finally { $source.Dispose(); $output.Dispose() }
                }
            }
        } finally { $colors.Dispose() }
    }
} finally { $palette.Dispose() }

$playerPath = Join-Path $trimBP 'entities/player.json'
$player = Get-Content $playerPath -Raw | ConvertFrom-Json -AsHashtable
foreach ($part in $parts.Values) {
    $player['minecraft:entity'].description.properties["pa:trim_$part"] = @{type='int';range=@(0,180);default=0;client_sync=$true}
}
Write-Json $playerPath $player

$controllers = [ordered]@{}
$geometries = [ordered]@{format_version='1.8.0'}
foreach ($part in $parts.Keys) {
    $prop = "pa:trim_$($parts[$part])"
    $array = @()
    foreach ($pattern in $patterns) { foreach ($mineral in $minerals) { $array += "Texture.pa_${pattern}_${mineral}" } }
    $controllers["controller.render.pa.trim_$part"] = @{
        arrays=@{textures=@{'Array.pa_trim'=$array}}
        geometry='Geometry.pa_trim'
        materials=@(@{'*'='Material.pa_trim'})
        textures=@("Array.pa_trim[math.clamp(query.property('$prop') - 1, 0, 179)]")
    }
    # Slightly expand the overlay beyond vanilla armor to avoid coplanar flicker.
    $bones = switch ($part) {
        'helmet' { @(@{name='head';inflate=1.025},@{name='hat';inflate=1.525}) }
        'chestplate' { @(@{name='body';inflate=1.035},@{name='rightArm';inflate=1.025},@{name='leftArm';inflate=1.025}) }
        'leggings' { @(@{name='body';inflate=0.525},@{name='rightLeg';inflate=0.515},@{name='leftLeg';inflate=0.515}) }
        'boots' { @(@{name='rightLeg';inflate=1.025},@{name='leftLeg';inflate=1.025}) }
    }
    $geometries["geometry.pa.trim.$($part):geometry.player.armor.$part"] = @{bones=@($bones)}
}
Write-Json (Join-Path $trimRP 'render_controllers/pa_trim_skins.render_controllers.json') @{format_version='1.8.0';render_controllers=$controllers}
Write-Json (Join-Path $trimRP 'models/entity/pa_trim_skins.geo.json') $geometries

foreach ($file in ($files | Where-Object { $_ -like 'attachables/*' })) {
    $attachable = Get-Content (Join-Path $cache $file) -Raw | ConvertFrom-Json -AsHashtable
    $description = $attachable['minecraft:attachable'].description
    $part = ($parts.Keys | Where-Object { $description.identifier -match "_$_.player$" } | Select-Object -First 1)
    if (!$part) { throw "Unknown armor part: $file" }
    $prop = "pa:trim_$($parts[$part])"
    $description.materials['pa_trim'] = 'armor'
    $description.geometry['pa_trim'] = "geometry.pa.trim.$part"
    foreach ($pattern in $patterns) {
        foreach ($mineral in $minerals) {
            $suffix = if ($part -eq 'leggings') { '_leggings' } else { '' }
            $description.textures["pa_${pattern}_${mineral}"] = "textures/pa/trim_skins/${pattern}_${mineral}$suffix"
        }
    }
    $condition = "query.has_property('$prop') ? (query.property('$prop') > 0 && !(query.has_property('estex:hide_armor') ? query.property('estex:hide_armor') : 0)) : 0"
    $description.render_controllers += @{"controller.render.pa.trim_$part"=$condition}
    Write-Json (Join-Path $trimRP $file) $attachable
}
Write-Output "Built 360 trim textures, 25 player armor attachables, 4 render controllers and 4 persistent player properties. Source revision: $revision"
