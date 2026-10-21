import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { typography, spacing, radius } from '../../theme/theme';
import { getOverview } from '../../api/publicCatalogService';
import { GuestBanner, GuestGateSheet, GuestRecipeCard, StateView, useGuestLoad } from './guestUi';

// Guest Home: a read-only overview of what WeCooked offers, drawn from the
// public catalog. Real counts and real recipes only; no personalised rails.
export default function GuestHomeScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [gate, setGate] = useState(null);
  const { loading, error, data, retry } = useGuestLoad(getOverview, []);

  const open = (recipe) => navigation.navigate('GuestRecipeDetail', { recipeId: recipe.id });

  return (
    <View style={[styles.root, { backgroundColor: colors.cream }]}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + spacing.lg, paddingBottom: spacing.xxxl, paddingHorizontal: spacing.xl }}
        showsVerticalScrollIndicator={false}
      >
        <GuestBanner onJoin={() => setGate('generic')} />
        <Text style={[styles.eyebrow, { color: colors.stone }]}>WELCOME TO WECOOKED</Text>
        <Text style={[styles.title, { color: colors.ink }]}>Filipino recipes,</Text>
        <Text style={[styles.titleAccent, { color: colors.sageDeep }]}>made simple.</Text>

        {data ? (
          <View style={styles.stats}>
            <Stat value={data.counts.recipes} label="Recipes" colors={colors} />
            <Stat value={data.counts.substitutions} label="Ingredient swaps" colors={colors} />
          </View>
        ) : null}

        <StateView loading={loading} error={error} onRetry={retry} />

        {data && data.featured.length ? (
          <Section title="Top rated" colors={colors}>
            {data.featured.map((recipe) => (
              <GuestRecipeCard key={recipe.id} recipe={recipe} onPress={() => open(recipe)} />
            ))}
          </Section>
        ) : null}

        {data && data.newest.length ? (
          <Section title="Newly added" colors={colors}>
            {data.newest.map((recipe) => (
              <GuestRecipeCard key={recipe.id} recipe={recipe} onPress={() => open(recipe)} />
            ))}
          </Section>
        ) : null}

        <Pressable
          onPress={() => setGate('generic')}
          accessibilityRole="button"
          accessibilityLabel="Create your free account"
          style={[styles.cta, { backgroundColor: colors.sageDeep }]}
        >
          <Ionicons name="sparkles-outline" size={16} color={colors.onAccent} />
          <Text style={[styles.ctaText, { color: colors.onAccent }]}>Create your free account</Text>
        </Pressable>
        <Text style={[styles.ctaHint, { color: colors.inkFaint }]}>
          Save favorites, plan your week and build grocery lists.
        </Text>
      </ScrollView>
      <GuestGateSheet action={gate} onClose={() => setGate(null)} />
    </View>
  );
}

function Stat({ value, label, colors }) {
  return (
    <View style={[styles.stat, { backgroundColor: colors.paper, borderColor: colors.hairline }]}>
      <Text style={[styles.statValue, { color: colors.ink }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.inkSoft }]}>{label}</Text>
    </View>
  );
}

function Section({ title, colors, children }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.ink }]} accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  eyebrow: { fontFamily: typography.body.bold, fontSize: 10.5, letterSpacing: 1.6, marginTop: spacing.xl },
  title: { fontFamily: typography.display.fontFamilyBold, fontSize: 30, lineHeight: 36, marginTop: spacing.sm },
  titleAccent: { fontFamily: typography.display.fontFamilyItalic, fontSize: 30, lineHeight: 36 },
  stats: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  stat: { flex: 1, borderWidth: 1, borderRadius: radius.lg, padding: spacing.lg },
  statValue: { fontFamily: typography.display.fontFamilyBold, fontSize: typography.sizes.xxl },
  statLabel: { fontFamily: typography.body.medium, fontSize: typography.sizes.sm },
  section: { marginTop: spacing.xxl },
  sectionTitle: { fontFamily: typography.display.fontFamily, fontSize: typography.sizes.xl, marginBottom: spacing.md },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 52,
    borderRadius: radius.pill,
    marginTop: spacing.xxl,
  },
  ctaText: { fontFamily: typography.body.semibold, fontSize: typography.sizes.md },
  ctaHint: { fontFamily: typography.body.fontFamily, fontSize: typography.sizes.sm, textAlign: 'center', marginTop: spacing.sm },
});
