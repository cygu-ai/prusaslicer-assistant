# Opens the compiled PrusaSlicer with a throwaway profile and checks that its panel shows the chat.
# Then runs the self-test through the MCP server. No AI account is needed.
# -SoftwareGl: folder of a recent Mesa, for a machine without a graphics card.
param([Parameter(Mandatory)] [string] $App, [Parameter(Mandatory)] [string] $Agent, [Parameter(Mandatory)] [string] $Shots, [string] $SoftwareGl)
$ErrorActionPreference = 'Stop'

$work = Join-Path ([IO.Path]::GetTempPath()) "smoke-$PID"
$env:PRUSASLICER_AGENT_HOME = "$work\home"
New-Item -ItemType Directory -Force $Shots, "$work\home", "$work\data\shared_runtime" | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
[IO.File]::WriteAllText("$work\home\panel.json", '{"open":true,"width":420}', $utf8)
$settings = @{
    initialized = $true; mcp_server_enabled = $true; mcp_server_require_key = $false; mcp_server_port = 16193
    enable_preset_update = $false; enable_version_check = $false; sentry = $false; translation_language = 'fr'
}
# PrusaSlicer ignores the whole file when a part is missing.
$advanced = @{ printer_favorite_presets = @(); material_favorite_presets = @(); recent_projects = @(); pinned_dialogs = @{} }
[IO.File]::WriteAllText("$work\data\shared_runtime\PrusaSlicer.json", (@{ app_config_settings = $settings; app_settings_advanced = $advanced } | ConvertTo-Json -Depth 5), $utf8)
node "$Agent\src\main.mjs" --register

function Save-Screen($name) {
    try {
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
        $image = New-Object Drawing.Bitmap $area.Width, $area.Height
        $g = [Drawing.Graphics]::FromImage($image)
        $g.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
        $image.Save("$Shots\$name.png")
        $g.Dispose(); $image.Dispose()
    } catch { Write-Host "Pas de capture : $_" }
}

# PrusaSlicer 3.0 beta reads --sw-renderer but does nothing with it, and the Mesa of its package (2016)
# crashes with it. So a recent one goes next to the program for this test.
$software = @()
if ($SoftwareGl) {
    foreach ($name in 'opengl32.dll', 'libgallium_wgl.dll') {
        Copy-Item "$SoftwareGl\$name" "$App\$name"
        $software += "$App\$name"
    }
    $env:PATH = "$SoftwareGl;$env:PATH"
    $env:GALLIUM_DRIVER = 'llvmpipe'
}
$started = Get-Date
$ps = Start-Process "$App\PrusaSlicer.exe" @('--datadir', "`"$work\data`"") -PassThru -RedirectStandardOutput "$work\out.txt" -RedirectStandardError "$work\err.txt"
$null = $ps.Handle # Keeps the exit code readable.
$failed = $false
try {
    # Stops waiting as soon as the program stops.
    foreach ($i in 1..60) {
        if ($ps.HasExited -or (Get-NetTCPConnection -LocalPort 16193 -State Listen -ErrorAction Ignore)) { break }
        Start-Sleep 1
    }
    node "$Agent\src\selftest.mjs" --url http://127.0.0.1:16193/mcp --wait 5 --edit
    if ($LASTEXITCODE) { $failed = $true }

    # The page of the panel is connected when the service counts a client.
    $clients = 0
    foreach ($i in 1..30) {
        try {
            $s = Get-Content "$work\home\service.json" -Raw | ConvertFrom-Json
            $r = Invoke-WebRequest "http://127.0.0.1:$($s.port)/health" -Headers @{ Authorization = "Bearer $($s.token)" } -UseBasicParsing -TimeoutSec 3
            $clients = [int]"$($r.Headers['x-clients'])"
            if ($clients -gt 0) { break }
        } catch { }
        if ($ps.HasExited) { break }
        Start-Sleep 1
    }
    if ($clients -gt 0) { Write-Host 'ok     panneau connecté au service' }
    else { Write-Host 'ÉCHEC  le panneau ne s''est pas connecté'; $failed = $true }
    Start-Sleep 2
    Save-Screen 'panneau'
    if ($ps.HasExited) { Write-Host "ÉCHEC  PrusaSlicer s'est arrêté (code $($ps.ExitCode))"; $failed = $true }
} finally {
    if (-not $ps.HasExited) { $ps.Kill(); $ps.WaitForExit() }
    if ($software) { Remove-Item $software -Force -ErrorAction Continue }
    try { Stop-Process -Id (Get-Content "$work\home\service.json" -Raw | ConvertFrom-Json).pid } catch { }
}
if ($failed) {
    foreach ($file in 'err.txt', 'out.txt') { Write-Host "--- $file"; Get-Content "$work\$file" | Where-Object { $_ -notmatch 'OpenGL Extensions' } | Select-Object -Unique | Select-Object -Last 40 | Out-Host }
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error'; StartTime = $started } -ErrorAction Ignore | ForEach-Object { Write-Host $_.Message }
    exit 1
}
