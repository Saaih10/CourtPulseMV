# Stops CourtPulse MV. Your data is kept (it lives in a Docker volume). Add -Wipe to delete it.
param([switch]$Wipe)
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($Wipe) { docker compose down -v } else { docker compose down }
