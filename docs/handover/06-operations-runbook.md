# 06. Operations runbook

Detailed versions live in the repo: `docs/OPERATIONS.md`, `docs/DEPLOYMENT.md`, `docs/DISASTER_RECOVERY.md`, `docs/PLATFORM.md`. This page is the short form plus the lessons learned.

## Production server

- DigitalOcean droplet **GPS-TRACKER** (id 600726719, NYC1), Ubuntu 24.04, 4 vCPU, 7.8 GB RAM, 154 GB disk, 2 GB swap. IP 142.93.200.222.
- App checkout `/opt/rio-gps` (git needs `-c safe.directory=/opt/rio-gps`). Secrets in `/opt/rio-gps/.env` (mode 600; backups `.env.bak-*`).
- Containers (`docker compose --env-file .env -f infra/docker-compose.yml`): postgres, redis, traccar, web, worker, reverse-proxy (Caddy). Plus `rio-demo-sim` (not in compose).
- Docker daemon: `live-restore` on, bounded json logs. SSH: keys only, root without password. DO Cloud Firewall `rio-gps-production`: 22, 80, 443, 5015, 5023, 5027, 5095. ufw off (the cloud firewall does the job).
- Unattended security upgrades on; patch monthly (see `docs/OPERATIONS.md`).
- Access in practice: the owner's DigitalOcean web console. It can drop during long builds: run long jobs with `nohup … > /var/tmp/x.log 2>&1 &` and read the log.

Shortcut used in every command below:

```bash
cd /opt/rio-gps
C='docker compose --env-file .env -f infra/docker-compose.yml'
```

## Deploy and rollback

Normal path: **GitHub → Actions → Deploy → Run workflow** on `main`, choose `deploy` (≈14 min), `rollback` (≈1 min) or `status`.

What `rio-deploy` (installed at `/usr/local/sbin/rio-deploy`) does: backup → fast-forward config files → tag current images `:rollback` → run migrations with the new image → `up -d --no-deps --no-build web worker` → health (web healthy, `127.0.0.1:3000/api/health/ready`, HTTPS through Caddy, worker up 20 s; up to 150 s) → on failure restore `:rollback` automatically. Keeps 5 versions in `/var/lib/rio-deploy`. One deploy at a time (flock). The GitHub secret `DEPLOY_SSH_KEY` is a key that can only run this script.

On the server: `rio-deploy status`, `rio-deploy rollback`.

Replace the deploy key: `sed -i '/rio-deploy github-actions/d' /root/.ssh/authorized_keys && bash /opt/rio-gps/infra/deploy/install.sh`, then `base64 -w0 /root/rio-deploy-key; echo`, paste that **one line** into the secret, `shred -u /root/rio-deploy-key`. (Copying the multi-line key from the web console broke it twice.)

Things the Deploy workflow does **not** restart:
- **Traccar** after a change to `infra/traccar/*`: `$C up -d --no-deps traccar` (≈10 s of tracker downtime; devices retry and resend).
- **Caddy**: since 2026-12-03 `rio-deploy` recreates the reverse proxy itself when `infra/Caddyfile` changed, after validating the new file (an invalid file is logged and the old config stays). This needs the new script installed once: `bash /opt/rio-gps/infra/deploy/install.sh` (keeps the existing deploy key). By hand (single-file bind mount → must be recreated, not reloaded); validate first:
  `docker run --rm --env-file .env -v $PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`, then `$C up -d --force-recreate reverse-proxy`.
- **Server `.env` changes** (for example Twilio or Geoapify keys): edit `.env`, then `$C up -d --no-deps web worker`.

## Health and monitoring

