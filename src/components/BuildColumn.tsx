import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { C, needsEdge, themedStyles } from '@/theme/tokens';

/**
 * Job progress drawn as a stack of layers, filled bottom-up in the colour of
 * the filament that is printing — the part growing on the plate.
 */
export function BuildColumn({
  progress,
  color,
  layers = 28,
  width = 64,
  height = 132,
  live = false,
}: {
  progress: number; // 0-100
  color: string;
  layers?: number;
  width?: number;
  height?: number;
  live?: boolean;
}) {
  const edge = needsEdge(color);
  const filled = Math.round((Math.max(0, Math.min(100, progress)) / 100) * layers);
  const gap = 2;
  const layerH = (height - gap * (layers - 1)) / layers;
  const [pulse] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!live) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 900,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [live, pulse]);

  return (
    <View
      style={[styles.col, { width, height, gap }]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress) }}
    >
      {Array.from({ length: layers }, (_, i) => {
        const fromBottom = layers - 1 - i;
        const isFilled = fromBottom < filled;
        const isTop = live && fromBottom === filled; // the layer being printed now
        const inset = isFilled || isTop ? 0 : 6;
        const style = [
          styles.layer,
          {
            height: layerH,
            marginHorizontal: inset,
            backgroundColor: isFilled || isTop ? color : C.line,
          },
          // Dark filament (black, navy) would vanish on the dark background: outline it.
          (isFilled || isTop) && edge && styles.edge,
        ];
        return isTop ? <Animated.View key={i} style={[style, { opacity: pulse }]} /> : <View key={i} style={style} />;
      })}
      <View style={[styles.plate, { width: width + 12 }]} />
    </View>
  );
}

const styles = themedStyles(() => ({
  col: { justifyContent: 'flex-end', alignItems: 'stretch', paddingBottom: 6 },
  layer: { borderRadius: 1.5 },
  edge: { borderWidth: 1, borderColor: C.muted },
  plate: {
    position: 'absolute',
    bottom: 0,
    left: -6,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: C.done, // the teal plate from the logo
  },
}));
