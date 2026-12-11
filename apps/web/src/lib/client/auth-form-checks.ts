/** Pure checks for the sign-in and password forms (no network). Unit-tested. */

/** Client checks before /api/auth/sign-in/email, so an empty form never uses up a sign-in attempt. */
export function signInFieldErrors(login: string, password: string): { email?: string; password?: string } {
  const out: { email?: string; password?: string } = {};
  const email = login.trim();
  if (!email) out.email = "Enter your email.";
  else if (email.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.email = "Enter an email like name@company.com.";
  if (!password) out.password = "Enter your password.";
  return out;
}

/** better-auth answers a wrong current password on change-password with 400 INVALID_PASSWORD. */
export function isWrongCurrentPassword(err: { status?: number; code?: string; message?: string }): boolean {
  if (err.status === 429) return false;
  const code = String(err.code ?? "").toUpperCase();
  return code === "INVALID_PASSWORD" || /invalid password/i.test(err.message ?? "");
}
