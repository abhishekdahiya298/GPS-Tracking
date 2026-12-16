import {
  canEditInvoice,
  cleanInvoicePrefix,
  contextHasPermission,
  defaultInvoiceCurrency,
  formatInvoiceNumber,
  INVOICE_ACTIONS,
  INVOICE_CURRENCIES,
  INVOICE_DIGIT_CHOICES,
  INVOICE_LIMITS,
  invoiceActionRefusal,
  invoiceDueDate,
  invoiceLineFromLoad,
  invoiceProblems,
  invoiceStatusAfter,
  invoiceTotals,
  isInvoiceCurrency,
  isInvoiceOverdue,
  isInvoiceStatus,
  lineAmountCents,
  type InvoiceAction,
  type InvoiceCurrency,
  type InvoiceLine,
  type InvoiceLineWithAmount,
  type InvoiceStatus,
  type TenantContext
} from "@rio-gps/core";
import { isDateOnly } from "@rio-gps/core";
import { toWallTime } from "@rio-gps/core/timezones";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, gte, lte, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { logoUrl } from "./company-logo";
import { AppError, NotFoundError, ValidationError } from "./errors";

/**
 * Invoices a company sends its own customers (docs/INVOICING.md): settings, numbering, the list,
 * create / edit / paid / void. Every function takes the company from the caller's TenantContext
 * (or an organization id the route took from it); another company's invoice is a 404.
 *
 * Not lib/invoices.ts: that one is what RIO bills a company for its plan (platform console).
 */

type Meta = { ipAddress: string | null; userAgent: string | null };
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const inv = schema.companyInvoices;
const st = schema.companyInvoiceSettings;

export class InvoiceStateError extends AppError {
  constructor(message: string) {
    super("INVOICE_STATE", 409, message);
  }
}

// ---------- settings ----------

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => v?.trim() || null);

const EmailText = z
  .string()
  .max(INVOICE_LIMITS.email)
  .nullish()
  .transform((v) => v?.trim().toLowerCase() || null)
  .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter an email like billing@company.com");

export const InvoiceSettingsSchema = z
  .object({
    prefix: z.string().max(40).transform(cleanInvoicePrefix),
    nextNumber: z.number().int().min(1, "The next number starts at 1").max(INVOICE_LIMITS.nextNumber),
    numberDigits: z.number().int().refine((n) => (INVOICE_DIGIT_CHOICES as readonly number[]).includes(n), "Choose how many digits the number has"),
    dueDays: z.number().int().min(0).max(INVOICE_LIMITS.dueDays),
    currency: z.enum(INVOICE_CURRENCIES),
    taxLabel: z
      .string()
      .max(INVOICE_LIMITS.taxLabel)
      .transform((v) => v.trim() || "Tax"),
    taxRateMilli: z.number().int().min(0).max(INVOICE_LIMITS.taxRateMilli),
    paymentInstructions: optionalText(INVOICE_LIMITS.paymentInstructions),
    address: optionalText(INVOICE_LIMITS.address),
    phone: optionalText(INVOICE_LIMITS.phone),
    email: EmailText
  })
  .strict();
export type InvoiceSettingsInput = z.infer<typeof InvoiceSettingsSchema>;

export interface InvoiceSettingsDto {
  prefix: string;
  nextNumber: number;
  numberDigits: number;
  dueDays: number;
  currency: InvoiceCurrency;
  taxLabel: string;
  taxRateMilli: number;
  /** Bank and payment details: only ever sent to company admins. */
  paymentInstructions: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  /** The number the next invoice gets, as it will print. */
  nextNumberText: string;
}

type SettingsRow = typeof st.$inferSelect;

function settingsDto(row: SettingsRow | undefined, timeZone: string): InvoiceSettingsDto {
  const prefix = row?.prefix ?? "INV";
  const nextNumber = row?.nextNumber ?? 1;
  const numberDigits = row?.numberDigits ?? 4;
  return {
    prefix,
    nextNumber,
    numberDigits,
    dueDays: row?.dueDays ?? 30,
    currency: isInvoiceCurrency(row?.currency) ? row.currency : defaultInvoiceCurrency(timeZone),
    taxLabel: row?.taxLabel ?? "Tax",
    taxRateMilli: row?.taxRateMilli ?? 0,
    paymentInstructions: row?.paymentInstructions ?? null,
    address: row?.address ?? null,
    phone: row?.phone ?? null,
    email: row?.email ?? null,
    nextNumberText: formatInvoiceNumber(prefix, nextNumber, numberDigits)
  };
}

