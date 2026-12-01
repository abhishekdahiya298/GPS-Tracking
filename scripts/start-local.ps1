# Starts RIO GPS locally: Docker infra (Postgres, Redis, Traccar) -> migrations -> Next.js dev server.
# Run from VS Code: Terminal > Run Build Task (Ctrl+Shift+B), or:
#   powershell -ExecutionPolicy Bypass -File scripts/start-local.ps1
$ErrorActionPreference = 'Continue'  # native tools write progress to stderr; failures are checked via $LASTEXITCODE
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }

# 1. Load .env into this process (Next.js and the migrator don't read the root .env themselves)
Step "Loading .env"
. "$PSScriptRoot\load-env.ps1"

# 2. Docker Desktop must be running
Step "Checking Docker"
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $dd) { Start-Process $dd }
  Write-Host "Waiting for Docker Desktop to start..."
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep 3; docker info *> $null; if ($LASTEXITCODE -eq 0) { break } }
  if ($LASTEXITCODE -ne 0) { throw "Docker is not running. Start Docker Desktop and run this task again." }
}
Write-Host "Docker OK"

# 3. Infra containers
Step "Starting Postgres, Redis, Traccar"
docker compose -f infra/docker-compose.yml up -d postgres redis traccar
if ($LASTEXITCODE -ne 0) { throw "docker compose failed" }

Step "Waiting for Postgres to be healthy"
$pg = (docker compose -f infra/docker-compose.yml ps -q postgres).Trim()
for ($i = 0; $i -lt 60; $i++) {
  $h = (docker inspect -f '{{.State.Health.Status}}' $pg).Trim()
  if ($h -eq 'healthy') { break }
  Start-Sleep 2
}
if ($h -ne 'healthy') { throw "Postgres did not become healthy (status: $h)" }
Write-Host "Postgres healthy"

# 4. Dependencies
Step "Installing dependencies (pnpm)"
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  corepack enable 2>$null
  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { npm install -g pnpm@9.15.0 }
}
pnpm install
if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }

# 5. Migrations
Step "Applying database migrations"
pnpm db:migrate
if ($LASTEXITCODE -ne 0) { throw "Migrations failed" }

# 6. Web app
Step "Starting web app on http://localhost:3000  (Ctrl+C to stop)"
pnpm dev:web
