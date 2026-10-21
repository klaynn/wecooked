import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// Tiny, non-blocking confirmation ("Saved to favorites"). One message at a time;
// a newer one replaces the older. It never intercepts touches. Screens call
// `useToast().show(...)`; outside a provider (tests, isolated screens) it is a no-op.

const ToastContext = createContext({ show: () => {} });
const VISIBLE_MS = 2200;
// Errors and notes carry more words, so they stay longer than a quick confirmation.
const TONES = {
  success: { icon: 'checkmark-circle', ms: VISIBLE_MS },
  info: { icon: 'information-circle', ms: 3800 },
  error: { icon: 'alert-circle', ms: 4800 },
};

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timerRef = useRef(null);
  const counterRef = useRef(0);

  const show = useCallback((message, { icon, tone = 'success' } = {}) => {
    if (typeof message !== 'string' || !message) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    counterRef.current += 1;
    const style = TONES[tone] || TONES.success;
    setToast({ id: counterRef.current, message, icon: icon || style.icon });
    timerRef.current = setTimeout(() => setToast(null), style.ms);
  }, []);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastView toast={toast} />
    </ToastContext.Provider>
  );
}

function ToastView({ toast }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <View
      pointerEvents="none"
      style={[styles.wrap, { bottom: insets.bottom + 92 }]}
      accessibilityLiveRegion="polite"
    >
      <View style={[styles.pill, { backgroundColor: colors.ink }]} accessibilityRole="alert">
        <Ionicons name={toast.icon} size={16} color={colors.cream} />
        <Text style={[styles.text, { color: colors.cream }]}>{toast.message}</Text>
      </View>
    </View>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: spacing.lg },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: radius.pill,
    maxWidth: '100%',
  },
  text: { flexShrink: 1, fontFamily: typography.body.medium, fontSize: typography.sizes.sm },
});
