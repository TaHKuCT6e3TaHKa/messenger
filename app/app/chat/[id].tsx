import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Modal,
  Platform,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import { AudioModule, RecordingPresets, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiGetChatInfo, apiUploadFile, ChatInfo, Message, absoluteUrl } from '../../src/api';
import { getUser } from '../../src/auth';
import { getSocket } from '../../src/socket';
import { useTheme } from '../../src/theme';
import { useChat } from '../../src/chat/useChat';
import { useTyping } from '../../src/chat/useTyping';
import { Composer } from '../../src/chat/Composer';
import { ImageViewer } from '../../src/chat/ImageViewer';
import { MessageRow } from '../../src/chat/MessageRow';
import { compressImage } from '../../src/chat/compressImage';
import { clearDraft, loadDraft, saveDraft } from '../../src/drafts';
import { formatLastSeen, isSameDay } from '../../src/format';
import { useKeyboardPadding } from '../../src/useKeyboardPadding';

// Одно правило для превью и просмотрщика: пока файл не подтверждён сервером,
// показываем локальный (`localUri`), иначе — подписанную ссылку.
function imageUriOf(message: Message): string | null {
  if (message.type !== 'image') return null;
  return absoluteUrl(message.localUri || message.fileUrl);
}

const MAX_ALBUM = 4;

function attachmentLabel(message: Message): string {
  const labels: Record<string, string> = {
    image: 'Фото',
    video: 'Видео',
    audio: 'Голосовое сообщение',
    file: 'Файл',
  };
  return labels[message.type] ?? 'Вложение';
}

