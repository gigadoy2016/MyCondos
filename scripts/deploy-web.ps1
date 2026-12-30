# Build and deploy MyCondos Web App to Firebase Hosting
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "==> Building shared & web workspaces..." -ForegroundColor Cyan
npm run build:shared
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build:web
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Deploying to Firebase Hosting (project from .firebaserc)..." -ForegroundColor Cyan
npx firebase-tools deploy --only hosting
