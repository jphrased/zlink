/** Absolute-fill, layout-aware drawing surface. All geometry uses logical viewBox coordinates.
 * It never receives touches or mutates app-wide theme/screen state. */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group } from '@shopify/react-native-skia';

export function DriveCanvas({ w, h, children, contain = false }: { w: number; h: number; children: React.ReactNode; contain?: boolean }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const sx = size.width / w, sy = size.height / h;
  const x = contain ? Math.min(sx, sy) : sx, y = contain ? Math.min(sx, sy) : sy;
  return <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={({nativeEvent:{layout}}) => setSize(old => old.width === layout.width && old.height === layout.height ? old : {width:layout.width,height:layout.height})}>
    {size.width > 0 && size.height > 0 && <Canvas style={{ width: size.width, height: size.height }}>
      <Group transform={[{ translateX: (size.width - w*x)/2 }, { translateY: (size.height - h*y)/2 }, { scaleX:x }, { scaleY:y }]}>{children}</Group>
    </Canvas>}
  </View>;
}
