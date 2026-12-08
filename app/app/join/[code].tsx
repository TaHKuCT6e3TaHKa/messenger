import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiJoinGroup } from '../../src/api';
import { useTheme } from '../../src/theme';

export default function JoinGroupScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    (async () => {
      try {
        const result = await apiJoinGroup(String(code));
        router.replace({ pathname: '/chat/[id]', params: { id: result.chatId } });
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [code]);

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
        paddingTop: insets.top + 24,
        backgroundColor: theme.background,
      }}
    >
      {error ? (
        <>
          <Text style={{ color: theme.danger, textAlign: 'center', marginBottom: 16 }}>{error}</Text>
          <TouchableOpacity onPress={() => router.replace('/(main)/chats')}>
            <Text style={{ color: theme.icon, fontSize: 16 }}>К списку чатов</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <ActivityIndicator size="large" color={theme.icon} />
          <Text style={{ color: theme.subText, marginTop: 12 }}>Вступаем в группу…</Text>
        </>
      )}
    </View>
  );
}
