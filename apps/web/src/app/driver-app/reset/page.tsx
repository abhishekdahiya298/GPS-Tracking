import { BrandMark } from "@/components/app/brand-mark";
import { ResetClient } from "./reset-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "New password · RIO GPS", robots: { index: false, follow: false } };

/** The link from a driver's "Reset your password" email (sign-in v2). The token is in the fragment, so no server log sees it. */
export default function DriverResetPage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[linear-gradient(160deg,#071a4a,#0a2463_45%,#1d4fb8)] px-5 py-10">
      <div className="w-full max-w-sm rounded-2xl bg-background p-6 shadow-pop">
        <div className="mb-5 flex justify-center">
          <BrandMark className="h-12" />
        </div>
        <h1 className="m-0 mb-2 text-center text-2xl font-semibold tracking-tight text-[#0a2463] dark:text-foreground">Choose a new password</h1>
        <p className="m-0 mb-4 text-center text-sm text-muted-foreground">For your RIO GPS driver account.</p>
        <ResetClient />
      </div>
    </main>
  );
}
