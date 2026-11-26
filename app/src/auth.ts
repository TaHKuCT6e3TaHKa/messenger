// Хранение сессии: токен и профиль.
// Токен кэшируется в памяти: раньше api.ts ходил в SecureStore (Keystore/Keychain)
// перед каждым HTTP-запросом.

import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';

export type User = {
  id: string;
  username: string;
  displayName: string;
  bio?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  isAdmin?: boolean;
  lastSeen?: number;
};

let cachedToken: string | null = null;
let tokenLoaded = false;
let cachedUser: User | null = null;

export async function getToken(): Promise<string | null> {
  if (!tokenLoaded) {
    cachedToken = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
    tokenLoaded = true;
  }
  return cachedToken;
}

export function getCachedToken(): string | null {
  return cachedToken;
}

export async function saveAuth(token: string, user: User) {
  cachedToken = token;
  cachedUser = user;
  tokenLoaded = true;
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
}

export async function getUser(): Promise<User | null> {
  if (cachedUser) return cachedUser;
  const raw = await SecureStore.getItemAsync(USER_KEY).catch(() => null);
  if (!raw) return null;
  try {
    cachedUser = JSON.parse(raw) as User;
    return cachedUser;
  } catch {
    return null;
  }
}

export async function saveUser(user: User) {
  cachedUser = user;
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
}

export async function clearAuth() {
  cachedToken = null;
  cachedUser = null;
  tokenLoaded = true;
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {}),
    SecureStore.deleteItemAsync(USER_KEY).catch(() => {}),
  ]);
}
