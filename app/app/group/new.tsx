import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiCreateGroup, apiGetUsers, Contact } from '../../src/api';
import { getUser } from '../../src/auth';
import { useTheme } from '../../src/theme';

export default function NewGroupScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [name, setName] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [me, users] = await Promise.all([getUser(), apiGetUsers()]);
        setContacts(users.filter((user) => user.id !== me?.id));
      } catch (e) {
        Alert.alert('Ошибка', (e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const toggle = useCallback((id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const create = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Нужно название группы');
      return;
    }
    setCreating(true);
    try {
      const group = await apiCreateGroup({ name: trimmed, memberIds: [...selected] });
      router.replace({ pathname: '/chat/[id]', params: { id: group.id } });
    } catch (e) {
      Alert.alert('Не удалось создать группу', (e as Error).message);
      setCreating(false);
    }
  }, [name, selected]);

  const canCreate = useMemo(() => name.trim().length > 0 && !creating, [creating, name]);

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
          Новая группа
        </Text>
        <TouchableOpacity onPress={create} disabled={!canCreate} style={{ padding: 8 }} hitSlop={8}>
          {creating ? (
            <ActivityIndicator color={theme.icon} />
          ) : (
            <Text style={{ color: canCreate ? theme.icon : theme.subText, fontSize: 16, fontWeight: '600' }}>
              Создать
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <View style={{ padding: 16, gap: 10 }}>
        <TextInput
          style={{
            borderWidth: 1,
            borderRadius: 10,
            paddingHorizontal: 14,
            paddingVertical: 12,
            fontSize: 16,
            color: theme.text,
            borderColor: theme.border,
            backgroundColor: theme.inputBg,
          }}
          placeholder="Название группы"
          placeholderTextColor={theme.subText}
          value={name}
          onChangeText={setName}
          maxLength={64}
          autoFocus
        />
        <Text style={{ color: theme.subText, fontSize: 12 }}>
          Выбрано участников: {selected.size}
        </Text>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 24 }} color={theme.icon} />
      ) : (
        <FlatList
          data={contacts}
          keyExtractor={(contact) => contact.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const isSelected = selected.has(item.id);
            return (
              <TouchableOpacity
                onPress={() => toggle(item.id)}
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
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: theme.bubbleOther,
                  }}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 17 }}>
                    {item.displayName?.[0]?.toUpperCase() ?? '?'}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.text, fontSize: 16 }}>{item.displayName}</Text>
                  <Text style={{ color: theme.subText, fontSize: 12 }}>@{item.username}</Text>
                </View>
                <Ionicons
                  name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={24}
                  color={isSelected ? theme.icon : theme.subText}
                />
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
              Других пользователей пока нет — группу можно создать и позже добавить участников.
            </Text>
          }
        />
      )}
    </View>
  );
}
