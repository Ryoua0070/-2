param([Parameter(Mandatory=$true)][string]$Source, [Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$originalHash = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($Source))
$sourceImage = [System.Drawing.Bitmap]::new($Source)
$outputImage = [System.Drawing.Bitmap]::new($sourceImage.Width, $sourceImage.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
try {
    for ($y = 0; $y -lt $sourceImage.Height; $y++) {
        for ($x = 0; $x -lt $sourceImage.Width; $x++) {
            $pixel = $sourceImage.GetPixel($x, $y)
            # HSL saturation zero: retain the original lightness and alpha.
            $gray = [int][Math]::Round(([Math]::Max($pixel.R, [Math]::Max($pixel.G, $pixel.B)) + [Math]::Min($pixel.R, [Math]::Min($pixel.G, $pixel.B))) / 2.0)
            $outputImage.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($pixel.A, $gray, $gray, $gray))
        }
    }
    $outputImage.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Png)
} finally { $sourceImage.Dispose(); $outputImage.Dispose() }
$checkOriginal = [System.Drawing.Bitmap]::new($Source)
$checkGray = [System.Drawing.Bitmap]::new($Destination)
try {
    if ($checkGray.Width -ne $checkOriginal.Width -or $checkGray.Height -ne $checkOriginal.Height) { throw 'Image dimensions changed' }
    for ($y = 0; $y -lt $checkOriginal.Height; $y++) {
        for ($x = 0; $x -lt $checkOriginal.Width; $x++) {
            $before = $checkOriginal.GetPixel($x, $y); $after = $checkGray.GetPixel($x, $y)
            if ($before.A -ne $after.A -or $after.R -ne $after.G -or $after.G -ne $after.B) { throw 'Grayscale or alpha verification failed' }
        }
    }
} finally { $checkOriginal.Dispose(); $checkGray.Dispose() }
if ([Convert]::ToBase64String([System.IO.File]::ReadAllBytes($Source)) -ne $originalHash) { throw 'Original image changed' }
