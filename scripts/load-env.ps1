# Loads the repo's .env into this PowerShell process (dot-source it: . scripts\load-env.ps1).
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'
if (-not (Test-Path $envFile)) { Copy-Item (Join-Path (Split-Path $PSScriptRoot -Parent) '.env.example') $envFile; Write-Host "Created .env from .env.example" }
Get-Content $envFile | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
    $v = $Matches[2].Trim()
    if ($v.Length -ge 2 -and (($v[0] -eq '"' -and $v[-1] -eq '"') -or ($v[0] -eq "'" -and $v[-1] -eq "'"))) { $v = $v.Substring(1, $v.Length - 2) }
    Set-Item -Path "Env:$($Matches[1])" -Value $v
  }
}
