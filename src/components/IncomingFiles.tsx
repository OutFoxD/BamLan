/**
 * Files opened with BamLan from a file manager ("Open with") or shared to it: the native
 * side copies them into the cache (Kotlin IncomingFiles.kt); here they open in the 3D
 * preview (STL, 3MF) or the print screen (G-code). Rendered once in the root layout.
 * src/app/+native-intent.tsx keeps the router from treating the content:// link as a route.
 */
import { router, useRootNavigationState } from 'expo-router';
import { useEffect } from 'react';
import { Alert, Platform } from 'react-native';

import { background } from '../../modules/bamlan-background';
import { dbg, dbgError } from '@/lib/debug';
import { readFileHead } from '@/lib/files/local';
import { guessName } from '@/lib/printables';

const PREVIEW = /\.(stl|3mf)$/i;
const PRINT = /\.(gcode|bgcode|gcode\.3mf)$/i;

async function openIncoming() {
  const f = await background.takeIncomingFile();
  if (!f) return;
  dbg('models', `opened with BamLan: ${f.name}, ${f.size} bytes, ${f.mime || 'no type'}`);
  let name = f.name;
  if (!PREVIEW.test(name) && !PRINT.test(name)) name = guessName(name, await readFileHead(f.uri, 512)) ?? name;
  if (PREVIEW.test(name) && !PRINT.test(name)) {
    router.push({ pathname: '/model', params: { uri: f.uri, name, size: String(f.size), incoming: '1' } });
  } else if (PRINT.test(name)) {
    router.push({ pathname: '/slice', params: { uri: f.uri, name } });
  } else {
    Alert.alert('BamLan can’t open this file', 'It shows STL and 3MF models and prints G-code.');
  }
}

export function IncomingFiles() {
  const ready = !!useRootNavigationState()?.key;
  useEffect(() => {
    if (!ready || Platform.OS !== 'android') return;
    const open = () => void openIncoming().catch((e) => dbgError('models', 'opening a file from another app', e));
    open();
    return background.onIncomingFile(open);
  }, [ready]);
  return null;
}
