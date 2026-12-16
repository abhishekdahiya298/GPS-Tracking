"use client";
import { cleanInvoicePrefix, formatInvoiceNumber, formatTaxRate, INVOICE_CURRENCIES, INVOICE_DIGIT_CHOICES, INVOICE_LIMITS, INVOICE_TERMS, invoiceTermsLabel, parseTaxRate, type InvoiceCurrency } from "@rio-gps/core/invoices";
import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { InvoiceSettingsDto } from "@/lib/company-invoices";

interface Form {
  prefix: string;
  nextNumber: string;
  numberDigits: number;
  dueDays: number;
  currency: InvoiceCurrency;
  taxLabel: string;
  taxRate: string;
  paymentInstructions: string;
  address: string;
  phone: string;
  email: string;
}
const toForm = (s: InvoiceSettingsDto): Form => ({
  prefix: s.prefix,
  nextNumber: String(s.nextNumber),
  numberDigits: s.numberDigits,
  dueDays: s.dueDays,
  currency: s.currency,
  taxLabel: s.taxLabel,
  taxRate: s.taxRateMilli ? formatTaxRate(s.taxRateMilli).replace("%", "") : "",
  paymentInstructions: s.paymentInstructions ?? "",
  address: s.address ?? "",
  phone: s.phone ?? "",
  email: s.email ?? ""
});

