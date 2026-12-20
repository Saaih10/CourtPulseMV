<#
  Starts CourtPulse MV with one command, no internet needed once the images exist.
    .\scripts\start.ps1            start (builds the images the first time, which needs internet once)
    .\scripts\start.ps1 -Reset     also put the sample data back as new
  Then open http://localhost:8088
#>
param([switch]$Reset)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

docker info *> $null
if ($LASTEXITCODE -ne 0) { Write-Host "Docker Desktop is not running. Start it, wait until it says 'running', then run this again." -ForegroundColor Yellow; exit 1 }

# Build only if an image is missing (so a second start works with no network).
$missing = @('courtpulse-mv-api', 'courtpulse-mv-web', 'courtpulse-mv-analytics') | Where-Object { -not (docker image ls -q $_) }
if ($missing) { Write-Host "First run: building images (needs the internet this once)..."; docker compose build }

docker compose up -d
if ($LASTEXITCODE -ne 0) { Write-Host "Could not start. Is another program using port 8088, 4000, 8000, 6380 or 54329?" -ForegroundColor Red; exit 1 }

Write-Host "Waiting for the app to answer..."
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  try { if ((Invoke-WebRequest 'http://localhost:8088/api/courts' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) { $ok = $true; break } } catch { Start-Sleep -Seconds 2 }
}
if (-not $ok) { Write-Host "It did not come up in two minutes. Run: docker compose logs api" -ForegroundColor Red; exit 1 }

if ($Reset) {
  Invoke-RestMethod 'http://localhost:8088/api/demo/reset' -Method Post -ContentType 'application/json' -Body '{}' | Out-Null
  Write-Host "Sample data reset."
}
Write-Host ""
Write-Host "CourtPulse MV is running:  http://localhost:8088" -ForegroundColor Green
Write-Host "Stop it with:              .\scripts\stop.ps1"
Start-Process 'http://localhost:8088'
