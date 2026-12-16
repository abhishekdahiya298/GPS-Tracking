# Loads, documents and team drivers (v3.1)

Who uses it: carrier owners and dispatchers, brokers, and drivers. Requested by the owner on 2026-12-11; screens approved on the mobile canvas (page "6 · NEW for approval"). Status and what is left: `docs/handover/09-open-items-and-backlog.md`. Decisions: `docs/handover/03-decisions-log.md` (2026-12-11).

## What changed and where

| Outcome | Rule (packages/core) | Server (apps/web) | App (apps/mobile) | Tests |
|---|---|---|---|---|
| A stop with no appointment (FCFS) is late only after it closes | `loads.ts` `stopDeadline`, `fcfsWindowProblem`; `stop-time.ts` `fcfsWindowText`, `FCFS_LABEL` | `lib/load-deadlines.ts`, `lib/loads.ts` (StopSchema, `stopColumns`), `lib/driver-app.ts` | `src/loads/ExtraStops.tsx` (`StopFields`), `src/loads/stops.ts`, `src/driver/model.ts` (`stopExpectsText`) | core `loads.test.ts`, `stop-time.test.ts`; `loads.itest.ts` "no appointment (FCFS)…"; app `stops.test.ts`, `driver/model.test.ts` |
| Stop time zone chosen in the app | `timezones.ts` `NORTH_AMERICA_ZONES` | existing `timeZone` on stops | `src/loads/ZoneRow.tsx` | app `stops.test.ts` |
| Team driver (two equal drivers) | `loads.ts` `loadDriverPhones` | `lib/loads.ts` (`coDriver*`), `lib/driver-app.ts`, `lib/driver-loads.ts` (`feedingLoadIds`), `lib/load-late-push.ts`, `lib/paperwork.ts` (reminders) | `src/loads/TeamDriver.tsx`, `src/loads/team.ts` | `loads.itest.ts`; app `stops.test.ts` |
| Edit a finished load's details | `loads.ts` `ENDED_LOAD_EDITABLE`, `endedLoadLockedFields` | `lib/loads.ts` `updateEndedLoad` | `app/load/edit.tsx` (finished form), `app/load/[id].tsx` (Edit, More) | `loads.itest.ts`, `mobile-owner-actions.itest.ts` |
| Archive / restore; delete only if never started | `loads.ts` `canArchiveLoad`, `canDeleteLoad` | `lib/loads.ts` `setLoadArchived`, `deleteLoad`; `api/loads/[id]/status`; `api/loads?archived=1` | `app/load/[id].tsx`, `src/loads/api.ts` | `loads.itest.ts`, `plans.itest.ts` |
| Loads list: chips, sorts, Today / This week | `load-list.ts` | `lib/load-list-core.ts`, `lib/load-list.ts` | `src/loads/carrierModel.ts`, `brokerModel.ts`, `SortButton.tsx`, `app/(tabs)/jobs.tsx` | core `load-list.test.ts`; web `load-list.test.ts`; `loads.itest.ts`; app `carrierModel.test.ts`, `brokerModel.test.ts` |
| Loads lists open on All time (2026-12-16); Today and This week are a click away | `load-list.ts` `DEFAULT_LOAD_WINDOW` | `lib/load-list-core.ts` (`LoadListQuery`: list page and `api/loads/export`) | `app/(tabs)/jobs.tsx` | web `load-list.test.ts`; `load-list.itest.ts` "opens on All time…" |
| Status set straight from a load list (2026-12-16): the status pill is the control, current stage ticked, plus Mark as delivered; only with `loads.write`, never for ended, unaccepted or "Needs a driver" loads | `loads.ts` `manualStageChoices` | `components/app/load-status-control.tsx` (used by `drivers/loads/driver-loads-view.tsx`, which is also the broker Loads page); existing `api/loads/[id]/status` | `src/loads/StagePill.tsx`, `stageModel.ts`, `CarrierCards.tsx`, `BrokerLoadCard.tsx`, `app/(tabs)/jobs.tsx` | core `loads.test.ts`; web `load-status-control.test.tsx`; app `stageModel.test.ts` |
| A new rate confirmation is "In packet" from the start (2026-12-16); other company documents stay out until turned on | `packet.ts` `inPacketByDefault` | `lib/paperwork.ts` `addLoadDocument`, `api/loads/[id]/documents` (`includeInPacket` left out = the default) | `src/loads/api.ts` `addDocument` (no longer sends "0") | core `packet.test.ts`; `paperwork.itest.ts` |
| Company documents added from the app | | existing `api/loads/[id]/documents` | `app/load/[id].tsx`, `src/components/FileSourceSheet.tsx`, `OptionSheet.tsx` | `paperwork.itest.ts` (existing) |
| Driver opens / takes back their own load document | | `lib/driver-receipts.ts` (`paperworkDocForDriver`, `removeOwnPaperworkDoc`), `api/driver-app/loads/[id]/paperwork/[docId]` | `app/driver/paperwork.tsx` | `paperwork.itest.ts` "before delivery the driver…" |
| Service and repair records with costs | `vehicle-service.ts` | `lib/vehicle-service.ts`, `api/vehicles/[id]/service-records`, `api/driver-app/vehicles/[id]/service-records` | `src/docs/ServiceRecords.tsx`, `ServiceFormScreen.tsx`, `serviceModel.ts` | core `vehicle-service.test.ts`; `driver-app.itest.ts` "service and repair records…"; app `serviceModel.test.ts` |
| Driver photo | | `lib/driver-photo.ts`, `api/driver-app/me/photo`, `api/drivers/[id]/photo` | `src/components/Avatar.tsx`, `app/(driver)/me.tsx` | `driver-app.itest.ts` "the driver sets their picture…" |
| Vehicles with no tracker in the app | | existing `GET /api/vehicles` | `src/fleet/model.ts` `untrackedVehicles`, `app/(tabs)/vehicles.tsx` | app `fleet/model.test.ts` |

Database: migration `0059_load_fcfs_team_archive_service_records.sql` (additive: new nullable columns and columns with defaults on `loads` and `drivers`, new table `vehicle_service_records`, one partial index). Older app builds keep working: they never send the new fields, and the server keeps what is stored when a field is left out.

## How to check it locally

```bash
pnpm db:migrate && pnpm typecheck && pnpm lint && pnpm test
cd apps/web && TEST_DATABASE_URL=postgres://…/rio_test TEST_REDIS_URL=redis://localhost:6379 pnpm test:integration
cd apps/mobile && npm ci && npm run typecheck && npm run lint && npm test && npx expo export --platform ios
```
