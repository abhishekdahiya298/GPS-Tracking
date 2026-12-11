# 08. Mobile app (RIO GPS for iOS and Android)

## Basics

- Code `apps/mobile`, Expo SDK 57, React Native, React 19, expo-router, TypeScript. Version in `app.json`: **2.3.0**.
- Bundle id / package **`com.riogps.app`** on both stores (old preview builds used `com.riocaliforniainc.gps`; that is a different app).
- **Not in the pnpm workspace.** Installed with `npm ci` and its own `package-lock.json`. Shared code: `"@rio-gps/core": "file:../../packages/core"` plus `metro.config.js`. `.dockerignore` keeps it out of server images.
- Talks to `https://app.riogps.com` through `/api/v1/*` with a bearer token (Better Auth `bearer` plugin, token in SecureStore). Driver features use `/api/driver-app/*`. `EXPO_PUBLIC_API_URL` overrides the server.
- One app, two modes: **owner app** (carrier staff) and **driver mode**. A welcome screen offers Sign in · Create account (free) · I'm a driver.

## Structure

```
app/
  welcome.tsx, login.tsx, forgot.tsx, password.tsx, signup/ (index, details, code)
  (tabs)/        owner app: index (Overview), map, vehicles, alerts, account
  vehicle/, trips/, trip.tsx, alert/      details, trip list, trip replay, alert page
  (driver)/      driver tabs: today, loads, drive (map), me
  driver/        setup, request, paperwork, record, profile, reports, ended, removed
src/
  api/        client.ts (typed fetch, unit-tested), token storage
  auth/       sign-in logic and SessionProvider
  fleet/      FleetProvider, SSE stream with polling fallback, 24 h cache
  map/        LiveMap (MapLibre), NativeLiveMap (react-native-maps, Apple Maps on iOS), VehicleCard, FleetSheet,
              GlobeIntro, edge chips, glide, icon prefs, sprites
  trips/      trip model (stops, playback) and TripMap
  alerts/, home/, push/ (Expo push, quiet hours), updates/ (UpdateGate), driver/ (tracking, capture, session)
  theme.ts    tokens, light/dark (themed() styles; switching needs no restart)
plugins/with-apple-globe.js   config plugin: Apple realistic-elevation map on iOS 16+
scripts/make-map-sprites.py   map icon sprites; icon artwork source in repo scripts/map-icons/icons.js (shared with web)
```

## Owner app features

Live Map first (status dots when zoomed out, photo pin / Live 3D icons closer in, gliding, edge chips for off-screen vehicles, Follow, vehicle card with four facts and address, Trips / Navigate / Details / Share); Overview (map card, status tiles, needs attention, today across the fleet); Vehicles (All / Vehicles / Trailers / Assets, status chips, search); Alerts; trip replay with A/B/P markers; Account (look System/Light/Dark, map icons, notifications, quiet hours, password change, app version). Map engine and default icons follow Console → Maps & addresses without an app update.

## Driver mode

- Join by personal invite link (`riogps://driver?t=…`, one tap), phone + code (email code until Twilio is live), or company code.
- Set-up: location **Always**, notifications, Android battery settings.
- Background location (expo-location + task-manager): high accuracy, 50 m / 60 s, offline queue up to 500 points, Android foreground-service notice "Sharing location with <company>". Phone battery is reported.
- Today combines location sharing and the assigned vehicle in a compact card. The card shows vehicle-type artwork, model, plate and unit when available. Truck documents gives the driver a way to request registration, insurance or inspection records through dispatch. Current load paperwork is available from the load card. Loads: From, route, appointments, Stop / Resume on outside loads, Call the load's company. Paperwork: document scanner (react-native-document-scanner-plugin), camera, photos, files; shrunk to ~1,800 px JPEG; time and place stamped; queued offline.
- Push: "turn on location" request from the web (at most every 15 min), new load, paperwork reminders. Signed out or removed by the company → nothing is sent.
- "Stopped sharing" reminder (next build after 3.0.0): after a fix at 30 km/h or more the phone schedules a local notification 20 min ahead and every newer batch pushes it back; a slower newest fix (parking) cancels it, and so does signing out. If the app is closed mid-drive (an iPhone never restarts a swiped-away app) the phone shows "RIO GPS stopped sharing your location", and one tap starts sharing again. Rule: `stillSharingDelaySeconds` in `src/driver/model.ts`.

## Store state (check the consoles for the latest)

| Store | State |
|---|---|
| App Store (Apple id 6832835266) | 1.0.0 live in Canada, US, India. 2.1.0 (build 21) submitted Nov 16, auto-release on approval. Seller still shows "Deepak kumar" until Apple converts the account to the organization (case 30000008736187) |
| Google Play (app id 4973438841285474185) | 1.1.0 (version code 4) sent to production review Nov 11 for US + Canada. Next version code is 5 or higher (codes are never reused) |

Store listing notes: App Review sign-in uses the demo account (`support+demo@riogps.com`). Privacy answers: email + user id (owner app). **Driver mode adds background location**: update App Privacy / Data safety, the Play background-location declaration (may need a short video), and the iOS purpose strings and review notes before releasing 2.2+/2.3.

## Build and release

See [05](05-development-workflow.md#mobile-app-workflow). In short: `npm ci`, checks, then `npx eas-cli build -p ios|android --profile production --auto-submit`. New native modules (2.2.0 added expo-location, task-manager, battery; 2.3.0 added the document scanner, image picker, document picker) need a store build. After a release is live, set Latest / Required in Console → Mobile app.

Push: iOS APNs key created by EAS; Android FCM through Firebase project `rio-gps-67e22` (`google-services.json` committed; the FCM service-account key is stored in EAS credentials, never in git).

## Not built yet in the app

- Sign-up by role with plan locks and limits (the app currently gets 403 for locked features).
- ~~In-app account deletion~~ done for 2.3.0 (2026-12-03): owners Account → Delete account (password + DELETE, `/api/v1/account/delete`); drivers Me → Delete account (`/api/v1/driver-app/account/delete`: every company stops seeing the phone, companies keep their own driver record). App Store Connect: add the deletion path to the review notes.
- **3.0 part 1 (branch `feat/mobile-3-roles`, 2026-12-03):** the owner app picks its tabs from the company plan (`/api/plan` menu). Carriers: Overview, Map, Vehicles, Driver + Load, Account (owner's reference; Alerts from the bell). Brokers: Loads, Map, New load, Alerts, Account. New: `app/(tabs)/jobs.tsx` (Driver + Load / broker Loads), `app/load/[id].tsx` (F4/B3), `app/load/new.tsx` (F5/B4), `app/driver-detail/[id].tsx`, `src/loads/*` (model + tests, LoadMap/LoadsMap, PlaceField, TimeField, RoleProvider). Driver: `app/driver/load.tsx` (D5B) and `app/driver/deliver.tsx` (D6B) with the new driver-app action `delivered` (+ `receivedBy`). Design: mobile canvas pages 2–4.
- Still to build: live map vehicle rail (owner's reference), driver documents upload from the phone, assign driver to a truck (F7), plan lock screens (F8), driver ↔ dispatch messages (D11, needs server).
- Gliding on the MapLibre (Android OpenStreetMap) engine; Google Maps on Android needs a Maps key in `app.json`.
- Real-phone test with 300+ vehicles.
