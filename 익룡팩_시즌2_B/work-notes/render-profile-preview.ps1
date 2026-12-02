Add-Type -AssemblyName System.Drawing
$rp=(Resolve-Path "../../development_resource_packs/Klaude'sGl(1)/Klaude'sGl(1)").Path
$ui=Get-Content (Join-Path $rp 'ui/profile_ui.json') -Raw | ConvertFrom-Json
$bmp=[System.Drawing.Bitmap]::new(1080,612)
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(45,45,55))
$g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g.PixelOffsetMode=[System.Drawing.Drawing2D.PixelOffsetMode]::Half
function Draw-Frame($c){
 $im=[System.Drawing.Bitmap]::new((Join-Path $rp ($c.texture+'.png')))
 $x=[int]($c.offset[0]*2); $y=[int]($c.offset[1]*2); $w=[int]($c.size[0]*2); $h=[int]($c.size[1]*2); $s=[int]$c.nineslice_size
 if($s -gt 0){
  $sx=@(0,$s,($im.Width-$s)); $sy=@(0,$s,($im.Height-$s)); $sw=@($s,($im.Width-2*$s),$s); $sh=@($s,($im.Height-2*$s),$s)
  $dx=@($x,($x+2*$s),($x+$w-2*$s));$dy=@($y,($y+2*$s),($y+$h-2*$s));$dw=@((2*$s),($w-4*$s),(2*$s));$dh=@((2*$s),($h-4*$s),(2*$s))
  for($a=0;$a -lt 3;$a++){for($b=0;$b -lt 3;$b++){$g.DrawImage($im,[System.Drawing.Rectangle]::new($dx[$a],$dy[$b],$dw[$a],$dh[$b]),[System.Drawing.Rectangle]::new($sx[$a],$sy[$b],$sw[$a],$sh[$b]),[System.Drawing.GraphicsUnit]::Pixel)}}
 }else{$g.DrawImage($im,[System.Drawing.Rectangle]::new($x,$y,$w,$h))}
 $im.Dispose()
}
$frame=($ui.profile_panel.controls | Where-Object profile_frame).profile_frame
Draw-Frame $frame
foreach($entry in $frame.controls){$c=$entry.PSObject.Properties.Value;if($c.type -eq 'image'){Draw-Frame $c}}
$font=[System.Drawing.Font]::new('Malgun Gothic',18)
$small=[System.Drawing.Font]::new('Malgun Gothic',12)
$g.DrawString('Ryoua123',$font,[System.Drawing.Brushes]::White,620,70)
$g.DrawString('──────────── EXP ────────────',$small,[System.Drawing.Brushes]::White,490,160)
$g.DrawString('현재 티어 : 1  |  0 / 500 EXP',$small,[System.Drawing.Brushes]::White,565,205)
$g.DrawString('아티팩트',$small,[System.Drawing.Brushes]::SaddleBrown,460,250)
$g.DrawString('추가 옵션',$small,[System.Drawing.Brushes]::SaddleBrown,460,458)
$g.DrawString('추가 옵션 표시 영역',$small,[System.Drawing.Brushes]::Wheat,476,510)
for($i=0;$i -lt 3;$i++){$g.DrawString("슬롯 $($i+1)`n비어 있음",$small,[System.Drawing.Brushes]::SaddleBrown,(500+$i*180),375)}
$g.DrawString('PLAYER PROFILE',$small,[System.Drawing.Brushes]::SaddleBrown,110,540)
$g.DrawString('플레이어 모델',$font,[System.Drawing.Brushes]::SaddleBrown,110,280)
$bmp.Save((Join-Path (Get-Location) 'work-notes/profile-layout-preview.png'))
$font.Dispose();$small.Dispose();$g.Dispose();$bmp.Dispose()
