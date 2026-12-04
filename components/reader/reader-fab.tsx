import { clampFabPoint, restingFabPoint, snapFabPoint, type FabPoint } from '@/lib/reader/fab';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Animated, PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

/** Diameter of the button; the drag bounds and hit area are built from it. */
const SIZE = 56;
/** Gap kept between the button and the edge of the reading area. */
const EDGE = 14;
/** Finger travel below this is a tap, not a drag. */
const SLOP = 5;

type ReaderFabProps = {
  icon: LucideIcon;
  /** Spoken name; also the accessibility label. */
  label: string;
  /** Face colour of the button (the reader's accent). */
  accent: string;
  /** Icon and dot-ring colour, chosen for contrast against `accent`. */
  iconColor: string;
  /** Small dot on the rim — a translation running, or saved notes waiting. */
  dot?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * The reader's one button, floating over the page. It is magnetic: a drag is
 * free while the finger is down, but it only ever comes to rest against the
 * left or right edge of the reading area, at whatever height it was dropped.
 * Tapping it (a press that never travels) opens the action sheet.
 */
export function ReaderFab({
  icon: IconComponent,
  label,
  accent,
  iconColor,
  dot = false,
  disabled = false,
  onPress,
}: ReaderFabProps) {
  const areaRef = React.useRef({ width: 0, height: 0 });
  const pointRef = React.useRef<FabPoint>({ x: 0, y: 0 });
  const startRef = React.useRef<FabPoint>({ x: 0, y: 0 });
  const draggedRef = React.useRef(false);
  const position = React.useRef(new Animated.ValueXY()).current;
  const scale = React.useRef(new Animated.Value(1)).current;

  const onPressRef = React.useRef(onPress);
  onPressRef.current = onPress;
  const disabledRef = React.useRef(disabled);
  disabledRef.current = disabled;

  const place = React.useCallback(
    (x: number, y: number) => {
      const next = clampFabPoint({ x, y }, areaRef.current, SIZE, EDGE);

      pointRef.current = next;
      position.setValue(next);
    },
    [position]
  );

  /** Springs the button onto the nearer side — the magnetic part. */
  const settle = React.useCallback(
    (y: number) => {
      const next = snapFabPoint({ x: pointRef.current.x, y }, areaRef.current, SIZE, EDGE);

      pointRef.current = next;
      Animated.spring(position, {
        toValue: next,
        useNativeDriver: false,
        friction: 9,
        tension: 90,
      }).start();
    },
    [position]
  );

  /**
   * Press feedback. Deliberately JS-driven: `scale` shares one `transform`
   * array with the dragged position, and a transform is JS- or native-driven
   * as a whole. Starting `scale` on the native driver moves the position node
   * with it, and the next JS spring in `settle` then throws.
   */
  const springScale = React.useCallback(
    (toValue: number) => {
      Animated.spring(scale, { toValue, useNativeDriver: false, speed: 40 }).start();
    },
    [scale]
  );

  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > SLOP || Math.abs(gesture.dy) > SLOP,
        onPanResponderGrant: () => {
          draggedRef.current = false;
          startRef.current = pointRef.current;
          springScale(1.08);
        },
        onPanResponderMove: (_, gesture) => {
          if (Math.abs(gesture.dx) + Math.abs(gesture.dy) > SLOP) {
            draggedRef.current = true;
          }

          place(startRef.current.x + gesture.dx, startRef.current.y + gesture.dy);
        },
        onPanResponderRelease: () => {
          springScale(1);
          settle(pointRef.current.y);

          if (!draggedRef.current && !disabledRef.current) {
            onPressRef.current();
          }
        },
        onPanResponderTerminate: () => {
          springScale(1);
          settle(pointRef.current.y);
        },
      }),
    [place, settle, springScale]
  );

  function handleLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    const first = areaRef.current.width === 0 || areaRef.current.height === 0;

    areaRef.current = { width, height };

    // The first layout parks the button bottom-right; later ones (rotation,
    // safe-area changes) re-clamp it and keep it on the side it was on.
    const next = first
      ? restingFabPoint(areaRef.current, SIZE, EDGE)
      : snapFabPoint(pointRef.current, areaRef.current, SIZE, EDGE);

    pointRef.current = next;
    position.setValue(next);
  }

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} onLayout={handleLayout}>
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.button,
          {
            backgroundColor: accent,
            opacity: disabled ? 0.45 : 1,
            transform: [...position.getTranslateTransform(), { scale }],
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}>
        <IconComponent size={24} color={iconColor} />
        {dot ? (
          <View style={[styles.dot, { borderColor: accent, backgroundColor: iconColor }]} />
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    // Android only draws the shadow from `elevation`; the rest is iOS.
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
  },
  dot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
  },
});
