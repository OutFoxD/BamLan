/**
 * Browser version only: whether the BamLan helper (bridge/bamlan-bridge.cjs) is reachable,
 * where to get it, and its address (another computer or a Raspberry Pi on the network).
 * "Connect" runs from a tap, so the browser can ask for local network access.
 */
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState, useSyncExternalStore } from 'react';
import { Linking, TextInput, View } from 'react-native';

import { Btn, Dot, Panel, Txt } from '@/components/ui';
import {
  DEFAULT_HELPER,
  findHelper,
  HELPER_DOWNLOADS,
  helperState,
  HelperState,
  setHelperAddress,
  subscribeHelper,
} from '@/lib/net/bridge';
import { C, F, R, S, T, themedStyles } from '@/theme/tokens';

export function useHelper(): HelperState {
  return useSyncExternalStore(subscribeHelper, helperState, helperState);
}

export function HelperPanel({ compact }: { compact?: boolean }) {
  const h = useHelper();
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState(h.address);
  const busy = h.status === 'looking';

  if (h.status === 'found' && compact) return null;

  return (
    <Panel style={{ gap: S.m }}>
      <View style={styles.head}>
        <Dot color={h.status === 'found' ? C.done : h.status === 'missing' ? C.heat : C.faint} />
        <Txt v="title" style={{ flex: 1 }}>
          {h.status === 'found' ? 'Connected to the helper' : 'BamLan helper'}
        </Txt>
      </View>
      {h.status === 'found' ? (
        <Txt v="small" color={C.muted}>
          Helper {h.info?.version} on {h.info?.name || h.address} ({h.address}). Your printers are reached through it.
        </Txt>
      ) : (
        <>
          <Txt v="body" color={C.muted}>
            Browsers can’t talk to printers directly. Run the BamLan helper on this computer, or on another one on your
            network, and this page reaches your printers through it.
          </Txt>
          <Txt v="small" color={C.muted}>
            Windows: start bamlan-bridge.exe. Linux and Raspberry Pi: the Linux file or Docker. Your browser may ask once to
            allow access to devices on your network.
          </Txt>
          {h.status === 'missing' ? (
            <Txt v="small" color={C.heat}>
              No helper at {h.address}.
            </Txt>
          ) : null}
        </>
      )}
      {editing ? (
        <View style={{ gap: S.s }}>
          <Txt v="label">Helper address</Txt>
          <TextInput
            value={address}
            onChangeText={setAddress}
            placeholder={DEFAULT_HELPER}
            placeholderTextColor={C.faint}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
            onSubmitEditing={() => {
              setEditing(false);
              void setHelperAddress(address);
            }}
          />
          <Txt v="small" color={C.muted}>
            {DEFAULT_HELPER} is this computer. For a helper on another device, use its address, e.g. 192.168.1.20:7373.
          </Txt>
        </View>
      ) : null}
      <View style={styles.buttons}>
        {h.status !== 'found' ? (
          <Btn
            kind="primary"
            label="Download the helper"
            icon={<MaterialCommunityIcons name="download" size={18} color={C.onAccent} />}
            onPress={() => void Linking.openURL(HELPER_DOWNLOADS)}
          />
        ) : null}
        <Btn
          label={editing ? 'Save and connect' : h.status === 'found' ? 'Check again' : 'Connect'}
          busy={busy}
          onPress={() => {
            if (editing) {
              setEditing(false);
              void setHelperAddress(address);
            } else void findHelper();
          }}
        />
        {!editing ? (
          <Btn
            kind="ghost"
            label="Change address"
            onPress={() => {
              setAddress(h.address);
              setEditing(true);
            }}
          />
        ) : null}
      </View>
    </Panel>
  );
}

const styles = themedStyles(() => ({
  head: { flexDirection: 'row', alignItems: 'center', gap: S.s },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  input: {
    minHeight: 48,
    paddingHorizontal: S.l,
    borderRadius: R.m,
    borderWidth: 1.5,
    borderColor: C.line,
    backgroundColor: C.surface,
    color: C.text,
    fontFamily: F.bodyMedium,
    fontSize: T.lead,
  },
}));
