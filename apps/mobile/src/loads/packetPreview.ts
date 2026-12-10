/**
 * Preview of the load packet PDF (F4P "Preview"). The PDF needs the signed-in token, so the app
 * downloads it with the same bearer header as every other call, into the phone's cache, then opens
 * it: iOS shows it in the share sheet's preview (also Save to Files, Print, Mail); Android hands it
 * to the phone's PDF viewer.
 */
import { File, Paths } from "expo-file-system";
import { getContentUriAsync } from "expo-file-system/legacy";
import { Linking, Platform, Share } from "react-native";
import { buildUrl, tokenStore } from "../api";
import { API_BASE_URL } from "../config";
import { APP_PLATFORM, APP_VERSION } from "../updates/events";

export async function previewPacket(loadId: string, fileName: string, query: Record<string, string>): Promise<void> {
  const token = await tokenStore.get();
  const headers: Record<string, string> = { Accept: "application/pdf", "X-RIO-App-Version": APP_VERSION, "X-RIO-App-Platform": APP_PLATFORM };
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = buildUrl(API_BASE_URL, `loads/${encodeURIComponent(loadId)}/packet`, { query });
  const file = await File.downloadFileAsync(url, new File(Paths.cache, fileName), { headers, idempotent: true });
  if (Platform.OS === "android") {
    // A content:// link the phone's PDF viewer may read; if no app takes it, the share sheet below.
    try {
      await Linking.openURL(await getContentUriAsync(file.uri));
      return;
    } catch {
      // fall through to the share sheet
    }
  }
  await Share.share({ url: file.uri, title: fileName });
}
