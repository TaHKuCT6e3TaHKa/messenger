import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
} from 'react-native';
import { useRouter } from 'expo-router';

import { apiRegister } from '../../src/api';
import { saveAuth } from '../../src/auth';
import { connectSocket } from '../../src/socket';
import { ensurePushRegistered } from '../../src/push';
import { useTheme } from '../../src/theme';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;

export default function RegisterScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function validate(): string | null {
    if (!USERNAME_RE.test(username.trim())) return 'Логин: 3–32 символа, латиница, цифры или _';
    if (password.length < 6) return 'Пароль минимум 6 символов';
    if (password !== password2) return 'Пароли не совпадают';
    return null;
  }

  async function onRegister() {
    if (busy) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { token, user } = await apiRegister(
        username.trim(),
        password,
        displayName.trim() || username.trim(),
      );
      await saveAuth(token, user);
      connectSocket(token);
      ensurePushRegistered().catch(() => {});
      router.replace('/(main)/chats');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const inputStyle = [
    s.input,
    { color: theme.text, borderColor: theme.border, backgroundColor: theme.inputBg },
  ];

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
        <Text style={[s.title, { color: theme.text }]}>Создать аккаунт</Text>

        <TextInput
          style={inputStyle}
          placeholder="Логин (латиница/цифры)"
          placeholderTextColor={theme.subText}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username-new"
          textContentType="username"
          value={username}
          onChangeText={setUsername}
          editable={!busy}
        />
        <TextInput
          style={inputStyle}
          placeholder="Как вас зовут"
          placeholderTextColor={theme.subText}
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={64}
          editable={!busy}
        />
        <TextInput
          style={inputStyle}
          placeholder="Пароль (мин. 6)"
          placeholderTextColor={theme.subText}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          value={password}
          onChangeText={setPassword}
          editable={!busy}
        />
        <TextInput
          style={inputStyle}
          placeholder="Повторите пароль"
          placeholderTextColor={theme.subText}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={onRegister}
          value={password2}
          onChangeText={setPassword2}
          editable={!busy}
        />

        {!!error && <Text style={[s.error, { color: theme.danger }]}>{error}</Text>}

        <TouchableOpacity style={[s.btn, { backgroundColor: theme.icon }]} onPress={onRegister} disabled={busy}>
          {busy ? (
            <ActivityIndicator color={theme.onAccent} />
          ) : (
            <Text style={[s.btnText, { color: theme.onAccent }]}>Зарегистрироваться</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.back()} disabled={busy}>
          <Text style={[s.link, { color: theme.icon }]}>Уже есть аккаунт? Войти</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 26, fontWeight: '700', textAlign: 'center', marginBottom: 16 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  error: { fontSize: 13, textAlign: 'center' },
  btn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  btnText: { fontSize: 16, fontWeight: '600' },
  link: { textAlign: 'center', marginTop: 16 },
});
