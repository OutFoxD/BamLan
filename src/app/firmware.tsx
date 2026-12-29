import { dbgError } from '@/lib/debug';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CatalogResult, FirmwareCatalog } from '@/components/FirmwareCatalog';
import { Header } from '@/components/Header';
import { Bar, Btn, Dot, Panel, tap, Txt } from '@/components/ui';
import type { PrinterLink } from '@/lib/bambu/connection';
import {
  compareVersions,
  downloadPageUrl,
  FirmwareKey,
  firmwareKeyFor,
  guideUrl,
  historyUrl,
  newestRelease,
  parseCatalogEntry,
  Release,
  sdUpdateBlocker,
  updateMedium,
} from '@/lib/bambu/firmware';
import { modelInfo } from '@/lib/bambu/models';
import { formatBytes, longDate } from '@/lib/format';
import { cacheKey, demoReleases, fetchReleaseHistory, rememberLatest } from '@/store/firmware';
import { useLink, useSnapshot } from '@/store/printers';
import { cancelCopy, isBusy, Job, resetCopy, startCopy, useCopyJob } from '@/store/firmwareCopy';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';



interface Check {
  /** Which check this is (model and attempt); a result for an older one is ignored. */
  tag: string;
  wiki: Release[] | null;
  wikiError: string | null;
  catalog: Release[] | null;
  catalogError: string | null;
}

const NO_CHECK: Omit<Check, 'tag'> = { wiki: null, wikiError: null, catalog: null, catalogError: null };

export default function FirmwareScreen() {
  useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const link = useLink(id);
  if (Platform.OS === 'web') {
    // The firmware list comes from bambulab.com through a hidden WebView, which browsers can't do.
    return (
      <View style={styles.screen}>
        <Header title="Firmware" back />
        <View style={{ padding: S.xl, gap: S.l }}>
          <Txt v="body" color={C.muted}>
            Firmware updates need the BamLan app on a phone. Everything else works here through the helper.
          </Txt>
        </View>
      </View>
    );
  }
  if (!link) {
    return (
      <View style={styles.screen}>
        <Header title="Firmware" back />
        <View style={{ padding: S.xl, gap: S.l }}>
          <Txt v="body" color={C.muted}>
            This printer was removed.
          </Txt>
          <Btn label="Back to printers" onPress={() => router.replace('/')} />
        </View>
      </View>
    );
  }
  return <Firmware link={link} />;
}

