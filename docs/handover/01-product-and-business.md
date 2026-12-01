# 01. Product and business

No secrets are in this file. Passwords and API keys live only in the server `.env`, the owner's password manager, and the provider dashboards.

## Company

- **Legal name:** RIO GPS INC., a federal corporation (CBCA), corporation number 1756384-1. Renamed from Rio Safety & Compliance Inc. on 2026-10-20.
- **Address:** 202-5 Brisdale Dr, Brampton, ON L7A 0S9.
- **D-U-N-S:** 250068921 (updated to "Rio GPS Inc", Nov 2026).
- **People:** Deepak Kumar (1st Vice President, signs for the company on Apple, Google, Twilio and Microsoft). Abhishek Dahiya (developer, GitHub owner, Org Admin of the RIO California account).
- **Related company:** "Rio California Inc" is the older trucking company name. The first tracker customer in RIO was created as "RIO California Inc". The 13 Oct Teltonika pro forma invoice also billed "Rio California Inc"; confirm which company is invoiced before paying suppliers.
- **Support:** support@riogps.com (Microsoft 365; aliases info@, sales@, deepak@). Phone +1 (805) 666-5977 (shown on the website).

## Who uses the product

| User | What they do | Where |
|---|---|---|
| Carrier / fleet (company admin, fleet manager, dispatcher, viewer) | Live map, vehicles, trips, alerts, reports, maintenance, drivers, own loads | Web app, owner mobile app |
| Broker | Loads with any driver or carrier, shipper links, paperwork | Web app (RIO Broker plan) |
| Driver | Accepts requests, shares location while signed in, scans paperwork | RIO GPS mobile app (driver mode). Free forever |
| Shipper / end customer | Sees one load's status and ETA | Public page `/track#<token>` (no login) |
| Anyone with a share link | Sees one vehicle live until the link expires | Public page `/share#<token>` |
| Platform admin (super admin) | Customers, trackers, SIMs, plans, billing, leads, diagnostics | Platform console `/admin` |

Organization roles: `ORG_ADMIN`, `FLEET_MANAGER`, `DISPATCHER`, `VIEWER`. Platform admins have `users.is_super_admin` and are **never** members of a customer; they enter a customer through the audited "View as customer".

## Plans and pricing (current, decided 2026-11-30)

| Plan | For | Price | Notes |
|---|---|---|---|
| **RIO Fleet** | Carriers | $50 / month | Vehicles, trackers, maintenance, drivers, own loads, alerts, reports |
| **RIO Fleet Free** | Carriers | $0 | After trial. In production only Cameras is locked; history 90 days |
| **RIO Broker** | Brokers | $100 / month | Loads, broker dashboard, live loads map, shipper links. Load allowance and per-load price are 0 for now |
| **RIO Broker Free** | Brokers | $0 | After trial |

- New sign-ups get the paid plan of their type **free for 30 days**, then drop to the Free plan. Nothing is deleted or blocked; they see Upgrade. A reminder starts 5 days before the end.
- **Prices are hidden** from customers ("Ask for price"); a per-plan console switch can show them.
- **Everything is configurable by the super admin** in Console → Plans: features (on / locked / hidden), side menu layout per plan, limits (trucks, drivers, members, loads per month, history days), prices.
- Older plans (GPS, Loads Starter/Pro/Pay-as-you-go, GPS + Loads, Free Basic, Free internal & testing) are turned off. Migration 0041 moved every company to RIO Fleet or RIO Broker with no trial.
- **Billing is manual for now:** usage ledger (`billable_trackers`, `billable_loads`), monthly Usage & billing page with CSV, invoice status per customer per month (draft / sent / paid / void). No payment provider yet. Options compared: Stripe (least work), Helcim + Rotessa (lowest fees). Owner has not chosen.
- Archived customers are never billed.

Earlier suggestions that are **not** the current price list: $19.99 truck / $14.99 trailer per month with a 12-month term (Oct 2026), and Loads Starter $49 / Pro $149 / $2.50 per load (Nov 2026).

