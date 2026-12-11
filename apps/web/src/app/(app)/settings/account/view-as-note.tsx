"use client";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";

/**
 * "My account" while a platform admin views a customer: the page would show the admin's own
 * sign-in (and once offered "Delete account" for it). It opens from the console instead.
 */
export function ViewAsAccountNote() {
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      await api("/api/admin/view-as", { method: "POST", json: { organizationId: null } });
      window.location.assign("/settings/account");
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Card className="mx-auto mt-6 max-w-lg">
      <CardContent className="flex flex-col items-start gap-3 p-6">
        <span className="grid size-10 place-items-center rounded-full bg-primary-soft text-primary">
          <ShieldCheck className="size-5" aria-hidden="true" />
        </span>
        <h1 className="m-0 text-lg font-semibold text-navy dark:text-foreground">This is your platform admin account</h1>
        <p className="m-0 text-sm text-muted-foreground">You are viewing a customer. Your own account (password, two-step sign-in, display settings) opens from the platform console, not from a customer&apos;s settings.</p>
        <Button onClick={() => void open()} disabled={busy}>
          Exit customer view and open My account
        </Button>
      </CardContent>
    </Card>
  );
}
