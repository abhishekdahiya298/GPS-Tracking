import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/csrf";
import { authenticateDriver, driverMe } from "@/lib/driver-app";
import { ownPhoto, removeOwnPhoto, setOwnPhoto } from "@/lib/driver-photo";
import { errorResponse } from "@/lib/errors";
import { readUpload } from "@/lib/upload";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";

/** GET (driver app, Bearer): the driver's own picture; 404 when none is set. */
export async function GET(request: Request) {
  try {
    return await ownPhoto(await authenticateDriver(request));
  } catch (err) {
    return errorResponse(err, { route: "driver_app.photo" });
  }
}

/** POST (form upload, field "file"): the driver sets or replaces their picture. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { data } = await readUpload(request);
    await setOwnPhoto(auth, data);
    return NextResponse.json(await driverMe(auth), { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.photo_set" });
  }
}

/** DELETE: the driver removes their picture. */
export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    await removeOwnPhoto(auth);
    return NextResponse.json(await driverMe(auth), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.photo_remove" });
  }
}
