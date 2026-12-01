# Stops the local Docker infra (keeps all data volumes).
Set-Location (Split-Path $PSScriptRoot -Parent)
docker compose -f infra/docker-compose.yml stop
