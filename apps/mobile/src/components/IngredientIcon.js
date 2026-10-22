import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeContext';
import { ingredientIconName } from '../utils/ingredientIcon';

// Single-colour outline glyph for an ingredient, tinted from the theme so it
// matches the rest of the app's icons. Decorative: hidden from screen readers.
export default function IngredientIcon({ name, category, size = 22, color }) {
  const { colors } = useTheme();
  return (
    <MaterialCommunityIcons
      name={ingredientIconName(name, category)}
      size={size}
      color={color || colors.sageDeep}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
