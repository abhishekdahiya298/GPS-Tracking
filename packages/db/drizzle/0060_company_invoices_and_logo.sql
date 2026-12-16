CREATE TABLE "company_invoice_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"prefix" text DEFAULT 'INV' NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"number_digits" integer DEFAULT 4 NOT NULL,
	"due_days" integer DEFAULT 30 NOT NULL,
	"currency" text,
	"tax_label" text DEFAULT 'Tax' NOT NULL,
	"tax_rate_milli" integer DEFAULT 0 NOT NULL,
	"payment_instructions" text,
	"address" text,
	"phone" text,
	"email" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"load_id" uuid,
	"load_reference" text,
	"number" text NOT NULL,
	"status" text DEFAULT 'unpaid' NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date,
	"currency" text DEFAULT 'USD' NOT NULL,
	"bill_to_name" text NOT NULL,
	"bill_to_address" text,
	"bill_to_email" text,
	"from_company" jsonb NOT NULL,
	"logo_key" text,
	"line_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subtotal_cents" bigint DEFAULT 0 NOT NULL,
	"tax_label" text DEFAULT 'Tax' NOT NULL,
	"tax_rate_milli" integer DEFAULT 0 NOT NULL,
	"tax_cents" bigint DEFAULT 0 NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"payment_instructions" text,
	"paid_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "logo_key" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "logo_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "company_invoice_settings" ADD CONSTRAINT "company_invoice_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_invoice_settings" ADD CONSTRAINT "company_invoice_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_invoices" ADD CONSTRAINT "company_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_invoices" ADD CONSTRAINT "company_invoices_load_id_loads_id_fk" FOREIGN KEY ("load_id") REFERENCES "public"."loads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_invoices" ADD CONSTRAINT "company_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_invoices_org_number_unique" ON "company_invoices" USING btree ("organization_id","number");--> statement-breakpoint
CREATE INDEX "company_invoices_org_issue_idx" ON "company_invoices" USING btree ("organization_id","issue_date");--> statement-breakpoint
CREATE INDEX "company_invoices_org_load_idx" ON "company_invoices" USING btree ("organization_id","load_id") WHERE "company_invoices"."load_id" is not null;