import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { typography, spacing, radius } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import RecipeImage from './RecipeImage';
import { difficultyLabel } from '../api/recipeOptions';
import { recipeTimeLabel } from '../utils/recipe';

const AUTOPLAY_INTERVAL_MS = 6500;
const HERO_HEIGHT = 190;

export default function HomeFeaturedCarousel({
  recipes,
  onOpenRecipe,
  navigation,
  onLayoutPosition,
  registerVisibilityHandler,
}) {
  const { colors } = useTheme();
  const styles = makeStyles(colors);
  const [focused, setFocused] = useState(() => navigation?.isFocused?.() ?? true);
  const scrollRef = useRef(null);
  const activeIndexRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const accessibilityEventVersionRef = useRef({ reduceMotion: 0, screenReader: 0 });
  const [width, setWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [visible, setVisible] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const nativeAppState = AppState || {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  };
  const nativeAccessibilityInfo = AccessibilityInfo || {};
  const [appActive, setAppActive] = useState(!nativeAppState.currentState || nativeAppState.currentState === 'active');
  const [accessibility, setAccessibility] = useState({
    ready: false,
    reduceMotion: true,
    screenReader: true,
  });

  const count = recipes.length;
  const dataKey = recipes.map((recipe) => recipe.id).join('|');
  const hasAutoplay = count >= 2;
  const loopedRecipes = count >= 2 ? [...recipes, recipes[0]] : recipes;
  const accessibilityBlocked = accessibility.reduceMotion || accessibility.screenReader;
  const rotationEligible = hasAutoplay
    && accessibility.ready
    && !accessibilityBlocked
    && focused
    && appActive
    && visible
    && !isDragging
    && width > 0;

  const setIndex = useCallback((nextIndex) => {
    activeIndexRef.current = nextIndex;
    setActiveIndex(nextIndex);
  }, []);

  const scrollToPhysicalIndex = useCallback((physicalIndex, animated = true) => {
    if (!width || !scrollRef.current) return;
    programmaticScrollRef.current = true;
    scrollRef.current.scrollTo({
      x: physicalIndex * width,
      y: 0,
      animated: animated && !accessibility.reduceMotion,
    });
  }, [accessibility.reduceMotion, width]);

  useEffect(() => {
    let mounted = true;
    const initialEventVersions = { ...accessibilityEventVersionRef.current };
    const readAccessibility = async () => {
      try {
        const [reduceMotion, screenReader] = await Promise.all([
          nativeAccessibilityInfo.isReduceMotionEnabled?.() ?? false,
          nativeAccessibilityInfo.isScreenReaderEnabled?.() ?? false,
        ]);
        if (mounted) {
          setAccessibility((previous) => ({
            ready: true,
            reduceMotion: accessibilityEventVersionRef.current.reduceMotion === initialEventVersions.reduceMotion
              ? reduceMotion : previous.reduceMotion,
            screenReader: accessibilityEventVersionRef.current.screenReader === initialEventVersions.screenReader
              ? screenReader : previous.screenReader,
          }));
        }
      } catch (_error) {
        if (mounted) {
          setAccessibility((previous) => ({
            ready: true,
            reduceMotion: accessibilityEventVersionRef.current.reduceMotion === initialEventVersions.reduceMotion
              ? true : previous.reduceMotion,
            screenReader: accessibilityEventVersionRef.current.screenReader === initialEventVersions.screenReader
              ? false : previous.screenReader,
          }));
        }
      }
    };
    readAccessibility();

    const subscriptions = [];
    if (nativeAccessibilityInfo.addEventListener) {
      subscriptions.push(nativeAccessibilityInfo.addEventListener('reduceMotionChanged', (reduceMotion) => {
        accessibilityEventVersionRef.current.reduceMotion += 1;
        setAccessibility((previous) => ({ ...previous, ready: true, reduceMotion }));
      }));
      subscriptions.push(nativeAccessibilityInfo.addEventListener('screenReaderChanged', (screenReader) => {
        accessibilityEventVersionRef.current.screenReader += 1;
        setAccessibility((previous) => ({ ...previous, ready: true, screenReader }));
      }));
    }
    return () => {
      mounted = false;
      subscriptions.forEach((subscription) => subscription?.remove?.());
    };
  }, []);

  useEffect(() => {
    const subscription = nativeAppState.addEventListener('change', (nextState) => {
      setAppActive(nextState === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return undefined;
    const unsubscribeFocus = navigation.addListener('focus', () => setFocused(true));
    const unsubscribeBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      unsubscribeFocus?.();
      unsubscribeBlur?.();
    };
  }, [navigation]);

  useEffect(() => {
    setIndex(0);
    scrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
  }, [dataKey, setIndex]);

  useEffect(() => {
    if (typeof registerVisibilityHandler !== 'function') return undefined;
    registerVisibilityHandler(setVisible);
    return () => registerVisibilityHandler(null);
  }, [registerVisibilityHandler]);

  useEffect(() => {
    if (typeof onLayoutPosition !== 'function') return undefined;
    return () => onLayoutPosition(null);
  }, [onLayoutPosition]);

  useEffect(() => {
    if (!rotationEligible) return undefined;
    const timer = setTimeout(() => {
      const nextIndex = (activeIndexRef.current + 1) % count;
      setIndex(nextIndex);
      scrollToPhysicalIndex(nextIndex === 0 ? count : nextIndex, true);
    }, AUTOPLAY_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [activeIndex, count, rotationEligible, scrollToPhysicalIndex, setIndex]);

  const handleLayout = (event) => {
    const { width: measuredWidth, y, height } = event.nativeEvent.layout;
    setWidth(measuredWidth);
    if (typeof onLayoutPosition === 'function') onLayoutPosition({ y, height });
  };

  const handleManualDrag = () => {
    // scrollTo() does not emit onScrollBeginDrag; this callback therefore marks
    // a genuine finger drag, while autoplay and indicator scrolls stay programmatic.
    if (programmaticScrollRef.current) programmaticScrollRef.current = false;
    setIsDragging(true);
  };

  const handleScrollEndDrag = () => setIsDragging(false);

  const handleMomentumEnd = (event) => {
    const physicalIndex = Math.max(0, Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width)));
    programmaticScrollRef.current = false;
    setIsDragging(false);
    if (count >= 2 && physicalIndex === count) {
      scrollToPhysicalIndex(0, false);
      setIndex(0);
      return;
    }
    setIndex(Math.min(physicalIndex, Math.max(0, count - 1)));
  };

  const selectIndex = (index) => {
    setIndex(index);
    scrollToPhysicalIndex(index, true);
  };

  return (
    <View
      testID="home-featured-carousel"
      style={styles.carousel}
      onLayout={handleLayout}
    >
      <ScrollView
        testID="home-featured-pages"
        ref={scrollRef}
        horizontal
        pagingEnabled
        snapToInterval={width || undefined}
        decelerationRate="fast"
        disableIntervalMomentum
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={handleManualDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleMomentumEnd}
        scrollEventThrottle={16}
        contentContainerStyle={styles.pages}
      >
        {loopedRecipes.map((recipe, pageIndex) => {
          const isSentinel = count > 1 && pageIndex === count;
          const isTodayPick = true;
          const hasTotalTime = Number(recipe?.prepTimeMinutes) > 0 || Number(recipe?.cookTimeMinutes) > 0;
          const time = hasTotalTime ? recipeTimeLabel(recipe) : 'Time unavailable';
          const difficulty = difficultyLabel(recipe.difficulty) || 'Difficulty unavailable';
          const meta = `${time} · ${difficulty}`;
          return (
            <View
              key={`${recipe.id}${isSentinel ? '-loop' : ''}`}
              style={[styles.page, { width: width || '100%' }]}
              accessible={false}
              importantForAccessibility={isSentinel ? 'no-hide-descendants' : 'auto'}
              accessibilityElementsHidden={isSentinel}
            >
              <Pressable
                testID="home-featured-hero"
                style={styles.hero}
                onPress={() => !isSentinel && onOpenRecipe(recipe)}
                accessible
                accessibilityRole="button"
                accessibilityLabel={isTodayPick
                  ? `Today's Pick. ${recipe.title}. ${meta}. Open Recipe Details.`
                  : `${recipe.title}. ${meta}. Open Recipe Details.`}
                accessibilityHint="Opens this recipe's details"
                accessibilityState={{ disabled: isSentinel }}
                disabled={isSentinel}
              >
                <RecipeImage
                  testID="home-featured-image"
                  source={recipe.imageUrl}
                  style={styles.heroImage}
                  resizeMode="cover"
                  pointerEvents="none"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
                <LinearGradient
                  colors={['rgba(18,22,14,0)', 'rgba(18,22,14,0.92)']}
                  style={styles.heroScrim}
                  pointerEvents="none"
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                />
                {isTodayPick && (
                  <Text
                    testID="home-featured-eyebrow"
                    style={styles.heroEyebrow}
                    pointerEvents="none"
                    accessible={false}
                    importantForAccessibility="no"
                  >TODAY'S PICK</Text>
                )}
                <View style={styles.heroTextWrap} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
                  <Text testID="home-featured-title" style={styles.heroTitle} numberOfLines={2} pointerEvents="none">{recipe.title}</Text>
                  <Text testID="home-featured-meta" style={styles.heroMeta} pointerEvents="none">{meta}</Text>
                </View>
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      {count > 1 && (
        <View style={styles.controls}>
          <View style={styles.indicators} accessibilityRole="tablist" accessibilityLabel="Featured recipes">
            {recipes.map((recipe, index) => (
              <Pressable
                key={recipe.id}
                style={styles.indicatorTarget}
                onPress={() => selectIndex(index)}
                accessibilityRole="tab"
                accessibilityLabel={`Show recipe ${index + 1} of ${count}: ${recipe.title}`}
                accessibilityState={{ selected: index === activeIndex }}
              >
                <View style={[styles.indicator, index === activeIndex && styles.indicatorActive]} />
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

function makeStyles(colors) {
  return StyleSheet.create({
    carousel: { position: 'relative', marginBottom: spacing.xxl },
    pages: { alignItems: 'stretch' },
    page: { height: HERO_HEIGHT },
    hero: {
      position: 'relative',
      flex: 1,
      borderRadius: 20,
      overflow: 'hidden',
      backgroundColor: colors.creamDeep,
    },
    // Every source fills the same hero frame with one consistent crop mode.
    heroImage: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
    heroScrim: { ...StyleSheet.absoluteFillObject },
    heroEyebrow: {
      position: 'absolute',
      left: spacing.lg,
      top: 14,
      fontFamily: typography.body.bold,
      fontSize: 10.5,
      letterSpacing: 1.2,
      color: colors.stone,
      zIndex: 1,
    },
    heroTextWrap: { position: 'absolute', zIndex: 1, left: spacing.lg, right: 70, bottom: 14 },
    heroTitle: {
      fontFamily: typography.display.fontFamily,
      fontSize: 21,
      lineHeight: 24,
      color: '#FAF9F6',
    },
    heroMeta: {
      fontFamily: typography.body.fontFamily,
      fontSize: typography.sizes.sm,
      color: 'rgba(250,249,246,0.8)',
      marginTop: 6,
    },
    controls: {
      position: 'absolute',
      top: 0,
      right: spacing.xs,
      zIndex: 3,
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'flex-end',
      paddingHorizontal: spacing.xs,
    },
    indicators: { flexDirection: 'row', alignItems: 'center' },
    indicatorTarget: {
      minWidth: 28,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    indicator: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.inkFaint, opacity: 0.55 },
    indicatorActive: { width: 16, backgroundColor: colors.sageDeep, opacity: 1 },
  });
}
