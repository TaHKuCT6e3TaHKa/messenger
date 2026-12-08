// Сжатие фото перед загрузкой: длинная сторона не больше 1600 px, JPEG q=0.7.
// Так тратится меньше трафика и места на сервере, а для просмотра на телефоне
// качества достаточно.

import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

const MAX_SIDE = 1600;
const QUALITY = 0.7;

export type CompressedImage = { uri: string; width?: number; height?: number };

export async function compressImage(
  uri: string,
  width?: number,
  height?: number,
): Promise<CompressedImage> {
  try {
    const actions: Parameters<typeof manipulateAsync>[1] = [];

    if (width && height && Math.max(width, height) > MAX_SIDE) {
      actions.push(
        width >= height
          ? { resize: { width: MAX_SIDE } }
          : { resize: { height: MAX_SIDE } },
      );
    }

    const result = await manipulateAsync(uri, actions, {
      compress: QUALITY,
      format: SaveFormat.JPEG,
    });

    return { uri: result.uri, width: result.width, height: result.height };
  } catch {
    // Не удалось пережать — отправляем оригинал, чтобы отправка не сломалась.
    return { uri, width, height };
  }
}
