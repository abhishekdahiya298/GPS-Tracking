import { describe, expect, it } from "vitest";
import { mainCluster } from "./map-fit";

describe("mainCluster", () => {
  it("drops a lone far point so the map opens on the fleet", () => {
    const ontario: [number, number][] = [[-79.7, 43.7], [-79.4, 43.6], [-79.9, 43.3], [-80.2, 43.4]];
    const india: [number, number] = [75.8, 30.9];
    expect(mainCluster([...ontario, india])).toEqual(ontario);
  });
  it("keeps everything when the fleet is really spread out", () => {
    const spread: [number, number][] = [[-79.7, 43.7], [-118.2, 34.0], [-0.1, 51.5]];
    expect(mainCluster(spread)).toEqual(spread);
  });
  it("leaves one or two points alone", () => {
    expect(mainCluster([[0, 0], [100, 50]])).toHaveLength(2);
  });
});
