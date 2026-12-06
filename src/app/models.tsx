/**
 * The 3D models on this phone: downloaded from Printables (in-app browser) or picked from
 * the phone's storage, with thumbnails (src/store/thumbnails.ts). Tap an STL or 3MF for
 * its 3D preview, G-code to print it; share or delete.
 */
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header, IconButton } from '@/components/Header';
import { ModelThumb } from '@/components/ModelThumb';
import { Btn, Panel, tap, Txt } from '@/components/ui';
import { dbg, dbgError } from '@/lib/debug';
import { deleteModel, listModels, ModelFile, pickModel, share } from '@/lib/files/local';
import { formatBytes } from '@/lib/format';
import { wantThumbs } from '@/store/thumbnails';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';

const sliceable = (name: string) => /\.(stl|3mf|gcode)$/i.test(name);
const has3d = (name: string) => /\.(stl|3mf)$/i.test(name) && !/\.gcode\.3mf$/i.test(name);

export default function Models() {
  useTheme();
  const insets = useSafeAreaInsets();
  const [models, setModels] = useState<ModelFile[]>([]);
  const reload = useCallback(() => {
    try {
      const list = Platform.OS === 'web' ? [] : listModels();
      setModels(list);
      wantThumbs(list);
    } catch (e) {
      dbgError('models', 'list', e);
    }
  }, []);
  useFocusEffect(reload);

  const open = (m: ModelFile) => {
    if (!sliceable(m.name)) {
      Alert.alert(
        'Can’t use this file here',
        'BamLan slices STL and 3MF files and prints ready-made .gcode. You can share this one to another app.',
      );
      return;
    }
    if (has3d(m.name)) router.push({ pathname: '/model', params: { uri: m.uri, name: m.name, size: String(m.size) } });
    else router.push({ pathname: '/slice', params: { uri: m.uri, name: m.name } });
  };

  const remove = (m: ModelFile) =>
    Alert.alert(`Delete ${m.name}?`, 'It’s removed from this phone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteModel(m.uri);
          reload();
        },
      },
    ]);

  return (
    <View style={styles.screen}>
      <Header
        title="Models"
        back
        right={
          <IconButton
            icon="folder-open-outline"
            label="Open a file from the phone"
            onPress={async () => {
              try {
                const m = await pickModel();
                if (m) {
                  dbg('models', `picked ${m.name}, ${formatBytes(m.size)}`);
                  reload();
                }
              } catch (e) {
                dbgError('models', 'pick', e);
                Alert.alert('Couldn’t open that file', e instanceof Error ? e.message : String(e));
              }
            }}
          />
        }
      />
      <ScrollView contentContainerStyle={{ padding: S.l, gap: S.m, paddingBottom: insets.bottom + S.xxl }}>
        <Btn
          kind="primary"
          label="Find models on Printables"
          icon={<MaterialCommunityIcons name="magnify" size={20} color={C.onDark} />}
          onPress={() => router.push('/printables')}
        />
        {!models.length ? (
          <Panel style={{ gap: S.s }}>
            <Txt v="title">No models yet</Txt>
            <Txt v="small" color={C.muted}>
              Download STL or 3MF files on Printables, or G-code that Printables’ EasyPrint sliced for your Bambu
              printer. Or open a file from your phone with the folder button.
            </Txt>
          </Panel>
        ) : (
          models.map((m) => (
            <Pressable
              key={m.uri}
              accessibilityRole="button"
              accessibilityLabel={`${m.name}, ${formatBytes(m.size)}. ${has3d(m.name) ? 'Preview' : sliceable(m.name) ? 'Print' : 'Can’t be used here'}`}
              onPress={() => {
                tap();
                open(m);
              }}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.raised }]}
            >
              <ModelThumb
                model={m}
                icon={
                  /\.b?gcode$/i.test(m.name)
                    ? 'printer-3d-nozzle-outline'
                    : sliceable(m.name)
                      ? 'cube-outline'
                      : 'file-outline'
                }
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="label" numberOfLines={2}>
                  {m.name}
                </Txt>
                <Txt v="small" color={C.muted}>
                  {formatBytes(m.size)}
                  {m.added ? `, ${new Date(m.added).toLocaleDateString()}` : ''}
                </Txt>
              </View>
              <IconButton
                icon="share-variant-outline"
                label={`Share ${m.name}`}
                onPress={() => void share(m, 'application/octet-stream').catch(() => {})}
              />
              <IconButton icon="trash-can-outline" label={`Delete ${m.name}`} onPress={() => remove(m)} />
            </Pressable>
          ))
        )}
        <Txt v="small" color={C.faint}>
          Printables is run by Prusa Research; BamLan opens its website as it is. Each model has the licence its
          designer chose, shown on its page.
        </Txt>
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    padding: S.m,
    borderRadius: R.l,
    backgroundColor: C.surface,
  },
}));
