/**
 * Natural order for names people type: "Truck 2" before "Truck 10", case and accents ignored.
 * Used wherever a list of vehicles, devices or drivers is shown or emailed, so web, app and
 * emails agree.
 */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

/** A sorted copy of `items` by the text `key` gives. */
export function sortNatural<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((x, y) => naturalCompare(key(x), key(y)));
}