async function orgFacts(organizationId: string, db: Db | Tx = getDb()) {
  const o = schema.organizations;
  const [org] = await db.select({ name: o.name, timeZone: o.timeZone, logoKey: o.logoKey, logoUpdatedAt: o.logoUpdatedAt }).from(o).where(eq(o.id, organizationId));
  if (!org) throw new NotFoundError("Organization not found");
  return org;
}

/** The company's invoice settings, payment instructions included: for company admins (the route checks). */
export async function getInvoiceSettings(organizationId: string): Promise<InvoiceSettingsDto> {
  const db = getDb();
  const [org, [row]] = await Promise.all([orgFacts(organizationId), db.select().from(st).where(eq(st.organizationId, organizationId))]);
  return settingsDto(row, org.timeZone);
}

export async function saveInvoiceSettings(ctx: TenantContext, input: InvoiceSettingsInput, meta: Meta): Promise<InvoiceSettingsDto> {
  const before = await getInvoiceSettings(ctx.organizationId);
  const now = new Date();
  const values = { ...input, updatedBy: ctx.userId, updatedAt: now };
  await getDb()
    .insert(st)
    .values({ organizationId: ctx.organizationId, ...values })
    .onConflictDoUpdate({ target: st.organizationId, set: values });
  const changed = (Object.keys(input) as (keyof InvoiceSettingsInput)[]).filter((k) => input[k] !== before[k]);
  await writeAudit({
    action: "invoice.settings_updated",
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    targetType: "organization",
    targetId: ctx.organizationId,
    // What changed, never the payment instructions themselves (bank details stay out of the log).
    metadata: { changed, ...(changed.includes("prefix") || changed.includes("nextNumber") ? { numbering: { from: before.nextNumberText, to: formatInvoiceNumber(input.prefix, input.nextNumber, input.numberDigits) } } : {}) },
    ...meta
  });
  return getInvoiceSettings(ctx.organizationId);
}

// ---------- invoices ----------

const LineSchema = z.object({
  description: z.string().trim().min(1, "Every line needs a description").max(INVOICE_LIMITS.description),
  reference: optionalText(INVOICE_LIMITS.reference),
  date: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || null),
  quantity: z.number().positive("Quantity must be more than 0").max(INVOICE_LIMITS.quantity),
  unitCents: z.number().int("Enter each amount in dollars and cents").min(0).max(INVOICE_LIMITS.amountCents)
});

export const InvoiceInputSchema = z
  .object({
    /** The load this invoice bills (must be the company's own); left out for a blank invoice. */
    loadId: z.string().uuid().nullish(),
    billToName: z.string().trim().min(1, "Enter who the invoice is for").max(INVOICE_LIMITS.name),
    billToAddress: optionalText(INVOICE_LIMITS.address),
    billToEmail: EmailText,
    issueDate: z.string(),
    dueDate: z
      .string()
      .nullish()
      .transform((v) => v?.trim() || null),
    currency: z.enum(INVOICE_CURRENCIES),
    taxLabel: z
      .string()
      .max(INVOICE_LIMITS.taxLabel)
      .optional()
      .transform((v) => v?.trim() || "Tax"),
    taxRateMilli: z.number().int().min(0).max(INVOICE_LIMITS.taxRateMilli),
    lines: z.array(LineSchema).min(1, "Add at least one line").max(INVOICE_LIMITS.lines),
    notes: optionalText(INVOICE_LIMITS.notes)
  })
  .strict();
export type InvoiceInput = z.infer<typeof InvoiceInputSchema>;

export const InvoiceActionSchema = z.object({ action: z.enum(INVOICE_ACTIONS) }).strict();

export interface InvoiceDto {
  id: string;
  number: string;
  status: InvoiceStatus;
  overdue: boolean;
  loadId: string | null;
  loadReference: string | null;
  issueDate: string;
  dueDate: string | null;
  currency: InvoiceCurrency;
  billToName: string;
  billToAddress: string | null;
  billToEmail: string | null;
  subtotalCents: number;
  taxLabel: string;
  taxRateMilli: number;
  taxCents: number;
  totalCents: number;
  paidAt: string | null;
  createdAt: string;
}

