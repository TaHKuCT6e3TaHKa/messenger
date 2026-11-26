import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Modal,
  Platform,
  ViewInstance,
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

import { apiGetChatInfo, apiUploadFile, Message, absoluteUrl } from '../../src/api';
import { getUser } from '../../src/auth';
import { useTheme } from '../../src/theme';
import { useChat } from '../../src/chat/useChat';
import { Composer } from '../../src/chat/Composer';
import { ImageViewer } from '../../src/chat/ImageViewer';
import { MessageRow } from '../../src/chat/MessageRow';
import { isSameDay } from '../../src/format';
import { useKeyboardPadding } from '../../src/useKeyboardPadding';

// Одно правило для превью и просмотрщика: пока файл не подтверждён сервером,
// показываем локальный (`localUri`), иначе — подписанную ссылку.
function imageUriOf(message: Message): string | null {
  if (message.type !== 'image') return null;
  return absoluteUrl(message.localUri || message.fileUrl);
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const chatId = String(id);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const contentRef = useRef<ViewInstance>(null);
  const { padding: keyboardPadding, visible: keyboardVisible } = useKeyboardPadding(contentRef);

  const [meId, setMeId] = useState('');
  const [text, setText] = useState('');
  const [chatTitle, setChatTitle] = useState(chatId === 'group' ? 'Общий чат' : 'Чат');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<Message | null>(null);
  const [attachMenuVisible, setAttachMenuVisible] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);

  const { messages, loading, loadingOlder, hasMore, error, markRead, loadOlder, send, retry, deleteMessage } =
    useChat(chatId, meId);

  const listRef = useRef<FlatList<Message>>(null);
  const atBottomRef = useRef(true);

  // При открытии клавиатуры прокручиваем переписку к последнему сообщению,
  // иначе поле ввода видно, а последнее сообщение остаётся под ним.
  useEffect(() => {
    if (!keyboardVisible) return undefined;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [keyboardVisible]);

  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const recorderState = useAudioRecorderState(recorder, 100);
  const isRecording = recorderState.isRecording;
  const recordDuration = recorderState.durationMillis / 1000;
  const meterScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    getUser().then((user) => setMeId(user?.id ?? ''));
  }, []);

  const refreshTitle = useCallback(async () => {
    try {
      const info = await apiGetChatInfo(chatId);
      setChatTitle(info.name || (chatId === 'group' ? 'Общий чат' : 'Чат'));
    } catch {
      // Заголовок не критичен: остаётся предыдущий.
    }
  }, [chatId]);

  useFocusEffect(
    useCallback(() => {
      refreshTitle();
      markRead();
    }, [markRead, refreshTitle]),
  );

  // Индикатор громкости записи.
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

  // Скроллим вниз только если пользователь и так внизу — иначе чтение истории
  // «прыгало» при каждом новом сообщении и подгрузке старых.
  useEffect(() => {
    if (loading) return;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 50);
    return () => clearTimeout(timer);
  }, [loading]);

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
    send({
      type: 'text',
      text: value,
      replyToId: replyTo?.id ?? null,
      replyToPreview: replyTo ? { senderName: replyTo.senderName, text: replyTo.text ?? 'Вложение' } : null,
    });
    setText('');
    setReplyTo(null);
  }, [replyTo, send, text]);

  const lastProgressRef = useRef(0);

  // Прогресс приходит на каждый чанк: без троттлинга экран перерисовывался
  // десятки раз в секунду, и загрузка выглядела «зависшей».
  const onUploadProgress = useCallback((progress: number) => {
    const now = Date.now();
    if (progress >= 1 || now - lastProgressRef.current > 100) {
      lastProgressRef.current = now;
      setUploadProgress(progress);
    }
  }, []);

  const uploadAndSend = useCallback(
    async (uri: string, name: string, mime: string, type: Message['type'], duration?: number) => {
      if (!uri) {
        Alert.alert('Ошибка', 'Файл не создан');
        return;
      }
      setUploading(true);
      setUploadProgress(0);
      setAttachMenuVisible(false);
      try {
        const file = await apiUploadFile(uri, name, mime, onUploadProgress);
        send({
          type,
          fileId: file.id,
          fileUrl: file.url ?? null,
          // Локальный файл: превью видно сразу, ещё до ответа сервера.
          localUri: uri,
          fileName: file.name,
          fileMime: file.mime,
          fileSize: file.size,
          duration,
          replyToId: replyTo?.id ?? null,
          replyToPreview: replyTo ? { senderName: replyTo.senderName, text: replyTo.text ?? 'Вложение' } : null,
        });
        setReplyTo(null);
      } catch (e) {
        Alert.alert('Ошибка загрузки', (e as Error).message);
      } finally {
        setUploading(false);
      }
    },
    [onUploadProgress, replyTo, send],
  );

  const pickImage = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8, mediaTypes: ['images'] });
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await uploadAndSend(asset.uri, asset.fileName ?? 'photo.jpg', asset.mimeType ?? 'image/jpeg', 'image');
  }, [uploadAndSend]);

  const pickVideo = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8, mediaTypes: ['videos'] });
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await uploadAndSend(asset.uri, asset.fileName ?? 'video.mp4', asset.mimeType ?? 'video/mp4', 'video');
  }, [uploadAndSend]);

  const pickDocument = useCallback(async () => {
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await uploadAndSend(asset.uri, asset.name, asset.mimeType ?? 'application/octet-stream', 'file');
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
      // Без сброса режима воспроизведение после записи шло через разговорный динамик.
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (uri && duration > 0.5) await uploadAndSend(uri, 'voice.m4a', 'audio/m4a', 'audio', duration);
    } catch {
      // запись могла быть прервана системой
    }
  }, [recorder, recorderState.durationMillis, recorderState.isRecording, uploadAndSend]);

  const onScroll = useCallback(
    (event: any) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      atBottomRef.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 120;
    },
    [],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => {
      const previous = index > 0 ? messages[index - 1] : null;
      const showDate = !previous || !isSameDay(previous.createdAt, item.createdAt);
      const showHeader = !previous || previous.senderId !== item.senderId || showDate;

      return (
        <MessageRow
          message={item}
          isMine={item.senderId === meId}
          showDate={showDate}
          showHeader={showHeader}
          theme={theme}
          onLongPress={setSelectedMsg}
          onSwipe={setReplyTo}
          onOpenImage={openImage}
          onRetry={retry}
        />
      );
    },
    [meId, messages, openImage, retry, theme],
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
        <TouchableOpacity onPress={() => router.back()} style={{ padding: 8 }} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={theme.icon} />
        </TouchableOpacity>
        <TouchableOpacity style={{ flex: 1 }} onPress={() => router.push(`/chat/info/${chatId}`)}>
          <Text numberOfLines={1} style={{ textAlign: 'center', fontSize: 18, fontWeight: '600', color: theme.text }}>
            {chatTitle}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push(`/chat/info/${chatId}`)} style={{ padding: 8 }} hitSlop={8}>
          <Ionicons name="information-circle-outline" size={24} color={theme.subText} />
        </TouchableOpacity>
      </View>

      {/* Отступ под клавиатуру считаем сами: см. useKeyboardPadding */}
      <View ref={contentRef} style={{ flex: 1, paddingBottom: keyboardPadding }}>
        {error ? (
          <View style={{ padding: 24, alignItems: 'center' }}>
            <Text style={{ color: theme.danger, marginBottom: 12 }}>{error}</Text>
            <TouchableOpacity onPress={refreshTitle}>
              <Text style={{ color: theme.icon }}>Повторить</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <FlatList
            ref={listRef}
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

      <Modal visible={attachMenuVisible} transparent animationType="slide" onRequestClose={() => setAttachMenuVisible(false)}>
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
              { icon: 'image' as const, label: 'Фото', color: '#2563eb', bg: '#dbeafe', onPress: pickImage },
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
        </View>
      </Modal>

      <Modal visible={!!selectedMsg} transparent animationType="fade" onRequestClose={() => setSelectedMsg(null)}>
        <TouchableWithoutFeedback onPress={() => setSelectedMsg(null)}>
          <View style={{ flex: 1, backgroundColor: theme.overlay, justifyContent: 'center', alignItems: 'center' }}>
            <View style={{ backgroundColor: theme.header, width: 270, borderRadius: 12, padding: 10 }}>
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
              <TouchableOpacity
                style={{ padding: 15, borderBottomWidth: selectedMsg?.senderId === meId ? 1 : 0, borderBottomColor: theme.border }}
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
