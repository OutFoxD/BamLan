import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { Sheet } from '@/components/Sheet';
import { Toast, useToast } from '@/components/Toast';
import { Bar, Btn, tap, Txt } from '@/components/ui';
import type { PrinterLink } from '@/lib/bambu/connection';
import {
  baseName,
  FileKind,
  FtpEntry,
  joinPath,
  kindOf,
  mimeOf,
  SdCard,
  sdErrorText,
  sortEntries,
} from '@/lib/bambu/sdcard';
import { isActive } from '@/lib/bambu/state';
import { cachedCopy, canKeepFiles, forgetCopy, LocalFile, newCopy, openInApp, share } from '@/lib/files/local';
import { fileDate, formatBytes } from '@/lib/format';
import { useLink, useSnapshot } from '@/store/printers';
import { sdCardFor } from '@/store/sdcard';
import { C, inkOn, R, S, themedStyles, useTheme } from '@/theme/tokens';

const AWAKE_TAG = 'bamlan-sd-download';

const ICONS: Record<FileKind, keyof typeof MaterialCommunityIcons.glyphMap> = {
  folder: 'folder-outline',
  video: 'filmstrip',
  image: 'image-outline',
  model: 'cube-outline',
  archive: 'zip-box-outline',
  text: 'file-document-outline',
  other: 'file-outline',
};

export default function FilesScreen() {
  useTheme();
  const { id, path } = useLocalSearchParams<{ id: string; path?: string }>();
  const link = useLink(id);
  const dir = typeof path === 'string' && path.startsWith('/') ? path.replace(/(.)\/+$/, '$1') : '/';
  if (!link) {
    return (
      <View style={styles.screen}>
        <Header title="SD card" back />
        <View style={{ padding: S.xl, gap: S.l }}>
          <Txt v="body" color={C.muted}>
            This printer was removed.
          </Txt>
          <Btn label="Back to printers" onPress={() => router.replace('/')} />
        </View>
      </View>
    );
  }
  return <Files link={link} dir={dir} />;
}

type Load = { state: 'loading' } | { state: 'ok'; entries: FtpEntry[] } | { state: 'error'; message: string };

function Files({ link, dir }: { link: PrinterLink; dir: string }) {
  const snap = useSnapshot(link);
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const sd = sdCardFor(link);
  const p = snap.printer;
  const noCard = snap.status === 'online' && p?.sdcard === false;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [free, setFree] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<FtpEntry | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const seq = useRef(0);
  useEffect(() => sd.subscribeStatus(setStep), [sd]);

  const reload = useCallback(
    async (pull = false) => {
      const n = ++seq.current;
      setStartedAt(Date.now());
      if (pull) setRefreshing(true);
      try {
        const entries = sortEntries(await sd.list(dir));
        if (n === seq.current) setLoad({ state: 'ok', entries });
        if (dir === '/') {
          const space = await sd.freeSpace();
          if (n === seq.current) setFree(space);
        }
      } catch (e) {
        if (n === seq.current) setLoad({ state: 'error', message: sdErrorText(e) });
      } finally {
        if (pull) setRefreshing(false);
      }
    },
    [sd, dir],
  );

  // Each time the screen shows: a sub-folder or the firmware screen may have changed the card.
  useFocusEffect(
    useCallback(() => {
      if (!noCard) void reload();
    }, [reload, noCard]),
  );

  const removed = (name: string) =>
    setLoad((l) => (l.state === 'ok' ? { state: 'ok', entries: l.entries.filter((e) => e.name !== name) } : l));

  const title = dir === '/' ? 'SD card' : baseName(dir);
  const entries = load.state === 'ok' ? load.entries : [];

  return (
    <View style={styles.screen}>
      <Header
        title={title}
        back
        subtitle={
          <Txt v="small" color={C.muted} numberOfLines={1}>
            {dir === '/' ? link.config.name : `${link.config.name}, ${dir}`}
          </Txt>
        }
      />
      <FlatList
        data={noCard ? [] : entries}
        keyExtractor={(e) => (e.isDir ? 'd:' : 'f:') + e.name}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + S.xxl }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={C.muted}
            colors={[C.plate]}
            progressBackgroundColor={C.surface}
            onRefresh={() => void reload(true)}
          />
        }
        renderItem={({ item, index }) => (
          <Row
            entry={item}
            first={index === 0}
            last={index === entries.length - 1}
            onPress={() => {
              tap();
              if (item.isDir)
                router.push({ pathname: '/files', params: { id: link.config.id, path: joinPath(dir, item.name) } });
              else setOpen(item);
            }}
          />
        )}
        ListHeaderComponent={
          sd.demo ? (
            <Txt v="small" color={C.muted} style={styles.note}>
              The demo printer’s card is made up: browsing and deleting work, but no real files move.
            </Txt>
          ) : undefined
        }
        ListEmptyComponent={
          noCard ? (
            <Empty icon="sd" text="There’s no microSD card in the printer." />
          ) : load.state === 'loading' ? (
            <View style={styles.empty}>
              <ActivityIndicator color={C.muted} />
              <Txt v="small" color={C.muted}>
                {step ?? 'Reading the SD card…'}
              </Txt>
              <SlowHint since={startedAt} />
            </View>
          ) : load.state === 'error' ? (
            <Empty icon="alert-circle-outline" text={load.message}>
              <Btn label="Try again" onPress={() => void reload()} />
              <Btn kind="ghost" label="Debug log" onPress={() => router.push('/debug')} />
            </Empty>
          ) : (
            <Empty icon="folder-open-outline" text="This folder is empty." />
          )
        }
        ListFooterComponent={
          dir === '/' && free !== null && load.state === 'ok' ? (
            <Txt v="small" color={C.muted} style={styles.footer}>
              {formatBytes(free)} free
            </Txt>
          ) : undefined
        }
      />
      {open ? (
        <FileSheet
          sd={sd}
          printerId={link.config.id}
          dir={dir}
          entry={open}
          printing={!!p && isActive(p.state)}
          onClose={() => setOpen(null)}
          onDeleted={(name) => {
            removed(name);
            setOpen(null);
            toast.show('Deleted from the SD card');
          }}
          notify={toast.show}
        />
      ) : null}
      <Toast msg={toast.msg} />
    </View>
  );
}