export interface InvoiceDetailDto extends InvoiceDto {
  from: { name: string; address: string | null; phone: string | null; email: string | null };
  lines: InvoiceLineWithAmount[];
  notes: string | null;
  voidedAt: string | null;
  createdByName: string | null;
  /** As printed on this invoice. Only sent to company admins; everyone else sees it on the PDF. */
  paymentInstructions?: string | null;
}

type InvoiceRow = typeof inv.$inferSelect;

/** The company's calendar day (invoice dates and "overdue" follow the company's zone, not the server's). */
export function companyToday(timeZone: string, now = new Date()): string {
  return toWallTime(now, timeZone).slice(0, 10);
}

function toDto(r: InvoiceRow, today: string): InvoiceDto {
  const status: InvoiceStatus = isInvoiceStatus(r.status) ? r.status : "unpaid";
  return {
    id: r.id,
    number: r.number,
    status,
    overdue: isInvoiceOverdue({ status, dueDate: r.dueDate }, today),
    loadId: r.loadId,
    loadReference: r.loadReference,
    issueDate: r.issueDate,
    dueDate: r.dueDate,
    currency: isInvoiceCurrency(r.currency) ? r.currency : "USD",
    billToName: r.billToName,
    billToAddress: r.billToAddress,
    billToEmail: r.billToEmail,
    subtotalCents: r.subtotalCents,
    taxLabel: r.taxLabel,
    taxRateMilli: r.taxRateMilli,
    taxCents: r.taxCents,
    totalCents: r.totalCents,
    paidAt: r.paidAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString()
  };
}

async function invoiceRow(organizationId: string, id: string, db: Db | Tx = getDb()): Promise<InvoiceRow> {
  if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Invoice not found");
  const [row] = await db.select().from(inv).where(and(eq(inv.id, id), eq(inv.organizationId, organizationId)));
  if (!row) throw new NotFoundError("Invoice not found");
  return row;
}

/** Checks the whole invoice with the shared rules and works out every amount. */
function priced(input: InvoiceInput) {
  const lines: InvoiceLine[] = input.lines.map((l) => ({ description: l.description, reference: l.reference, date: l.date, quantity: l.quantity, unitCents: l.unitCents }));
  const problems = invoiceProblems({ billToName: input.billToName, billToEmail: input.billToEmail, issueDate: input.issueDate, dueDate: input.dueDate, currency: input.currency, taxRateMilli: input.taxRateMilli, lines });
  const first = Object.values(problems)[0];
  if (first) throw new ValidationError(first, problems);
  return { lineItems: lines.map((l) => ({ ...l, amountCents: lineAmountCents(l) })), ...invoiceTotals(lines, input.taxRateMilli) };
}

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

export const INVOICE_LIST_FILTERS = ["all", "unpaid", "overdue", "paid", "void"] as const;
export type InvoiceListFilter = (typeof INVOICE_LIST_FILTERS)[number];

export interface InvoiceListDto {
  invoices: InvoiceDto[];
  /** The whole company, whatever the filter: what is owed (per currency), how many are late. */
  summary: { counts: Record<InvoiceListFilter, number>; unpaid: { currency: InvoiceCurrency; cents: number }[] };
  today: string;
  /** May this person create, edit and mark invoices? */
  canWrite: boolean;
}

