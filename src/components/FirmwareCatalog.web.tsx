import { useEffect } from 'react';

import type { FirmwareKey } from '@/lib/bambu/firmware';

export type CatalogResult = { entry: unknown } | { error: string };

/** Web stub: the web build only runs the demo printer, which has its own pretend catalog. */
export function FirmwareCatalog({ onResult }: { fwKey: FirmwareKey; onResult: (r: CatalogResult) => void }) {
  useEffect(() => {
    onResult({ error: 'The download page can only be read in the Android/iOS app' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
