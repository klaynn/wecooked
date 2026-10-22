import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { typography, spacing } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// The landing/onboarding brand mark: pan logo on a white tile beside the italic wordmark.
export default function BrandLockup({ style }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.brand, style]}>
      <View style={styles.logo}>
        <Image source={require('../assets/onboarding/logo-pan.png')} style={styles.logoImg} resizeMode="contain" />
      </View>
      <Text style={[styles.wordmark, { color: colors.ink }]} accessibilityRole="header">
        WeCooked
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: spacing.xl },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#fff',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImg: { width: 30, height: 30 },
  wordmark: { fontFamily: typography.display.fontFamilyItalic, fontSize: 19 },
});
