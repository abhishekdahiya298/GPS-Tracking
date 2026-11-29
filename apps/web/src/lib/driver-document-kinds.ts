/** Kinds of driver paperwork (shared by the server and the driver page). */
export const DRIVER_DOC_KINDS = ["licence", "medical", "contract", "id", "insurance", "other"] as const;
export type DriverDocKind = (typeof DRIVER_DOC_KINDS)[number];
export const DRIVER_DOC_LABEL: Record<DriverDocKind, string> = {
  licence: "Driver's licence",
  medical: "Medical card",
  contract: "Contract / hire papers",
  id: "ID / work permit",
  insurance: "Insurance",
  other: "Other"
};

