"use client";

import { MessageSquareText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ConfirmationResult } from "firebase/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type FirebaseWebConfig = { apiKey: string; authDomain: string; projectId: string };

/** Firebase's error codes in plain words. */
function say(err: unknown): string {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code: unknown }).code) : "";
  if (code.includes("invalid-verification-code")) return "That code isn't right. Check your texts and try again.";
  if (code.includes("code-expired")) return "That code has expired. Send a new one.";
  if (code.includes("too-many-requests") || code.includes("quota-exceeded")) return "Too many codes for now. Try again in a little while.";
  if (code.includes("invalid-phone-number")) return "That phone number can't get texts. Check it and try again.";
  if (code.includes("network")) return "No connection. Check your internet and try again.";
  if (code.includes("operation-not-allowed")) return "We can't text numbers in this country yet. Use a Canadian or US mobile number, or contact support.";
  if (code.includes("billing-not-enabled") || code.includes("configuration-not-found")) return "Text codes are being set up. Try again later or contact support.";
  if (code.includes("captcha-check-failed") || code.includes("invalid-app-credential")) return "We couldn't confirm you're not a robot. Reload the page and try again.";
  if (code.includes("missing-phone-number") || code.includes("missing-verification-code")) return "Something was missing. Go back and try again.";
  return "We couldn't send or check the code. Try again.";
}

/**
 * Phone check through Firebase: Google texts a code to `phone` and checks it. On success the
 * parent gets Google's signed proof (a Firebase ID token), which our server checks in place of our
 * own 6-digit code. The consent line sits right above the button that sends the text.
 */
export function FirebasePhoneCheck({ phone, maskedPhone, config, onProof, action = "Text me a code" }: { phone: string; maskedPhone?: string; config: FirebaseWebConfig; onProof: (proof: string) => void | Promise<void>; action?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const confirmation = useRef<ConfirmationResult | null>(null);
  const verifier = useRef<{ clear: () => void } | null>(null);
  const [step, setStep] = useState<"send" | "code">("send");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => verifier.current?.clear(), []);

  async function auth() {
    const [{ initializeApp, getApps }, fb] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
    const app = getApps().find((a) => a.name === "rio-phone") ?? initializeApp(config, "rio-phone");
    const a = fb.getAuth(app);
    a.languageCode = "en";
    return { a, fb };
  }

  async function send() {
    setError(null);
    setBusy(true);
    try {
      const { a, fb } = await auth();
      verifier.current?.clear();
      const v = new fb.RecaptchaVerifier(a, box.current!, { size: "invisible" });
      verifier.current = v;
      confirmation.current = await fb.signInWithPhoneNumber(a, phone, v);
      setStep("code");
    } catch (err) {
      // Google's own code (for support): shows in the browser console, never the number.
      console.warn("phone check: send failed", (err as { code?: string })?.code);
      verifier.current?.clear();
      verifier.current = null;
      setError(say(err));
    } finally {
      setBusy(false);
    }
  }

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the text.");
    setError(null);
    setBusy(true);
    try {
      const cred = await confirmation.current!.confirm(code.trim());
      const proof = await cred.user.getIdToken();
      const { a, fb } = await auth();
      await fb.signOut(a).catch(() => undefined);
      await onProof(proof);
    } catch (err) {
      console.warn("phone check: verify failed", (err as { code?: string })?.code);
      setError(say(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div ref={box} />
      {step === "send" ? (
        <>
          <p className="m-0 text-sm">
            We&apos;ll text a 6-digit code to <strong>{maskedPhone ?? phone}</strong>.
          </p>
          <p className="m-0 text-xs text-muted-foreground">
            By tapping {action}, you agree to get a one-time sign-in code by text message from RIO GPS. Message and data rates may apply. Reply STOP to opt out, HELP for help.{" "}
            <a href="https://www.riogps.com/sms" target="_blank" rel="noreferrer">
              Text message terms
            </a>
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="button" className="h-11" loading={busy} onClick={() => void send()}>
            <MessageSquareText aria-hidden="true" /> {action}
          </Button>
        </>
      ) : (
        <form onSubmit={check} className="grid gap-3">
          <label htmlFor="fb-code" className="text-sm font-medium">
            Code from the text sent to {maskedPhone ?? phone}
          </label>
          <Input id="fb-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" className="text-center text-lg tracking-[0.4em]" autoFocus />
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" className="h-11" loading={busy}>
            Verify
          </Button>
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-sm text-primary underline-offset-2 hover:underline" onClick={() => void send()} disabled={busy}>
            Send a new code
          </button>
        </form>
      )}
    </div>
  );
}
