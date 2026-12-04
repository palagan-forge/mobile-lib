import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

/** Larger than any sheet; the panel is parked here until it is measured. */
const OFF_SCREEN = 1200;
const CLOSE_MS = 180;
const SPRING = { damping: 24, stiffness: 260, mass: 0.7 };

export type ReaderSheetAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** One quiet line under the label, e.g. the current translation mode. */
  hint?: string;
  /** Count or short status shown at the right of the row. */
  badge?: string;
  disabled?: boolean;
  onPress: () => void;
};

type ReaderActionSheetProps = {
  open: boolean;
  onClose: () => void;
  actions: ReaderSheetAction[];
  /** Keeps the last row above the Android navigation bar. */
  bottomInset: number;
  /** Book title, revealed when the sheet is pulled up. */
  title?: string | null;
  /** Position and notes count, under the title. */
  meta?: string | null;
};

/**
 * The reader's actions as a bottom sheet.
 *
 * Everything is one `translateY` on the UI thread — no layout property is
 * animated, and no per-frame work crosses to JS, which is what made the first
 * version stutter. The panel is laid out once at its full height and parked:
 *
 *   translate 0      → pulled up: the title/meta footer is visible
 *   translate extra  → resting: the footer sits just below the screen
 *   translate height → closed: the whole panel is below the screen
 *
 * The footer therefore lives *under* the rows: dragging up reveals it by
 * lifting the sheet, while the rows themselves stay where the finger is.
 */
export function ReaderActionSheet({
  open,
  onClose,
  actions,
  bottomInset,
  title,
  meta,
}: ReaderActionSheetProps) {
  const [panelHeight, setPanelHeight] = React.useState(0);
  const [extraHeight, setExtraHeight] = React.useState(0);

  const translateY = useSharedValue(OFF_SCREEN);
  const startY = useSharedValue(0);

  // Park the closed sheet just below the screen as soon as it is measured;
  // opening then travels only its own height instead of the whole screen.
  React.useEffect(() => {
    if (open) {
      if (panelHeight > 0) {
        translateY.value = withSpring(extraHeight, SPRING);
      }
      return;
    }

    if (panelHeight > 0) {
      translateY.value = withTiming(panelHeight, { duration: CLOSE_MS });
    }
  }, [open, panelHeight, extraHeight, translateY]);

  const dismiss = React.useCallback(() => {
    translateY.value = withTiming(panelHeight, { duration: CLOSE_MS }, (finished) => {
      if (finished) {
        runOnJS(onClose)();
      }
    });
  }, [onClose, panelHeight, translateY]);

  const gesture = React.useMemo(
    () =>
      Gesture.Pan()
        // Taps still reach the rows; only a real vertical drag takes over.
        .activeOffsetY([-8, 8])
        .onStart(() => {
          startY.value = translateY.value;
        })
        .onUpdate((event) => {
          translateY.value = Math.min(Math.max(startY.value + event.translationY, 0), panelHeight);
        })
        .onEnd((event) => {
          const resting = extraHeight;
          const closed = panelHeight;

          if (translateY.value > resting + (closed - resting) * 0.25 || event.velocityY > 800) {
            translateY.value = withTiming(closed, { duration: CLOSE_MS }, (finished) => {
              if (finished) {
                runOnJS(onClose)();
              }
            });
            return;
          }

          const pulledUp = translateY.value < resting * 0.5 || event.velocityY < -800;

          translateY.value = withSpring(pulledUp ? 0 : resting, SPRING);
        }),
    [extraHeight, onClose, panelHeight, startY, translateY]
  );

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => {
    const resting = extraHeight;
    const span = Math.max(1, panelHeight - resting);
    const progress = (translateY.value - resting) / span;

    return { opacity: Math.max(0, Math.min(1, 1 - progress)) };
  });

  return (
    <View pointerEvents={open ? 'auto' : 'none'} style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          className="bg-black/45"
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel="Tutup menu baca"
        />
      </Animated.View>

      <Animated.View
        style={[styles.panel, panelStyle]}
        onLayout={(event) => setPanelHeight(event.nativeEvent.layout.height)}>
        <GestureDetector gesture={gesture}>
          {/* Uniwind's className only reaches plain RN components; an
              Animated.View silently drops the background, radius and border. */}
          <View className="bg-card border-border overflow-hidden rounded-t-[28px] border-t dark:border-white/20">
            <View className="items-center pt-3 pb-1.5">
              <View className="bg-muted-foreground/30 h-1 w-9 rounded-full" />
            </View>

            <View className="px-2" style={{ paddingBottom: bottomInset + 8 }}>
              {actions.map((action, index) => (
                <React.Fragment key={action.key}>
                  {index > 0 ? <View className="bg-border/60 ml-[60px] h-px" /> : null}

                  <Pressable
                    onPress={action.onPress}
                    disabled={action.disabled}
                    className={cn(
                      'active:bg-accent/60 flex-row items-center gap-3 rounded-2xl px-3 py-2.5',
                      action.disabled && 'opacity-40'
                    )}
                    accessibilityRole="button"
                    accessibilityLabel={action.label}
                    accessibilityState={{ disabled: action.disabled }}>
                    <View className="bg-muted h-9 w-9 items-center justify-center rounded-xl">
                      <Icon as={action.icon} className="text-foreground size-[18px]" />
                    </View>

                    <View className="flex-1 gap-0.5">
                      <Text className="text-sm font-medium">{action.label}</Text>
                      {action.hint ? (
                        <Text className="text-muted-foreground text-xs" numberOfLines={1}>
                          {action.hint}
                        </Text>
                      ) : null}
                    </View>

                    {action.badge ? (
                      <View className="bg-primary h-5 min-w-5 items-center justify-center rounded-full px-1.5">
                        <Text className="text-primary-foreground text-[11px] font-semibold">
                          {action.badge}
                        </Text>
                      </View>
                    ) : null}

                    <Icon as={ChevronRight} className="text-muted-foreground/60 size-4" />
                  </Pressable>
                </React.Fragment>
              ))}
            </View>

            {/* The part that a pull-up reveals. It sits under the rows, so the
                rows stay put and the sheet simply rises to show it. */}
            <View onLayout={(event) => setExtraHeight(event.nativeEvent.layout.height)}>
              <View className="bg-border/60 mx-5 h-px" />

              <View className="gap-0.5 px-5 pt-3" style={{ paddingBottom: bottomInset + 10 }}>
                {title ? (
                  <Text className="text-sm font-semibold" numberOfLines={1}>
                    {title}
                  </Text>
                ) : null}
                {meta ? (
                  <Text className="text-muted-foreground text-[11px]" numberOfLines={1}>
                    {meta}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
