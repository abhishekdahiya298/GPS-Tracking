"use client";

import { Label } from "@/components/ui/label";
import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ResetClient() {
  const [token, setToken] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get("token");
    setToken(t);
    // Keep the token out of the address bar and history once read.
    if (t) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/driver-app/password/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password: pw }) });
      const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!r.ok) throw new Error(j.error?.message ?? "That didn't work. Ask for a new link in the app.");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <div className="grid gap-3 text-center">
        <CheckCircle2 className="mx-auto size-10 text-success" aria-hidden="true" />
        <p className="m-0 text-sm">Your password is changed. Open the RIO GPS app and sign in with your mobile number or email and the new password.</p>
        <a className="text-sm font-semibold" href="https://apps.apple.com/app/id6832835266">
          Get the app
        </a>
      </div>
    );
  if (token === null) return <Alert tone="warning">Open the link from your email. It works for 1 hour.</Alert>;
  return (
    <form onSubmit={submit} className="grid gap-3">
      <Label htmlFor="np">
        New password
      </Label>
      <div className="relative">
        <Input id="np" type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={MIN_PASSWORD_LENGTH} maxLength={128} className="h-11 pr-11" autoFocus />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center border-0 bg-transparent text-muted-foreground">
          {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      </div>
      <p className="m-0 text-xs text-muted-foreground">At least {MIN_PASSWORD_LENGTH} characters.</p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" className="h-11" loading={busy}>
        Save new password
      </Button>
    </form>
  );
}
