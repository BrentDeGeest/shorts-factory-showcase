param([Parameter(Mandatory=$true)][string]$Directory)
# Finds faces in frame-NNN.png files with Windows' built-in face detection (no download, no network).
# Prints one JSON line per frame: the picture size and each face box in pixels.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.FaceAnalysis.FaceDetector, Windows.Media.FaceAnalysis, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await-Result($Operation, [Type]$Type) {
    $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
    if (-not $task.Wait(15000)) { throw 'Face detection timed out' }
    return $task.Result
}
if (-not [Windows.Media.FaceAnalysis.FaceDetector]::IsSupported) { throw 'Face detection is not available on this PC' }
$detector = Await-Result ([Windows.Media.FaceAnalysis.FaceDetector]::CreateAsync()) ([Windows.Media.FaceAnalysis.FaceDetector])
$folder = [System.IO.Path]::GetFullPath($Directory)
$frames = @(Get-ChildItem -LiteralPath $folder -File | Where-Object { $_.Name -match '^frame-\d{3}\.png$' } | Sort-Object Name | Select-Object -First 12)
foreach ($frame in $frames) {
    $stream = $null; $bitmap = $null; $gray = $null
    try {
        $file = Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($frame.FullName)) ([Windows.Storage.StorageFile])
        $stream = Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $gray = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8)
        $faces = Await-Result ($detector.DetectFacesAsync($gray)) ([System.Collections.Generic.IList[Windows.Media.FaceAnalysis.DetectedFace]])
        $boxes = @($faces | ForEach-Object { @{ x=$_.FaceBox.X; y=$_.FaceBox.Y; w=$_.FaceBox.Width; h=$_.FaceBox.Height } })
        @{ frame=$frame.Name; width=$gray.PixelWidth; height=$gray.PixelHeight; faces=$boxes } | ConvertTo-Json -Compress -Depth 4
    } finally {
        if ($null -ne $gray) { $gray.Dispose() }
        if ($null -ne $bitmap) { $bitmap.Dispose() }
        if ($null -ne $stream) { $stream.Dispose() }
    }
}
