# Start PostgreSQL (Docker) + MyCondos API (8080) + Web Dashboard (5173)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "==> 1. Starting PostgreSQL container..." -ForegroundColor Cyan
docker compose up -d --wait

Write-Host "==> 2. Starting API server (http://localhost:8080/health)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root'; npm run dev:api"

Write-Host "==> 3. Starting Web Dashboard (http://localhost:5173)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root'; npm run dev:web"

Write-Host "`nReady! Open http://localhost:5173 in your browser." -ForegroundColor Green
