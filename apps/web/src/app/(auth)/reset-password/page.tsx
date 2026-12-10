import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { isEmailEnabled } from "@/lib/email";
import { isPasswordLinkUsable } from "@/lib/password-link";
import { AuthHeading } from "../auth-heading";
import { ResetForm } from "./reset-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set password · RIO GPS" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  // Check the token on the server, so a link that was already used (or ran out) never shows the form.
  const valid = !error && (await isPasswordLinkUsable(token));
  if (valid) {
    return (
      <>
        <AuthHeading icon={ShieldCheck} tone="green" title="Set a new password" description={`At least ${MIN_PASSWORD_LENGTH} characters. Use something you don’t use anywhere else.`} />
        <ResetForm token={token as string} />
      </>
    );
  }
  const canRequest = isEmailEnabled();
  return (
    <>
      <AuthHeading icon={ShieldCheck} tone="orange" title="This link was already used or has expired" description="Each set-password link works once, for a limited time." />
      <Alert tone="info" title="What to do next">
        <ul className="m-0 mt-1 grid list-disc gap-1 pl-5">
          <li>
            If you already set your password,{" "}
            <Link href="/login" className="text-primary">
              sign in
            </Link>
            .
          </li>
          <li>
            {canRequest ? (
              <>
                Otherwise,{" "}
                <Link href="/forgot-password" className="text-primary">
                  get a new link
                </Link>{" "}
                by email, or ask your company admin to send a new invite.
              </>
            ) : (
              "Otherwise, ask your company admin to send you a new invite or password link."
            )}
          </li>
        </ul>
      </Alert>
    </>
  );
}
