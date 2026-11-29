#!/usr/bin/env node
/**
 * Builds src/generated/printerMessages.json: Bambu Lab's English texts for print errors
 * ("print_error", e.g. 0300_8015) and HMS messages (0300_0100_0001_0007), as collected by
 * ha-bambulab (MIT, github.com/greghesp/ha-bambulab). Run again when Bambu adds messages.
 *
 *   npm run printer-messages
 *
 * Output: { e: {code: text | [[text, ...models]]}, h: {...} }. A code with one text for every
 * printer is a plain string; otherwise each text lists the models it's for (none = the rest).
 */
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const SOURCE =
  'https://raw.githubusercontent.com/greghesp/ha-bambulab/main/custom_components/bambu_lab/pybambu/hms_error_text/hms_en.json.gz';

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`${SOURCE}: ${res.status}`);
const data = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));

function pack(section) {
  const out = {};
  for (const code of Object.keys(section).sort()) {
    const variants = Object.entries(section[code]);
    out[code.toUpperCase()] =
      variants.length === 1 && variants[0][1].length === 0
        ? variants[0][0]
        : variants.map(([text, models]) => [text, ...models]);
  }
  return out;
}

const packed = { e: pack(data.device_error), h: pack(data.device_hms) };
writeFileSync('src/generated/printerMessages.json', JSON.stringify(packed) + '\n');
console.log(
  `printer messages: ${Object.keys(packed.e).length} print errors, ${Object.keys(packed.h).length} HMS messages`,
);
