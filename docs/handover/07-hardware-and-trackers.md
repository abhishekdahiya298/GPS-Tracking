# 07. Hardware and trackers

## Models

| Model | Use | Protocol / port | Notes |
|---|---|---|---|
| **Teltonika FTM880-Q2AB0** | Trucks (and originally trailers) | Teltonika Codec 8 Extended, TCP 5027 | North American version (FCC, IC, PTCRB, AT&T). LTE Cat M1, IP69K, 320 mAh backup, 10–30 V. Firmware 2.1.4. Never order Q3AB0 (EU) |
| **Teltonika FTM164** | Trailers and some trucks | Codec 8 Extended, TCP 5027 | 2600 mAh battery (good for unhooked trailers), BLE, IP69K, 8–32 V. Firmware 3.7.3 (Nov 29). Internal GNSS antenna: needs a clear view of the sky, not under metal |
| **Kingwo NT28E** | Test only | upro, TCP 5095 | Label "ID" = terminal id used by RIO/Traccar (862601388000266); modem IMEI 868206084501927. Sends local time (UTC+8) labelled UTC; RIO corrects it. Configured by SMS (works through Hologram) |
| FMM230 | Rejected | — | No IC / PTCRB listed for Canada |

Trailer wiring: tracker on the 7-way connector, **blue pin (auxiliary/ABS)**, which is live when a tractor with ignition on is plugged in. When unhooked the tracker runs on its battery and the map keeps the last location ("Parked (unhooked)"). Never use lighting circuits.

## SIM cards

Hologram, pay as you go: $1/SIM/month + $0.03/MB, APN `hologram`, no auth. Hologram SIMs count as roaming on every carrier, so tracker configs set the same values for Home and Roaming. RIO syncs SIMs and daily usage read-only (`HOLOGRAM_API_KEY`, `HOLOGRAM_ORG_ID`) and shows cost per tracker. SMS commands to Teltonika FTM units need the format `<password> <command>`: with no SMS password set, exactly **one** leading space (` cpureset`). Two leading spaces are ignored; that is why SMS "did not work" on FTM units until 2026-12-13. Kingwo takes its own SMS format. Data per truck: ~2.5 MB per driving day on fast-record configs, ~0.3–0.8 MB on the low-data configs.

## Teltonika FOTA WEB

- https://fota.teltonika.lt, company **Rio GPS** (Basic level). Device groups **Trucks** (287346) and **Trailers** (287347).
- Remote config: Files → upload `.cfg` → Create task "Upload configuration" for selected devices. The device applies it at its next FOTA check-in. Force it now with `web_connect` (console → tracker diagnostics → "Install FOTA task now", or SMS ` web_connect` with ONE leading space).
- Firmware: task type "Upload Firmware Bundle Container", file `FTx.Ver.3.7.3.tpack`. Needs ≥ 3.7.0-rc.22, so FTM880s (2.1.4) cannot use it; ask Teltonika for the FTM880 path.

## Standard config files (owner's laptop Downloads and FOTA Files)

| File | For | Key settings |
|---|---|---|
| `RIO-GPS-FTM880-v2.cfg` | FTM880 trucks | Moving 400 m / 60 s / 15°, send 30 s; parked record 14400 s (4 h); online sleep after 10 min; After time sync; smart ignition; crash High; unplug, towing, jamming High; ignition ON counter |
| `RIO-GPS-FTM164-truck-v2.cfg` | FTM164 in trucks | Same as the FTM880 truck file |
| `RIO-GPS-FTM164-trailer-v2.cfg` | FTM164 trailers | Moving 400 m / 60 s / 15°, send 60 s; parked 4 h; sleep after 5 min; no smart ignition; crash off |
| `RIO-GPS-FTM164-lowdata-v1.cfg` | Older base | 60 s / 1000 m / 25°, send 120 s, idling 3600 s |
| `RIO-GPS-FTM880-v1.cfg` | Older FTM880 base | 10 s / 1000 m / 25°, send 120 s |

All: APN `hologram` (Auto APN on), server `tracker.riogps.com:5027` TCP, Codec 8 Extended with AVL confirmation, second server off, IO for ignition, movement, external voltage (800), battery, GSM, GNSS status/HDOP, odometer, sleep.

