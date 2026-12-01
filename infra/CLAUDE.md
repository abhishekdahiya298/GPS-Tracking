# infra: production and local infrastructure

Runbook: `docs/handover/06-operations-runbook.md`, `docs/OPERATIONS.md`, `docs/DEPLOYMENT.md`, `docs/DISASTER_RECOVERY.md`.

## What is here

| Path | What | Applied how |
|---|---|---|
| `docker-compose.yml` | postgres, redis, traccar, web, worker, reverse-proxy (Caddy); volumes incl. `documents-data` | Deploy restarts only web + worker |
| `docker/web.Dockerfile`, `worker.Dockerfile` | Images (Node 20 alpine, non-root web) | Built by GitHub Actions on Deploy |
| `docker/daemon.json` | live-restore, bounded logs | `host/setup.sh` |
| `Caddyfile` | TLS, CSP/HSTS/headers, SSE, geolocation policy | Validate, then `up -d --force-recreate reverse-proxy` (single-file bind mount) |
| `traccar/traccar.xml.template`, `entrypoint.sh` | Protocol ports, JSON forward to RIO with Bearer secret, retries | `up -d --no-deps traccar` (~10 s tracker downtime) |
| `traccar/retention.*` | Delete Traccar positions older than 30 days, 04:30 UTC | systemd timer |
| `postgres/init-databases.sh` | Creates `rio` and `traccar` DBs/users on first start | First container start only |
| `postgres/register-device.sql` | Manual device registration (old way; console bulk import is the normal way) | psql |
| `backup/pg-backup.sh` + timer | Nightly encrypted dump + documents to DO Spaces | systemd timer; also before every deploy |
| `deploy/rio-deploy` | Server deploy/rollback/status with health check and auto rollback | Installed to `/usr/local/sbin` by `deploy/install.sh`; called by the GitHub Deploy workflow through a forced-command SSH key |
| `host/setup.sh` | Docker daemon, swap, retention timer | Run once on the host |

## Rules

- Changes here affect the live server and real trackers. Get the owner's OK before any change that restarts Traccar or Caddy, opens a port (also needs the DO Cloud Firewall), or touches backups.
- Public ports are only 22, 80, 443 and the tracker ports (5027, 5015, 5023, 5095). Postgres, Redis, Traccar 8082 and web 3000 stay on 127.0.0.1.
- Never put secrets in these files; they come from `/opt/rio-gps/.env` (template `.env.production.example`).
- After editing `deploy/rio-deploy`, it must be re-installed on the server (`bash /opt/rio-gps/infra/deploy/install.sh`).
- Test compose/Caddy changes locally (`docker compose config`, `caddy validate`) before proposing them.