export async function listInvoices(ctx: TenantContext, opts: { filter?: InvoiceListFilter; q?: string; from?: string; to?: string; loadId?: string } = {}): Promise<InvoiceListDto> {
  const db = getDb();
  const org = await orgFacts(ctx.organizationId);
  const today = companyToday(org.timeZone);
  const where: SQL[] = [eq(inv.organizationId, ctx.organizationId)];
  const filter = opts.filter ?? "all";
  if (filter === "overdue") where.push(eq(inv.status, "unpaid"), sql`${inv.dueDate} < ${today}`);
  else if (filter !== "all") where.push(eq(inv.status, filter));
  if (opts.from && isDateOnly(opts.from)) where.push(gte(inv.issueDate, opts.from));
  if (opts.to && isDateOnly(opts.to)) where.push(lte(inv.issueDate, opts.to));
  if (opts.loadId) {
    // Another company's load id simply matches nothing here.
    if (!z.string().uuid().safeParse(opts.loadId).success) throw new NotFoundError("Load not found");
    where.push(eq(inv.loadId, opts.loadId));
  }
  const q = opts.q?.trim().slice(0, 80);
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(sql`(${inv.number} ilike ${like} or ${inv.billToName} ilike ${like} or ${inv.loadReference} ilike ${like})`);
  }
  const [rows, counts, owed] = await Promise.all([
    db.select().from(inv).where(and(...where)).orderBy(desc(inv.issueDate), desc(inv.createdAt)).limit(500),
    db.execute<{ all: number; unpaid: number; overdue: number; paid: number; void: number }>(sql`
      select count(*)::int as "all",
        count(*) filter (where status = 'unpaid')::int as unpaid,
        count(*) filter (where status = 'unpaid' and due_date < ${today})::int as overdue,
        count(*) filter (where status = 'paid')::int as paid,
        count(*) filter (where status = 'void')::int as "void"
      from company_invoices where organization_id = ${ctx.organizationId}::uuid`),
    db.execute<{ currency: string; cents: string }>(sql`
      select currency, sum(total_cents)::text as cents from company_invoices
      where organization_id = ${ctx.organizationId}::uuid and status = 'unpaid' group by currency order by currency desc`)
  ]);
  const c = counts[0];
  return {
    invoices: rows.map((r) => toDto(r, today)),
    summary: {
      counts: { all: c?.all ?? 0, unpaid: c?.unpaid ?? 0, overdue: c?.overdue ?? 0, paid: c?.paid ?? 0, void: c?.void ?? 0 },
      unpaid: owed.filter((r) => isInvoiceCurrency(r.currency)).map((r) => ({ currency: r.currency as InvoiceCurrency, cents: Number(r.cents) }))
    },
    today,
    canWrite: contextHasPermission(ctx, "invoices.write")
  };
}

export async function getInvoice(ctx: TenantContext, id: string): Promise<InvoiceDetailDto> {
  const [org, r] = await Promise.all([orgFacts(ctx.organizationId), invoiceRow(ctx.organizationId, id)]);
  const [creator] = r.createdBy ? await getDb().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, r.createdBy)) : [];
  return {
    ...toDto(r, companyToday(org.timeZone)),
    from: r.fromCompany,
    lines: r.lineItems,
    notes: r.notes,
    voidedAt: r.voidedAt?.toISOString() ?? null,
    createdByName: creator?.name ?? null,
    ...(contextHasPermission(ctx, "organization.manage") ? { paymentInstructions: r.paymentInstructions } : {})
  };
}

export interface InvoiceDraftDto {
  /** The number the invoice will most likely get (the real one is taken when it is saved). */
  number: string;
  from: { name: string; address: string | null; phone: string | null; email: string | null; logoUrl: string | null };
  loadId: string | null;
  loadReference: string | null;
  billToName: string;
  billToAddress: string | null;
  billToEmail: string | null;
  issueDate: string;
  dueDate: string;
  dueDays: number;
  currency: InvoiceCurrency;
  taxLabel: string;
  taxRateMilli: number;
  lines: InvoiceLine[];
  /** Whether payment instructions are set (the text itself is for admins and the printed invoice). */
  hasPaymentInstructions: boolean;
  /** Invoices already made for this load (not void), so nobody bills a load twice by accident. */
  existing: { id: string; number: string; status: InvoiceStatus }[];
}

/**
 * What the New invoice form starts with: the company's details and defaults, and for a load its
 * customer, a first line ("Freight: Hamilton, ON → Ottawa, ON") and, when this customer was
 * invoiced before, the address and email used last time.
 */
