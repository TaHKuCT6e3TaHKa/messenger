import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';

import { apiLogin } from '../../src/api';
import { saveAuth } from '../../src/auth';
import { connectSocket } from '../../src/socket';
import { ensurePushRegistered } from '../../src/push';
import { useTheme } from '../../src/theme';

export default function LoginScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onLogin() {
    if (busy) return;
    if (!username.trim() || !password) {
      setError('Введите логин и пароль');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { token, user } = await apiLogin(username.trim(), password);
      await saveAuth(token, user);
      connectSocket(token);
      // Регистрация топика не должна задерживать переход.
      ensurePushRegistered().catch(() => {});
      router.replace('/(main)/chats');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={[s.container, { backgroundColor: theme.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={s.box}>
        <Text style={[s.title, { color: theme.text }]}>Мессенджер</Text>
        <Text style={[s.subtitle, { color: theme.subText }]}>Вход</Text>

        <TextInput
          style={[s.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.inputBg }]}
          placeholder="Логин"
          placeholderTextColor={theme.subText}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          value={username}
          onChangeText={setUsername}
          editable={!busy}
        />
        <TextInput
          style={[s.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.inputBg }]}
          placeholder="Пароль"
          placeholderTextColor={theme.subText}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={onLogin}
          value={password}
          onChangeText={setPassword}
          editable={!busy}
        />

        {!!error && <Text style={[s.error, { color: theme.danger }]}>{error}</Text>}

        <TouchableOpacity
          style={[s.btn, { backgroundColor: theme.icon }]}
          onPress={onLogin}
          disabled={busy}
        >
          {busy ? <ActivityIndicator color={theme.onAccent} /> : <Text style={[s.btnText, { color: theme.onAccent }]}>Войти</Text>}
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push('/(auth)/register')} disabled={busy}>
          <Text style={[s.link, { color: theme.icon }]}>Нет аккаунта? Зарегистрироваться</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24 },
  box: { gap: 12 },
  title: { fontSize: 28, fontWeight: '700', textAlign: 'center' },
  subtitle: { fontSize: 16, textAlign: 'center', marginBottom: 24 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  error: { fontSize: 13, textAlign: 'center' },
  btn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  btnText: { fontSize: 16, fontWeight: '600' },
  link: { textAlign: 'center', marginTop: 16 },
});
