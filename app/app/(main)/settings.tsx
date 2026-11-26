import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';

import { useTheme } from '../../src/theme';
import { clearAuth, getUser, saveUser, User } from '../../src/auth';
import { disconnectSocket } from '../../src/socket';
import { apiGetMe, apiUpdateProfile, absoluteUrl } from '../../src/api';

export default function SettingsScreen() {
  const { theme, isDark, toggleTheme } = useTheme();
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const cached = await getUser();
        if (!cancelled) setUser(cached);
        try {
          const fresh = await apiGetMe();
          if (cancelled) return;
          setUser(fresh);
          await saveUser(fresh);
        } catch {
          // офлайн — показываем то, что есть в памяти
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  async function handleSave() {
    if (!user) return;
    const patch: { displayName?: string; bio?: string } = {};
    const trimmedName = name.trim();
    if (trimmedName && trimmedName !== user.displayName) patch.displayName = trimmedName;
    if (bio !== (user.bio ?? '')) patch.bio = bio;

    if (Object.keys(patch).length === 0) {
      setModalVisible(false);
      return;
    }

    setSaving(true);
    try {
      // Частичное обновление: раньше сервер получал avatarId:null и стирал аватар.
      const updated = await apiUpdateProfile(patch);
      setUser(updated);
      await saveUser(updated);
      setModalVisible(false);
    } catch (e) {
      Alert.alert('Ошибка', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function handleLogout() {
    Alert.alert('Выйти?', 'Вы выйдете из аккаунта', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Выйти',
        style: 'destructive',
        onPress: async () => {
          disconnectSocket();
          await clearAuth();
          router.replace('/(auth)/login');
        },
      },
    ]);
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <TouchableOpacity
        style={[s.profile, { borderBottomColor: theme.border }]}
        onPress={() => {
          setName(user?.displayName || '');
          setBio(user?.bio || '');
          setModalVisible(true);
        }}
      >
        <View style={[s.avatar, { backgroundColor: theme.bubbleOther }]}>
          {absoluteUrl(user?.avatarUrl) ? (
            <Image source={{ uri: absoluteUrl(user?.avatarUrl) as string }} style={{ width: '100%', height: '100%' }} />
          ) : (
            <Ionicons name="person" size={30} color={theme.text} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.name, { color: theme.text }]}>{user?.displayName || 'Загрузка…'}</Text>
          <Text style={[s.sub, { color: theme.subText }]}>@{user?.username}</Text>
          {!!user?.bio && (
            <Text numberOfLines={2} style={[s.sub, { color: theme.subText, marginTop: 4 }]}>
              {user.bio}
            </Text>
          )}
          {user?.isAdmin && (
            <Text style={{ color: theme.icon, fontSize: 12, marginTop: 4, fontWeight: '600' }}>
              администратор общего чата
            </Text>
          )}
        </View>
        <Ionicons name="pencil" size={20} color={theme.icon} />
      </TouchableOpacity>

      <View style={{ marginTop: 20 }}>
        <View style={[s.row, { borderBottomColor: theme.border }]}>
          <Ionicons
            name={isDark ? 'moon' : 'sunny'}
            size={24}
            color={theme.icon}
            style={{ marginRight: 12 }}
          />
          <Text style={[s.rowText, { color: theme.text }]}>Тёмная тема</Text>
          <Switch
            value={isDark}
            onValueChange={toggleTheme}
            trackColor={{ false: theme.border, true: theme.icon }}
          />
        </View>
      </View>

      <TouchableOpacity
        style={[s.row, { marginTop: 30, borderBottomColor: theme.border }]}
        onPress={handleLogout}
      >
        <Ionicons name="log-out-outline" size={24} color={theme.danger} style={{ marginRight: 12 }} />
        <Text style={[s.rowText, { color: theme.danger }]}>Выйти из аккаунта</Text>
      </TouchableOpacity>

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={[s.modalBg, { backgroundColor: theme.overlay }]}>
          <View style={[s.modalBox, { backgroundColor: theme.header }]}>
            <Text style={[s.modalTitle, { color: theme.text }]}>Профиль</Text>

            <Text style={[s.label, { color: theme.subText }]}>Имя</Text>
            <TextInput
              style={[s.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bubbleOther }]}
              value={name}
              onChangeText={setName}
              placeholder="Введите имя"
              placeholderTextColor={theme.subText}
              maxLength={64}
              editable={!saving}
            />

            <Text style={[s.label, { color: theme.subText }]}>О себе</Text>
            <TextInput
              style={[
                s.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.bubbleOther, height: 72 },
              ]}
              value={bio}
              onChangeText={setBio}
              placeholder="Пара слов о себе"
              placeholderTextColor={theme.subText}
              maxLength={200}
              multiline
              editable={!saving}
            />

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 15 }}>
              <TouchableOpacity onPress={() => setModalVisible(false)} style={{ padding: 10 }}>
                <Text style={{ color: theme.subText, fontSize: 16 }}>Отмена</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSave} style={{ padding: 10 }} disabled={saving}>
                {saving ? (
                  <ActivityIndicator color={theme.icon} />
                ) : (
                  <Text style={{ color: theme.icon, fontSize: 16, fontWeight: 'bold' }}>Сохранить</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', padding: 20, borderBottomWidth: 1, gap: 16 },
  avatar: { width: 60, height: 60, borderRadius: 30, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  name: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 13, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1 },
  rowText: { flex: 1, fontSize: 16 },
  modalBg: { flex: 1, justifyContent: 'center', padding: 20 },
  modalBox: { borderRadius: 12, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 10 },
  label: { fontSize: 13, marginBottom: 5, marginTop: 10 },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
});
