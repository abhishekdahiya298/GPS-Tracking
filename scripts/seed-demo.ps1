# LOCAL ONLY: rebuilds one demo company per plan (see apps/web/seed-demo-plans.mjs).
# Needs the local stack running (VS Code: Ctrl+Shift+B first).
Set-Location (Split-Path $PSScriptRoot -Parent)
. "$PSScriptRoot\load-env.ps1"
node apps/web/seed-demo-plans.mjs
if ($LASTEXITCODE -eq 0) { Write-Host "`nOpening the logins file..." -ForegroundColor Cyan; Start-Process notepad.exe "Claude outputs\demo-logins.txt" }
