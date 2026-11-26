// SMS cost guard. A text written only in the plain GSM alphabet costs 1 unit per 160 characters (153 per part once
// it is split). ONE character outside it — a long dash "—", a curly apostrophe ’, "·", "…", an emoji — turns the
// WHOLE text into Unicode: 70 characters per unit (67 per part), so the same text costs 2–3x the units.
// Swap the common look-alikes for plain ones before sending. Sinhala/Tamil letters can't be swapped and stay.

const SWAP: Record<string, string> = {
  "—": "-", "–": "-", "‒": "-", "‐": "-", "‑": "-", "−": "-",
  "‘": "'", "’": "'", "‚": "'", "ʼ": "'", "´": "'", "`": "'",
  "“": '"', "”": '"', "„": '"',
  "…": "...", "·": "-", "•": "-", "→": "->", "×": "x",
  " ": " ", " ": " ", " ": " ", "​": "", "﻿": "",
  "\t": " ",
};

export function gsmSafe(text: string): string {
  return text.replace(/[‐-—−‘’‚ʼ´`“”„…·•→×   ​﻿\t]/g, (c) => SWAP[c] ?? c);
}
