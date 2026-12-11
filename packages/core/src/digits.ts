/**
 * Numbers typed on a phone whose keyboard is not English. A Hindi, Punjabi, Arabic or Persian
 * keyboard types its own digits ("१२०", "੧੨੦", "١٢٠"), and the number pad follows the keyboard.
 * Every amount, date and odometer field passes what was typed through here first, so those
 * people are not told "enter a number" for a number.
 */

/** Any Unicode decimal digit → 0-9; the Arabic decimal mark "٫" → "."; the Arabic thousands mark "٬" → ",". */
export function latinDigits(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch === "٫") out += ".";
    else if (ch === "٬") out += ",";
    else if (ch >= "0" && ch <= "9") out += ch;
    else if (/\p{Nd}/u.test(ch)) out += String(digitValue(ch.codePointAt(0)!));
    else out += ch;
  }
  return out;
}

/** Unicode keeps each script's digits in a run of ten, zero first: walk back to the zero. */
function digitValue(code: number): number {
  let zero = code;
  while (zero > code - 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return code - zero;
}
