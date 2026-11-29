/** One SD card connection per printer link (a saved config change makes a new link). */
import type { PrinterLink } from '@/lib/bambu/connection';
import { DemoSdCard, FtpsSdCard, ModeMemory, SdCard } from '@/lib/bambu/sdcard';
import type { DataMode } from '@/lib/net/ftps';
import { ftpsOpeners } from '@/lib/net/tls';
import { prefs } from '@/store/storage';

// The data mode that worked per printer, kept across app starts: the first try then works.
const MODES_KEY = 'bamlan.sdModes.v1';
const modes: Record<string, DataMode> = {};
void prefs
  .getItem(MODES_KEY)
  .then((raw) => {
    if (raw) Object.assign(modes, JSON.parse(raw), { ...modes });
  })
  .catch(() => {});
const memory: ModeMemory = {
  get: (id) => modes[id],
  set: (id, mode) => {
    if (modes[id] === mode) return;
    modes[id] = mode;
    void prefs.setItem(MODES_KEY, JSON.stringify(modes)).catch(() => {});
  },
};

const cards = new WeakMap<PrinterLink, SdCard>();
// The demo card outlives link swaps, so a pretend firmware copy stays on it.
let demoCard: DemoSdCard | null = null;

export function sdCardFor(link: PrinterLink): SdCard {
  if (link.config.demo) return (demoCard ??= new DemoSdCard());
  let card = cards.get(link);
  if (!card) {
    card = new FtpsSdCard(
      link.config,
      () => link.config.model ?? link.getSnapshot().detectedModel ?? undefined,
      ftpsOpeners,
      20_000,
      memory,
    );
    cards.set(link, card);
  }
  return card;
}
