# apps/mobile: RIO GPS app (Expo, iOS + Android)

Root rules in `/CLAUDE.md` apply. Full background: `docs/handover/08-mobile-app.md` and `apps/mobile/README.md`.

## Must know

- **Not in the pnpm workspace.** Use `npm ci` (never `npm install`, it rewrites the lockfile). Shared code comes from `packages/core` via `"@rio-gps/core": "file:../../packages/core"` and `metro.config.js`. Anything both web and app need (status rules, phone validation, trips, app-version compare, time zones) belongs in `packages/core`.
- Bundle id `com.riogps.app` (never change it). Version in `app.json` (`expo.version`, currently 2.3.0). Build numbers auto-increment on EAS.
- Server: `https://app.riogps.com` through `/api/v1/*` with a bearer token (SecureStore). Driver features: `/api/driver-app/*`. Override with `EXPO_PUBLIC_API_URL`.
- Two modes: owner app `app/(tabs)` (Overview, Map, Vehicles, Alerts, Account) and driver mode `app/(driver)` (Today, Loads, Drive, Me) plus `app/driver/*`.
- Maps: `src/map/NativeLiveMap.tsx` (react-native-maps; Apple Maps on iOS) and `src/map/LiveMap.tsx` (MapLibre; Android default). The engine and default icons come from the server (Console → Maps & addresses).
- Chips (canvas MD "Chips"): `src/components/chips.tsx` (FilterChip/FilterChipRow, StatusPill, InfoChip, CountSegmented, StatusEdge); meanings → tone + icon in `src/components/chipMeaning.ts`. Load progress bar: `src/loads/LoadProgress.tsx` (maths in `@rio-gps/core/load-progress`).
- Theme: `src/theme.ts`; styles via `themed()` so light/dark switches without restart. Calm design: white/navy/blue, colour only for status (same tokens as web).
- Live data: `src/fleet/sse.ts` + `stream.ts` (SSE with polling fallback), 24 h cache.
- Background location (driver): `src/driver/tracking.ts` (expo-location + task-manager), offline queue, Android foreground service. Paperwork capture: `src/driver/capture.ts`.

## Checks before a PR

```bash
cd apps/mobile
npm ci
npm run typecheck && npm run lint && npm test
npx expo export --platform ios     # proves the bundle builds
```

Pure logic lives in `*/model.ts` files with `*.test.ts` next to them (vitest). Add tests there.

## Builds and releases (owner runs these)

```bash
npx eas-cli build -p ios --profile production --auto-submit
npx eas-cli build -p android --profile production --auto-submit
```

- A new native module = a new store build (no OTA path).
- Store privacy must match features (driver mode uses background location: update App Privacy, Play data safety and the background-location declaration).
- After a release is live, set Latest/Required in Console → Mobile app (`app_releases`); the app's `UpdateGate` reads it. The server answers 426 to versions below Required.
- Never commit the FCM service-account key or Apple keys; they live in EAS credentials. `google-services.json` is fine to commit.
