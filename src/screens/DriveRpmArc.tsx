/** Fixed-slot, tangent-aligned characters on the same ellipse as the Skia tach.
 * Keep the existing instrument's SVG typography layer and bundled font. */
import React, { memo, useMemo } from 'react';
import { Text as SvgText } from 'react-native-svg';
import { C, F } from '../ui/theme';
import { rpmReadoutGlyphs } from '../ui/driveCluster';

export const DriveRpmArc = memo(function DriveRpmArc({rpm}: {rpm: number | null}) {
  const glyphs = useMemo(() => rpmReadoutGlyphs(rpm), [rpm]);
  return <>{glyphs.map((g, i) => <SvgText key={i} x={g.x} y={g.y} rotation={g.angle} originX={g.x} originY={g.y}
    textAnchor="middle" fontFamily={F.headItalic} fontSize={g.unit ? 11 : 21} fill={g.unit ? C.dim : rpm == null ? C.faint : C.text}>{g.char}</SvgText>)}</>;
});
