# RIO GPS: architecture

The current architecture document is **[docs/handover/02-architecture.md](handover/02-architecture.md)**: system diagram, stack, repo layout, data model, and how each feature works (live positions, trips, alerts, loads, drivers, plans, platform console, tracker diagnostics, mobile API).

The original v0 notes (Sept 2026) are kept below because their core principles still hold.

## Principles from v0 that still apply

- **Standalone product.** No code, database or deployment shared with the RIO TMS.
- **Two databases in one Postgres:** `rio` (ours, Drizzle) and `traccar` (Traccar's own). RIO never opens a connection to `traccar`; it uses Traccar's outgoing webhook and REST API only.
- **Device identity:** `gps_devices.id` (RIO uuid) everywhere in RIO; `external_device_id` = the provider's id (Traccar `uniqueId`, the IMEI); `imei` = hardware truth. Inbound webhook records are matched on `external_device_id`. Traccar's numeric ids never leave `@rio-gps/traccar-client`.
- **Tenant isolation:** every table carries `organization_id` directly or through a device/vehicle FK. It is derived on the server from the session, never accepted from the client. The Traccar webhook derives it from the matched device. Row-level security is still deferred.
- **Providers are data:** `gps_providers` is a table, so another provider can be added without a device schema change.
- **Assignment history:** `device_assignments` keeps `unassigned_at`, so moving a tracker between vehicles keeps history.
- **No queue until needed:** ingest writes Postgres in one transaction and publishes to Redis after commit. The worker container exists for future jobs.
