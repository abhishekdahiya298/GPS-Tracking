# packages/db: schema and migrations

Drizzle ORM 0.45 on PostgreSQL 16. Schema in `src/schema/*.ts` (exported from `src/schema/index.ts`), SQL migrations in `drizzle/NNNN_name.sql` with `drizzle/meta/` journal, runner `src/migrate.ts`.

## Making a schema change

1. Pull the latest `main` first so you have the newest migration number (0042 on 2026-11-30; the next is 0043 unless someone added more).
2. Edit `src/schema/<area>.ts`.
3. `pnpm db:generate` → read the generated SQL. Rename the file to a clear `NNNN_what_it_does.sql` name consistent with the journal if needed.
4. `pnpm db:migrate` locally; run the integration tests (they migrate a fresh test DB).
5. Deploy runs migrations automatically with the new image, before the new containers start.

## Rules

- **Additive only**: new tables, nullable columns or columns with defaults, new indexes. Never drop or rename a column or table that running code reads; never change a type in place. Old code must keep working on the new schema (rollback swaps the image, not the DB).
- Data backfills inside a migration must be idempotent and safe on a large table; otherwise write a script and ask the owner.
- Every customer table carries `organization_id` (or reaches it through a device/vehicle FK) and gets an index that matches its tenant-scoped queries.
- Coordinates are `numeric(10,7)`. Times are `timestamptz` in UTC.
- Tokens are stored as SHA-256 hashes, never raw.
- Traccar's own database (`traccar`) is never touched from here.
- Big tables: `location_history` (dedupe_key unique, insert with ON CONFLICT DO NOTHING), `alert_events`, `load_pings`. Think about index size and write cost.
