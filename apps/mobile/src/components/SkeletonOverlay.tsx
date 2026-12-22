import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Polyline, Line, Circle, Rect, Text as SvgText } from 'react-native-svg';
import type { Landmark } from '@asc/contracts';
import { colors, typography } from '@/theme/tokens';

/** MediaPipe Pose landmark indices for a side-view skeleton overlay. */
const SKELETON_CONNECTIONS: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 31], [28, 32],
];

export function SkeletonOverlay({
  landmarks,
  width,
  height,
  side = 'RIGHT',
}: {
  landmarks: Landmark[];
  width: number;
  height: number;
  side?: 'LEFT' | 'RIGHT';
}) {
  const byId = new Map(landmarks.map((l) => [l.id, l]));
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  const nearIds = side === 'RIGHT' ? [12, 14, 16, 24, 26, 28] : [11, 13, 15, 23, 25, 27];
  return (
    <Svg width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      {SKELETON_CONNECTIONS.map(([a, b]) => {
        const la = byId.get(a);
        const lb = byId.get(b);
        if (!la || !lb || (la.visibility ?? 1) < 0.3 || (lb.visibility ?? 1) < 0.3) return null;
        return (
          <Line
            key={`${a}-${b}`}
            x1={la.x * width}
            y1={la.y * height}
            x2={lb.x * width}
            y2={lb.y * height}
            stroke={nearIds.includes(a) || nearIds.includes(b) ? colors.accent : colors.info}
            strokeWidth={2.5}
            strokeOpacity={0.9}
          />
        );
      })}
      {landmarks.map((l) =>
        (l.visibility ?? 1) >= 0.3 ? (
          <Circle
            key={l.id}
            cx={l.x * width}
            cy={l.y * height}
            r={nearIds.includes(l.id) ? 4 : 2.5}
            fill={nearIds.includes(l.id) ? colors.accent : colors.text}
          />
        ) : null,
      )}
    </Svg>
  );
}

/** Camera framing guide: silhouette-ish guide rectangle and joint zones. */
export function FramingGuide({
  width,
  height,
  mode,
}: {
  width: number;
  height: number;
  mode: 'FULL_BODY' | 'BENCH';
}) {
  const boxLeft = width * 0.14;
  const boxWidth = width * 0.72;
  const top = height * (mode === 'BENCH' ? 0.25 : 0.08);
  const bottom = height * (mode === 'BENCH' ? 0.78 : 0.94);
  return (
    <View style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      <Svg width={width} height={height}>
        <Rect
          x={boxLeft}
          y={top}
          width={boxWidth}
          height={bottom - top}
          rx={18}
          stroke={colors.accent}
          strokeWidth={1.5}
          strokeDasharray="8 8"
          fill="none"
          opacity={0.8}
        />
        {mode === 'BENCH' ? (
          <>
            <Line x1={boxLeft + 10} y1={height * 0.62} x2={boxLeft + boxWidth - 10} y2={height * 0.62} stroke={colors.textMuted} strokeWidth={2} />
            <SvgText x={boxLeft + 12} y={top + 22} fill={colors.textMuted} fontSize={12}>
              bench surface
            </SvgText>
            <SvgText x={boxLeft + 12} y={top - 8} fill={colors.textMuted} fontSize={12}>
              near shoulder, elbow and wrist inside the frame at top and bottom
            </SvgText>
          </>
        ) : (
          <>
            <Line x1={boxLeft + 10} y1={bottom - 4} x2={boxLeft + boxWidth - 10} y2={bottom - 4} stroke={colors.textMuted} strokeWidth={2} />
            <SvgText x={boxLeft + 12} y={top + 22} fill={colors.textMuted} fontSize={12}>
              full side view: shoulder to feet inside the frame
            </SvgText>
          </>
        )}
      </Svg>
    </View>
  );
}

export function VolumeMeter({ level }: { level: number }) {
  const bars = 12;
  const filled = Math.round(Math.min(1, Math.max(0, level)) * bars);
  return (
    <View style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}>
      {Array.from({ length: bars }).map((_, i) => (
        <View
          key={i}
          style={{
            width: 5,
            height: 10 + i * 1.5,
            borderRadius: 2,
            backgroundColor: i < filled ? colors.accent : colors.border,
          }}
        />
      ))}
      <Text style={{ color: colors.textMuted, fontSize: typography.caption, marginLeft: 6 }}>Voice input</Text>
    </View>
  );
}

export function RepBars({ values, max }: { values: number[]; max?: number }) {
  const peak = max ?? Math.max(1, ...values);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 64 }}>
      {values.map((v, i) => (
        <View key={i} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
          <View
            style={{
              width: '100%',
              height: Math.max(2, (Math.max(0, v) / peak) * 52),
              backgroundColor: i === values.length - 1 ? colors.accent : colors.info,
              borderRadius: 3,
            }}
          />
          <Text style={{ color: colors.textMuted, fontSize: 9 }}>{i + 1}</Text>
        </View>
      ))}
    </View>
  );
}

export function SimpleLine({ points, width = 280, height = 64 }: { points: number[]; width?: number; height?: number }) {
  if (points.length < 2) {
    return <Text style={{ color: colors.textMuted, fontSize: typography.small }}>Needs at least two points for a trend.</Text>;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points
    .map((p, i) => `${(i / (points.length - 1)) * width},${height - ((p - min) / span) * (height - 8) - 4}`)
    .join(' ');
  return (
    <Svg width={width} height={height}>
      <Polyline points={coords} fill="none" stroke={colors.accent} strokeWidth={2.5} />
      {points.map((p, i) => (
        <Circle
          key={i}
          cx={(i / (points.length - 1)) * width}
          cy={height - ((p - min) / span) * (height - 8) - 4}
          r={3}
          fill={colors.accent}
        />
      ))}
    </Svg>
  );
}
