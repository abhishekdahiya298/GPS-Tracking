/**
 * Second sign-in-code provider: when the server says the phone check goes through Google (Firebase),
 * the app opens the website's /phone-check page in a secure browser sheet. Google texts the code there,
 * the page sends back a one-time proof, and the app passes that proof to the server in place of a 6-digit code.
 */
import * as WebBrowser from "expo-web-browser";
import { API_BASE_URL } from "../config";

export const PHONE_CHECK_RETURN = "riogps://phone-check";

export function phoneCheckUrl(phoneE164: string, base = API_BASE_URL): string {
  return `${base.replace(/\/$/, "")}/phone-check?phone=${encodeURIComponent(phoneE164)}&return=${encodeURIComponent(PHONE_CHECK_RETURN)}`;
}

/** The proof from riogps://phone-check#token=…, or null when the page was closed or sent something else. */
export function proofFromReturn(url: string | null | undefined): string | null {
  if (!url || !url.startsWith(PHONE_CHECK_RETURN)) return null;
  const hash = url.split("#")[1] ?? "";
  const token = new URLSearchParams(hash).get("token");
  return token && token.split(".").length === 3 && token.length > 100 ? token : null;
}

/** Opens the phone check; resolves with the proof, or null when the driver closed it. */
export async function runPhoneCheck(phoneE164: string): Promise<string | null> {
  const r = await WebBrowser.openAuthSessionAsync(phoneCheckUrl(phoneE164), PHONE_CHECK_RETURN);
  return r.type === "success" ? proofFromReturn(r.url) : null;
}
