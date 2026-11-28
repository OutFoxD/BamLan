import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { ReactNode, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { prefs } from '@/store/storage';
import { C, S, themedStyles } from '@/theme/tokens';
import { Panel, tap, Txt } from './ui';

const KEY = 'ui.sections';
let saved: Record<string, boolean> | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load() {
  loading ??= prefs
    .getItem(KEY)
    .then((raw) => {
      saved = raw ? JSON.parse(raw) : {};
    })
    .catch(() => {
      saved = {};
    })
    .finally(() => listeners.forEach((l) => l()));
  return loading;
}

/** Open or closed, remembered across launches. */
function useOpen(id: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    void load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  const open = saved?.[id] ?? initial;
  const set = (v: boolean) => {
    saved = { ...(saved ?? {}), [id]: v };
    listeners.forEach((l) => l());
    void prefs.setItem(KEY, JSON.stringify(saved)).catch(() => {});
  };
  return [open, set];
}

/** A panel whose body folds away; the header can carry a short summary. */
export function Section({
  id,
  title,
  summary,
  action,
  initiallyOpen = true,
  children,
}: {
  id: string;
  title: string;
  /** Shown in the header while folded, e.g. "2 of 3 on". */
  summary?: string;
  /** Shown in the header while open, e.g. an Unload button. */
  action?: ReactNode;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpen(id, initiallyOpen);
  return (
    <Panel style={open ? { gap: S.l } : undefined}>
      <View style={styles.head}>
        <Pressable
          onPress={() => {
            tap();
            setOpen(!open);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${title}, ${open ? 'fold' : 'unfold'}`}
          hitSlop={{ top: 12, bottom: 12 }}
          style={styles.toggle}
        >
          <Txt v="title">{title}</Txt>
          {!open && summary ? (
            <Txt v="small" color={C.muted} numberOfLines={1} style={styles.summary}>
              {summary}
            </Txt>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {open && action ? null : (
            <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={24} color={C.muted} />
          )}
        </Pressable>
        {open && action ? (
          <View style={styles.action}>
            {action}
            <Pressable
              onPress={() => {
                tap();
                setOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Fold ${title}`}
              hitSlop={12}
            >
              <MaterialCommunityIcons name="chevron-up" size={24} color={C.muted} />
            </Pressable>
          </View>
        ) : null}
      </View>
      {open ? children : null}
    </Panel>
  );
}

const styles = themedStyles(() => ({
  head: { flexDirection: 'row', alignItems: 'center', gap: S.m, minHeight: 32 },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: S.m },
  summary: { flex: 1, textAlign: 'right' },
  action: { flexDirection: 'row', alignItems: 'center', gap: S.m },
}));
