import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { AuthHeading } from "../auth-heading";
import { ResetForm } from "./reset-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set password · RIO GPS" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  const valid = typeof token === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(token) && !error;
  return (
    <>
      <AuthHeading icon={ShieldCheck} tone="green" title="Set a new password" description={`At least ${MIN_PASSWORD_LENGTH} characters. Use something you don’t use anywhere else.`} />
      {valid ? (
        <ResetForm token={token} />
      ) : (
        <Alert tone="danger" title="This link is invalid or has expired.">
          <Link href="/forgot-password" className="text-primary">
            Request a new link
          </Link>
        </Alert>
      )}
    </>
  );
}
