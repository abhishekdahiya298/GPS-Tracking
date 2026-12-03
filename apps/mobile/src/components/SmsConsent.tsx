import { Linking, Text } from "react-native";
import { colors, type } from "../theme";

/** The public text-message terms (opt-in, STOP / HELP); the same page Twilio reviews. */
export const SMS_TERMS_URL = "https://www.riogps.com/sms";

/**
 * Shown right next to every button that texts a sign-in code: what the text is, that rates may
 * apply, and how to stop. Carriers want this wording on the screen where the number is typed.
 */
export function SmsConsent({ action = "Continue" }: { action?: string }) {
  return (
    <Text style={[type.caption, { color: colors.mutedForeground, lineHeight: 17 }]} accessibilityRole="text">
      By tapping {action}, you agree to get a one-time sign-in code by text message from RIO GPS. Message and data rates may apply. Reply STOP to opt out, HELP for help.{" "}
      <Text style={{ color: colors.primary, fontWeight: "600" }} accessibilityRole="link" onPress={() => void Linking.openURL(SMS_TERMS_URL)}>
        Text message terms
      </Text>
    </Text>
  );
}
