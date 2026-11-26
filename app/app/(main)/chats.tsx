import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { apiGetChatInfo, apiGetUsers, Contact } from '../../src/api';
import { getToken, getUser, User } from '../../src/auth';
import { connectSocket } from '../../src/socket';
import { registerPushTopic } from '../../src/push';
import { useTheme, Theme } from '../../src/theme';

const GroupRow = memo(function GroupRow({
  name,
  theme,
  onPress,
}: {
  name: string;
  theme: Theme;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={s.row} onPress={onPress}>
      <View style={[s.avatar, { backgroundColor: theme.icon }]}>
        <Ionicons name="people" size={22} color={theme.onAccent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[s.name, { color: theme.text }]}>{name}</Text>
        <Text style={[s.sub, { color: theme.subText }]}>Все участники</Text>
      </View>
    </TouchableOpacity>
  );
});

const ContactRow = memo(function ContactRow({
  item,
  theme,
  onPress,
}: {
  item: Contact;
  theme: Theme;
  onPress: (id: string) => void;
}) {
  return (
    <TouchableOpacity style={s.row} onPress={() => onPress(item.id)}>
      <View style={[s.avatar, { backgroundColor: theme.bubbleOther }]}>
        <Text style={[s.avatarText, { color: theme.text }]}>
          {item.displayName?.[0]?.toUpperCase() ?? '?'}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[s.name, { color: theme.text }]}>{item.displayName}</Text>
        <Text style={[s.sub, { color: item.online ? theme.online : theme.subText }]}>
          {item.online ? 'онлайн' : item.bio || 'оффлайн'}
        </Text>
      </View>
      {item.isAdmin && (
        <View style={[s.badge, { backgroundColor: theme.quoteBackground }]}>
          <Text style={{ color: theme.icon, fontSize: 11, fontWeight: '600' }}>админ</Text>
        </View>
      )}
    </TouchableOpacity>
  );
});

export default function ChatsScreen() {
  const router = useRouter();
  const { theme } = useTheme();

  const [me, setMe] = useState<User | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groupName, setGroupName] = useState('Общий чат');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [user, users, info] = await Promise.all([
        getUser(),
        apiGetUsers(),
        apiGetChatInfo('group').catch(() => null),
      ]);
      setMe(user);
      setContacts(users);
      if (info?.name) setGroupName(info.name);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Один запрос на появление экрана (раньше было два: mount + focus) и только
  // регистрация push-топика, без повторной загрузки всего списка.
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

      // Присутствие обновляем точечно: раньше на каждое событие любого пользователя
      // перезагружался весь список вместе с названием группы.
      const onPresence = ({ userId, online }: { userId: string; online: boolean }) => {
        setContacts((previous) =>
          previous.map((contact) => (contact.id === userId ? { ...contact, online } : contact)),
        );
      };
      socket.on('presence', onPresence);
      detach = () => socket.off('presence', onPresence);

      registerPushTopic().catch(() => {});
    })();

    return () => {
      cancelled = true;
      detach?.();
    };
  }, []);

  const openDm = useCallback(
    (otherId: string) => {
      if (!me) return;
      // Разделитель «.»: «_» встречается в идентификаторах nanoid.
      router.push(`/chat/dm_${[me.id, otherId].sort().join('.')}`);
    },
    [me, router],
  );

  const data = useMemo(() => contacts.filter((contact) => contact.id !== me?.id), [contacts, me?.id]);

  const renderItem = useCallback(
    ({ item }: { item: Contact }) => <ContactRow item={item} theme={theme} onPress={openDm} />,
    [openDm, theme],
  );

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

      <FlatList
        data={data}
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
        ListHeaderComponent={<GroupRow name={groupName} theme={theme} onPress={() => router.push('/chat/group')} />}
        ListEmptyComponent={
          <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
            Пока нет других пользователей
          </Text>
        }
        ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: theme.border }]} />}
      />
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  avatarText: { fontSize: 18, fontWeight: '700' },
  name: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 12 },
  sep: { height: 1, marginLeft: 72 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
});