function Row({ entry, first, last, onPress }: { entry: FtpEntry; first: boolean; last: boolean; onPress: () => void }) {
  const kind = kindOf(entry);
  const meta = entry.isDir
    ? entry.modified
      ? fileDate(entry.modified)
      : 'Folder'
    : [formatBytes(entry.size), entry.modified ? fileDate(entry.modified) : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.isDir ? 'Folder' : 'File'} ${entry.name}, ${meta}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        first && styles.rowFirst,
        last && styles.rowLast,
        !last && styles.rowLine,
        pressed && { backgroundColor: C.raised },
      ]}
    >
      <MaterialCommunityIcons name={ICONS[kind]} size={24} color={entry.isDir ? C.plate : C.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="label" numberOfLines={2}>
          {entry.name}
        </Txt>
        <Txt v="small" color={C.muted}>
          {meta}
        </Txt>
      </View>
      {entry.isDir ? <MaterialCommunityIcons name="chevron-right" size={22} color={C.faint} /> : null}
    </Pressable>
  );
}

function Empty({
  icon,
  text,
  children,
}: {
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  text: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <MaterialCommunityIcons name={icon} size={36} color={C.faint} />
      <Txt v="body" color={C.muted} style={{ textAlign: 'center' }}>
        {text}
      </Txt>
      {children}
    </View>
  );
}

type Transfer = { bytes: number; total: number; then: 'open' | 'share' };

