import { ReactNode } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, R, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

export function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + S.xl }]}>
        <View style={styles.grabber} />
        <Txt v="title" style={{ marginBottom: S.l }}>
          {title}
        </Txt>
        {children}
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,9,14,0.6)' },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: R.l + 8,
    borderTopRightRadius: R.l + 8,
    paddingHorizontal: S.xl,
    paddingTop: S.m,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.line,
    marginBottom: S.l,
  },
}));
