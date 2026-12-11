/**
 * The header "Upload" on a load's Paperwork card asks what the file is. These are the choices:
 * every paperwork item on the load (missing ones first, each with its stop), then "Other document".
 * There is no default, so a delivery POD is never filed as the pickup BOL.
 */
export interface UploadChoiceItem {
  key: string;
  label: string;
  stop: "pickup" | "delivery";
  missing: boolean;
}

export interface UploadChoice {
  key: string;
  label: string;
  hint: string | null;
}

export function uploadChoices(items: UploadChoiceItem[]): UploadChoice[] {
  const order = [...items].sort((a, b) => Number(b.missing) - Number(a.missing));
  return [
    ...order.map((i) => ({ key: i.key, label: i.label, hint: `${i.stop === "pickup" ? "Pickup" : "Delivery"}${i.missing ? " · missing" : ""}` })),
    { key: "other", label: "Other document", hint: null }
  ];
}
