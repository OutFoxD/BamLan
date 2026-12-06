/**
 * 3D preview of an STL or 3MF: from the models list, or opened with BamLan from another app
 * (`incoming`, see IncomingFiles; then it can be kept in Models). Turn, zoom, see its size;
 * then slice it. The mesh is read and made small here (src/lib/models/preview.ts) and drawn
 * by ModelViewer (WebGL in a WebView).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header, IconButton } from '@/components/Header';
import { ModelViewer } from '@/components/ModelViewer';
import { Btn, Txt } from '@/components/ui';
import { dbgError } from '@/lib/debug';
import { readFileBytes, saveModel, share } from '@/lib/files/local';
import { PreviewMesh, quantize } from '@/lib/models/preview';
import { trianglesFor } from '@/lib/slicer/mesh';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';

/** Reading more than this at once can run the phone out of memory. */
const MAX_BYTES = 150 * 1024 * 1024;

const mm = (v: number) => (v < 100 ? v.toFixed(1) : Math.round(v).toString());

export default function ModelPreview() {
  useTheme();
  const insets = useSafeAreaInsets();
  const { uri, name, size, incoming } = useLocalSearchParams<{ uri: string; name: string; size?: string; incoming?: string }>();
  const [kept, setKept] = useState<'no' | 'saving' | 'yes'>('no');
  const [mesh, setMesh] = useState<PreviewMesh | null>(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    // Let the screen appear before the JS thread is busy reading.
    const t = setTimeout(async () => {
      if (Number(size) > MAX_BYTES) {
        setError('This file is too big to preview on the phone. You can still slice it.');
        return;
      }
      try {
        const bytes = await readFileBytes(uri);
        if (gone) return;
        const m = quantize(trianglesFor(name, bytes));
        if (!gone) setMesh(m);
      } catch (e) {
        dbgError('models', `preview ${name}`, e);
        if (!gone) setError(e instanceof Error ? e.message : String(e));
      }
    }, 250);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [uri, name, size]);

  const simplified = mesh && mesh.triangles < mesh.source * 0.98;

  return (
    <View style={styles.screen}>
      <Header
        title="Preview"
        subtitle={name}
        back
        right={
          <IconButton
            icon="share-variant-outline"
            label={`Share ${name}`}
            onPress={() =>
              void share({ uri, name, size: Number(size) || 0 }, 'application/octet-stream').catch(() => {})
            }
          />
        }
      />
      <View style={styles.stage}>
        {!error && (
          <ModelViewer
            mesh={mesh}
            color={C.plate}
            line={C.line}
            onShown={() => setShown(true)}
            onError={setError}
            style={{ flex: 1 }}
          />
        )}
        {(error || !shown) && (
          <View style={styles.cover} pointerEvents="none">
            {error ? (
              <Txt color={C.muted} style={{ textAlign: 'center' }}>
                {error}
              </Txt>
            ) : (
              <>
                <ActivityIndicator color={C.muted} />
                <Txt v="small" color={C.muted}>
                  Reading the model…
                </Txt>
              </>
            )}
          </View>
        )}
      </View>
      <View style={[styles.info, { paddingBottom: insets.bottom + S.l }]}>
        {mesh ? (
          <View style={{ gap: 2 }}>
            <Txt v="lead">
              {mm(mesh.size[0])} × {mm(mesh.size[1])} × {mm(mesh.size[2])} mm
            </Txt>
            <Txt v="small" color={C.muted}>
              {mesh.source.toLocaleString()} triangles{simplified ? `, ${mesh.triangles.toLocaleString()} shown` : ''}.
              Drag to turn, pinch to zoom, double-tap to start over.
            </Txt>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: S.m }}>
          {incoming ? (
            <Btn
              label={kept === 'yes' ? 'In your Models' : 'Keep in Models'}
              busy={kept === 'saving'}
              disabled={kept !== 'no'}
              style={{ flex: 1 }}
              onPress={async () => {
                setKept('saving');
                try {
                  await saveModel(name, await readFileBytes(uri));
                  setKept('yes');
                } catch (e) {
                  dbgError('models', `keeping ${name}`, e);
                  setKept('no');
                }
              }}
            />
          ) : null}
          <Btn
            kind="primary"
            label="Slice and print"
            style={{ flex: 1 }}
            onPress={() => router.push({ pathname: '/slice', params: { uri, name } })}
          />
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  stage: {
    flex: 1,
    marginHorizontal: S.l,
    borderRadius: R.l,
    backgroundColor: C.surface,
    overflow: 'hidden',
  },
  cover: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.s,
    padding: S.xl,
  },
  info: { paddingHorizontal: S.l, paddingTop: S.l, gap: S.m },
}));
