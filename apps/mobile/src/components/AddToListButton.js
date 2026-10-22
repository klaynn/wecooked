import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

// "Add to shopping list" button with success feedback. While `success` is true
// (the caller holds it for ~1s after a confirmed add) it pops with a spring,
// turns pale sage and reads "Added to list" with a check, then settles back so
// the cook can add more. `busy` dims it during the request. Purely visual: the
// caller still owns the add, the cooldown and the error text.
export default function AddToListButton({
  label,
  onPress,
  busy = false,
  success = false,
  accessibilityLabel,
  large = false,
  style,
}) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!success) return;
    scale.setValue(0.88);
    Animated.spring(scale, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }).start();
  }, [success, scale]);

  const disabled = busy || success;
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        style={[styles.button, large && styles.large, success && styles.buttonDone, busy && !success && styles.busy]}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
      >
        <Ionicons
          name={success ? 'checkmark-circle' : 'cart-outline'}
          size={success ? 16 : 14}
          color={success ? colors.sageDeep : colors.onAccent}
        />
        <Text
          style={[styles.text, success && styles.textDone]}
          accessibilityLiveRegion="polite"
        >
          {success ? 'Added to list' : label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: 40,
      marginTop: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: colors.sageDeep,
    },
    large: { minHeight: 52 },
    buttonDone: { backgroundColor: colors.sagePale },
    busy: { opacity: 0.6 },
    text: { fontFamily: typography.body.semibold, fontSize: typography.sizes.sm, color: colors.onAccent },
    textDone: { color: colors.sageDeep },
  });
}
