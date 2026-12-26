# Starts an already compiled PrusaSlicer in several ways and prints why it stops.
# The official build is the control: if it stops too, the test machine is the cause.
param([Parameter(Mandatory)] [string] $App, [Parameter(Mandatory)] [string] $Official, [Parameter(Mandatory)] [string] $Agent, [Parameter(Mandatory)] [string] $Shots)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Shots | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
$dumps = Join-Path ([IO.Path]::GetTempPath()) "dumps-$PID"
New-Item -ItemType Directory -Force $dumps | Out-Null
$wer = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\PrusaSlicer.exe'
New-Item -Path $wer -Force | Out-Null
New-ItemProperty $wer DumpFolder -Value $dumps -PropertyType ExpandString -Force | Out-Null
New-ItemProperty $wer DumpType -Value 2 -PropertyType DWord -Force | Out-Null
$cdb = 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe'

function Test-Start($name, $folder, $panelOpen) {
    Write-Host "`n================ $name"
    $work = Join-Path ([IO.Path]::GetTempPath()) "diag-$PID-$name"
    $env:PRUSASLICER_AGENT_HOME = "$work\home"
    New-Item -ItemType Directory -Force "$work\home", "$work\data\shared_runtime" | Out-Null
    [IO.File]::WriteAllText("$work\home\panel.json", (@{ open = $panelOpen; width = 420 } | ConvertTo-Json), $utf8)
    $settings = @{
        initialized = $true; mcp_server_enabled = $true; mcp_server_require_key = $false; mcp_server_port = 16193
        enable_preset_update = $false; enable_version_check = $false; sentry = $false; translation_language = 'fr'
    }
    $advanced = @{ printer_favorite_presets = @(); material_favorite_presets = @(); recent_projects = @(); pinned_dialogs = @{} }
    [IO.File]::WriteAllText("$work\data\shared_runtime\PrusaSlicer.json", (@{ app_config_settings = $settings; app_settings_advanced = $advanced } | ConvertTo-Json -Depth 5), $utf8)
    node "$Agent\src\main.mjs" --register | Out-Null

    # The log is always in the default data folder, even with --datadir.
    Get-ChildItem $env:APPDATA -Recurse -Filter log.txt -ErrorAction Ignore | Where-Object FullName -like '*Prusa*' | Remove-Item -Force
    $since = Get-Date
    $ps = Start-Process "$folder\PrusaSlicer.exe" @('--datadir', "`"$work\data`"", '--sw-renderer') -PassThru -RedirectStandardOutput "$work\out.txt" -RedirectStandardError "$work\err.txt"
    $null = $ps.Handle # Keeps the exit code readable.
    $answered = $false
    foreach ($i in 1..90) {
        if ($ps.HasExited) { break }
        if (-not $answered -and (Get-NetTCPConnection -LocalPort 16193 -State Listen -ErrorAction Ignore)) { $answered = $true; Write-Host "serveur MCP ouvert après $i s" }
        if ($answered -and $i -ge 40) { break }
        Start-Sleep 1
    }
    try {
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
        $image = New-Object Drawing.Bitmap $area.Width, $area.Height
        $g = [Drawing.Graphics]::FromImage($image)
        $g.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
        $image.Save("$Shots\$name.png"); $g.Dispose(); $image.Dispose()
    } catch { Write-Host "Pas de capture : $_" }

    if ($ps.HasExited) { Write-Host ("RÉSULTAT {0} : arrêté, code 0x{1:X8}" -f $name, $ps.ExitCode) }
    else { Write-Host "RÉSULTAT $name : tourne encore, serveur MCP=$answered"; $ps.Kill(); $ps.WaitForExit() }
    try { Stop-Process -Id (Get-Content "$work\home\service.json" -Raw | ConvertFrom-Json).pid; Write-Host 'service de chat : démarré par le panneau' } catch { Write-Host 'service de chat : pas démarré' }

    foreach ($file in "$work\out.txt", "$work\err.txt") { Write-Host "--- $(Split-Path $file -Leaf)"; Get-Content $file -Tail 30 | Out-Host }
    Get-ChildItem $env:APPDATA -Recurse -Filter log.txt -ErrorAction Ignore | Where-Object FullName -like '*Prusa*' | ForEach-Object {
        Write-Host "--- $($_.FullName)"; Get-Content $_.FullName -Tail 60 | Out-Host
    }
    Write-Host '--- journal Windows'
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error'; StartTime = $since } -ErrorAction Ignore | ForEach-Object { Write-Host $_.Message }
    foreach ($dump in Get-ChildItem $dumps -Filter *.dmp) {
        Write-Host "--- $($dump.Name)"
        if (Test-Path $cdb) { & $cdb -z $dump.FullName -c '.lastevent; .exr -1; .ecxr; kn 40; q' | Select-Object -Last 70 | Out-Host } else { Write-Host 'cdb absent' }
        Remove-Item $dump.FullName
    }
}

Write-Host 'Bibliothèques Microsoft du paquet :'
Get-ChildItem "$App\*.dll" | ForEach-Object { Write-Host "  $($_.Name) $($_.VersionInfo.FileVersion)" }

Test-Start 'officiel' $Official $false
Test-Start 'compile' $App $true

# The compiler of the runner is newer than the Microsoft libraries of the official package.
$crt = Get-ChildItem 'C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Redist\MSVC\*\x64\Microsoft.VC143.CRT' -Directory | Sort-Object { [version]$_.Parent.Parent.Name } | Select-Object -Last 1
Write-Host "`nBibliothèques Microsoft récentes : $($crt.FullName)"
Copy-Item "$($crt.FullName)\*.dll" $App -Force
Test-Start 'compile-crt-recent' $App $true
Test-Start 'compile-crt-recent-panneau-ferme' $App $false