export async function invoiceDraft(ctx: TenantContext, loadId?: string | null): Promise<InvoiceDraftDto> {
  const db = getDb();
  const [org, [row]] = await Promise.all([orgFacts(ctx.organizationId), db.select().from(st).where(eq(st.organizationId, ctx.organizationId))]);
  const s = settingsDto(row, org.timeZone);
  const today = companyToday(org.timeZone);
  const base: InvoiceDraftDto = {
    number: s.nextNumberText,
    from: { name: org.name, address: s.address, phone: s.phone, email: s.email, logoUrl: logoUrl(org.logoKey, org.logoUpdatedAt) },
    loadId: null,
    loadReference: null,
    billToName: "",
    billToAddress: null,
    billToEmail: null,
    issueDate: today,
    dueDate: invoiceDueDate(today, s.dueDays),
    dueDays: s.dueDays,
    currency: s.currency,
    taxLabel: s.taxLabel,
    taxRateMilli: s.taxRateMilli,
    lines: [{ description: "", reference: null, date: today, quantity: 1, unitCents: 0 }],
    hasPaymentInstructions: !!s.paymentInstructions,
    existing: []
  };
  if (!loadId) return base;
  const load = await ownLoad(ctx.organizationId, loadId);
  const served = load.endedAt && load.status === "delivered" ? load.endedAt : (load.deliveryAppointmentAt ?? load.pickupAppointmentAt);
  const billToName = load.customerName?.trim() ?? "";
  const [[last], existing] = await Promise.all([
    billToName
      ? db
          .select({ billToAddress: inv.billToAddress, billToEmail: inv.billToEmail })
          .from(inv)
          .where(and(eq(inv.organizationId, ctx.organizationId), sql`lower(${inv.billToName}) = ${billToName.toLowerCase()}`))
          .orderBy(desc(inv.createdAt))
          .limit(1)
      : Promise.resolve([]),
    db.select({ id: inv.id, number: inv.number, status: inv.status }).from(inv).where(and(eq(inv.organizationId, ctx.organizationId), eq(inv.loadId, load.id), ne(inv.status, "void"))).orderBy(desc(inv.createdAt))
  ]);
  return {
    ...base,
    loadId: load.id,
    loadReference: load.reference,
    billToName,
    billToAddress: last?.billToAddress ?? null,
    billToEmail: last?.billToEmail ?? null,
    lines: [invoiceLineFromLoad({ reference: load.reference, pickupAddress: load.pickupAddress, deliveryAddress: load.deliveryAddress, serviceDate: served ? companyToday(org.timeZone, served) : null })],
    existing: existing.map((e) => ({ id: e.id, number: e.number, status: isInvoiceStatus(e.status) ? e.status : "unpaid" }))
  };
}

async function ownLoad(organizationId: string, loadId: string, db: Db | Tx = getDb()) {
  const l = schema.loads;
  const [load] = await db
    .select({ id: l.id, reference: l.reference, status: l.status, customerName: l.customerName, pickupAddress: l.pickupAddress, deliveryAddress: l.deliveryAddress, endedAt: l.endedAt, deliveryAppointmentAt: l.deliveryAppointmentAt, pickupAppointmentAt: l.pickupAppointmentAt })
    .from(l)
    .where(and(eq(l.id, loadId), eq(l.organizationId, organizationId)));
  if (!load) throw new NotFoundError("Load not found");
  return load;
}

/**
 * Creates an invoice and gives it the company's next number. The number is taken inside the
 * insert's own transaction while the company's settings row is locked (FOR UPDATE), so two
 * people saving at the same moment get two different numbers, and a failed save takes none.
 * A number already used (an admin moved "next number" back) is skipped, never reused.
 */
export async function createInvoice(ctx: TenantContext, input: InvoiceInput, meta: Meta): Promise<InvoiceDetailDto> {
  const amounts = priced(input);
  const id = await getDb().transaction(async (tx) => {
    const org = await orgFacts(ctx.organizationId, tx);
    const load = input.loadId ? await ownLoad(ctx.organizationId, input.loadId, tx) : null;
    await tx.insert(st).values({ organizationId: ctx.organizationId }).onConflictDoNothing();
    const [locked] = await tx.select().from(st).where(eq(st.organizationId, ctx.organizationId)).for("update");
    const s = settingsDto(locked, org.timeZone);
    let running = s.nextNumber;
    let number = formatInvoiceNumber(s.prefix, running, s.numberDigits);
    for (;;) {
      const [taken] = await tx.select({ id: inv.id }).from(inv).where(and(eq(inv.organizationId, ctx.organizationId), eq(inv.number, number)));
      if (!taken) break;
      number = formatInvoiceNumber(s.prefix, ++running, s.numberDigits);
    }
    const [row] = await tx
      .insert(inv)
      .values({
        organizationId: ctx.organizationId,
        loadId: load?.id ?? null,
        loadReference: load?.reference ?? null,
        number,
        status: "unpaid",
        issueDate: input.issueDate,
        dueDate: input.dueDate,
        currency: input.currency,
        billToName: input.billToName,
        billToAddress: input.billToAddress,
        billToEmail: input.billToEmail,
        fromCompany: { name: org.name, address: s.address, phone: s.phone, email: s.email },
        logoKey: org.logoKey,
        taxLabel: input.taxLabel,
        taxRateMilli: input.taxRateMilli,
        notes: input.notes,
        paymentInstructions: s.paymentInstructions,
        createdBy: ctx.userId,
        ...amounts
      })
      .returning({ id: inv.id });
    await tx.update(st).set({ nextNumber: running + 1 }).where(eq(st.organizationId, ctx.organizationId));
    return row!.id;
  });
  const created = await getInvoice(ctx, id);
  await writeAudit({ action: "invoice.created", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "invoice", targetId: id, metadata: { number: created.number, loadId: created.loadId, totalCents: created.totalCents, currency: created.currency }, ...meta });
  return created;
}

