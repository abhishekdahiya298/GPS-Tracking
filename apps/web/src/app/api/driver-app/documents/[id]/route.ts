import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { ownDocumentFile, removeOwnDocument } from "@/lib/driver-documents";
import { errorResponse } from "@/lib/errors";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** GET (driver app): the file of one of my documents. */
export async function GET(request: Request, { params }: Params) {
  try {
    const auth = await authenticateDriver(request);
    const f = await ownDocumentFile(auth, (await params).id);
    return new NextResponse(new Uint8Array(f.data), { headers: { ...NO_STORE, "Content-Type": f.contentType, "Content-Disposition": `inline; filename="${f.fileName.replace(/"/g, "")}"`, "X-Content-Type-Options": "nosniff" } });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.documents_file" });
  }
}

/** DELETE (driver app): remove a document I added. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const auth = await authenticateDriver(request);
    await removeOwnDocument(auth, (await params).id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.documents_remove" });
  }
}
