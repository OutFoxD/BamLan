/**
 * A model's thumbnail in the list: its own picture, or BamLan's drawing (silhouette tinted
 * in the app's colour, shading on top), or an icon while it's made / when there's none.
 */
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Image, View } from 'react-native';

import type { ModelFile } from '@/lib/files/local';
import { useThumb } from '@/store/thumbnails';
import { C, R } from '@/theme/tokens';

export function ModelThumb({ model, size = 56, icon }: { model: ModelFile; size?: number; icon: string }) {
  const t = useThumb(model);
  const box = { width: size, height: size, borderRadius: R.m, backgroundColor: C.raised, overflow: 'hidden' as const };
  if (t && 'image' in t) {
    return (
      <View style={box}>
        <Image source={{ uri: t.image }} style={{ width: size, height: size }} resizeMode="contain" />
      </View>
    );
  }
  if (t && 'mask' in t) {
    const fill = { position: 'absolute' as const, width: size, height: size };
    return (
      <View style={box}>
        <Image source={{ uri: t.mask }} style={[fill, { tintColor: C.plate }]} resizeMode="contain" />
        <Image source={{ uri: t.shade }} style={fill} resizeMode="contain" />
      </View>
    );
  }
  return (
    <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}>
      <MaterialCommunityIcons
        name={icon as keyof typeof MaterialCommunityIcons.glyphMap}
        size={Math.round(size * 0.45)}
        color={C.muted}
      />
    </View>
  );
}