## Customers (production)

- **Rio Panjeta Trucking** (and the older "RIO California Inc" org): the owner's own fleet. Trucks 202, 203, 205 and trailers 202–207 with Teltonika trackers.
- **ISHWAR TRUCKLINE, NRC LOGISTICS, BROTHERHOOD TRANSPORT, PRIME POWE**: carriers with FTM164 units registered 19 Nov 2026 that have not reported since (not installed or not powered).
- **RIO GPS Demo** (`rio-demo`, `is_demo`): 7 simulated vehicles that always move (see [06](06-operations-runbook.md#demo-fleet-simulator)). Used for App Store review login, screenshots and sales demos. On 30 Nov it was left on RIO Fleet Free after a test; put it back on RIO Fleet.
- **RIO Demo Brokerage**: demo broker company.
- Two customers named "RIO PANJETA TRUCKING INC" with no trackers looked like a duplicate (Oct 31); the owner can archive one.

## Domains and email

| Use | Address |
|---|---|
| Website | https://www.riogps.com (Vercel; apex redirects to www) |
| App | https://app.riogps.com (`AUTH_URL`); old https://gps.riocaliforniainc.com (`AUTH_ALIAS_URLS`) |
| Trackers | tracker.riogps.com (new units); tracker.riocaliforniainc.com (same IP, older units) |
| App email sender | no-reply@riogps.com via Resend |
| Company mailbox | support@riogps.com (Microsoft 365, tenant riogps.onmicrosoft.com) |

DNS: riogps.com and riogpsinc.com at GoDaddy; riocaliforniainc.com at Cloudflare. `app` and `tracker` A records → 142.93.200.222. SPF, DMARC (quarantine) and Resend DKIM are set. Microsoft DKIM is not enabled yet.

## Third-party accounts

| Service | Used for | Notes |
|---|---|---|
| DigitalOcean | Droplet, Spaces backups, uptime and resource alerts | Alerts go to riopanjeta@gmail.com |
| GitHub | Code, CI, Deploy workflow | Secret `DEPLOY_SSH_KEY`; environment `production` |
| Resend | App email | Domains riogps.com and riocaliforniainc.com verified |
| Twilio | SMS codes and invites | Toll-free +1 (877) 852-2108; toll-free verification submitted 25 Nov. Env vars go on the server after approval |
| Hologram | SIM cards for trackers | Pay as you go: $1/SIM/month + $0.03/MB. Read-only API used for SIM sync and usage |
| Teltonika FOTA WEB | Remote config and firmware for Teltonika trackers | Company "Rio GPS", groups Trucks and Trailers |
| Expo / EAS | Mobile builds and store submit | Account `abhidahiya77`, project `rio-gps` |
| Apple Developer | App Store | Team G28RKLBMW2, enrolled as Individual; conversion to organization requested (case 30000008736187). App id 6832835266 |
| Google Play | Play Store | Organization account "RIO GPS", app id 4973438841285474185 |
| Firebase | Android push (FCM) | Project rio-gps-67e22 |
| Google Search Console | SEO | Domain property riogps.com |
| OpenFreeMap / OpenStreetMap | Map tiles, Nominatim addresses | Free. Geoapify recommended as the address service as the fleet grows (`RIO_GEOAPIFY_KEY`) |

## Website (rio-website)

Next.js static site on Vercel: home, solution pages (truck, trailer, car, van, equipment, load tracking, GPS tracker, Canada/US), pricing form, help, privacy, terms, `/sms` text-message terms. The pricing form posts to the app's `POST /api/leads` (CORS allowlist `PUBLIC_SITE_ORIGINS`). SEO: sitemap, canonical tags, Open Graph, JSON-LD. Claims policy: do not advertise features that are not built.

## Costs (checked 2026-11-28)

Droplet 4 vCPU / 8 GB: $48/month. DO Spaces: $5/month. Hologram: about $1.65–4 per tracker per month depending on config. Twilio: about $0.0083 per SMS segment plus number. Push: free.
