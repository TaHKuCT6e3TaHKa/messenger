import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { NTFY_HOST } from './config';
import { apiRegisterPushTopic } from './api';

const TOPIC_KEY = 'ntfy_topic';

function generateTopic(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let t = '';
  for (let i = 0; i < 32; i++) t += chars[Math.floor(Math.random() * chars.length)];
  return 'msg_' + t;
}

export async function getOrCreateTopic(): Promise<string> {
  let t = await SecureStore.getItemAsync(TOPIC_KEY);
  if (!t) { t = generateTopic(); await SecureStore.setItemAsync(TOPIC_KEY, t); }
  return t;
}

export async function registerPushTopic() {
  try { await apiRegisterPushTopic(await getOrCreateTopic()); return true; } catch { return false; }
}

export async function openNtfySubscription(): Promise<boolean> {
  if (!NTFY_HOST) return false;
  const topic = await getOrCreateTopic();
  const url = `ntfy://${NTFY_HOST}/${topic}`;
  const can = await Linking.canOpenURL(url).catch(() => false);
  if (!can) return false;
  try { await Linking.openURL(url); return true; } catch { return false; }
}

export async function isNtfyInstalled(): Promise<boolean> {
  if (!NTFY_HOST) return false;
  const topic = await getOrCreateTopic();
  return Linking.canOpenURL(`ntfy://${NTFY_HOST}/${topic}`).catch(() => false);
}