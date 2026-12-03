import { BrandMark } from "@/components/app/brand-mark";
import { firebaseWebConfig } from "@/lib/firebase-phone";
import { PhoneCheckClient } from "./phone-check-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Check your phone · RIO GPS", robots: { index: false, follow: false } };

/** The only place this page may send its proof back to: the RIO GPS app. */
const APP_RETURN = "riogps://phone-check";

const mask = (p: string) => `${p.slice(0, -4).replace(/\d/g, "•")}${p.slice(-4)}`;

/**
 * Phone check for the RIO GPS app when codes go through Firebase: the app opens this page with the
 * number; Google texts and checks the code here; the page hands Google's proof back to the app
 * (riogps://phone-check#token=…, in the fragment so no server sees it).
 */
export default async function PhoneCheckPage({ searchParams }: { searchParams: Promise<{ phone?: string; return?: string }> }) {
  const p = await searchParams;
  const phone = typeof p.phone === "string" && /^\+[1-9]\d{7,14}$/.test(p.phone) ? p.phone : null;
  const back = p.return === APP_RETURN ? APP_RETURN : null;
  const config = firebaseWebConfig();
  return (
    <main className="grid min-h-dvh place-items-center bg-[linear-gradient(160deg,#071a4a,#0a2463_45%,#1d4fb8)] px-5 py-10">
      <div className="w-full max-w-sm rounded-2xl bg-background p-6 shadow-pop">
        <div className="mb-5 flex justify-center">
          <BrandMark className="h-12" />
        </div>
        <h1 className="m-0 mb-4 text-center text-2xl font-semibold tracking-tight text-[#0a2463] dark:text-foreground">Check your phone</h1>
        {!config ? (
          <p className="m-0 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">Text codes aren&apos;t available right now. Go back to the app and try again later.</p>
        ) : !phone || !back ? (
          <p className="m-0 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">Open this page from the RIO GPS app.</p>
        ) : (
          <PhoneCheckClient phone={phone} maskedPhone={mask(phone)} config={config} back={back} />
        )}
      </div>
    </main>
  );
}
