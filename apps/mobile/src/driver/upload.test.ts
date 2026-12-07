import { afterEach, expect, it, vi } from "vitest";
import { driver, driverApi } from "./api";

vi.mock("expo-file-system", () => ({
  File: class extends Blob {
    exists: boolean;
    constructor(uri: string) {
      super([uri.endsWith("empty.jpg") ? "" : "photo bytes"], { type: "image/jpeg" });
      this.exists = !uri.endsWith("missing.jpg");
    }
  }
}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("expo-device", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../config", () => ({ API_BASE_URL: "http://localhost" }));
vi.mock("../updates/events", () => ({ APP_VERSION: "3", APP_PLATFORM: "ios", emitUpdateRequired: vi.fn() }));

afterEach(() => { vi.restoreAllMocks(); });

const photo = { uri: "file:///photo.jpg", name: "photo.jpg", type: "image/jpeg" };
const receipt = { ...photo, lat: null, lon: null, itemKey: "fuel_receipt", method: "upload" as const, capturedAt: new Date().toISOString() };

it("sends file bytes for load receipts and driver documents", async () => {
  const post = vi.spyOn(driverApi, "upload").mockResolvedValue({ document: {} });
  await driver.uploadPaperwork("load-1", receipt);
  await driver.addDocument({ ...photo, kind: "licence", expiresOn: null });
  expect(post.mock.calls.map(([path]) => path)).toEqual(["driver-app/loads/load-1/paperwork", "driver-app/documents"]);
  for (const [, form] of post.mock.calls) {
    const file = (form as unknown as { get(key: string): unknown }).get("file");
    expect(file).toBeInstanceOf(Blob);
    expect(await (file as Blob).text()).toBe("photo bytes");
  }
});

it.each(["missing.jpg", "empty.jpg"])("rejects %s before sending a request", (name) => {
  const post = vi.spyOn(driverApi, "upload");
  expect(() => driver.uploadPaperwork("load-1", { ...receipt, uri: "file:///" + name })).toThrow("Choose it again");
  expect(post).not.toHaveBeenCalled();
});