- `https://app.riogps.com/api/health/ready` → `ready` (checks Postgres and Redis). `/api/health` is liveness only.
- DigitalOcean uptime check on that URL from US East and West every 60 s (alert after 2 min down; TLS expiry < 14 days). Resource alerts: CPU > 80 %, memory > 90 %, disk > 80 % for 5 min. Alerts go to riopanjeta@gmail.com.
- **Not monitored:** the tracker ports (DO uptime can't check TCP). Watch the Trackers page in the console.
- Logs: `$C logs --tail 200 web`, `docker logs -f --tail 50 rio-gps-traccar-1`, Traccar file log `docker exec rio-gps-traccar-1 grep <IMEI> /opt/traccar/logs/tracker-server.log`.
- `ingest.stats` log lines count accepted / no_fix / duplicate records per device.
- The Traccar log shows a connect/disconnect every 30 s: that is the container health check on 5027, not a device.

## Backups and restore

- `infra/backup/pg-backup.sh` via systemd timer: nightly `pg_dump` of `rio` (and Traccar config), plus `documents.tar.gz` of the paperwork volume, encrypted, copied to DO Spaces bucket `rio-gps-backups-rc26` (SFO3, private). Local copies in `/var/backups/rio-gps/<timestamp>`. Also runs before every deploy.
- Restore procedure (tested): `docs/DISASTER_RECOVERY.md` and `scripts/restore-db.sh`.
- Traccar positions are kept 30 days (`rio-gps-traccar-retention.timer`, 04:30 UTC). RIO's `location_history` is the long-term record.

## Traccar

- Version 6.15.3. Config template `infra/traccar/traccar.xml.template`; forward to RIO as JSON with the Bearer secret; retries 1 s doubling × 8.
- Listeners: teltonika 5027, huabao/JT808 5015, gt06 5023, upro (Kingwo) 5095.
- Admin UI on 127.0.0.1:8082 only (SSH tunnel if needed). RIO uses its REST API with `TRACCAR_API_USER/PASSWORD` for device registration, diagnostics and commands.
- Send a command by hand (example getgps to Traccar device id 3):
  ```bash
  ( set -a; . ./.env; curl -s -u "$TRACCAR_API_USER:$TRACCAR_API_PASSWORD" -H 'Content-Type: application/json' \
    -d '{"deviceId":3,"type":"custom","attributes":{"data":"getgps"}}' http://127.0.0.1:8082/api/commands/send )
  ```
  Normally use the console's tracker diagnostics page instead.

## Adding trackers and customers

1. Platform console → Customers → New customer (plan, time zone, units).
2. Trackers: register in stock or straight to the customer: Customer → Bulk import (up to 200 IMEIs; registers in Traccar too).
3. SIM cards: Console → SIM cards → Import list (ICCID + IMEI links them), or Hologram sync.
4. Configure the tracker (FOTA task with the right standard config, see [07](07-hardware-and-trackers.md)).
5. The customer (or you with View as) adds vehicles and assigns trackers. A new unit can show "Never" for a few minutes until its first record.

Old manual way (kept for reference): `infra/postgres/register-device.sql`.

## Demo fleet simulator

- Container `rio-demo-sim` on the server (node:22-alpine, host network, 128 MB). Code on branch `feat/demo-sim` in `infra/demo-sim/` (not merged to main), installed into `/opt/rio-demo-sim/src` by `git archive`.
- Sends Codec 8 Extended to 127.0.0.1:5027 for 7 made-up IMEIs (`35999000000xxxx`), one short TCP session per record. Trucks 101–104 drive real routes (OSRM, cached), 105 idles, trailer 501 is unhooked, 502 hooked to 101.
- Logs `docker logs -f --tail 50 rio-demo-sim`. Stop / update: `bash /opt/rio-demo-sim/src/infra/demo-sim/install.sh [stop]`. Deploys don't touch it.
- Demo login for App Review: `support+demo@riogps.com` (password with the owner).
- **Demo accounts for app testing / review (one password for all):** after a deploy that has `scripts/demo-accounts.ts`, run on the server
  `echo 'THE-PASSWORD' | docker compose --env-file .env -f infra/docker-compose.yml exec -T web pnpm admin:demo-accounts`.
  It seeds the demo data (RIO GPS Demo team, drivers on Trucks 101–105, fleet loads; RIO Demo Brokerage with loads sent to the same drivers and to one driver with no company), puts the two demo companies on RIO Fleet / RIO Broker, and sets the password of every `support+…@riogps.com` demo user and every 555-01xx demo driver. It prints the full list. Safe to run again (changes the password, adds nothing twice). Real customers are never touched.

## Scaling path (agreed Nov 2)

- Up to ~500 trackers: this droplet; resize if alerts fire.
- ~500–2,000: DO Managed Postgres, Traccar on its own droplet.
- 2,000+: several web droplets behind a load balancer (sessions and live updates already go through Redis). Move schedulers to the worker first.
- A staging server (staging.riogps.com, ~$12/month) is recommended before big changes; not created yet.

## Incidents worth remembering

| Date | What happened | Lesson |
|---|---|---|
| Sep 18–24 | First tracker rejected as "Unknown device"; then no power; then 405 from the webhook; then empty DB | Register in Traccar first; check external power; `forward.type=json`; run migrations |
| Oct 7 | Real Resend key put in `.env.example` | Check `git status` and the diff before each commit |
| Nov 2 | Deploy key broken by copy from the web console | Copy keys as one base64 line |
| Nov 16–18 | Trailer config built from factory defaults had no APN/server → trailer stopped sending | Always build configs from a working base file; test on one unit |
| Nov 27 | An FTM164 offline config pushed to FTM880 truck 202 (blank APN and server) → silent; recovered because Auto APN + FOTA were still on | Check every .cfg's server/APN before pushing |
| Nov 29 | Kingwo NT28E sends UTC+8 time labelled UTC → points 8 h in the future blocked real ones | Ingest corrects the clock per tracker profile; a future current location is always replaced |
