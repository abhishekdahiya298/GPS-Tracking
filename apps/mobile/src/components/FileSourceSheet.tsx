/**
 * "Where is the file?" sheet: scan, take a photo, pick a photo, or pick a file (PDF). Hands back
 * what was captured (the first file), ready to upload. Used wherever the app adds a document.
 */
import { useState } from "react";
import { Alert, Platform } from "react-native";
import { camera, files, photos, scan, type Captured } from "../driver/capture";
import { OptionSheet, type SheetOption } from "./OptionSheet";

/** How long the option sheet takes to slide away before another screen can open over the app. */
const SHEET_CLOSE_MS = Platform.OS === "ios" ? 500 : 150;

type Source = "scan" | "camera" | "photos" | "files";

const ALL: SheetOption<Source>[] = [
  { value: "scan", label: "Scan a document", note: "Best for paper: straightens and crops the page", icon: "scan-outline" },
  { value: "camera", label: "Take a photo", icon: "camera-outline" },
  { value: "photos", label: "Choose a photo", icon: "image-outline" },
  { value: "files", label: "Choose a file", note: "PDF or a picture from Files", icon: "document-outline" }
];

export function FileSourceSheet({ visible, title, note, onClose, onFile, only }: { visible: boolean; title: string; note?: string; onClose: () => void; onFile: (file: Captured) => void; /** Limit the choices (a profile picture: camera and photos). */ only?: readonly Source[] }) {
  const [busy, setBusy] = useState(false);
  async function pick(source: Source) {
    if (busy) return;
    setBusy(true);
    try {
      // The sheet closes as the row is tapped. iPhone cannot open the camera, the photo library or
      // Files while that sheet is still sliding away: the picker never shows and nothing happens.
      // So wait until the sheet has gone before opening it.
      await new Promise((done) => setTimeout(done, SHEET_CLOSE_MS));
      const got = source === "scan" ? await scan() : source === "camera" ? await camera() : source === "photos" ? await photos() : await files();
      if (got[0]) onFile(got[0]);
    } catch (e) {
      Alert.alert("Couldn't get the file", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }
  return <OptionSheet visible={visible} title={title} note={note} options={only ? ALL.filter((o) => only.includes(o.value)) : ALL} onPick={(s) => void pick(s)} onClose={onClose} />;
}
