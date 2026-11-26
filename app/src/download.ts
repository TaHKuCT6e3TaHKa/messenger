// Скачивание вложения и передача его в системное «Поделиться».

import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { API_URL } from './config';

function toAbsoluteUrl(pathOrUrl: string): string {
  return pathOrUrl.startsWith('http') ? pathOrUrl : `${API_URL}${pathOrUrl}`;
}

function sanitizeName(name: string): string {
  const cleaned = (name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return (cleaned || 'file').slice(0, 120);
}

export async function downloadAndShare(pathOrUrl: string, fileName: string): Promise<void> {
  // Раньше файл сохранялся как «document» без расширения, и система не могла его открыть.
  const destination = `${FileSystem.cacheDirectory}${sanitizeName(fileName)}`;
  const result = await FileSystem.downloadAsync(toAbsoluteUrl(pathOrUrl), destination);
  if (result.status !== 200) throw new Error('Не удалось скачать файл');
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(result.uri);
  }
}
