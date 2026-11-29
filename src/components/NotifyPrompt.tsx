import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { View } from 'react-native';

import { Btn, Panel, Txt } from '@/components/ui';
import { setNotifySettings, useNotifySettings } from '@/store/notifySettings';
import { refreshPrintWatch } from '@/store/printWatch';
import { C, S, themedStyles } from '@/theme/tokens';

import { background } from '../../modules/bamlan-background';

/** Shown on the printer screen during a print while notifications aren't allowed yet. */
export function NotifyPrompt({ printing }: { printing: boolean }) {
  const settings = useNotifySettings();
  const [allowed, setAllowed] = useState(() => background.notificationsEnabled());
  if (!background.available || !printing || allowed || settings.promptDismissed) return null;
  return (
    <Panel style={{ gap: S.m }}>
      <View style={styles.row}>
        <MaterialCommunityIcons name="bell-outline" size={22} color={C.plate} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="label">Get a notification when this print is done?</Txt>
          <Txt v="small" color={C.muted}>
            Also when it fails, pauses or the printer needs you, with a photo from the camera. You can change this in
            Settings.
          </Txt>
        </View>
      </View>
      <View style={styles.row}>
        <Btn
          label="Allow notifications"
          kind="primary"
          style={{ flex: 1 }}
          onPress={async () => {
            const ok = await background.askForNotifications();
            setAllowed(ok);
            if (!ok) setNotifySettings({ promptDismissed: true });
            refreshPrintWatch();
          }}
        />
        <Btn label="Not now" kind="ghost" onPress={() => setNotifySettings({ promptDismissed: true })} />
      </View>
    </Panel>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: S.m },
}));
