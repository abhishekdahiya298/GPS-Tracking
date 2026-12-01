#!/bin/bash
# Stops the local Docker infra (keeps all data volumes).
cd "$(dirname "$0")/.."
docker compose -f infra/docker-compose.yml stop
