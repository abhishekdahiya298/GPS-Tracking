/**
 * A status colour used as text ("Stopped", "22 days overdue"). In light mode it is the colour
 * itself; in dark mode it is lifted toward the text colour so it stays readable on dark cards.
 * The strength lives in globals.css (--ink-strength), so one change covers every status label.
 */
export const ink = (color: string | undefined) => (color ? `color-mix(in srgb, ${color} var(--ink-strength, 100%), var(--color-foreground))` : undefined);