/** Settings → Company → Invoices (company admins only): numbering, terms, tax, the details and payment instructions printed on invoices. */
export function InvoiceSettingsCard({ name, initial }: { name: string; initial: InvoiceSettingsDto }) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => toForm(initial));
  const [v, setV] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ field: keyof Form; text: string } | null>(null);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const set = (patch: Partial<Form>) => (setV({ ...v, ...patch }), setError(null));
  const next = Number(v.nextNumber);
  const terms = (INVOICE_TERMS as readonly number[]).includes(v.dueDays) ? INVOICE_TERMS : [...INVOICE_TERMS, v.dueDays].sort((a, b) => a - b);

  async function save() {
    const taxRateMilli = parseTaxRate(v.taxRate);
    if (!Number.isInteger(next) || next < 1) return setError({ field: "nextNumber", text: "The next number is a whole number, 1 or more." });
    if (taxRateMilli === null) return setError({ field: "taxRate", text: "Tax is a percent from 0 to 100, like 13 or 9.975." });
    if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) return setError({ field: "email", text: "Enter an email like billing@company.com." });
    setSaving(true);
    try {
      const r = await api<{ settings: InvoiceSettingsDto }>("/api/organization/invoice-settings", {
        method: "PUT",
        json: { prefix: v.prefix, nextNumber: next, numberDigits: v.numberDigits, dueDays: v.dueDays, currency: v.currency, taxLabel: v.taxLabel, taxRateMilli, paymentInstructions: v.paymentInstructions, address: v.address, phone: v.phone, email: v.email }
      });
      const f = toForm(r.settings);
      setSaved(f);
      setV(f);
      toast.success("Invoice settings saved");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  const err = (f: keyof Form) => (error?.field === f ? error.text : null);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Invoices</CardTitle>
          <CardDescription>How your invoices are numbered and what is printed on them. New invoices use these; invoices already paid don&apos;t change.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-5 lg:grid-cols-2">
        <div className="grid content-start gap-4">
          <section className="grid gap-3 rounded-xl border border-border p-3">
            <b className="text-sm">Invoice numbers</b>
            <div className="grid grid-cols-3 gap-3">
              <Field id="is-prefix" label="Prefix">
                <Input id="is-prefix" value={v.prefix} maxLength={INVOICE_LIMITS.prefix} placeholder="INV" onChange={(e) => set({ prefix: cleanInvoicePrefix(e.target.value) })} />
              </Field>
              <Field id="is-next" label="Next number" error={err("nextNumber")}>
                <Input id="is-next" inputMode="numeric" className="tabular-nums" value={v.nextNumber} maxLength={8} onChange={(e) => set({ nextNumber: e.target.value.replace(/\D/g, "") })} />
              </Field>
              <Field id="is-digits" label="Digits">
                <Select id="is-digits" value={v.numberDigits} onChange={(e) => set({ numberDigits: Number(e.target.value) })}>
                  {INVOICE_DIGIT_CHOICES.map((d) => (
                    <option key={d} value={d}>
                      {"0".repeat(d - 1)}7
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <p className="m-0 rounded-md bg-muted px-3 py-2 text-sm" aria-live="polite">
              Your next invoice: <b className="tabular-nums">{formatInvoiceNumber(v.prefix, Number.isInteger(next) && next >= 1 ? next : 1, v.numberDigits)}</b>
              <span className="block text-xs text-muted-foreground">Numbers go up by one and are never used twice.</span>
            </p>
          </section>
          <section className="grid gap-3 rounded-xl border border-border p-3">
            <b className="text-sm">Defaults for a new invoice</b>
            <div className="grid grid-cols-2 gap-3">
              <Field id="is-terms" label="Payment terms">
                <Select id="is-terms" value={v.dueDays} onChange={(e) => set({ dueDays: Number(e.target.value) })}>
                  {terms.map((d) => (
                    <option key={d} value={d}>
                      {invoiceTermsLabel(d)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="is-cur" label="Currency">
                <Select id="is-cur" value={v.currency} onChange={(e) => set({ currency: e.target.value as InvoiceCurrency })}>
                  {INVOICE_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c === "USD" ? "US dollars (USD)" : "Canadian dollars (CAD)"}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="is-taxname" label="Tax name">
                <Input id="is-taxname" value={v.taxLabel} maxLength={INVOICE_LIMITS.taxLabel} placeholder="Tax, HST, GST…" onChange={(e) => set({ taxLabel: e.target.value })} />
              </Field>
              <Field id="is-tax" label="Tax %" description="Leave empty for no tax" error={err("taxRate")}>
                <Input id="is-tax" inputMode="decimal" className="tabular-nums" value={v.taxRate} placeholder="0" onChange={(e) => set({ taxRate: e.target.value.replace(/[^\d.]/g, "") })} />
              </Field>
            </div>
          </section>
        </div>
        <div className="grid content-start gap-4">
          <section className="grid gap-3 rounded-xl border border-border p-3">
            <b className="text-sm">Your details on the invoice</b>
            <p className="-mt-2 m-0 text-xs text-muted-foreground">Printed under {name} at the top of every invoice.</p>
            <Field id="is-address" label="Address">
              <Textarea id="is-address" rows={2} className="min-h-[58px] resize-none" value={v.address} maxLength={INVOICE_LIMITS.address} placeholder={"Street\nCity, state / province, ZIP / postal code"} onChange={(e) => set({ address: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field id="is-phone" label="Phone">
                <Input id="is-phone" type="tel" value={v.phone} maxLength={INVOICE_LIMITS.phone} onChange={(e) => set({ phone: e.target.value })} />
              </Field>
              <Field id="is-email" label="Email" error={err("email")}>
                <Input id="is-email" type="email" value={v.email} maxLength={INVOICE_LIMITS.email} placeholder="billing@company.com" onChange={(e) => set({ email: e.target.value })} />
              </Field>
            </div>
          </section>
          <section className="grid gap-2 rounded-xl border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-sm">
                <label htmlFor="is-pay">Payment instructions</label>
              </b>
              <span className="inline-flex h-5 items-center gap-1 rounded-full bg-primary-soft px-2 text-2xs font-semibold text-primary">
                <Lock className="size-3" aria-hidden="true" /> Only company admins see this here
              </span>
            </div>
            <Textarea id="is-pay" rows={5} className="min-h-[118px]" value={v.paymentInstructions} maxLength={INVOICE_LIMITS.paymentInstructions} placeholder={"How your customers pay you, for example:\nE-transfer to billing@company.com\nBank, account and routing numbers\nCheques payable to …"} onChange={(e) => set({ paymentInstructions: e.target.value })} />
            <p className="m-0 text-xs text-muted-foreground">Printed on every invoice, below the total, exactly as you type it. Anyone you send an invoice to can read it.</p>
          </section>
        </div>
      </CardContent>
      <CardFooter className="justify-end gap-2">
        {dirty && (
          <Button variant="secondary" onClick={() => (setV(saved), setError(null))}>
            Cancel
          </Button>
        )}
        <Button onClick={save} loading={saving} disabled={!dirty}>
          Save
        </Button>
      </CardFooter>
    </Card>
  );
}
