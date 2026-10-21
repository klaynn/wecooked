import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/theme';

import GuestHomeScreen from '../screens/guest/GuestHomeScreen';
import GuestRecipesScreen from '../screens/guest/GuestRecipesScreen';
import GuestSwapsScreen from '../screens/guest/GuestSwapsScreen';

const Tab = createBottomTabNavigator();

const ICONS = { GuestHome: 'home-outline', GuestRecipes: 'restaurant-outline', GuestSwaps: 'swap-horizontal' };

// The whole guest tab set: Home | Recipes | Swaps. There is deliberately no
// Community, Saved, Meal Plan, Assistant or Profile tab to hide behind a lock.
export default function GuestTabs() {
  const { colors } = useTheme();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.sageDeep,
        tabBarInactiveTintColor: colors.inkFaint,
        tabBarStyle: { backgroundColor: colors.cream, borderTopColor: colors.hairline },
        tabBarLabelStyle: { fontFamily: typography.body.semibold, fontSize: 11 },
        tabBarIcon: ({ color, size }) => <Ionicons name={ICONS[route.name]} size={size} color={color} />,
      })}
    >
      <Tab.Screen name="GuestHome" component={GuestHomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="GuestRecipes" component={GuestRecipesScreen} options={{ title: 'Recipes' }} />
      <Tab.Screen name="GuestSwaps" component={GuestSwapsScreen} options={{ title: 'Swaps' }} />
    </Tab.Navigator>
  );
}