**Do not push:** `RIO-GPS-FTM164-trailer-v1-part1 (1).cfg` and the FTM164 offline `v1.cfg` (blank APN and server). Both silenced trackers.

To do on every unit: set a config password, SMS password and authorised numbers (not done yet). TLS to Traccar is a later option (needs a certificate on both sides).

Tracker diagnostics → "Check settings" reads `getparam` and compares with the right standard file for that tracker (`apps/web/src/lib/tracker-profiles.ts`).

## Installed fleet (state on 2026-11-30)

| Tracker (IMEI) | Vehicle | FW / config | State |
|---|---|---|---|
| FTM880 864361078566115 | Truck 202 (Rio Panjeta) | 2.1.4 / FTM880-v2 | Healthy |
| FTM880 864361078566024 | Truck 205 | 2.1.4 / FTM880-v2 | Parked; **truck battery 8.3 V** — check battery / drain |
| FTM164 868038076566380 | Truck 203 | 3.7.3 / FTM164-truck-v2 | Asleep; **truck power 5.7 V** — isolator, flat battery or loose wire |
| FTM164 868038076567552 | Trailer 203 | 3.7.3 / trailer-v2 | **GNSS hardware failed** (0 satellites after cold start). Swap and RMA (Teltonika ticket 647138) |
| FTM164 868038076566554 | Trailer 204 | 3.7.3 / trailer-v2 | Healthy |
| FTM164 868038076566455 | Trailer 205 | 3.7.3 / trailer-v2 | Back online, unhooked |
| FTM164 868038076567461 | Trailer 207 | FW 3.7.3 queued | Silent ~10 days (battery dead) |
| FTM164 868038076566323 | Trailer 202 | FW 3.7.3 queued | Silent ~17 days (battery dead) |
| FTM164 868038076566372 | Trailer 206 | — | Silent ~30 days; **no SIM** (its SIM 6883580 went into the Kingwo NT28E) |
| FTM164 868038076566406 / 6646 / 6222 / 7537 / 6471 | ISHWAR TRUCKLINE 05 / 04 / 01 / 03 / 02 | FW 3.7.3 queued | Silent since Nov 19 — not installed or not powered |
| FTM164 868038076566315 | NRC LOGISTICS 01 | queued | Same |
| FTM164 868038076566307 | BROTHERHOOD TRANSPORT 01 | queued | Same. **Note:** earlier notes call 6307 "the spare" for Trailer 203; it is now registered to this customer. Pick another spare |
| FTM164 868038076566299 | PRIME POWE 01 | queued | Same |
| Kingwo NT28E 862601388000266 | TEST DEVICE | — | Bench unit; RIO still links its SIM to the old Trailer 206 tracker |
| Demo 359990000001015 … 1072 | RIO GPS Demo trucks 101–105, trailers 501–502 | simulated | Always moving |

FOTA also holds about 16 "Inactive" FTM164s in stock (never connected) with pending lowdata-v1 tasks. Give them the v2 file for their role before installing.

## How to read tracker problems

- **Reports arrive but no new position** → no GNSS fix (Teltonika repeats the last coordinates or sends 0,0). RIO drops those and shows "No GPS · last fix X ago". Check mounting / sky view, power-cycle, then `getinfo` / `getgps`. 0 satellites minutes after a cold start while driving = hardware.
- **Parked unit reports every 4 h with GPS off** → normal sleep on v2 configs ("Asleep, parked").
- **Trailer at 0 V** → unhooked (normal). **Truck below 6 V** → power cut; 6–11.8 V → weak truck battery.
- **Silent** → no power and empty battery, no SIM, or a bad config (check Hologram sessions: tiny keep-alive traffic only = no server set).
- Commands go through Traccar over GPRS (Codec 12) while the tracker is connected. When it is not, use SMS from Hologram (Manage SIM → Send message to SIM) with one leading space; no SMS reply has ever come back through Hologram, so judge by the result (new data session, reports in RIO).
- **Stuck tracker** (driving, full power, then silent; SIM shows sessions with 0 B): SMS ` cpureset`. If the SMS shows no "delivered" event, pause and resume the SIM in Hologram first so the modem re-attaches, then send again. The tracker keeps recording while stuck and uploads the backlog after the restart (TRUCK-203, 13 Dec 2026: 23 h silent, 2,798 reports uploaded).
