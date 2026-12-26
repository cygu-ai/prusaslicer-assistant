# Takes the official package of the same version (translations, materials, software renderer) and
# replaces its program with the one that was just compiled.
param([Parameter(Mandatory)] [string] $Tag, [Parameter(Mandatory)] [string] $Build, [Parameter(Mandatory)] [string] $Out)
$ErrorActionPreference = 'Stop'

$work = Join-Path ([IO.Path]::GetTempPath()) "official-$PID"
New-Item -ItemType Directory -Force $work, $Out | Out-Null
gh release download $Tag --repo prusa3d/PrusaSlicer --pattern '*.zip' --dir $work
if ($LASTEXITCODE) { throw "No official Windows package for $Tag" }
$zips = @(Get-ChildItem $work -Filter *.zip)
if ($zips.Count -ne 1) { throw "Expected one official package, found: $($zips.Name -join ', ')" }
Expand-Archive $zips[0].FullName "$work\x"
$exe = @(Get-ChildItem "$work\x" -Recurse -Filter PrusaSlicer.exe)
if ($exe.Count -ne 1) { throw 'PrusaSlicer.exe not found in the official package' }

$app = Join-Path $Out 'PrusaSlicer-assistant'
Move-Item $exe[0].DirectoryName $app
# Only useful to the crash reporting of the official build.
Remove-Item "$app\crashpad_handler.exe" -ErrorAction Ignore
Copy-Item "$Build\slic3r-app-launcher.exe" "$app\PrusaSlicer.exe" -Force
Copy-Item "$Build\*.dll" $app -Force
Get-ChildItem $app | Format-Table Name, Length
