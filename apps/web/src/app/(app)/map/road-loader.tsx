import { MapPin } from "lucide-react";
import styles from "./road.module.css";

export function RoadLoader() {
  return (
    <div role="status" className="pointer-events-none grid justify-items-center gap-3 rounded-3xl bg-[#0b1e42] p-4 text-white shadow-pop">
      <strong className="tracking-widest">RIO GPS</strong>
      <div aria-hidden className={styles.road} />
      <span className="flex items-center gap-1 text-xs"><MapPin size={15} className="text-sky-300" /> Loading your workspace…</span>
    </div>
  );
}
