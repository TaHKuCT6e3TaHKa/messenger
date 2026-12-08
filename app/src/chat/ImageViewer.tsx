// Полноэкранный просмотр фото.
//
// Свой просмотрщик вместо react-native-image-viewing@0.2.2: та версия падала на
// RN 0.88 (Image.getSizeWithHeaders без headers) и не умела показывать ошибку.
//
// Почему не Modal: на Android с новой архитектурой жесты внутри Modal не доходили
// до PanResponder (работали только обычные нажатия). Поэтому оверлей рисуется
// прямо в дереве экрана, поверх всего, и жест забирается на первом же касании.
//
// Жесты:
// - свайп вверх/вниз — закрыть (как в Telegram), фон темнеет и фото уменьшается;
// - свайп влево/вправо — следующее/предыдущее фото.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Image,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

type Props = {
  images: string[];
  index: number;
  visible: boolean;
  onClose: () => void;
};

const SWIPE_CLOSE_DISTANCE = 120;
const SWIPE_CLOSE_VELOCITY = 1.1;
const SWIPE_PAGE_RATIO = 0.2;

function ImagePage({ uri, width, height }: { uri: string; width: number; height: number }) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="image-outline" size={48} color="rgba(255,255,255,0.5)" />
        <Text style={{ color: 'rgba(255,255,255,0.75)', marginTop: 10 }}>Не удалось открыть фото</Text>
        <Text style={{ color: 'rgba(255,255,255,0.45)', marginTop: 4, fontSize: 12 }}>
          Попробуйте открыть позже
        </Text>
      </View>
    );
  }

  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      {loading && <ActivityIndicator color="#fff" style={{ position: 'absolute' }} />}
      <Image
        source={{ uri }}
        style={{ width, height }}
        resizeMode="contain"
        onLoadEnd={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setFailed(true);
        }}
      />
    </View>
  );
}

export function ImageViewer({ images, index, visible, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState(index);

  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const closingRef = useRef(false);
  const axisRef = useRef<'x' | 'y' | null>(null);

  const safeImages = useMemo(
    () => images.filter((uri) => typeof uri === 'string' && uri.length > 0),
    [images],
  );

  // Актуальные значения для PanResponder: он создаётся один раз.
  const stateRef = useRef({ width, height, current, count: safeImages.length, onClose });
  stateRef.current = { width, height, current, count: safeImages.length, onClose };

  useEffect(() => {
    if (!visible) return;
    setCurrent(Math.min(Math.max(index, 0), Math.max(safeImages.length - 1, 0)));
    translateX.setValue(0);
    translateY.setValue(0);
    closingRef.current = false;
  }, [index, safeImages.length, translateX, translateY, visible]);

  // Системная кнопка «назад» закрывает просмотрщик, а не экран чата.
  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      stateRef.current.onClose();
      return true;
    });
    return () => subscription.remove();
  }, [visible]);

  const close = (deltaY: number) => {
    if (closingRef.current) return;
    closingRef.current = true;
    const screenHeight = stateRef.current.height;
    Animated.timing(translateY, {
      toValue: deltaY >= 0 ? screenHeight : -screenHeight,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      translateX.setValue(0);
      translateY.setValue(0);
      stateRef.current.onClose();
    });
  };

  const goTo = (next: number, direction: 1 | -1) => {
    const screenWidth = stateRef.current.width;
    Animated.timing(translateX, {
      toValue: -direction * screenWidth,
      duration: 140,
      useNativeDriver: true,
    }).start(() => {
      setCurrent(next);
      translateX.setValue(direction * screenWidth);
      Animated.timing(translateX, { toValue: 0, duration: 140, useNativeDriver: true }).start();
    });
  };

  const settle = () => {
    Animated.parallel([
      Animated.spring(translateX, { toValue: 0, bounciness: 4, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, bounciness: 4, useNativeDriver: true }),
    ]).start();
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Забираем палец сразу при касании: иначе дочерний Image/нативная вьюха
        // остаются ответственным, и move-события до нас не доходят.
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          axisRef.current = null;
        },
        onPanResponderMove: (_, gesture) => {
          if (!axisRef.current) {
            if (Math.abs(gesture.dx) < 4 && Math.abs(gesture.dy) < 4) return;
            axisRef.current = Math.abs(gesture.dx) > Math.abs(gesture.dy) ? 'x' : 'y';
          }
          if (axisRef.current === 'x') translateX.setValue(gesture.dx);
          else translateY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          const { width: screenWidth, current: indexNow, count } = stateRef.current;

          if (axisRef.current === 'y') {
            if (
              Math.abs(gesture.dy) > SWIPE_CLOSE_DISTANCE ||
              Math.abs(gesture.vy) > SWIPE_CLOSE_VELOCITY
            ) {
              close(gesture.dy);
              return;
            }
          } else if (axisRef.current === 'x') {
            if (gesture.dx < -screenWidth * SWIPE_PAGE_RATIO && indexNow < count - 1) {
              goTo(indexNow + 1, 1);
              return;
            }
            if (gesture.dx > screenWidth * SWIPE_PAGE_RATIO && indexNow > 0) {
              goTo(indexNow - 1, -1);
              return;
            }
          }
          settle();
        },
        onPanResponderTerminate: settle,
      }),
    // Всё состояние читается через ref — обработчик создаётся один раз.
    [translateX, translateY],
  );

  if (!visible || safeImages.length === 0) return null;

  const backdropOpacity = translateY.interpolate({
    inputRange: [-height / 2, 0, height / 2],
    outputRange: [0.35, 1, 0.35],
    extrapolate: 'clamp',
  });

  const pageScale = translateY.interpolate({
    inputRange: [-height / 2, 0, height / 2],
    outputRange: [0.9, 1, 0.9],
    extrapolate: 'clamp',
  });

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 20, elevation: 20, backgroundColor: '#000' }]}>
      <StatusBar style="light" />

      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: backdropOpacity }]}
      />

      <Animated.View
        collapsable={false}
        style={{ flex: 1, transform: [{ translateX }, { translateY }, { scale: pageScale }] }}
        {...panResponder.panHandlers}
      >
        <ImagePage key={safeImages[current]} uri={safeImages[current]} width={width} height={height} />
      </Animated.View>

      <TouchableOpacity
        style={[styles.close, { top: insets.top + 8 }]}
        onPress={() => close(height)}
        hitSlop={12}
      >
        <Ionicons name="close" size={26} color="#fff" />
      </TouchableOpacity>

      {safeImages.length > 1 && (
        <View style={[styles.counter, { bottom: Math.max(insets.bottom, 24) }]} pointerEvents="none">
          <Text style={{ color: '#fff', fontSize: 13 }}>
            {current + 1} / {safeImages.length}
          </Text>
        </View>
      )}

      <View style={[styles.hint, { top: insets.top + 16 }]} pointerEvents="none">
        <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12 }}>
          {safeImages.length > 1 ? 'Свайп вниз — закрыть · влево/вправо — листать' : 'Свайп вниз — закрыть'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  close: {
    position: 'absolute',
    right: 12,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  counter: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  hint: {
    position: 'absolute',
    alignSelf: 'center',
  },
});
