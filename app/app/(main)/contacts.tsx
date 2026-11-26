import React, { memo, useCallback, useMemo, useState } from 'react';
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

import { apiGetUsers, Contact } from '../../src/api';
import { getUser, User } from '../../src/auth';
import { useTheme, Theme } from '../../src/theme';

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
        <Text style={[s.sub, { color: theme.subText }]}>@{item.username}</Text>
        {!!item.bio && (
          <Text numberOfLines={1} style={[s.sub, { color: theme.subText }]}>
            {item.bio}
          </Text>
        )}
      </View>
      <Text style={[s.status, { color: item.online ? theme.online : theme.subText }]}>
        {item.online ? 'онлайн' : 'оффлайн'}
      </Text>
    </TouchableOpacity>
  );
});

export default function ContactsScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const [me, setMe] = useState<User | null>(null);
  const [list, setList] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [user, users] = await Promise.all([getUser(), apiGetUsers()]);
      setMe(user);
      setList(users);
      setError(null);
    } catch (e) {
      // Раньше ошибка молча превращалась в «Пока нет других пользователей».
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

  const openDm = useCallback(
    (otherId: string) => {
      if (!me) return;
      router.push(`/chat/dm_${[me.id, otherId].sort().join('.')}`);
    },
    [me, router],
  );

  const data = useMemo(() => list.filter((contact) => contact.id !== me?.id), [list, me?.id]);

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
    <FlatList
      style={{ backgroundColor: theme.background }}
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
      ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: theme.border }]} />}
      ListHeaderComponent={
        error ? (
          <TouchableOpacity onPress={load} style={{ backgroundColor: theme.quoteBackground, padding: 10 }}>
            <Text style={{ color: theme.danger, textAlign: 'center', fontSize: 12 }}>
              {error} · нажмите, чтобы повторить
            </Text>
          </TouchableOpacity>
        ) : undefined
      }
      ListEmptyComponent={
        <Text style={[s.empty, { color: theme.subText }]}>Пока нет других пользователей</Text>
      }
    />
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  avatar: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  avatarText: { fontSize: 18, fontWeight: '700' },
  name: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 12 },
  status: { fontSize: 12 },
  sep: { height: 1, marginLeft: 72 },
  empty: { textAlign: 'center', padding: 24 },
});