function Firmware({ link }: { link: PrinterLink }) {
  const snap = useSnapshot(link);
  const insets = useSafeAreaInsets();
  const cfg = link.config;
  const demo = !!cfg.demo;
  const p = snap.printer;
  const model = modelInfo(cfg.model ?? snap.detectedModel ?? undefined);
  const key = firmwareKeyFor(model.id, p?.productName);
  const installed = p?.firmware ?? null;

  const [attempt, setAttempt] = useState(0);
  const tag = `${key}-${attempt}`;
  const [state, setState] = useState<Check>({ tag, ...NO_CHECK });
  const check: Check = state.tag === tag ? state : { tag, ...NO_CHECK };
  // Merges into the check for `t`, starting it fresh if the stored one is older.
  const update = (t: string, patch: Partial<Check>) =>
    setState((c) => ({ ...(c.tag === t ? c : { tag: t, ...NO_CHECK }), ...patch, tag: t }));
  const job = useCopyJob(cfg.id);

  // Version check: the wiki by plain fetch, the download page in a hidden WebView (rendered below).
  useEffect(() => {
    if (!key) return;
    const t = `${key}-${attempt}`;
    if (demo) {
      const r = demoReleases();
      const t1 = setTimeout(() => update(t, { wiki: r.wiki }), 600);
      const t2 = setTimeout(() => update(t, { catalog: r.catalog }), 1300);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    let live = true;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15_000);
    fetchReleaseHistory(key, ac.signal)
      .then((wiki) => live && update(t, { wiki }))
      .catch((e) => {
        dbgError('firmware', `release history for ${key}`, e);
        return live && update(t, { wikiError: ac.signal.aborted ? 'timeout' : String(e?.message ?? e) });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      clearTimeout(timer);
      ac.abort();
    };
     
  }, [key, demo, attempt]);

  const onCatalog = (r: CatalogResult) => {
    if ('error' in r) return update(tag, { catalogError: r.error });
    const catalog = parseCatalogEntry(r.entry);
    update(tag, catalog.length ? { catalog } : { catalogError: 'No downloads listed for this printer' });
  };

  const latest = newestRelease(check.wiki ?? [], check.catalog ?? []);
  const wikiDone = check.wiki !== null || check.wikiError !== null;
  const catalogDone = check.catalog !== null || check.catalogError !== null;
  const checking = !!key && !(wikiDone && catalogDone);
  const failed = !!key && wikiDone && catalogDone && !latest;
  const newer = !!latest && !!installed && compareVersions(latest.version, installed) > 0;
  const upToDate = !!latest && !!installed && !newer;

  // Remember what we found, for the badge on the printer screen.
  const latestVersion = latest?.version;
  const latestDate = latest?.date ?? null;
  useEffect(() => {
    if (key && latestVersion) rememberLatest(cacheKey(key, demo), { version: latestVersion, date: latestDate });
  }, [key, demo, latestVersion, latestDate]);

  const busy = isBusy(job);

  const blocker = sdUpdateBlocker({
    key,
    online: snap.status === 'online' && !!p,
    state: p?.state ?? null,
    sdcard: p?.sdcard ?? null,
    installed,
  });

  const start = (release: Release) => {
    if (busy || !release.url) return;
    tap('medium');
    startCopy(link, release);
  };

  return (
    <View style={styles.screen}>
      <Header
        title="Firmware"
        back
        subtitle={
          <Txt v="small" color={C.muted} numberOfLines={1}>
            {model.id === 'OTHER' ? cfg.name : `${cfg.name}, ${model.label}`}
          </Txt>
        }
      />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + S.xxl }]}>
        <Panel style={{ gap: S.s }}>
          <Txt v="small" color={C.muted}>
            On the printer
          </Txt>
          <Txt v="display">{installed ?? '–'}</Txt>
          <StatusLine
            checking={checking}
            failed={failed}
            newer={newer}
            upToDate={upToDate}
            latest={latest}
            installed={installed}
            noKey={!key}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        </Panel>

        {latest ? <ReleasePanel release={latest} fwKey={key!} /> : null}

        {key ? (
          <Action
            fwKey={key}
            demo={demo}
            job={job}
            latest={latest}
            upToDate={upToDate}
            catalogLoading={!catalogDone}
            catalogError={check.catalogError}
            blocker={blocker}
            onStart={start}
            onCancel={() => cancelCopy(cfg.id)}
            onRetryCatalog={() => update(tag, { catalog: null, catalogError: null })}
            onReset={() => resetCopy(cfg.id)}
          />
        ) : (
          <Panel style={{ gap: S.m }}>
            <Txt v="body" color={C.muted}>
              {blocker}
            </Txt>
            <Btn label="Printer settings" onPress={() => router.push({ pathname: '/edit', params: { id: cfg.id } })} />
          </Panel>
        )}
      </ScrollView>

      {key && !demo && check.catalog === null && check.catalogError === null ? (
        <FirmwareCatalog key={tag} fwKey={key} onResult={onCatalog} />
      ) : null}
    </View>
  );
}

function StatusLine({
  checking,
  failed,
  newer,
  upToDate,
  latest,
  installed,
  noKey,
  onRetry,
}: {
  checking: boolean;
  failed: boolean;
  newer: boolean;
  upToDate: boolean;
  latest: Release | null;
  installed: string | null;
  noKey: boolean;
  onRetry: () => void;
}) {
  if (noKey) return null;
  if (newer && latest)
    return (
      <View style={styles.status}>
        <Dot color={C.heat} />
        <Txt v="label">Version {latest.version} is available</Txt>
      </View>
    );
  if (upToDate)
    return (
      <View style={styles.status}>
        <Dot color={C.done} />
        <Txt v="label">Up to date</Txt>
      </View>
    );
  if (checking)
    return (
      <View style={styles.status}>
        <ActivityIndicator size="small" color={C.muted} />
        <Txt v="small" color={C.muted}>
          Checking Bambu Lab for updates…
        </Txt>
      </View>
    );
  if (failed)
    return (
      <View style={{ gap: S.s }}>
        <View style={styles.status}>
          <Dot color={C.danger} />
          <Txt v="small" color={C.muted} style={{ flex: 1 }}>
            Couldn’t check for updates. Is the phone online?
          </Txt>
        </View>
        <Btn label="Try again" onPress={onRetry} />
        <Btn kind="ghost" label="Debug log" onPress={() => router.push('/debug')} />
      </View>
    );
  if (!installed)
    return (
      <Txt v="small" color={C.muted}>
        Waiting for the printer to report its version.
      </Txt>
    );
  return null;
}

