import { useEffect, useRef } from "react";
import maplibregl, { type Map as MlMap } from "maplibre-gl";
import type { LocationPoint } from "@/lib/locations";
import { asVehicleType } from "@/lib/schemas/vehicle";
import { iconName, replayHeading } from "./fleet-model";
import { createVehicleRenderer } from "./vehicle-renderer";

/** Both history views share the live vehicle mesh. The cursor is independent of the live GPS feed. */
export function useReplayVehicle(map: MlMap | null, vehicleType: string | undefined, track: LocationPoint[], index: number) {
  const position = useRef<{ at: [number, number]; heading: number } | null>(null);
  useEffect(() => {
    if (!map || !vehicleType) return;
    const point = track[index];
    position.current = point ? { at: [point.longitude, point.latitude], heading: replayHeading(track, index) } : null;
    map.triggerRepaint();
  }, [map, vehicleType, track, index]);

  useEffect(() => {
    if (!map || !vehicleType) return;
    const type = asVehicleType(vehicleType);
    let marker: maplibregl.Marker | undefined;
    const renderer = createVehicleRenderer(map, () => {
      fallback = true;
      map.triggerRepaint();
    });
    let fallback = !renderer;
    renderer?.canvas.setAttribute("data-trip-vehicle", type);

    function render() {
      const cursor = position.current;
      if (!fallback) renderer?.begin();
      if (!cursor || !map) {
        marker?.remove();
        marker = undefined;
        return;
      }
      if (renderer && !fallback) {
        const { x, y } = map.project(cursor.at);
        renderer.draw(type, "moving", x, y, cursor.heading, false, "Auto");
        return;
      }
      if (!marker) {
        const image = document.createElement("img");
        image.alt = "Trip vehicle";
        image.width = image.height = 54;
        image.src = "/fleet-art/map/icons/" + iconName(type, "moving", { style: "top", color: "status" }) + ".png";
        marker = new maplibregl.Marker({ element: image, rotationAlignment: "map" }).setLngLat(cursor.at).addTo(map);
      }
      const old = marker.getLngLat();
      if (old.lng !== cursor.at[0] || old.lat !== cursor.at[1]) marker.setLngLat(cursor.at);
      if (marker.getRotation() !== cursor.heading) marker.setRotation(cursor.heading);
    }
    map.on("render", render);
    return () => {
      map.off("render", render);
      renderer?.destroy();
      marker?.remove();
    };
  }, [map, vehicleType]);
}
