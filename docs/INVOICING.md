# Invoicing and company logo

Invoices a company sends **its own customers**: a carrier bills the broker or customer it hauled a load for, a broker bills its shipper. Same feature for RIO Fleet and RIO Broker. First version is "create, save, track": make an invoice (from a load or blank), download the PDF, keep the list with automatic numbers, mark each Paid or Unpaid. RIO does not send the invoice or collect money.

Not to be confused with `invoices` / `lib/invoices.ts` / `/api/admin/invoices`: those are what **RIO** bills a company for its plan (platform console).

## Data (migration 0060, additive)

| Table / column | What |
|---|---|
| `company_invoice_settings` (PK `organization_id`) | `prefix` ("INV"), `next_number` (1), `number_digits` (4), `due_days` (30), `currency` (null = from the company's time zone: Canada → CAD, else USD), `tax_label` ("Tax"), `tax_rate_milli` (0), `payment_instructions`, `address`, `phone`, `email`, `updated_by`, `updated_at`. No row = defaults. |
| `company_invoices` | `organization_id`, `load_id` (nullable, `ON DELETE SET NULL`), `load_reference` (kept after the load is gone), `number` (unique per company), `status` (`unpaid` / `paid` / `void`), `issue_date`, `due_date`, `currency`, `bill_to_name/address/email`, `from_company` jsonb (name, address, phone, email), `logo_key`, `line_items` jsonb, `subtotal_cents`, `tax_label`, `tax_rate_milli`, `tax_cents`, `total_cents`, `notes`, `payment_instructions`, `paid_at`, `voided_at`, `created_by`, timestamps. |
| `organizations.logo_key`, `organizations.logo_updated_at` | The company logo file (document store key) and its version. |

- **Money is whole cents** (`bigint`); line items carry `quantity`, `unitCents` and the stored `amountCents`.
- **Tax rate is thousandths of a percent** (`13000` = 13%, `9975` = 9.975%), rounded once on the subtotal.
- **Snapshots**: the company's details, logo, bill-to and payment instructions are copied onto the invoice. Editing an *unpaid* invoice takes the company details, logo and payment instructions again from settings; paid and void invoices never change.
- **Numbers**: prefix + zero-padded running number (`INV-0007`; a company can choose `NC` and 3 digits for `NC-007`). The number is taken in the same transaction as the insert while the company's settings row is locked (`SELECT … FOR UPDATE`), so two saves at once get two numbers and a failed save takes none. A number already used (an admin moved "next number" back) is skipped. A void invoice keeps its number. `(organization_id, number)` is unique.

## Rules (`packages/core/src/invoices.ts`, pure, unit-tested)

`invoiceTotals`, `lineAmountCents`, `formatMoney`, `parseMoney`, `formatTaxRate`, `parseTaxRate`, `defaultInvoiceCurrency`, `formatInvoiceNumber`, `cleanInvoicePrefix`, `invoiceDueDate`, `invoiceTermsLabel`, `isInvoiceOverdue`, `invoiceStatusAfter` (unpaid ↔ paid; void only from unpaid; void is final), `canEditInvoice` (unpaid only), `invoiceLineFromLoad` ("Freight: Hamilton, ON → Ottawa, ON", load number, service date; amount left for the person because loads have no rate field), `invoiceProblems`, `invoiceListSummary`, `INVOICE_LIMITS`.

"Today" and "overdue" follow the company's time zone. Overdue = unpaid and the due date is before today.

## Permissions and plan

| Role | `invoices.read` | `invoices.write` |
|---|---|---|
| ORG_ADMIN, FLEET_MANAGER, DISPATCHER | yes | yes |
| VIEWER | yes (list, open, download PDF) | no |

- Invoice **settings** (they hold the payment instructions) need `organization.manage`: company admins only, to read as well as change.
- Payment instructions are returned in JSON only to company admins (settings, and `paymentInstructions` on a single invoice). Everyone else sees them only printed on the PDF of an invoice they may read; the draft says just `hasPaymentInstructions`.
- Plan feature **`invoicing`** (Console → Plans, group "Office"). It gates both permissions (`FEATURE_PERMISSIONS`) and every invoice route also calls `requireFeature(ctx, "invoicing")` → 403 `FEATURE_LOCKED`. Plans store the features they lock, so the feature is **on for every existing plan, Free plans included**, until the platform locks it per plan. No plan data was changed by the migration.
- Menu item **Invoices** (`MENU_ITEMS` key `invoices`, `/invoices`): default place "More" on carrier, broker and full menus; movable per plan in Console → Plans. Locked plans show it with a lock (or hide it, per the platform's feature rule).
- The company **logo** is not part of the feature: any plan can have one.

## API

All routes take the company from the session. Another company's id → 404. Writes check the origin (CSRF).

| Route | Permission | What |
|---|---|---|
| `GET /api/invoices` | invoices.read | List (newest invoice date first, up to 500) + `summary` for the whole company (`counts` all / unpaid / overdue / paid / void, `unpaid` cents per currency) + `canWrite`. `?filter=all\|unpaid\|overdue\|paid\|void`, `?q=` (number, customer, load number), `?from=` `?to=` (invoice date), `?loadId=`. |
| `POST /api/invoices` | invoices.write | Create. Body: `loadId?`, `billToName`, `billToAddress?`, `billToEmail?`, `issueDate`, `dueDate`, `currency` (USD/CAD), `taxLabel?`, `taxRateMilli`, `lines[] {description, reference, date, quantity, unitCents}`, `notes?`. The server works out the number and all amounts. |
| `GET /api/invoices/draft?loadId=` | invoices.write | What the New invoice form starts with: company details, defaults, next number; for a load its customer, first line, the bill-to address used last time for that customer, and `existing` invoices of the load. |
| `GET /api/invoices/:id` | invoices.read | One invoice with lines. |
| `PUT /api/invoices/:id` | invoices.write | Edit while unpaid (409 `INVOICE_STATE` otherwise). Number and load stay. |
| `POST /api/invoices/:id/status` | invoices.write | `{ action: "pay" \| "unpay" \| "void" }`; 409 `INVOICE_STATE` when not allowed. |
| `GET /api/invoices/:id/pdf` | invoices.read | The PDF (`?download=1` as a file, `Invoice-INV-0007.pdf`). |
| `GET` / `PUT /api/organization/invoice-settings` | organization.manage | Numbering, terms, currency, tax, contact details, payment instructions. |
| `GET /api/organization/logo` | any member | The caller's own company logo (private cache; 404 when none). |
| `POST` / `DELETE /api/organization/logo` | organization.manage | Upload (multipart `file`) / remove. |

Audit log: `invoice.created`, `invoice.updated`, `invoice.paid`, `invoice.unpaid`, `invoice.voided`, `invoice.settings_updated` (which fields changed, never the payment instructions), `organization.logo_updated`, `organization.logo_removed`.

## PDF (`apps/web/src/lib/invoice-pdf.ts`)

pdf-lib with the load packet's fonts. Letter page: logo (or just the company name), "INVOICE" and number, company details, Bill to, invoice no. / date / due date, table (Description of service, Load / trip no., Date, Amount), Subtotal, Tax, Total amount due, Notes, Payment instructions, thank-you line. PAID / VOID stamp when not unpaid. Long invoices continue on more pages with the table header repeated and page numbers. Nothing of RIO's is printed on it.

## Company logo (`apps/web/src/lib/company-logo.ts`)

- Company admins upload it in Settings → Company → Company logo. **PNG or JPG**, up to 1 MB and 4,096 px a side, checked from the file's content (not its name); SVG is refused. The settings page turns a WebP (or an oversized picture) into a PNG in the browser before sending.
- Stored in the private document store (`DOCUMENTS_DIR`), served only through `GET /api/organization/logo` for the caller's own company.
- Shown in the web top bar next to the company name (on a white chip, so it reads in dark mode) and printed on invoices. A replaced or removed logo file is kept while an invoice still prints it.
- **For the phone app**: `GET /api/organization` (the payload the app already reads for the company name) now has `logoUrl`: a path like `/api/organization/logo?v=1797419438512`, or `null`. Fetch it with the same bearer token (as `/api/v1/organization/logo?v=…`); the `v` changes when the logo changes, so it can be cached.

## Web UI

- `/invoices`: status tiles, unpaid total and overdue count, search, invoice-date range, table (number, customer, load, dates, total, status, Mark paid / Download PDF / Open). `?new=1`, `?new=<load id>` and `?open=<invoice id>` open the popup.
- Invoice popup (`invoices/invoice-dialog.tsx`): bill-to, dates and terms, lines, tax, notes, live total; Mark paid / Mark unpaid / Void / Download PDF on a saved invoice.
- Load page: `loads/[id]/load-invoice-slot.tsx` `LoadInvoiceSlot({ load, canWrite })` lists the load's invoices and offers Create invoice. It renders nothing when the plan locks invoicing or the role can't read invoices.
- Settings → Company → Invoices and → Company logo (admins only).

## Not in this version

Emailing invoices, partial payments, credit notes, a customers address book, CSV export, the phone app screens.
