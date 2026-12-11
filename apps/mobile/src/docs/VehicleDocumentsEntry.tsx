import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ApiError } from "../api";
import { docsApi, type VehicleDocument } from "./api";
import { attentionPill } from "./model";
import { DocumentsEntry } from "./parts";

/**
 * "Documents · 5" on vehicle and trailer details (M9, M10). Hidden when the company's plan has no
 * vehicle paperwork (the server answers 404 there), so brokers and loads-only plans never see it.
 */
export function VehicleDocumentsEntry({ vehicleId, name }: { vehicleId: string; name: string }) {
  const router = useRouter();
  const [docs, setDocs] = useState<VehicleDocument[] | null>(null);
  const [hidden, setHidden] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let current = true;
      docsApi
        .vehicle(vehicleId)
        .then((d) => current && (setDocs(d), setHidden(false)))
        .catch((e) => current && e instanceof ApiError && (e.status === 404 || e.status === 403) && setHidden(true));
      return () => {
        current = false;
      };
    }, [vehicleId])
  );
  if (hidden) return null;
  return (
    <DocumentsEntry
      count={docs ? docs.length : null}
      pill={docs ? attentionPill(docs) : null}
      sub={docs && docs.length === 0 ? "None yet. Add them on the website." : null}
      onPress={() => router.push({ pathname: "/vehicle-docs/[id]", params: { id: vehicleId, name } })}
    />
  );
}
