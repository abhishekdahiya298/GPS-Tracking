import { RoadLoader } from "./road-loader";

export default function Loading() {
  return <div className="absolute inset-0 grid place-items-center bg-canvas"><RoadLoader /></div>;
}
