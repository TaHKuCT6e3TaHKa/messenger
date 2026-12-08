import React, { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';

import { ThemeProvider, useTheme } from '../src/theme';
import { setUnauthorizedHandler } from '../src/api';
import { clearAuth, getToken } from '../src/auth';
import { disconnectSocket } from '../src/socket';
import { setupNotificationHandling } from '../src/push';

function RootContent() {
  const router = useRouter();
  const { isDark } = useTheme();

  // Истёкший токен теперь приводит к разлогину, а не к «тихо ничего не работает».
  useEffect(() => {
    setUnauthorizedHandler(() => {
      disconnectSocket();
      clearAuth()
        .catch(() => {})
        .finally(() => router.replace('/(auth)/login'));
    });
    return () => setUnauthorizedHandler(null);
  }, [router]);

  // Нажатие на push-уведомление открывает нужный чат.
  useEffect(() => {
    const dispose = setupNotificationHandling((chatId) => {
      // Небольшая задержка нужна при холодном старте: навигация монтируется после первого рендера.
      setTimeout(async () => {
        const token = await getToken();
        if (!token) {
          router.replace('/(auth)/login');
          return;
        }
        router.push(`/chat/${chatId}`);
      }, 400);
    });
    return dispose;
  }, [router]);

  // Диплинк из уведомления открывается только для авторизованного пользователя.
  useEffect(() => {
    let cancelled = false;

    const openFromUrl = async (url: string) => {
      // Приглашение в группу: messenger://join/<code>
      const joinMatch = url.match(/messenger:\/\/join\/(.+)/);
      if (joinMatch?.[1]) {
        const code = decodeURIComponent(joinMatch[1]);
        const token = await getToken();
        if (cancelled) return;
        if (!token) {
          router.replace('/(auth)/login');
          return;
        }
        router.push(`/join/${code}`);
        return;
      }

      const match = url.match(/messenger:\/\/chat\/(.+)/);
      if (!match?.[1]) return;
      const chatId = decodeURIComponent(match[1]);
      const token = await getToken();
      if (cancelled) return;
      if (!token) {
        router.replace('/(auth)/login');
        return;
      }
      router.push(`/chat/${chatId}`);
    };

    Linking.getInitialURL()
      .then((url) => {
        if (url) openFromUrl(url);
      })
      .catch(() => {});

    const subscription = Linking.addEventListener('url', (event) => {
      openFromUrl(event.url);
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [router]);

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(main)" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="chat/info/[id]" />
        <Stack.Screen name="search" />
        <Stack.Screen name="forward" />
        <Stack.Screen name="group/new" />
        <Stack.Screen name="join/[code]" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <RootContent />
    </ThemeProvider>
  );
}
