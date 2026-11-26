// Полноэкранный просмотр фото.
// Заменяет react-native-image-viewing@0.2.2 (2021 г.): библиотека зовёт
// Image.getSizeWithHeaders с headers: undefined, а на RN 0.88 / новой архитектуре
// это даёт ошибку при открытии, и без своего обработчика ошибку загрузки не показать.
//
// Закрытие: свайп вверх/вниз (как в Telegram), крестик или кнопка «назад».

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type Props = {
  images: string[];
  index: number;
  visible: boolean;
  onClose: () => void;
};

const SWIPE_CLOSE_DISTANCE = 120;
const SWIPE_CLOSE_VELOCITY = 1.1;

function ImagePage({
  uri,
  width,
  height,
}: {
  uri: string;
  width: number;
  height: number;
}) {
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

  const translateY = useRef(new Animated.Value(0)).current;
  const closingRef = useRef(false);

  // Пустой список не открываем: раньше это давало падение «Cannot read property
  // 'uri' of undefined» внутри библиотеки.
  const safeImages = useMemo(
    () => images.filter((uri) => typeof uri === 'string' && uri.length > 0),
    [images],
  );

  useEffect(() => {
    if (!visible) return;
    const clamped = Math.min(Math.max(index, 0), Math.max(safeImages.length - 1, 0));
    setCurrent(clamped);
    translateY.setValue(0);
    closingRef.current = false;
  }, [index, safeImages.length, translateY, visible]);

  const closeWithAnimation = (deltaY: number) => {
    if (closingRef.current) return;
    closingRef.current = true;
    Animated.timing(translateY, {
      toValue: deltaY >= 0 ? height : -height,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      translateY.setValue(0);
      onClose();
    });
  };

  // Колбэки и высоту читаем через ref: PanResponder создаётся один раз и не должен
  // пересоздаваться на каждый рендер.
  const closeRef = useRef(closeWithAnimation);
  closeRef.current = closeWithAnimation;

  const isVerticalSwipe = (dx: number, dy: number) =>
    Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.2;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Capture-фаза: горизонтальный FlatList внутри иначе забирает жест себе,
        // и вертикальный свайп до родителя не доходит.
        onMoveShouldSetPanResponderCapture: (_, gesture) => isVerticalSwipe(gesture.dx, gesture.dy),
        onMoveShouldSetPanResponder: (_, gesture) => isVerticalSwipe(gesture.dx, gesture.dy),
        onPanResponderMove: (_, gesture) => {
          translateY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          if (
            Math.abs(gesture.dy) > SWIPE_CLOSE_DISTANCE ||
            Math.abs(gesture.vy) > SWIPE_CLOSE_VELOCITY
          ) {
            closeRef.current(gesture.dy);
            return;
          }
          Animated.spring(translateY, { toValue: 0, bounciness: 4, useNativeDriver: true }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateY, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [translateY],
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
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1 }}>
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: backdropOpacity }]}
        />

        <Animated.View
          style={{ flex: 1, transform: [{ translateY }, { scale: pageScale }] }}
          {...panResponder.panHandlers}
        >
          <FlatList
            data={safeImages}
            keyExtractor={(uri, itemIndex) => `${itemIndex}:${uri}`}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={current}
            getItemLayout={(_, itemIndex) => ({ length: width, offset: width * itemIndex, index: itemIndex })}
            onMomentumScrollEnd={(event) => {
              const page = Math.round(event.nativeEvent.contentOffset.x / width);
              setCurrent(Math.min(Math.max(page, 0), safeImages.length - 1));
            }}
            renderItem={({ item }) => <ImagePage uri={item} width={width} height={height} />}
          />
        </Animated.View>

        <TouchableOpacity
          style={[styles.close, { top: insets.top + 8 }]}
          onPress={() => closeWithAnimation(height)}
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
      </View>
    </Modal>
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
});
