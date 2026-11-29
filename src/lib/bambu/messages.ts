/**
 * Readable text for the printer's error codes: print errors ("0300_8015") and HMS
 * messages ("0300_0100_0001_0007"), as the printer's own screen shows them. From Bambu
 * Lab's message list, collected by ha-bambulab (MIT); `npm run printer-messages` refreshes it.
 */
import table from '../../generated/printerMessages.json';
import type { PrinterModel } from './models';

type Entry = string | string[][];
const data = table as { e: Record<string, Entry>; h: Record<string, Entry> };

function pick(entry: Entry | undefined, model?: PrinterModel | null): string | null {
  if (!entry) return null;
  if (typeof entry === 'string') return entry;
  const forModel = model ? entry.find((v) => v.slice(1).includes(model)) : undefined;
  const general = entry.find((v) => v.length === 1);
  return (forModel ?? general ?? entry[0])[0] ?? null;
}

const key = (code: string) => code.replace(/[^0-9a-f]/gi, '').toUpperCase();

/** The text for a print error such as "0300_8015", or null if unknown. */
export function printErrorText(code: string | null | undefined, model?: PrinterModel | null): string | null {
  return code ? pick(data.e[key(code)], model) : null;
}

/** The text for an HMS code such as "0300_0100_0001_0007", or null if unknown. */
export function hmsText(code: string, model?: PrinterModel | null): string | null {
  return pick(data.h[key(code)], model);
}

/** HMS level from the code's third group: 1 fatal, 2 serious, 3 common, 4 info. */
export function hmsLevel(code: string): number {
  const third = code.split('_')[2];
  return third ? parseInt(third, 16) : 0;
}

/** The first sentence, for places with little room. */
export function firstSentence(text: string): string {
  const m = /^(.+?[.;!?])(\s|$)/.exec(text);
  return (m ? m[1] : text).replace(/;$/, '.');
}
