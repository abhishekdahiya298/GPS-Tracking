"use client";

import { useState } from "react";
import { FirebasePhoneCheck, type FirebaseWebConfig } from "@/components/app/firebase-phone-check";

/** Runs the Firebase phone check, then returns the proof to the app in the URL fragment. */
export function PhoneCheckClient({ phone, maskedPhone, config, back }: { phone: string; maskedPhone: string; config: FirebaseWebConfig; back: string }) {
  const [done, setDone] = useState<string | null>(null);
  if (done) {
    return (
      <div className="grid gap-3 text-center">
        <p className="m-0 text-sm">Phone checked. Going back to the RIO GPS app…</p>
        <a href={done} className="text-sm font-semibold">
          Open the RIO GPS app
        </a>
      </div>
    );
  }
  return (
    <FirebasePhoneCheck
      phone={phone}
      maskedPhone={maskedPhone}
      config={config}
      onProof={(proof) => {
        const url = `${back}#token=${encodeURIComponent(proof)}`;
        setDone(url);
        window.location.href = url;
      }}
    />
  );
}
