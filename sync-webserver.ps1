<#
.SYNOPSIS
  Copies the Raspberry Pi WebServer source (over the Samba share) into WebServer/Oscilloscope/ in this repo.

.DESCRIPTION
  OLD FLOW, kept for reference. Since Dec 2026 WebServer code is edited on the PC, committed, and
  delivered to the Pi with `git pull --ff-only`. Running this now would /MIR the Pi's (possibly older)
  copy over the repo's WebServer/Oscilloscope/ and delete files the Pi does not have, so a real copy
  needs -Force. -DryRun only lists what would change.

  Original purpose: mirror the Pi's WebServer source into the repo so it can be committed from the PC.
  It does NOT commit or push; review `git status` first.

  Compiled binaries, .exe files, PDFs, and the Pi's own .git/.vscode folders are skipped.
  /MIR makes WebServer/Oscilloscope/ match the Pi exactly, so do not edit WebServer/Oscilloscope/ on the PC.

.EXAMPLE
  .\sync-webserver.ps1 -DryRun
  .\sync-webserver.ps1 -Force
  .\sync-webserver.ps1 -Source "Z:\test\websockets" -Force
#>
param(
    [string]$Source = "Z:\test\websockets",
    [switch]$DryRun,
    [switch]$Force
)

if (-not $DryRun -and -not $Force) {
    Write-Error "This overwrites WebServer\Oscilloscope with the Pi's copy (old flow; the Pi now gets code by git pull). Use -DryRun to see what would change, or -Force to copy anyway."
    exit 1
}

$dest = Join-Path $PSScriptRoot "WebServer\Oscilloscope"

if (-not (Test-Path -LiteralPath $Source)) {
    Write-Error "Pi share not found: $Source. Is the Samba drive (Z:) connected?"
    exit 1
}

$roboArgs = @(
    $Source, $dest, "/MIR",
    "/XD", (Join-Path $Source ".git"), (Join-Path $Source ".vscode"), (Join-Path $Source "-p"),
    "/XF", "*.exe", "*.pdf", "rpi_adc_stream", "rpi_adc_stream_web", "rpi_disp_dma", "rpi_websocket_server",
    "/NJH", "/NP"
)
if ($DryRun) { $roboArgs += "/L" }

robocopy @roboArgs
$code = $LASTEXITCODE
# robocopy: 0-7 = success (bit flags), 8+ = failure
if ($code -ge 8) { Write-Error "robocopy failed (exit $code)"; exit $code }

Write-Host ""
if ($DryRun) { Write-Host "Dry run only; nothing was changed." -ForegroundColor Yellow; exit 0 }

git -C $PSScriptRoot status --short -- WebServer/Oscilloscope
Write-Host ""
Write-Host "Review the changes above, then:" -ForegroundColor Cyan
Write-Host "  git add -- WebServer/Oscilloscope; git commit -m `"Update WebServer from Pi`""
exit 0
