/** One SD card connection per printer link (a saved config change makes a new link). */
import type { PrinterLink } from '@/lib/bambu/connection';
import { DemoSdCard, FtpsSdCard, SdCard } from '@/lib/bambu/sdcard';
import { ftpsOpeners } from '@/lib/net/tls';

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
    );
    cards.set(link, card);
  }
  return card;
}
