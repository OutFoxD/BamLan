import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import type { ConnSnapshot } from '@/lib/bambu/connection';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { Btn, Txt } from './ui';

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function ago(ms: number) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

/**
 * The one place that says whether BamLan is connected to the printer. Everything else on
 * the screen follows it: while it shows, the video is off and the panels are greyed out.
 */
export function ConnectionBanner({ snap, onRetry }: { snap: ConnSnapshot; onRetry: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const showing = snap.status !== 'online' || snap.errorKind === 'nodata';
  useEffect(() => {
    if (!showing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [showing]);
  if (!showing) return null;

  if (snap.status === 'online')
    return (
      <View style={[styles.box, styles.warn]}>
        <MaterialCommunityIcons name="lan-pending" size={20} color={C.heat} />
        <Txt v="small" style={{ flex: 1 }}>
          {snap.error}
        </Txt>
      </View>
    );

  const connecting = snap.status === 'connecting';
  const stale = snap.printer && snap.lastUpdate ? snap.lastUpdate : null;
  const wait = snap.retryAt ? Math.max(0, Math.ceil((snap.retryAt - now) / 1000)) : null;

  return (
    <View style={[styles.box, connecting ? styles.pending : styles.bad]} accessibilityLiveRegion="polite">
      <View style={styles.row}>
        {connecting ? (
          <ActivityIndicator color={C.muted} />
        ) : (
          <MaterialCommunityIcons name="lan-disconnect" size={22} color={C.danger} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="label">{connecting ? (stale ? 'Reconnecting…' : 'Connecting…') : 'Not connected'}</Txt>
          {!connecting && snap.error ? (
            <Txt v="small" color={C.muted}>
              {snap.error}
            </Txt>
          ) : null}
          {stale ? (
            <Txt v="small" color={C.muted}>
              Below is the state from {clock(stale)} ({ago(now - stale)}). Controls are off until BamLan reconnects.
            </Txt>
          ) : null}
        </View>
      </View>
      {!connecting ? (
        <View style={styles.row}>
          <Txt v="small" color={C.muted} style={{ flex: 1 }}>
            {wait !== null ? `Next try in ${wait} s` : 'BamLan keeps trying.'}
          </Txt>
          <Btn label="Try now" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  box: { gap: S.m, padding: S.m, borderRadius: R.m, backgroundColor: C.surface },
  row: { flexDirection: 'row', alignItems: 'center', gap: S.m },
  bad: { borderLeftWidth: 3, borderLeftColor: C.danger },
  pending: { borderLeftWidth: 3, borderLeftColor: C.muted },
  warn: { flexDirection: 'row', alignItems: 'center', gap: S.s, borderLeftWidth: 3, borderLeftColor: C.heat },
}));
