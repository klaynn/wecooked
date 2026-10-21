import React, { useEffect, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { typography, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// Scroll-wheel time picker (hour / minute / AM-PM), the same interaction as the
// teammate's cook-reminder sheet. It speaks 24-hour "HH:mm" in and out, which is
// what the reminder API stores, so nobody has to type a time.

const ITEM_H = 40;
const VISIBLE = 5; // odd: rows shown in a wheel
const PAD = ITEM_H * ((VISIBLE - 1) / 2);
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const PERIODS = ['AM', 'PM'];

export function fmtClock(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!match) return '';
  const hour = Number(match[1]);
  const period = hour < 12 ? 'AM' : 'PM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${match[2]} ${period}`;
}

export function splitTime(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  const hour = match ? Number(match[1]) : 9;
  const minute = match ? Number(match[2]) : 0;
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return { hourIndex: HOURS.indexOf(hour12), minuteIndex: minute, periodIndex: hour >= 12 ? 1 : 0 };
}

export function joinTime({ hourIndex, minuteIndex, periodIndex }) {
  const hour12 = HOURS[hourIndex];
  const hour24 = periodIndex === 1 ? (hour12 === 12 ? 12 : hour12 + 12) : (hour12 === 12 ? 0 : hour12);
  return `${String(hour24).padStart(2, '0')}:${String(MINUTES[minuteIndex]).padStart(2, '0')}`;
}

function Wheel({ data, index, onIndexChange, format, width, disabled, styles }) {
  const ref = useRef(null);
  const live = useRef(index);

  // Put the wheel on its starting row (iOS honours contentOffset, Android needs scrollTo).
  useEffect(() => {
    const timer = setTimeout(() => ref.current?.scrollTo?.({ y: index * ITEM_H, animated: false }), 40);
    return () => clearTimeout(timer);
    // only on mount: later changes come from the wheel itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const indexFor = (y) => Math.max(0, Math.min(data.length - 1, Math.round(y / ITEM_H)));
  const commit = (y) => {
    const next = indexFor(y);
    if (next !== live.current) {
      live.current = next;
      onIndexChange(next);
    }
    return next;
  };
  const settle = (y) => {
    const next = commit(y);
    if (Math.abs(y - next * ITEM_H) > 0.5) ref.current?.scrollTo?.({ y: next * ITEM_H, animated: true });
  };

  return (
    <ScrollView
      ref={ref}
      style={{ width, height: ITEM_H * VISIBLE }}
      showsVerticalScrollIndicator={false}
      snapToInterval={ITEM_H}
      decelerationRate="fast"
      scrollEventThrottle={16}
      scrollEnabled={!disabled}
      nestedScrollEnabled
      contentOffset={{ x: 0, y: index * ITEM_H }}
      contentContainerStyle={{ paddingVertical: PAD }}
      onScroll={(event) => commit(event.nativeEvent.contentOffset.y)}
      onScrollEndDrag={(event) => settle(event.nativeEvent.contentOffset.y)}
      onMomentumScrollEnd={(event) => settle(event.nativeEvent.contentOffset.y)}
      accessibilityRole="adjustable"
    >
      {data.map((value, i) => {
        const distance = Math.abs(i - index);
        return (
          <View key={String(value)} style={styles.item}>
            <Text style={[styles.itemText, { opacity: distance === 0 ? 1 : distance === 1 ? 0.45 : 0.2 }]}>
              {format ? format(value) : String(value)}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

export default function TimeWheelPicker({ value, onChange, disabled = false }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const parts = splitTime(value);
  const set = (patch) => onChange(joinTime({ ...parts, ...patch }));

  return (
    <View style={styles.wrap} accessibilityLabel={`Reminder time ${fmtClock(value) || ''}`}>
      <View style={styles.band} pointerEvents="none" />
      <Wheel data={HOURS} index={parts.hourIndex} onIndexChange={(i) => set({ hourIndex: i })} width={54} disabled={disabled} styles={styles} />
      <Text style={styles.colon}>:</Text>
      <Wheel data={MINUTES} index={parts.minuteIndex} onIndexChange={(i) => set({ minuteIndex: i })} format={(v) => String(v).padStart(2, '0')} width={54} disabled={disabled} styles={styles} />
      <Wheel data={PERIODS} index={parts.periodIndex} onIndexChange={(i) => set({ periodIndex: i })} width={58} disabled={disabled} styles={styles} />
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    wrap: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 2, height: ITEM_H * VISIBLE },
    band: { position: 'absolute', left: 20, right: 20, top: PAD, height: ITEM_H, borderRadius: radius.md, backgroundColor: colors.creamDeep },
    colon: { fontFamily: typography.display.fontFamily, fontSize: 22, color: colors.ink, marginBottom: 3 },
    item: { height: ITEM_H, alignItems: 'center', justifyContent: 'center' },
    itemText: { fontFamily: typography.display.fontFamily, fontSize: 22, color: colors.ink },
  });
}