/**
 * Edits an unpaid invoice (number and load stay). The company's details, logo and payment
 * instructions are taken again from settings, so a correction made in settings reaches an
 * invoice that hasn't been paid yet; paid and void invoices never change.
 */
export async function updateInvoice(ctx: TenantContext, id: string, input: InvoiceInput, meta: Meta): Promise<InvoiceDetailDto> {
  const amounts = priced(input);
  const before = await getDb().transaction(async (tx) => {
    const [row] = z.string().uuid().safeParse(id).success ? await tx.select().from(inv).where(and(eq(inv.id, id), eq(inv.organizationId, ctx.organizationId))).for("update") : [];
    if (!row) throw new NotFoundError("Invoice not found");
    const status = isInvoiceStatus(row.status) ? row.status : "unpaid";
    if (!canEditInvoice(status)) throw new InvoiceStateError(status === "paid" ? "This invoice is marked paid. Mark it unpaid to change it." : "This invoice is void and can't be changed.");
    const [org, [settings]] = await Promise.all([orgFacts(ctx.organizationId, tx), tx.select().from(st).where(eq(st.organizationId, ctx.organizationId))]);
    const s = settingsDto(settings, org.timeZone);
    await tx
      .update(inv)
      .set({
        issueDate: input.issueDate,
        dueDate: input.dueDate,
        currency: input.currency,
        billToName: input.billToName,
        billToAddress: input.billToAddress,
        billToEmail: input.billToEmail,
        fromCompany: { name: org.name, address: s.address, phone: s.phone, email: s.email },
        logoKey: org.logoKey,
        taxLabel: input.taxLabel,
        taxRateMilli: input.taxRateMilli,
        notes: input.notes,
        paymentInstructions: s.paymentInstructions,
        updatedAt: new Date(),
        ...amounts
      })
      .where(eq(inv.id, row.id));
    return row;
  });
  const updated = await getInvoice(ctx, id);
  await writeAudit({ action: "invoice.updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "invoice", targetId: id, metadata: { number: updated.number, totalCents: { from: before.totalCents, to: updated.totalCents } }, ...meta });
  return updated;
}

/** Mark paid, mark unpaid or void. Checked again in the UPDATE itself, so two clicks can't both win. */
export async function actOnInvoice(ctx: TenantContext, id: string, action: InvoiceAction, meta: Meta, now = new Date()): Promise<InvoiceDetailDto> {
  const row = await invoiceRow(ctx.organizationId, id);
  const from = isInvoiceStatus(row.status) ? row.status : "unpaid";
  const to = invoiceStatusAfter(from, action);
  if (!to) throw new InvoiceStateError(invoiceActionRefusal(from, action));
  const changed = await getDb()
    .update(inv)
    .set({ status: to, paidAt: to === "paid" ? now : null, voidedAt: to === "void" ? now : null, updatedAt: now })
    .where(and(eq(inv.id, row.id), eq(inv.organizationId, ctx.organizationId), eq(inv.status, from)))
    .returning({ id: inv.id });
  if (!changed.length) throw new InvoiceStateError("This invoice was just changed by someone else. Refresh and try again.");
  await writeAudit({ action: to === "paid" ? "invoice.paid" : to === "void" ? "invoice.voided" : "invoice.unpaid", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "invoice", targetId: row.id, metadata: { number: row.number, totalCents: row.totalCents, currency: row.currency }, ...meta });
  return getInvoice(ctx, id);
}

/** Everything the PDF prints, for one of the caller's own invoices. */
export async function invoiceForPdf(organizationId: string, id: string) {
  return invoiceRow(organizationId, id);
}
