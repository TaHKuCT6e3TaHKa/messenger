// Черновики сообщений: текст сохраняется при выходе из чата и восстанавливается.
// Используем SecureStore (другого хранилища в проекте нет), запись с дебаунсом,
// чтобы не дёргать Keystore на каждое нажатие.

import * as SecureStore from 'expo-secure-store';

const cache = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const storageKey = (chatId: string) => `draft:${chatId}`;

export async function loadDraft(chatId: string): Promise<string> {
  const cached = cache.get(chatId);
  if (cached !== undefined) return cached;
  const stored = await SecureStore.getItemAsync(storageKey(chatId)).catch(() => null);
  const value = stored ?? '';
  cache.set(chatId, value);
  return value;
}

export function saveDraft(chatId: string, text: string) {
  cache.set(chatId, text);
  const existing = timers.get(chatId);
  if (existing) clearTimeout(existing);

  timers.set(
    chatId,
    setTimeout(() => {
      timers.delete(chatId);
      const value = cache.get(chatId) ?? '';
      const write = value
        ? SecureStore.setItemAsync(storageKey(chatId), value)
        : SecureStore.deleteItemAsync(storageKey(chatId));
      write.catch(() => {});
    }, 400),
  );
}

export async function clearDraft(chatId: string) {
  cache.set(chatId, '');
  const existing = timers.get(chatId);
  if (existing) clearTimeout(existing);
  timers.delete(chatId);
  await SecureStore.deleteItemAsync(storageKey(chatId)).catch(() => {});
}
