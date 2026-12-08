// Превью ссылок: первая ссылка в сообщении -> заголовок, описание, картинка.
// Разбираем на клиенте: серверу не нужен исходящий HTTP (и риск SSRF), а кэш
// в памяти избавляет от повторных запросов при прокрутке.

export type LinkPreview = {
  url: string;
  host: string;
  title: string;
  description: string | null;
  image: string | null;
};

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/i;
const MAX_HTML_BYTES = 500_000;
const TIMEOUT_MS = 6000;

const cache = new Map<string, LinkPreview | null>();

export function firstUrlIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(URL_RE);
  return match ? match[0].replace(/[.,;:!?)]+$/, '') : null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function readMeta(html: string, property: string): string | null {
  const tag = html.match(
    new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]*>`, 'i'),
  )?.[0];
  if (!tag) return null;
  const content = tag.match(/content=["']([^"']*)["']/i)?.[1];
  const value = content ? decodeEntities(content).trim() : '';
  return value || null;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export async function getLinkPreview(url: string): Promise<LinkPreview | null> {
  if (cache.has(url)) return cache.get(url) ?? null;
  // Помечаем «в процессе», чтобы повторный рендер не делал второй запрос.
  cache.set(url, null);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    if (!response.ok) return null;

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return null;

    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_HTML_BYTES) return null;

    const html = await response.text();
    if (html.length > MAX_HTML_BYTES) return null;

    const title =
      readMeta(html, 'og:title') ||
      decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || '');
    const description = readMeta(html, 'og:description') || readMeta(html, 'description');
    let image = readMeta(html, 'og:image');
    if (image && !/^https?:\/\//i.test(image)) image = null;

    const host = safeHost(url);
    if (!title && !description && !image) return null;

    const preview: LinkPreview = { url, host, title: title || host, description, image };
    cache.set(url, preview);
    return preview;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