function ReleasePanel({ release, fwKey }: { release: Release; fwKey: FirmwareKey }) {
  const [all, setAll] = useState(false);
  const lines = release.notes?.split('\n') ?? [];
  const long = lines.length > 8;
  const shown = all || !long ? release.notes : lines.slice(0, 8).join('\n');
  return (
    <Panel style={{ gap: S.m }}>
      <View style={{ gap: 2 }}>
        <Txt v="title">Version {release.version}</Txt>
        {release.date ? (
          <Txt v="small" color={C.muted}>
            Released {longDate(release.date)}
          </Txt>
        ) : null}
      </View>
      {shown ? (
        <Txt v="body" color={C.muted} selectable>
          {shown}
          {!all && long ? '…' : ''}
        </Txt>
      ) : (
        <Txt v="small" color={C.muted}>
          The release notes are on Bambu Lab’s wiki.
        </Txt>
      )}
      <View style={styles.links}>
        {long ? <TextLink label={all ? 'Show less' : 'Show all notes'} onPress={() => setAll(!all)} /> : null}
        <TextLink label="Release history" icon="open-in-new" onPress={() => void Linking.openURL(historyUrl(fwKey))} />
      </View>
    </Panel>
  );
}

function Action({
  fwKey,
  demo,
  job,
  latest,
  upToDate,
  catalogLoading,
  catalogError,
  blocker,
  onStart,
  onCancel,
  onRetryCatalog,
  onReset,
}: {
  fwKey: FirmwareKey;
  demo: boolean;
  job: Job;
  latest: Release | null;
  upToDate: boolean;
  catalogLoading: boolean;
  catalogError: string | null;
  blocker: string | null;
  onStart: (r: Release) => void;
  onCancel: () => void;
  onRetryCatalog: () => void;
  onReset: () => void;
}) {
  const medium = updateMedium(fwKey);
  const openDownloads = () => void Linking.openURL(downloadPageUrl(fwKey));

  if (medium !== 'sd') {
    return (
      <Panel style={{ gap: S.m }}>
        <Txt v="title">Updating</Txt>
        <Txt v="body" color={C.muted}>
          {blocker}
        </Txt>
        <Btn label="Open the download page" icon={<Icon name="open-in-new" />} onPress={openDownloads} />
      </Panel>
    );
  }

  if (job.step === 'download' || job.step === 'copy' || job.step === 'check') {
    const dl = job.step === 'download' ? job : null;
    const cp = job.step === 'copy' ? job : null;
    return (
      <Panel style={{ gap: S.l }}>
        <Txt v="title">Copying to the SD card</Txt>
        <Stage
          n={1}
          label={demo ? 'Download (demo)' : 'Download from Bambu Lab'}
          state={dl ? 'now' : 'done'}
          bytes={dl?.bytes}
          total={dl?.total}
        />
        <Stage
          n={2}
          label="Copy to the printer’s card"
          state={cp ? 'now' : job.step === 'check' ? 'done' : 'next'}
          bytes={cp?.bytes}
          total={cp?.total}
        />
        <Stage n={3} label="Check the copy" state={job.step === 'check' ? 'now' : 'next'} />
        <Txt v="small" color={C.muted}>
          You can leave this screen or look at another printer: the copy keeps going as long as BamLan stays open, and the phone stays awake meanwhile.
        </Txt>
        <Btn kind="danger" label="Cancel" onPress={onCancel} />
      </Panel>
    );
  }

  if (job.step === 'done') {
    return (
      <Panel style={{ gap: S.m }}>
        <View style={styles.status}>
          <MaterialCommunityIcons name="check-circle" size={22} color={C.done} />
          <Txt v="title">On the SD card</Txt>
        </View>
        <Txt v="small" color={C.muted} selectable>
          {job.name}
          {job.demo ? ' (demo: nothing was downloaded)' : ''}
        </Txt>
        <Txt v="label">Now, on the printer’s screen:</Txt>
        <Steps
          items={[
            'Open Settings, then Firmware.',
            'Choose the update from the SD card and confirm it.',
            'Leave the printer switched on until it has finished. That takes 10 to 20 minutes.',
          ]}
        />
        <View style={styles.links}>
          <TextLink
            label="Bambu Lab’s guide"
            icon="open-in-new"
            onPress={() => void Linking.openURL(guideUrl(fwKey))}
          />
        </View>
        <Btn label="Done" onPress={() => (router.canGoBack() ? router.back() : onReset())} />
      </Panel>
    );
  }

  const ready = !!latest?.url && !blocker;
  return (
    <Panel style={{ gap: S.m }}>
      <Txt v="title">Update from the SD card</Txt>
      {job.step === 'error' ? (
        <>
          <Txt v="body" color={C.danger}>
            {job.message}
          </Txt>
          <Btn kind="ghost" label="Debug log" onPress={() => router.push('/debug')} />
        </>
      ) : null}
      <Txt v="body" color={C.muted}>
        BamLan downloads the offline package from Bambu Lab and copies it to the printer’s microSD card, unchanged. You
        then start the update on the printer.
      </Txt>
      {blocker ? (
        <Txt v="label" color={C.heat}>
          {blocker}
        </Txt>
      ) : null}
      {latest && !latest.url ? (
        catalogLoading ? (
          <View style={styles.status}>
            <ActivityIndicator size="small" color={C.muted} />
            <Txt v="small" color={C.muted}>
              Finding the download…
            </Txt>
          </View>
        ) : (
          <View style={{ gap: S.s }}>
            <Txt v="small" color={C.muted}>
              Couldn’t read Bambu Lab’s download page{catalogError ? ` (${catalogError})` : ''}.
            </Txt>
            <Btn label="Try again" onPress={onRetryCatalog} />
            <Btn kind="ghost" label="Debug log" onPress={() => router.push('/debug')} />
            <Btn
              kind="ghost"
              label="Open the download page"
              icon={<Icon name="open-in-new" />}
              onPress={openDownloads}
            />
          </View>
        )
      ) : null}
      {latest?.url ? (
        <Btn
          kind={upToDate ? 'plain' : 'primary'}
          label={upToDate ? `Copy ${latest.version} again` : `Copy ${latest.version} to the SD card`}
          disabled={!ready}
          onPress={() => onStart(latest)}
        />
      ) : null}
    </Panel>
  );
}

