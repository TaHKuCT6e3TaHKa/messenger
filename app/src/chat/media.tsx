// Медиа-вложения в пузыре сообщения.
//
// Было: на каждое голосовое создавался нативный плеер и setInterval на 500 мс,
// на каждое видео — плеер сразу при рендере, а прогресс голосового был нарисован
// статичной полоской.

import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Theme } from '../theme';
import { formatDuration, formatFileSize } from '../format';
import { downloadAndShare } from '../download';

// Пропорции картинок кэшируем по URL: Image.getSize — это отдельный сетевой запрос,
// делать его на каждый ре-рендер строки незачем.
const imageRatios = new Map<string, number>();

const MAX_IMAGE_WIDTH = 230;
const MAX_IMAGE_HEIGHT = 300;
const MIN_IMAGE_SIDE = 72;
const DEFAULT_RATIO = 4 / 3;

// Коробка под фото: сохраняем пропорции и показываем картинку целиком (contain),
// ничего не обрезая. Раньше был фиксированный размер с resizeMode="cover".
function computeBox(natural: { width: number; height: number } | null, ratio: number) {
  let width = MAX_IMAGE_WIDTH;
  let height = width / ratio;
  if (height > MAX_IMAGE_HEIGHT) {
    height = MAX_IMAGE_HEIGHT;
    width = height * ratio;
  }
  if (natural) {
    width = Math.min(width, natural.width);
    height = Math.min(height, natural.height);
  }
  return {
    width: Math.round(Math.max(width, MIN_IMAGE_SIDE)),
    height: Math.round(Math.max(height, MIN_IMAGE_SIDE)),
  };
}

export function ImageBubble({
  uri,
  naturalSize,
  onOpen,
}: {
  uri: string;
  naturalSize?: { width: number; height: number } | null;
  onOpen: () => void;
}) {
  const knownRatio =
    naturalSize && naturalSize.width > 0 && naturalSize.height > 0
      ? naturalSize.width / naturalSize.height
      : null;

  const [ratio, setRatio] = useState<number>(
    () => knownRatio ?? imageRatios.get(uri) ?? DEFAULT_RATIO,
  );

  useEffect(() => {
    if (knownRatio) {
      imageRatios.set(uri, knownRatio);
      setRatio(knownRatio);
      return undefined;
    }
    const cached = imageRatios.get(uri);
    if (cached) {
      setRatio(cached);
      return undefined;
    }
    let cancelled = false;
    Image.getSize(
      uri,
      (width, height) => {
        if (cancelled || !width || !height) return;
        const value = width / height;
        imageRatios.set(uri, value);
        setRatio(value);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [knownRatio, uri]);

  const box = computeBox(naturalSize ?? null, ratio);

  return (
    <TouchableOpacity activeOpacity={0.85} onPress={onOpen}>
      <Image
        source={{ uri }}
        style={{
          width: box.width,
          height: box.height,
          borderRadius: 10,
          backgroundColor: 'rgba(148, 163, 184, 0.35)',
        }}
        resizeMode="contain"
      />
    </TouchableOpacity>
  );
}

export function AudioBubble({ uri, duration, theme }: { uri: string; duration?: number; theme: Theme }) {
  const player = useAudioPlayer();
  const status = useAudioPlayerStatus(player);
  const [prepared, setPrepared] = useState(false);

  const toggle = useCallback(() => {
    try {
      if (!prepared) {
        player.replace({ uri });
        setPrepared(true);
        player.play();
        return;
      }
      if (status.playing) {
        player.pause();
      } else {
        if (status.didJustFinish) player.seekTo(0);
        player.play();
      }
    } catch {
      // Плеер мог не успеть загрузиться — повторное нажатие попробует снова.
    }
  }, [player, prepared, status.didJustFinish, status.playing, uri]);

  const total = status.duration && status.duration > 0 ? status.duration : duration || 0;
  const progress = total > 0 ? Math.min(1, (status.currentTime || 0) / total) : 0;

  return (
    <TouchableOpacity
      onPress={toggle}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, paddingHorizontal: 2 }}
    >
      <Ionicons name={status.playing ? 'pause-circle' : 'play-circle'} size={34} color={theme.icon} />
      <View style={{ width: 110, height: 4, backgroundColor: theme.border, borderRadius: 2, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(progress * 100)}%`, height: '100%', backgroundColor: theme.icon }} />
      </View>
      <Text style={{ fontSize: 12, color: theme.bubbleMetaOther, minWidth: 34 }}>
        {formatDuration(total)}
      </Text>
    </TouchableOpacity>
  );
}

function VideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });
  return (
    <VideoView
      style={{ width: 240, height: 170, borderRadius: 10, marginVertical: 2, backgroundColor: '#000' }}
      player={player}
      nativeControls
      contentFit="contain"
    />
  );
}

export function VideoBubble({ uri, theme }: { uri: string; theme: Theme }) {
  const [started, setStarted] = useState(false);

  // Плеер создаётся только после нажатия: иначе в списке из десятка видео
  // одновременно жили бы десятки нативных плееров.
  if (started) return <VideoPlayer uri={uri} />;

  return (
    <TouchableOpacity
      onPress={() => setStarted(true)}
      activeOpacity={0.85}
      style={{
        width: 240,
        height: 170,
        borderRadius: 10,
        backgroundColor: '#334155',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name="play-circle" size={54} color="rgba(255,255,255,0.9)" />
      <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 6 }}>Видео</Text>
    </TouchableOpacity>
  );
}

export function FileBubble({
  fileUrl,
  fileName,
  fileSize,
  theme,
}: {
  fileUrl: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  theme: Theme;
}) {
  const [busy, setBusy] = useState(false);

  const open = useCallback(async () => {
    if (!fileUrl || busy) return;
    setBusy(true);
    try {
      await downloadAndShare(fileUrl, fileName || 'file');
    } catch {
      // Тихо: пользователь всё равно увидит, что файл не открылся.
    } finally {
      setBusy(false);
    }
  }, [busy, fileName, fileUrl]);

  return (
    <TouchableOpacity
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}
      onPress={open}
      disabled={!fileUrl || busy}
    >
      {busy ? (
        <ActivityIndicator color={theme.icon} />
      ) : (
        <Ionicons name="document-outline" size={30} color={theme.icon} />
      )}
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>
          {fileName || 'Файл'}
        </Text>
        <Text style={{ color: theme.subText, fontSize: 12 }}>
          {formatFileSize(fileSize) || 'Нажмите, чтобы открыть'}
        </Text>
      </View>
    </TouchableOpacity>
  );
}
