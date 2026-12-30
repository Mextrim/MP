$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot

function Get-BrandColor([string]$hex) {
    return [System.Drawing.ColorTranslator]::FromHtml($hex)
}

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $d = 2 * $r
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc(($x+$w-$d), $y, $d, $d, 270, 90)
    $path.AddArc(($x+$w-$d), ($y+$h-$d), $d, $d, 0, 90)
    $path.AddArc($x, ($y+$h-$d), $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Get-BrandPng([int]$size) {
    $large = [System.Drawing.Bitmap]::new(1024, 1024, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($large)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.ScaleTransform(4, 4)
    $shape = New-RoundedPath 8 8 240 240 58
    $bg = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        [System.Drawing.PointF]::new(20,8), [System.Drawing.PointF]::new(240,250),
        (Get-BrandColor '#49416e'), (Get-BrandColor '#171625'))
    $blend = [System.Drawing.Drawing2D.ColorBlend]::new(3)
    $blend.Colors = @((Get-BrandColor '#49416e'), (Get-BrandColor '#27233e'), (Get-BrandColor '#171625'))
    $blend.Positions = @(0.0, 0.48, 1.0)
    $bg.InterpolationColors = $blend
    $g.FillPath($bg, $shape)
    $edge = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(100,185,165,255), 2)
    $edgePath = New-RoundedPath 10 10 236 236 56
    $g.DrawPath($edge, $edgePath)
    $letters = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        [System.Drawing.PointF]::new(36,75), [System.Drawing.PointF]::new(212,183),
        (Get-BrandColor '#c5b5ff'), (Get-BrandColor '#ffffff'))
    $pen = [System.Drawing.Pen]::new($letters, 16)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $m = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $m.AddLines([System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new(43,174), [System.Drawing.PointF]::new(43,82),
        [System.Drawing.PointF]::new(82,130), [System.Drawing.PointF]::new(121,82),
        [System.Drawing.PointF]::new(121,174)))
    $g.DrawPath($pen, $m)
    $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $p.AddLine(148,174,148,82)
    $p.AddLine(148,82,181,82)
    $p.AddBezier(181,82,199,82,210,93,210,109)
    $p.AddBezier(210,109,210,125,198,136,181,136)
    $p.AddLine(181,136,148,136)
    $g.DrawPath($pen, $p)
    $lime = [System.Drawing.SolidBrush]::new((Get-BrandColor '#d9ff79'))
    $g.FillEllipse($lime, 173, 103, 12, 12)
    $small = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $resize = [System.Drawing.Graphics]::FromImage($small)
    $resize.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $resize.DrawImage($large, 0, 0, $size, $size)
    $memory = [System.IO.MemoryStream]::new()
    $small.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $memory.ToArray()
    foreach ($item in @($memory,$resize,$small,$lime,$p,$m,$pen,$letters,$edgePath,$edge,$bg,$shape,$g,$large)) { $item.Dispose() }
    return ,$bytes
}

$densities = @{ mdpi=48; hdpi=72; xhdpi=96; xxhdpi=144; xxxhdpi=192 }
foreach ($density in $densities.Keys) {
    $path = Join-Path $root "android/res/mipmap-$density/ic_launcher.png"
    [System.IO.File]::WriteAllBytes($path, (Get-BrandPng $densities[$density]))
}
$sizes = @(16, 32, 48, 64, 128, 256)
$images = @()
foreach ($size in $sizes) { $images += ,(Get-BrandPng $size) }
$stream = [System.IO.File]::Create((Join-Path $root 'ui/icon.ico'))
$writer = [System.IO.BinaryWriter]::new($stream)
try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i=0; $i -lt $sizes.Count; $i++) {
        $dimension = if ($sizes[$i] -eq 256) { 0 } else { $sizes[$i] }
        $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
        $writer.Write([byte]0); $writer.Write([byte]0)
        $writer.Write([uint16]1); $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
        $offset += $images[$i].Length
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image) }
} finally { $writer.Dispose(); $stream.Dispose() }

foreach ($size in @(180, 192, 512)) {
    $path = Join-Path $root "iphone-pwa/icon-$size.png"
    [System.IO.File]::WriteAllBytes($path, (Get-BrandPng $size))
}