function FileSheet({
  sd,
  printerId,
  dir,
  entry,
  printing,
  onClose,
  onDeleted,
  notify,
}: {
  sd: SdCard;
  printerId: string;
  dir: string;
  entry: FtpEntry;
  printing: boolean;
  onClose: () => void;
  onDeleted: (name: string) => void;
  notify: (msg: string) => void;
}) {
  const remote = joinPath(dir, entry.name);
  const mime = mimeOf(entry.name);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (!transfer) return;
    activateKeepAwakeAsync(AWAKE_TAG).catch(() => {});
    return () => {
      void Promise.resolve(deactivateKeepAwake(AWAKE_TAG)).catch(() => {});
    };
  }, [transfer]);

  const close = () => {
    if (transfer) {
      cancelled.current = true;
      sd.cancel();
    }
    onClose();
  };

  const fetchCopy = async (then: Transfer['then']): Promise<LocalFile | null> => {
    const cached = canKeepFiles ? cachedCopy(printerId, remote, entry.size) : null;
    if (cached) return cached;
    cancelled.current = false;
    setTransfer({ bytes: 0, total: entry.size, then });
    let last = 0;
    const progress = (bytes: number) => {
      const now = Date.now();
      if (now - last < 150) return;
      last = now;
      setTransfer({ bytes, total: entry.size, then });
    };
    if (sd.demo || !canKeepFiles) {
      await sd.download(remote, () => {}, progress);
      return null;
    }
    const out = newCopy(printerId, remote);
    try {
      await sd.download(remote, (c) => out.write(c), progress);
      return out.finish();
    } catch (e) {
      out.discard();
      throw e;
    }
  };

  const hand = async (then: Transfer['then']) => {
    setError(null);
    try {
      const f = await fetchCopy(then);
      setTransfer(null);
      if (!f) {
        notify(
          sd.demo ? 'This is the demo printer: there’s no real file to open.' : 'Files can only be saved in the app.',
        );
        return;
      }
      if (then === 'open' && (await openInApp(f, mime))) return;
      if (then === 'open') notify('No app here opens this kind of file, so here’s the share menu.');
      await share(f, mime);
    } catch (e) {
      setTransfer(null);
      if (!cancelled.current) setError(sdErrorText(e));
    }
  };

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await sd.delete(remote);
      if (canKeepFiles) forgetCopy(printerId, remote);
      onDeleted(entry.name);
    } catch (e) {
      setDeleting(false);
      setConfirm(false);
      setError(sdErrorText(e));
    }
  };

  return (
    <Sheet visible onClose={close} title={confirm ? 'Delete this file?' : entry.name}>
      <View style={{ gap: S.m }}>
        {confirm ? (
          <>
            <Txt v="body" color={C.muted}>
              {entry.name} will be removed from the printer’s SD card. This can’t be undone.
            </Txt>
            <Btn kind="danger" label="Delete" busy={deleting} onPress={() => void remove()} />
            <Btn label="Keep it" disabled={deleting} onPress={() => setConfirm(false)} />
          </>
        ) : (
          <>
            <Txt v="small" color={C.muted}>
              {[formatBytes(entry.size), entry.modified ? fileDate(entry.modified) : null, dir]
                .filter(Boolean)
                .join(' · ')}
            </Txt>
            {error ? (
              <Txt v="small" color={C.danger}>
                {error}
              </Txt>
            ) : null}
            {transfer ? (
              <View style={{ gap: S.s }}>
                <View style={styles.progressHead}>
                  <Txt v="label">Downloading to the phone</Txt>
                  <Txt v="small" color={C.muted}>
                    {formatBytes(transfer.bytes)} of {formatBytes(transfer.total)}
                  </Txt>
                </View>
                <Bar value={transfer.total ? transfer.bytes / transfer.total : 0} />
                <Btn
                  kind="ghost"
                  label="Cancel"
                  onPress={() => {
                    cancelled.current = true;
                    sd.cancel();
                  }}
                />
              </View>
            ) : (
              <>
                <Btn
                  kind="primary"
                  label="Open"
                  icon={<MaterialCommunityIcons name="open-in-app" size={20} color={inkOn(C.plate)} />}
                  onPress={() => void hand('open')}
                />
                <Btn
                  label="Share or save"
                  icon={<MaterialCommunityIcons name="share-variant-outline" size={20} color={C.text} />}
                  onPress={() => void hand('share')}
                />
                <Btn kind="danger" label="Delete" disabled={printing} onPress={() => setConfirm(true)} />
                {printing ? (
                  <Txt v="small" color={C.muted} style={{ textAlign: 'center' }}>
                    Deleting waits until the print has finished.
                  </Txt>
                ) : null}
              </>
            )}
          </>
        )}
      </View>
    </Sheet>
  );
}

/** After a few seconds of waiting, says why. The first visit to a printer is the slow one. */
function SlowHint({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.floor((now - since) / 1000);
  if (secs < 4) return null;
  return (
    <Txt v="small" color={C.faint} style={{ textAlign: 'center', paddingHorizontal: S.xl }}>
      {secs} s. The first time, BamLan tries the ways this printer might accept; after that it remembers.
    </Txt>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  content: { paddingHorizontal: S.l, flexGrow: 1 },
  note: { marginBottom: S.m },
  footer: { textAlign: 'center', marginTop: S.l },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    paddingHorizontal: S.l,
    paddingVertical: S.m,
    minHeight: 60,
    backgroundColor: C.surface,
  },
  rowFirst: { borderTopLeftRadius: R.l, borderTopRightRadius: R.l },
  rowLast: { borderBottomLeftRadius: R.l, borderBottomRightRadius: R.l },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.m,
    paddingVertical: S.xxl * 2,
    paddingHorizontal: S.xl,
  },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
}));