function Stage({
  n,
  label,
  state,
  bytes,
  total,
}: {
  n: number;
  label: string;
  state: 'done' | 'now' | 'next';
  bytes?: number;
  total?: number;
}) {
  const known = !!total && total > 0;
  return (
    <View style={{ gap: S.s }}>
      <View style={styles.status}>
        {state === 'done' ? (
          <MaterialCommunityIcons name="check-circle" size={20} color={C.done} />
        ) : state === 'now' ? (
          <ActivityIndicator size="small" color={C.plate} />
        ) : (
          <View style={styles.stepNum}>
            <Txt v="small" color={C.muted}>
              {n}
            </Txt>
          </View>
        )}
        <Txt v="label" color={state === 'next' ? C.muted : C.text} style={{ flex: 1 }}>
          {label}
        </Txt>
        {state === 'now' && bytes !== undefined ? (
          <Txt v="small" color={C.muted}>
            {known ? `${formatBytes(bytes)} of ${formatBytes(total!)}` : formatBytes(bytes)}
          </Txt>
        ) : null}
      </View>
      {state === 'now' && known ? <Bar value={bytes! / total!} /> : null}
    </View>
  );
}

function Steps({ items }: { items: string[] }) {
  return (
    <View style={{ gap: S.s }}>
      {items.map((t, i) => (
        <View key={i} style={styles.stepRow}>
          <View style={styles.stepNum}>
            <Txt v="small">{i + 1}</Txt>
          </View>
          <Txt v="body" style={{ flex: 1 }}>
            {t}
          </Txt>
        </View>
      ))}
    </View>
  );
}

function TextLink({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon?: keyof typeof MaterialCommunityIcons.glyphMap;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}
    >
      <Txt v="label" color={C.plate}>
        {label}
      </Txt>
      {icon ? <MaterialCommunityIcons name={icon} size={16} color={C.plate} /> : null}
    </Pressable>
  );
}

const Icon = ({ name }: { name: keyof typeof MaterialCommunityIcons.glyphMap }) => (
  <MaterialCommunityIcons name={name} size={18} color={C.text} />
);

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  content: { paddingHorizontal: S.l, gap: S.m },
  status: { flexDirection: 'row', alignItems: 'center', gap: S.s },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: S.l },
  link: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: S.m },
  stepNum: {
    width: 22,
    height: 22,
    borderRadius: R.m,
    backgroundColor: C.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
