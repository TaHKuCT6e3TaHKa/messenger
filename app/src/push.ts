import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { apiRegisterPushToken } from './api';

// Канал, который сервер указывает в FCM-сообщении (android.notification.channelId).
const CHANNEL_ID = 'messages';

// Регистрация устройства для push: разрешение, канал, FCM-токен и отправка на сервер.
// Вызывается после входа и при открытии списка чатов — повторный вызов безопасен.
export async function ensurePushRegistered(): Promise<boolean> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Сообщения',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#2563EB',
      });
    }

    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== 'granted') {
      const asked = await Notifications.requestPermissionsAsync();
      status = asked.status;
    }
    if (status !== 'granted') return false;

    const token = await Notifications.getDevicePushTokenAsync();
    const value = typeof token?.data === 'string' ? token.data : '';
    if (!value) return false;

    await apiRegisterPushToken(value);
    return true;
  } catch (e) {
    console.warn('[push] register failed:', e);
    return false;
  }
}

// Обработка нажатия на уведомление: открываем нужный чат.
// Возвращает функцию отписки.
export function setupNotificationHandling(onOpenChat: (chatId: string) => void): () => void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  // Один и тот же ответ может прийти дважды: из слушателя и из «последнего ответа».
  const handled = new Set<string>();

  const handle = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    const id = response.notification.request.identifier;
    if (handled.has(id)) return;
    handled.add(id);

    const data = response.notification.request.content.data as Record<string, unknown> | undefined;
    const chatId = typeof data?.chatId === 'string' ? data.chatId : '';
    if (chatId) onOpenChat(chatId);
  };

  const subscription = Notifications.addNotificationResponseReceivedListener(handle);

  // Холодный старт: приложение запущено тапом по уведомлению — слушатель ещё не был подписан.
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      handle(response);
      return Notifications.clearLastNotificationResponseAsync();
    })
    .catch(() => {});

  return () => subscription.remove();
}
