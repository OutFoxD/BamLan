import { StyleSheet, View } from 'react-native';

import type { AmsUnit, PrinterStatus, Tray } from '@/lib/bambu/state';
import { C, luminance, R, S } from '@/theme/tokens';
import { Panel, SectionHead, Txt } from './ui';

export function Ams({ p }: { p: PrinterStatus }) {
  const ext = p.external && !p.external.empty ? p.external : null;
  if (!p.ams.length && !ext) return null;
  return (
    <Panel style={{ gap: S.xl }}>
      {p.ams.map((u) => (
        <Unit key={u.id} unit={u} title={p.ams.length > 1 ? `AMS ${u.id + 1}` : 'AMS'} />
      ))}
      {ext ? (
        <View>
          <SectionHead title="External spool" />
          <View style={styles.trays}>
            <Spool tray={ext} />
            <View style={{ flex: 3 }} />
          </View>
        </View>
      ) : null}
    </Panel>
  );
}

function Unit({ unit, title }: { unit: AmsUnit; title: string }) {
  const meta = [
    unit.humidity !== null ? `${unit.humidity}% humidity` : null,
    unit.temp !== null ? `${Math.round(unit.temp)}°` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <View>
      <SectionHead
        title={title}
        right={
          meta ? (
            <Txt v="small" color={C.muted}>
              {meta}
            </Txt>
          ) : undefined
        }
      />
      <View style={styles.trays}>
        {unit.trays.map((t) => (
          <Spool key={t.slot} tray={t} />
        ))}
      </View>
    </View>
  );
}

/** A spool seen from the side: filled to the remaining amount, in its colour. */
function Spool({ tray }: { tray: Tray }) {
  const fill = tray.remain ?? 100;
  return (
    <View style={styles.slot} accessibilityLabel={tray.empty ? 'Empty slot' : `${tray.name}${tray.active ? ', printing' : ''}`}>
      <View style={[styles.spool, tray.active && styles.active]}>
        {tray.empty ? (
          <View style={styles.emptyCore} />
        ) : (
          <>
            <View
              style={[
                styles.fill,
                { height: `${Math.max(6, fill)}%`, backgroundColor: tray.color },
                luminance(tray.color) < 0.03 && styles.darkEdge,
              ]}
            >
              {tray.colors.length > 1 ? (
                <View style={styles.multi}>
                  {tray.colors.map((c, i) => (
                    <View key={i} style={{ flex: 1, backgroundColor: c }} />
                  ))}
                </View>
              ) : null}
            </View>
          </>
        )}
      </View>
      <View style={styles.labelRow}>
        <Txt v="label" numberOfLines={1} color={tray.empty ? C.faint : C.text} style={{ flexShrink: 1 }}>
          {tray.empty ? 'Empty' : tray.type}
        </Txt>
        {tray.remain !== null ? (
          <Txt v="small" color={C.muted}>
            {tray.remain}%
          </Txt>
        ) : null}
      </View>
      <Txt v="small" numberOfLines={1} color={C.muted}>
        {tray.empty ? ' ' : tray.active ? 'Printing' : tray.name !== tray.type ? tray.name.replace(tray.type, '').trim() || ' ' : ' '}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  trays: { flexDirection: 'row', gap: S.m },
  slot: { flex: 1 },
  spool: {
    height: 92,
    borderRadius: R.m,
    backgroundColor: C.raised,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  active: { borderColor: C.text },
  fill: { width: '100%' },
  darkEdge: { borderTopWidth: 2, borderTopColor: C.faint },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 4, marginTop: S.s },
  multi: { flexDirection: 'row', flex: 1 },
  emptyCore: {
    alignSelf: 'center',
    marginBottom: 36,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: C.line,
  },
});
