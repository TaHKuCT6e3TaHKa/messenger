import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { apiGetChats, apiUpdateChatSettings, ChatSummary, Message, absoluteUrl } from '../../src/api';
import { getToken, getUser, User } from '../../src/auth';
import { connectSocket } from '../../src/socket';
import { ensurePushRegistered } from '../../src/push';
import { useTheme, Theme } from '../../src/theme';
import { formatDate, formatTime, isSameDay } from '../../src/format';

function previewOf(message: Message): string {
  if (message.type === 'text') return message.text ?? '';
  const labels: Record<string, string> = {
    image: 'Фото',
    video: 'Видео',
    audio: 'Голосовое сообщение',
    file: 'Файл',
  };
  return labels[message.type] ?? 'Вложение';
}

function chatTime(timestamp: number): string {
  if (!timestamp) return '';
  return isSameDay(timestamp, Date.now()) ? formatTime(timestamp) : formatDate(timestamp);
}

const ChatRow = memo(function ChatRow({
  item,
  theme,
  typingName,
  onPress,
  onLongPress,
}: {
  item: ChatSummary;
  theme: Theme;
  typingName?: string | null;
  onPress: (chatId: string) => void;
  onLongPress: (chat: ChatSummary) => void;
}) {
  const avatarUrl = absoluteUrl(item.avatarUrl);
  const unread = item.unread;
  const hasUnread = unread > 0;

  const last = item.lastMessage;
  const subtitle = typingName
    ? `${typingName} печатает…`
    : last
      ? `${last.isMine ? 'Вы: ' : item.type === 'group' ? `${last.senderName}: ` : ''}${
          last.type === 'text' ? last.text ?? '' : last.preview
        }`
      : 'Нет сообщений';

  return (
    <TouchableOpacity
      style={s.row}
      onPress={() => onPress(item.id)}
      onLongPress={() => onLongPress(item)}
      delayLongPress={300}
      activeOpacity={0.7}
    >
      <View style={[s.avatar, { backgroundColor: item.type === 'group' ? theme.icon : theme.bubbleOther }]}>
        {avatarUrl ? (
          <Image source={{ uri: avatarUrl }} style={{ width: '100%', height: '100%' }} />
        ) : item.type === 'group' ? (
          <Ionicons name="people" size={22} color={theme.onAccent} />
        ) : (
          <Text style={[s.avatarText, { color: theme.text }]}>
            {item.name?.[0]?.toUpperCase() ?? '?'}
          </Text>
        )}
        {item.type === 'dm' && item.online && (
          <View style={[s.onlineDot, { borderColor: theme.background }]} />
        )}
      </View>

      <View style={{ flex: 1 }}>
        <View style={s.topLine}>
          <Text
            numberOfLines={1}
            style={[s.name, { color: theme.text, fontWeight: hasUnread ? '700' : '600' }]}
          >
            {item.name}
          </Text>
          {item.pinned && <Ionicons name="pin" size={12} color={theme.subText} />}
          {item.muted && <Ionicons name="notifications-off-outline" size={12} color={theme.subText} />}
          <Text style={[s.time, { color: hasUnread ? theme.icon : theme.subText }]}>
            {chatTime(item.lastActivityAt)}
          </Text>
        </View>

        <View style={s.bottomLine}>
          <Text
            numberOfLines={1}
            style={[s.preview, { color: typingName ? theme.icon : hasUnread ? theme.text : theme.subText }]}
          >
            {subtitle}
          </Text>
          {hasUnread && (
            <View style={[s.badge, { backgroundColor: theme.icon }]}>
              <Text style={[s.badgeText, { color: theme.onAccent }]}>
                {unread > 99 ? '99+' : unread}
              </Text>
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export default function ChatsScreen() {
  const router = useRouter();
  const { theme } = useTheme();

  const [me, setMe] = useState<User | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [typers, setTypers] = useState<Record<string, { name: string; at: number }>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Актуальный id для обработчиков сокета: подписка не зависит от профиля.
  const meIdRef = useRef<string | undefined>(me?.id);
  meIdRef.current = me?.id;

  const load = useCallback(async () => {
    try {
      const [user, list] = await Promise.all([getUser(), apiGetChats()]);
      setMe(user);
      setChats(list);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  useEffect(() => {
    let cancelled = false;
    let detach: (() => void) | undefined;

    (async () => {
      const token = await getToken();
      if (!token || cancelled) return;
      const socket = connectSocket(token);

      const onPresence = ({ userId, online }: { userId: string; online: boolean }) => {
        setChats((previous) =>
          previous.map((chat) => (chat.peerId === userId ? { ...chat, online } : chat)),
        );
      };

      // Новое сообщение обновляет строку чата без перезагрузки всего списка.
      const onNew = (message: Message) => {
        setChats((previous) => {
          const index = previous.findIndex((chat) => chat.id === message.chatId);
          if (index === -1) {
            // Первое сообщение в новом чате — подтягиваем список целиком.
            load();
            return previous;
          }
          const chat = previous[index];
          const isMine = message.senderId === meIdRef.current;
          const next = [...previous];
          next[index] = {
            ...chat,
            lastActivityAt: message.createdAt,
            unread: isMine ? chat.unread : chat.unread + 1,
            lastMessage: {
              id: message.id,
              type: message.type,
              text: message.text,
              preview: previewOf(message),
              senderId: message.senderId,
              senderName: message.senderName,
              createdAt: message.createdAt,
              isMine,
            },
          };
          next.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
          return next;
        });
      };

      const onRead = ({ chatId }: { chatId: string }) => {
        setChats((previous) =>
          previous.map((chat) => (chat.id === chatId ? { ...chat, unread: 0 } : chat)),
        );
      };

      // «Печатает…» в списке чатов.
      const onTyping = (event: { chatId: string; name: string; typing: boolean }) => {
        setTypers((previous) => {
          const next = { ...previous };
          if (event.typing) next[event.chatId] = { name: event.name, at: Date.now() };
          else delete next[event.chatId];
          return next;
        });
      };

      // Состав или описание группы изменились — обновляем список.
      const onChatUpdated = () => {
        load();
      };

      socket.on('presence', onPresence);
      socket.on('message:new', onNew);
      socket.on('messages:read', onRead);
      socket.on('typing', onTyping);
      socket.on('chat:updated', onChatUpdated);
      detach = () => {
        socket.off('presence', onPresence);
        socket.off('message:new', onNew);
        socket.off('messages:read', onRead);
        socket.off('typing', onTyping);
        socket.off('chat:updated', onChatUpdated);
      };

      ensurePushRegistered().catch(() => {});
    })();

    return () => {
      cancelled = true;
      detach?.();
    };
  }, [load]);

  const openChat = useCallback(
    (chatId: string) => {
      router.push(`/chat/${chatId}`);
    },
    [router],
  );

  // Чистим устаревшие индикаторы набора.
  useEffect(() => {
    if (Object.keys(typers).length === 0) return undefined;
    const interval = setInterval(() => {
      setTypers((previous) => {
        const now = Date.now();
        const fresh = Object.fromEntries(
          Object.entries(previous).filter(([, typer]) => now - typer.at < 5000),
        );
        return Object.keys(fresh).length === Object.keys(previous).length ? previous : fresh;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [typers]);

  const [actionTarget, setActionTarget] = useState<ChatSummary | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // Личные настройки чата: закрепить, уведомления, архив.
  const applySettings = useCallback(
    async (chat: ChatSummary, patch: { pinned?: boolean; muted?: boolean; archived?: boolean }) => {
      setActionTarget(null);
      setChats((previous) =>
        previous
          .map((item) => (item.id === chat.id ? { ...item, ...patch } : item))
          .sort((a, b) => {
            if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
            return b.lastActivityAt - a.lastActivityAt;
          }),
      );
      try {
        await apiUpdateChatSettings(chat.id, patch);
      } catch (e) {
        Alert.alert('Не удалось сохранить', (e as Error).message);
        load();
      }
    },
    [load],
  );

  const visibleChats = useMemo(
    () => chats.filter((chat) => (showArchived ? true : !chat.archived)),
    [chats, showArchived],
  );

  const renderItem = useCallback(
    ({ item }: { item: ChatSummary }) => (
      <ChatRow
        item={item}
        theme={theme}
        typingName={typers[item.id]?.name ?? null}
        onPress={openChat}
        onLongPress={setActionTarget}
      />
    ),
    [openChat, theme, typers],
  );

  const totalUnread = useMemo(
    () => chats.reduce((sum, chat) => sum + chat.unread, 0),
    [chats],
  );

  const archivedCount = useMemo(() => chats.filter((chat) => chat.archived).length, [chats]);

  if (loading) {
    return (
      <View style={[s.center, { backgroundColor: theme.background }]}>
        <ActivityIndicator size="large" color={theme.icon} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {error && (
        <TouchableOpacity onPress={load} style={{ backgroundColor: theme.quoteBackground, padding: 10 }}>
          <Text style={{ color: theme.danger, textAlign: 'center', fontSize: 12 }}>
            {error} · нажмите, чтобы повторить
          </Text>
        </TouchableOpacity>
      )}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 6,
        }}
      >
        <TouchableOpacity
          onPress={() => router.push('/search')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 6,
            paddingHorizontal: 10,
            borderRadius: 16,
            backgroundColor: theme.bubbleOther,
          }}
        >
          <Ionicons name="search" size={15} color={theme.subText} />
          <Text style={{ color: theme.subText, fontSize: 13 }}>Поиск</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/group/new')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 6,
            paddingHorizontal: 10,
            borderRadius: 16,
            backgroundColor: theme.bubbleOther,
          }}
        >
          <Ionicons name="add" size={16} color={theme.subText} />
          <Text style={{ color: theme.subText, fontSize: 13 }}>Группа</Text>
        </TouchableOpacity>

        {archivedCount > 0 && (
          <TouchableOpacity
            onPress={() => setShowArchived((value) => !value)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 16,
              backgroundColor: showArchived ? theme.quoteBackground : theme.bubbleOther,
            }}
          >
            <Ionicons
              name={showArchived ? 'archive' : 'archive-outline'}
              size={15}
              color={showArchived ? theme.icon : theme.subText}
            />
            <Text style={{ color: showArchived ? theme.icon : theme.subText, fontSize: 13 }}>
              Архив ({archivedCount})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={visibleChats}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={theme.text}
          />
        }
        ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: theme.border }]} />}
        ListEmptyComponent={
          <View style={{ padding: 24, alignItems: 'center' }}>
            <Text style={{ color: theme.subText, textAlign: 'center' }}>
              Пока нет переписки. Откройте вкладку «Контакты», чтобы написать.
            </Text>
          </View>
        }
        ListFooterComponent={
          totalUnread > 0 ? (
            <Text style={{ textAlign: 'center', color: theme.subText, fontSize: 12, padding: 16 }}>
              Непрочитанных сообщений: {totalUnread}
            </Text>
          ) : undefined
        }
      />

      <Modal
        visible={!!actionTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setActionTarget(null)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: theme.overlay }}
          activeOpacity={1}
          onPress={() => setActionTarget(null)}
        />
        {actionTarget && (
          <View
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              bottom: 32,
              borderRadius: 14,
              paddingVertical: 6,
              backgroundColor: theme.header,
            }}
          >
            <Text
              style={{
                color: theme.subText,
                fontSize: 12,
                textAlign: 'center',
                paddingVertical: 8,
              }}
              numberOfLines={1}
            >
              {actionTarget.name}
            </Text>

            <TouchableOpacity
              style={{ paddingVertical: 14, paddingHorizontal: 16 }}
              onPress={() => applySettings(actionTarget, { pinned: !actionTarget.pinned })}
            >
              <Text style={{ color: theme.text, fontSize: 16 }}>
                {actionTarget.pinned ? 'Открепить' : 'Закрепить'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 14, paddingHorizontal: 16 }}
              onPress={() => applySettings(actionTarget, { muted: !actionTarget.muted })}
            >
              <Text style={{ color: theme.text, fontSize: 16 }}>
                {actionTarget.muted ? 'Включить уведомления' : 'Отключить уведомления'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 14, paddingHorizontal: 16 }}
              onPress={() => applySettings(actionTarget, { archived: !actionTarget.archived })}
            >
              <Text style={{ color: theme.text, fontSize: 16 }}>
                {actionTarget.archived ? 'Вернуть из архива' : 'В архив'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 14, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: theme.border }}
              onPress={() => setActionTarget(null)}
            >
              <Text style={{ color: theme.subText, fontSize: 16 }}>Отмена</Text>
            </TouchableOpacity>
          </View>
        )}
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  avatarText: { fontSize: 18, fontWeight: '700' },
  onlineDot: {
    position: 'absolute',
    right: 1,
    bottom: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#16a34a',
    borderWidth: 2,
  },
  topLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  bottomLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 3 },
  name: { fontSize: 16, flex: 1 },
  time: { fontSize: 12 },
  preview: { fontSize: 13, flex: 1 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  sep: { height: 1, marginLeft: 76 },
});