export default function ChatScreen() {
  const { id, messageId } = useLocalSearchParams<{ id: string; messageId?: string }>();
  const chatId = String(id);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { padding: keyboardPadding, visible: keyboardVisible } = useKeyboardPadding(insets.bottom);

  const [meId, setMeId] = useState('');
  const [text, setText] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [chatInfo, setChatInfo] = useState<ChatInfo | null>(null);
  const [chatTitle, setChatTitle] = useState(chatId === 'group' ? 'Общий чат' : 'Чат');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<Message | null>(null);
  const [attachMenuVisible, setAttachMenuVisible] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);

  const {
    messages,
    pinned,
    loading,
    loadingOlder,
    hasMore,
    error,
    markRead,
    loadOlder,
    send,
    retry,
    deleteMessage,
    editMessage,
    reactToMessage,
    pinMessage,
  } = useChat(chatId, meId);
  const { typingLabel, notifyTyping } = useTyping(chatId, meId);

  const [editing, setEditing] = useState<Message | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;

  const listRef = useRef<FlatList<Message>>(null);
  const atBottomRef = useRef(true);
  const prevCountRef = useRef(0);

  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const recorderState = useAudioRecorderState(recorder, 100);
  const isRecording = recorderState.isRecording;
  const recordDuration = recorderState.durationMillis / 1000;
  const meterScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    getUser().then((user) => setMeId(user?.id ?? ''));
  }, []);

  // Черновик: загружаем один раз за чат и сохраняем с дебаунсом.
  useEffect(() => {
    let cancelled = false;
    setDraftReady(false);
    loadDraft(chatId).then((value) => {
      if (cancelled) return;
      setText((current) => (current ? current : value));
      setDraftReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  useEffect(() => {
    if (!draftReady) return;
    saveDraft(chatId, text);
  }, [chatId, draftReady, text]);

  // «Печатает…»: отправляем сигнал при вводе, гасим при очистке поля.
  useEffect(() => {
    if (text.trim().length > 0) notifyTyping(true);
    else notifyTyping(false);
  }, [notifyTyping, text]);

  const refreshInfo = useCallback(async () => {
    try {
      const info = await apiGetChatInfo(chatId);
      setChatInfo(info);
      setChatTitle(info.name || (chatId === 'group' ? 'Общий чат' : 'Чат'));
    } catch {
      // Заголовок не критичен: остаётся предыдущий.
    }
  }, [chatId]);

  useFocusEffect(
    useCallback(() => {
      refreshInfo();
      markRead();
    }, [markRead, refreshInfo]),
  );

  // Онлайн/последний визит собеседника обновляем без перезагрузки экрана.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onPresence = ({ userId, online }: { userId: string; online: boolean }) => {
      setChatInfo((previous) => {
        if (!previous || previous.type !== 'dm' || previous.peerId !== userId) return previous;
        return { ...previous, online, lastSeen: online ? previous.lastSeen : Date.now() };
      });
    };
    socket.on('presence', onPresence);
    return () => {
      socket.off('presence', onPresence);
    };
  }, []);

  useEffect(() => {
    if (isRecording) {
      const metering = recorderState.metering ?? -160;
      const normalized = Math.max(0, (metering + 160) / 160);
      Animated.timing(meterScale, {
        toValue: 1 + normalized * 0.5,
        duration: 100,
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(meterScale, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    }
  }, [isRecording, meterScale, recorderState.metering]);

  useEffect(() => {
    if (loading) return undefined;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 50);
    return () => clearTimeout(timer);
  }, [loading]);

  // Считаем сообщения, пришедшие пока пользователь читает историю выше.
  useEffect(() => {
    const previous = prevCountRef.current;
    prevCountRef.current = messages.length;
    if (messages.length > previous && !atBottomRef.current) {
      setNewBelow((count) => count + (messages.length - previous));
    }
  }, [messages.length]);

  useEffect(() => {
    if (!keyboardVisible) return undefined;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [keyboardVisible]);

  const albums = useMemo(() => {
    const map = new Map<string, Message[]>();
    for (const message of messages) {
      if (!message.albumId || message.type !== 'image') continue;
      const list = map.get(message.albumId);
      if (list) list.push(message);
      else map.set(message.albumId, [message]);
    }
    return map;
  }, [messages]);

  const images = useMemo(() => {
    const list: { messageId: string; uri: string }[] = [];
    for (const message of messages) {
      const uri = imageUriOf(message);
      if (uri) list.push({ messageId: message.id, uri });
    }
    return list;
  }, [messages]);

  const openImage = useCallback(
    (message: Message) => {
      const uri = imageUriOf(message);
      if (!uri) return;
      const index = images.findIndex((image) => image.uri === uri);
      setImageIndex(index >= 0 ? index : 0);
      setViewerVisible(true);
    },
    [images],
  );

  const sendText = useCallback(() => {
    const value = text.trim();
    if (!value) return;

    // Режим редактирования: сохраняем правку вместо отправки нового сообщения.
    if (editing) {
      editMessage(editing.id, value);
      setEditing(null);
      setText('');
      clearDraft(chatId).catch(() => {});
      return;
    }

    notifyTyping(false);
    send({
      type: 'text',
      text: value,
      replyToId: replyTo?.id ?? null,
      replyToPreview: replyTo ? { senderName: replyTo.senderName, text: replyTo.text ?? 'Вложение' } : null,
    });
    setText('');
    setReplyTo(null);
    clearDraft(chatId).catch(() => {});
  }, [chatId, editMessage, editing, notifyTyping, replyTo, send, text]);

  // Переход к сообщению по id: используется для цитат и закреплённых.
  const jumpToMessage = useCallback(
    async (messageId: string) => {
      const scrollTo = () => {
        const index = messagesRef.current.findIndex((message) => message.id === messageId);
        if (index < 0) return false;
        listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
        return true;
      };

      if (scrollTo()) return;
      let guard = 0;
      while (hasMore && guard < 5) {
        await loadOlder();
        guard += 1;
        await new Promise((resolve) => setTimeout(resolve, 80));
        if (scrollTo()) return;
      }
    },
    [hasMore, loadOlder],
  );

  const toggleSelection = useCallback((message: Message) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(message.id)) next.delete(message.id);
      else next.add(message.id);
      return next;
    });
  }, []);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const startEditing = useCallback((message: Message) => {
    setEditing(message);
    setText(message.text ?? '');
    setSelectedMsg(null);
  }, []);

  // Переход к сообщению из поиска или по ссылке (messageId в параметрах).
  const handledJumpRef = useRef<string | null>(null);
  useEffect(() => {
    if (!messageId || loading) return undefined;
    const target = String(messageId);
    if (handledJumpRef.current === target) return undefined;
    handledJumpRef.current = target;
    const timer = setTimeout(() => {
      void jumpToMessage(target);
    }, 250);
    return () => clearTimeout(timer);
  }, [jumpToMessage, loading, messageId]);

  const lastProgressRef = useRef(0);
  const onUploadProgress = useCallback((progress: number) => {
    const now = Date.now();
    if (progress >= 1 || now - lastProgressRef.current > 100) {
      lastProgressRef.current = now;
      setUploadProgress(progress);
    }
  }, []);

  const uploadAndSend = useCallback(
    async (
      uri: string,
      name: string,
      mime: string,
      type: Message['type'],
      options?: { duration?: number; width?: number; height?: number; albumId?: string },
    ) => {
      if (!uri) {
        Alert.alert('Ошибка', 'Файл не создан');
        return;
      }
      const dimensions =
        options?.width && options?.height
          ? { width: options.width, height: options.height }
          : undefined;
      const file = await apiUploadFile(uri, name, mime, onUploadProgress, dimensions);
      send({
        type,
        fileId: file.id,
        fileUrl: file.url ?? null,
        localUri: uri,
        fileName: file.name,
        fileMime: file.mime,
        fileSize: file.size,
        fileWidth: dimensions?.width ?? null,
        fileHeight: dimensions?.height ?? null,
        duration: options?.duration,
        albumId: options?.albumId,
        replyToId: replyTo?.id ?? null,
        replyToPreview: replyTo ? { senderName: replyTo.senderName, text: replyTo.text ?? 'Вложение' } : null,
      });
    },
    [onUploadProgress, replyTo, send],
  );

  // Несколько фото: сжимаем, загружаем по очереди и отправляем одним альбомом.
  const pickPhotos = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      quality: 0.8,
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_ALBUM,
    });
    if (result.canceled || result.assets.length === 0) return;

    const assets = result.assets.slice(0, MAX_ALBUM);
    setAttachMenuVisible(false);
    setUploading(true);
    setUploadProgress(0);

    const albumId =
      assets.length > 1
        ? `al${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
        : undefined;

    try {
      for (let index = 0; index < assets.length; index += 1) {
        const asset = assets[index];
        const compressed = await compressImage(asset.uri, asset.width, asset.height);
        const width = compressed.width ?? asset.width;
        const height = compressed.height ?? asset.height;
        await uploadAndSend(compressed.uri, asset.fileName ?? 'photo.jpg', 'image/jpeg', 'image', {
          width,
          height,
          albumId,
        });
      }
      setReplyTo(null);
    } catch (e) {
      Alert.alert('Ошибка загрузки', (e as Error).message);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }, [uploadAndSend]);

  const pickVideo = useCallback(async () => {
    setAttachMenuVisible(false);
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8, mediaTypes: ['videos'] });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      await uploadAndSend(asset.uri, asset.fileName ?? 'video.mp4', asset.mimeType ?? 'video/mp4', 'video');
    } catch (e) {
      Alert.alert('Ошибка загрузки', (e as Error).message);
    } finally {
      setUploading(false);
    }
  }, [uploadAndSend]);

  const pickDocument = useCallback(async () => {
    setAttachMenuVisible(false);
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      await uploadAndSend(asset.uri, asset.name, asset.mimeType ?? 'application/octet-stream', 'file');
    } catch (e) {
      Alert.alert('Ошибка загрузки', (e as Error).message);
    } finally {
      setUploading(false);
    }
  }, [uploadAndSend]);

  const startRecording = useCallback(async () => {
    if (isRecording || uploading) return;
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Нет доступа к микрофону', 'Разрешите запись звука в настройках приложения.');
        return;
      }
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      Alert.alert('Ошибка', 'Не удалось начать запись');
    }
  }, [isRecording, recorder, uploading]);

  const stopRecording = useCallback(async () => {
    if (!recorderState.isRecording) return;
    const duration = recorderState.durationMillis / 1000;
    try {
      await recorder.stop();
      const uri = recorder.uri;
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!uri || duration <= 0.5) return;
      setUploading(true);
      setUploadProgress(0);
      try {
        await uploadAndSend(uri, 'voice.m4a', 'audio/m4a', 'audio', { duration });
      } finally {
        setUploading(false);
      }
    } catch {
      // запись могла быть прервана системой
    }
  }, [recorder, recorderState.durationMillis, recorderState.isRecording, uploadAndSend]);

  const onScroll = useCallback(
    (event: any) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height);
      const isBottom = distance < 80;
      const wasBottom = atBottomRef.current;
      atBottomRef.current = isBottom;
      setAtBottom(isBottom);
      if (isBottom) {
        setNewBelow(0);
        if (!wasBottom) markRead();
      }
    },
    [markRead],
  );

  const subtitle = useMemo(() => {
    if (typingLabel) return typingLabel;
    if (!chatInfo) return null;
    if (chatInfo.type === 'group') {
      const members = chatInfo.members?.length ?? 0;
      return members ? `${members} участников` : null;
    }
    return chatInfo.online ? 'онлайн' : formatLastSeen(chatInfo.lastSeen ?? 0);
  }, [chatInfo, typingLabel]);

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => {
      const previous = index > 0 ? messages[index - 1] : null;
      const showDate = !previous || !isSameDay(previous.createdAt, item.createdAt);
      const showHeader = !previous || previous.senderId !== item.senderId || showDate;
      const album = item.albumId ? albums.get(item.albumId) : undefined;

      // Альбом рисуем один раз — на первом сообщении группы.
      if (album && album.length > 1 && album[0].id !== item.id) return null;

      return (
        <MessageRow
          message={item}
          isMine={item.senderId === meId}
          showDate={showDate}
          showHeader={showHeader}
          theme={theme}
          album={album && album.length > 1 ? album : undefined}
          selectionMode={selectionMode}
          selected={selectedIds.has(item.id)}
          onToggleSelect={toggleSelection}
          onReact={(message, emoji) => reactToMessage(message.id, emoji)}
          onPressReply={(message) => {
            if (message.replyToId) void jumpToMessage(message.replyToId);
          }}
          onLongPress={setSelectedMsg}
          onSwipe={setReplyTo}
          onOpenImage={openImage}
          onRetry={retry}
        />
      );
    },
    [
      albums,
      jumpToMessage,
      meId,
      messages,
      openImage,
      reactToMessage,
      retry,
      selectedIds,
      selectionMode,
      theme,
      toggleSelection,
    ],
  );

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.background }}>
        <ActivityIndicator size="large" color={theme.icon} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingTop: insets.top + 8,
          paddingBottom: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.border,
          backgroundColor: theme.header,
        }}
      >
        {selectionMode ? (
          <>
            <TouchableOpacity onPress={exitSelection} style={{ padding: 8 }} hitSlop={8}>
              <Ionicons name="close" size={24} color={theme.icon} />
            </TouchableOpacity>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '600', color: theme.text }}>
              Выбрано: {selectedIds.size}
            </Text>
            <TouchableOpacity
              style={{ padding: 8 }}
              hitSlop={8}
              disabled={selectedIds.size === 0}
              onPress={() => {
                const ids = [...selectedIds].join(',');
                exitSelection();
                router.push({ pathname: '/forward', params: { messageIds: ids, fromChatId: chatId } });
              }}
            >
              <Ionicons
                name="arrow-redo-outline"
                size={24}
                color={selectedIds.size ? theme.icon : theme.subText}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={{ padding: 8 }}
              hitSlop={8}
              disabled={selectedIds.size === 0}
              onPress={() => {
                for (const id of selectedIds) {
                  const message = messages.find((item) => item.id === id);
                  deleteMessage(id, message?.senderId === meId);
                }
                exitSelection();
              }}
            >
              <Ionicons
                name="trash-outline"
                size={24}
                color={selectedIds.size ? theme.danger : theme.subText}
              />
            </TouchableOpacity>
          </>
        ) : (
          <>
            <TouchableOpacity onPress={() => router.back()} style={{ padding: 8 }} hitSlop={8}>
              <Ionicons name="arrow-back" size={24} color={theme.icon} />
            </TouchableOpacity>

            <TouchableOpacity style={{ flex: 1 }} onPress={() => router.push(`/chat/info/${chatId}`)}>
              <Text numberOfLines={1} style={{ textAlign: 'center', fontSize: 17, fontWeight: '600', color: theme.text }}>
                {chatTitle}
              </Text>
              {!!subtitle && (
                <Text
                  numberOfLines={1}
                  style={{
                    textAlign: 'center',
                    fontSize: 12,
                    marginTop: 1,
                    color: typingLabel ? theme.icon : theme.subText,
                  }}
                >
                  {subtitle}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => router.push({ pathname: '/search', params: { chatId } })}
              style={{ padding: 8 }}
              hitSlop={8}
            >
              <Ionicons name="search-outline" size={22} color={theme.subText} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.push(`/chat/info/${chatId}`)} style={{ padding: 8 }} hitSlop={8}>
              <Ionicons name="information-circle-outline" size={22} color={theme.subText} />
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Отступ под клавиатуру считаем сами: см. useKeyboardPadding */}
      <View style={{ flex: 1, paddingBottom: keyboardPadding }}>
        {pinned.length > 0 && (
          <TouchableOpacity
            onPress={() => {
              void jumpToMessage(pinned[0].id);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              backgroundColor: theme.quoteBackground,
              borderBottomWidth: 1,
              borderBottomColor: theme.border,
            }}
          >
            <Ionicons name="pin" size={16} color={theme.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.icon, fontSize: 11, fontWeight: '700' }}>
                Закреплённое сообщение
              </Text>
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13 }}>
                {pinned[0].type === 'text' ? pinned[0].text : attachmentLabel(pinned[0])}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => pinMessage(pinned[0].id, false)}
              hitSlop={8}
              style={{ padding: 4 }}
            >
              <Ionicons name="close" size={18} color={theme.subText} />
            </TouchableOpacity>
          </TouchableOpacity>
        )}

        {error ? (
          <View style={{ padding: 24, alignItems: 'center' }}>
            <Text style={{ color: theme.danger, marginBottom: 12 }}>{error}</Text>
            <TouchableOpacity onPress={refreshInfo}>
              <Text style={{ color: theme.icon }}>Повторить</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            style={{ flex: 1 }}
            data={messages}
            keyExtractor={(message) => message.id}
            renderItem={renderItem}
            contentContainerStyle={{ paddingVertical: 8 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onScroll={onScroll}
            scrollEventThrottle={100}
            onContentSizeChange={() => {
              if (atBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
            }}
            ListHeaderComponent={
              hasMore ? (
                <TouchableOpacity
                  onPress={loadOlder}
                  disabled={loadingOlder}
                  style={{ alignItems: 'center', paddingVertical: 10 }}
                >
                  {loadingOlder ? (
                    <ActivityIndicator color={theme.icon} />
                  ) : (
                    <Text style={{ color: theme.icon, fontSize: 13 }}>Показать более ранние</Text>
                  )}
                </TouchableOpacity>
              ) : undefined
            }
            ListEmptyComponent={
              <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
                Сообщений пока нет
              </Text>
            }
            initialNumToRender={20}
            maxToRenderPerBatch={15}
            windowSize={11}
            removeClippedSubviews={Platform.OS === 'android'}
          />
        )}

        {(!atBottom || newBelow > 0) && (
          <TouchableOpacity
            onPress={() => {
              listRef.current?.scrollToEnd({ animated: true });
              setNewBelow(0);
              markRead();
            }}
            style={{
              position: 'absolute',
              right: 12,
              bottom: 72,
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: theme.header,
              borderWidth: 1,
              borderColor: theme.border,
            }}
          >
            <Ionicons name="arrow-down" size={20} color={theme.icon} />
            {newBelow > 0 && (
              <View
                style={{
                  position: 'absolute',
                  top: -4,
                  right: -4,
                  minWidth: 20,
                  height: 20,
                  borderRadius: 10,
                  paddingHorizontal: 5,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: theme.icon,
                }}
              >
                <Text style={{ color: theme.onAccent, fontSize: 11, fontWeight: '700' }}>
                  {newBelow > 99 ? '99+' : newBelow}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        )}

        {editing && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              padding: 8,
              backgroundColor: theme.header,
              borderTopWidth: 1,
              borderTopColor: theme.border,
            }}
          >
            <Ionicons name="pencil" size={18} color={theme.icon} />
            <View style={{ flex: 1, borderLeftWidth: 2, borderLeftColor: theme.icon, paddingLeft: 8 }}>
              <Text style={{ color: theme.icon, fontSize: 12, fontWeight: '700' }}>Редактирование</Text>
              <Text numberOfLines={1} style={{ color: theme.subText, fontSize: 12 }}>
                Изменения увидят все участники
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setEditing(null);
                setText('');
              }}
              hitSlop={8}
              style={{ padding: 4 }}
            >
              <Ionicons name="close" size={20} color={theme.subText} />
            </TouchableOpacity>
          </View>
        )}

        <Composer
          theme={theme}
          text={text}
          onChangeText={setText}
          onSend={sendText}
          onAttach={() => setAttachMenuVisible(true)}
          uploading={uploading}
          uploadProgress={uploadProgress}
          isRecording={isRecording}
          recordDuration={recordDuration}
          meterScale={meterScale}
          onStartRecord={startRecording}
          onStopRecord={stopRecording}
          bottomInset={keyboardPadding > 0 ? 0 : insets.bottom}
          reply={replyTo}
          onCancelReply={() => setReplyTo(null)}
        />
      </View>

      <Modal
        visible={attachMenuVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAttachMenuVisible(false)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: theme.overlay }}
          activeOpacity={1}
          onPress={() => setAttachMenuVisible(false)}
        />
        <View
          style={{
            backgroundColor: theme.header,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            padding: 20,
            paddingBottom: Math.max(insets.bottom, 20),
          }}
        >
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: 'bold', marginBottom: 10 }}>Отправить</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginVertical: 20 }}>
            {[
              { icon: 'image' as const, label: 'Фото', color: '#2563eb', bg: '#dbeafe', onPress: pickPhotos },
              { icon: 'videocam' as const, label: 'Видео', color: '#db2777', bg: '#fce7f3', onPress: pickVideo },
              { icon: 'document' as const, label: 'Файл', color: '#16a34a', bg: '#dcfce7', onPress: pickDocument },
            ].map((item) => (
              <TouchableOpacity key={item.label} style={{ alignItems: 'center', gap: 8 }} onPress={item.onPress}>
                <View
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: 30,
                    backgroundColor: item.bg,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Ionicons name={item.icon} size={28} color={item.color} />
                </View>
                <Text style={{ color: theme.text }}>{item.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={{ color: theme.subText, fontSize: 12, textAlign: 'center' }}>
            Можно выбрать до {MAX_ALBUM} фото сразу
          </Text>
        </View>
      </Modal>

      <Modal visible={!!selectedMsg} transparent animationType="fade" onRequestClose={() => setSelectedMsg(null)}>
        <TouchableWithoutFeedback onPress={() => setSelectedMsg(null)}>
          <View style={{ flex: 1, backgroundColor: theme.overlay, justifyContent: 'center', alignItems: 'center' }}>
            <View style={{ backgroundColor: theme.header, width: 270, borderRadius: 12, padding: 10 }}>
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  paddingHorizontal: 4,
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.border,
                }}
              >
                {['👍', '❤️', '😂', '😮', '😢', '👎'].map((emoji) => (
                  <TouchableOpacity
                    key={emoji}
                    onPress={() => {
                      if (selectedMsg) reactToMessage(selectedMsg.id, emoji);
                      setSelectedMsg(null);
                    }}
                    hitSlop={6}
                  >
                    <Text style={{ fontSize: 24 }}>{emoji}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {selectedMsg?.type === 'text' && (
                <TouchableOpacity
                  style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                  onPress={() => {
                    Clipboard.setStringAsync(selectedMsg?.text || '');
                    setSelectedMsg(null);
                  }}
                >
                  <Text style={{ color: theme.text, fontSize: 16 }}>Копировать</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                onPress={() => {
                  setReplyTo(selectedMsg);
                  setSelectedMsg(null);
                }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>Ответить</Text>
              </TouchableOpacity>

              {selectedMsg?.senderId === meId && selectedMsg?.type === 'text' && (
                <TouchableOpacity
                  style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                  onPress={() => {
                    if (selectedMsg) startEditing(selectedMsg);
                  }}
                >
                  <Text style={{ color: theme.text, fontSize: 16 }}>Изменить</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                onPress={() => {
                  if (!selectedMsg) return;
                  const id = selectedMsg.id;
                  setSelectedMsg(null);
                  router.push({ pathname: '/forward', params: { messageId: id } });
                }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>Переслать</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                onPress={() => {
                  if (selectedMsg) pinMessage(selectedMsg.id, !selectedMsg.pinnedAt);
                  setSelectedMsg(null);
                }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>
                  {selectedMsg?.pinnedAt ? 'Открепить' : 'Закрепить'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{ padding: 15, borderBottomWidth: 1, borderBottomColor: theme.border }}
                onPress={() => {
                  if (selectedMsg) {
                    setSelectionMode(true);
                    setSelectedIds(new Set([selectedMsg.id]));
                  }
                  setSelectedMsg(null);
                }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>Выбрать</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  padding: 15,
                  borderBottomWidth: selectedMsg?.senderId === meId ? 1 : 0,
                  borderBottomColor: theme.border,
                }}
                onPress={() => {
                  if (selectedMsg) deleteMessage(selectedMsg.id, false);
                  setSelectedMsg(null);
                }}
              >
                <Text style={{ color: theme.danger, fontSize: 16 }}>Удалить у себя</Text>
              </TouchableOpacity>
              {selectedMsg?.senderId === meId && (
                <TouchableOpacity
                  style={{ padding: 15 }}
                  onPress={() => {
                    if (selectedMsg) deleteMessage(selectedMsg.id, true);
                    setSelectedMsg(null);
                  }}
                >
                  <Text style={{ color: theme.danger, fontSize: 16, fontWeight: 'bold' }}>Удалить у всех</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      <ImageViewer
        images={images.map((image) => image.uri)}
        index={imageIndex}
        visible={viewerVisible}
        onClose={() => setViewerVisible(false)}
      />
    </View>
  );
}
