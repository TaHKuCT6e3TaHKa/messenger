import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiGetChats, ChatSummary, absoluteUrl } from '../src/api';
import { getSocket } from '../src/socket';
import { useTheme } from '../src/theme';

const ACK_TIMEOUT_MS = 8000;

function forwardOne(chatId: string, messageId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = getSocket();
    if (!socket?.connected) {
      reject(new Error('Нет соединения с сервером'));
      return;
    }
    const timer = setTimeout(() => reject(new Error('Сервер не подтвердил пересылку')), ACK_TIMEOUT_MS);
    socket.emit(
      'message:send',
      { chatId, forwardOf: messageId },
      (response: { ok?: boolean; error?: string }) => {
        clearTimeout(timer);
        if (response?.ok) resolve();
        else reject(new Error(response?.error || 'Не удалось переслать'));
      },
    );
  });
}

export default function ForwardScreen() {
  const { messageId, messageIds } = useLocalSearchParams<{
    messageId?: string;
    messageIds?: string;
  }>();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const ids = String(messageIds ?? messageId ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyChat, setBusyChat] = useState<string | null>(null);

  useEffect(() => {
    apiGetChats()
      .then(setChats)
      .catch((e) => Alert.alert('Ошибка', (e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const forwardTo = async (chatId: string) => {
    if (busyChat) return;
    setBusyChat(chatId);
    try {
      for (const id of ids) {
        await forwardOne(chatId, id);
      }
      router.back();
    } catch (e) {
      Alert.alert('Не удалось переслать', (e as Error).message);
    } finally {
      setBusyChat(null);
    }
  };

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
        <Text style={{ flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: theme.text }}>
          Переслать {ids.length > 1 ? `${ids.length} сообщения` : 'сообщение'}
        </Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 24 }} color={theme.icon} />
      ) : (
        <FlatList
          data={chats}
          keyExtractor={(chat) => chat.id}
          renderItem={({ item }) => {
            const avatar = absoluteUrl(item.avatarUrl);
            return (
              <TouchableOpacity
                onPress={() => forwardTo(item.id)}
                disabled={!!busyChat}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                }}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    overflow: 'hidden',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: item.type === 'group' ? theme.icon : theme.bubbleOther,
                  }}
                >
                  {avatar ? (
                    <Image source={{ uri: avatar }} style={{ width: '100%', height: '100%' }} />
                  ) : item.type === 'group' ? (
                    <Ionicons name="people" size={22} color={theme.onAccent} />
                  ) : (
                    <Text style={{ color: theme.text, fontWeight: '700' }}>
                      {item.name?.[0]?.toUpperCase() ?? '?'}
                    </Text>
                  )}
                </View>
                <Text style={{ flex: 1, color: theme.text, fontSize: 16 }} numberOfLines={1}>
                  {item.name}
                </Text>
                {busyChat === item.id && <ActivityIndicator color={theme.icon} />}
              </TouchableOpacity>
            );
          }}
          ItemSeparatorComponent={() => (
            <View style={{ height: 1, marginLeft: 72, backgroundColor: theme.border }} />
          )}
          ListEmptyComponent={
            <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
              Нет доступных чатов
            </Text>
          }
        />
      )}
    </View>
  );
}
