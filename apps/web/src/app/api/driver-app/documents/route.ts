import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { addOwnDocument, DriverDocumentFieldsSchema, listOwnDocuments } from "@/lib/driver-documents";
import { errorResponse } from "@/lib/errors";
import { readUpload } from "@/lib/upload";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

/** GET (driver app): my documents (licence, medical card…), as my company sees them. */
export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    return NextResponse.json({ documents: await listOwnDocuments(auth) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.documents_list" });
  }
}

/** POST multipart {file, kind, title?, expiresOn?} (driver app): add a document (scan or file). */
export async function POST(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const up = await readUpload(request);
    const fields = parseOrThrow(DriverDocumentFieldsSchema, up.fields);
    return NextResponse.json({ document: await addOwnDocument(auth, { data: up.data, fileName: up.fileName, fields }) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.documents_add" });
  }
}
