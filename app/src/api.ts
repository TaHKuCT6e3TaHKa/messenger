import { API_URL } from './config';
import { getToken } from './auth';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Единый обработчик протухшей сессии: раньше при истёкшем токене приложение просто
// переставало работать, пока пользователь не выйдет вручную.
let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

const DEFAULT_TIMEOUT_MS = 15_000;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  timeoutMs?: number;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {};
    if (auth) {
      const token = await getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });

    const text = await response.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (response.status === 401 && auth) {
      unauthorizedHandler?.();
      throw new ApiError('Сессия истекла, войдите заново', 401);
    }
    if (!response.ok) {
      throw new ApiError(data?.error || `Ошибка ${response.status}`, response.status);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if ((error as Error)?.name === 'AbortError') {
      throw new ApiError('Сервер не отвечает', 0);
    }
    throw new ApiError('Нет соединения с сервером', 0);
  } finally {
    clearTimeout(timer);
  }
}

export type User = {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarId: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
};

export type Contact = User & {
  online: boolean;
  lastSeen: number;
};

export type MessageType = 'text' | 'image' | 'video' | 'file' | 'audio';
export type MessageStatus = 'sending' | 'sent' | 'read' | 'failed';

export type Reaction = { emoji: string; count: number; mine: boolean };

export type Message = {
  id: string;
  clientId?: string;
  albumId?: string;
  senderId: string;
  senderName: string;
  senderAvatarId: string | null;
  senderAvatarUrl?: string | null;
  chatId: string;
  type: MessageType;
  text: string | null;
  fileId: string | null;
  fileUrl?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSize?: number | null;
  fileWidth?: number | null;
  fileHeight?: number | null;
  // Локальный URI выбранного файла: позволяет показать превью сразу,
  // не дожидаясь загрузки на сервер и обратного скачивания.
  localUri?: string | null;
  duration?: number;
  replyToId: string | null;
  replyTo: { senderName: string; text: string } | null;
  editedAt?: number | null;
  forwardFromId?: string | null;
  forwardFromName?: string | null;
  pinnedAt?: number | null;
  reactions?: Reaction[];
  status: MessageStatus;
  createdAt: number;
  error?: string;
};

export type MediaItem = {
  id: string;
  type: MessageType;
  fileId: string | null;
  fileUrl: string | null;
  fileName: string | null;
  fileMime: string | null;
  fileSize: number | null;
  fileWidth?: number | null;
  fileHeight?: number | null;
  createdAt: number;
  senderName: string;
};

export type ChatSummary = {
  id: string;
  type: 'group' | 'dm';
  name: string;
  avatarId: string | null;
  avatarUrl: string | null;
  peerId: string | null;
  online: boolean;
  lastSeen: number;
  unread: number;
  lastActivityAt: number;
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  lastMessage: {
    id: string;
    type: MessageType;
    text: string | null;
    preview: string;
    senderId: string;
    senderName: string;
    createdAt: number;
    isMine: boolean;
  } | null;
};

export type ChatMember = {
  id: string;
  displayName: string;
  avatarId: string | null;
  avatarUrl: string | null;
  isAdmin?: boolean;
  role?: GroupRole;
  online: boolean;
};

export type GroupRole = 'owner' | 'admin' | 'member';

export type ChatInfo = {
  type: 'group' | 'dm';
  id: string;
  name: string;
  description?: string;
  bio?: string;
  username?: string;
  avatarId: string | null;
  avatarUrl: string | null;
  online?: boolean;
  lastSeen?: number;
  peerId?: string | null;
  canEdit: boolean;
  myRole?: GroupRole;
  canManageMembers?: boolean;
  canDelete?: boolean;
  members?: ChatMember[];
};

type AuthResponse = { token: string; user: User };

export function apiRegister(username: string, password: string, displayName: string) {
  return request<AuthResponse>('/api/auth/register', {
    method: 'POST',
    auth: false,
    body: { username, password, displayName },
  });
}

export function apiLogin(username: string, password: string) {
  return request<AuthResponse>('/api/auth/login', {
    method: 'POST',
    auth: false,
    body: { username, password },
  });
}

export function apiGetUsers() {
  return request<Contact[]>('/api/users');
}

export function apiGetMe() {
  return request<Contact>('/api/users/me');
}

export function apiGetMessages(chatId: string, options: { before?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.before) params.set('before', String(options.before));
  const query = params.toString();
  return request<Message[]>(`/api/messages/${encodeURIComponent(chatId)}${query ? `?${query}` : ''}`);
}

export function apiUpdateProfile(patch: {
  displayName?: string;
  bio?: string;
  avatarId?: string | null;
}) {
  return request<Contact>('/api/users/me', { method: 'PUT', body: patch });
}

export function apiGetChatInfo(chatId: string) {
  return request<ChatInfo>(`/api/chats/${encodeURIComponent(chatId)}/info`);
}

export function apiUpdateGroup(name: string, description: string, avatarId: string | null) {
  return request<{ ok: true }>('/api/chats/group', {
    method: 'PUT',
    body: { name, description, avatarId },
  });
}

export function apiGetChatMedia(chatId: string) {
  return request<MediaItem[]>(`/api/chats/${encodeURIComponent(chatId)}/media`);
}

// Список чатов: последнее сообщение и непрочитанные.
export function apiGetChats() {
  return request<ChatSummary[]>('/api/chats');
}

// Личные настройки чата: закрепить, отключить уведомления, в архив.
export function apiUpdateChatSettings(
  chatId: string,
  patch: { pinned?: boolean; muted?: boolean; archived?: boolean },
) {
  return request<{ ok: true; pinned: number; muted: number; archived: number }>(
    `/api/chats/${encodeURIComponent(chatId)}/settings`,
    { method: 'PUT', body: patch },
  );
}

// Закреплённые сообщения чата.
export function apiGetPinned(chatId: string) {
  return request<Message[]>(`/api/messages/${encodeURIComponent(chatId)}/pinned`);
}

// Поиск: по всем чатам или по одному.
export function apiSearch(query: string, chatId?: string) {
  const params = new URLSearchParams({ q: query });
  if (chatId) params.set('chatId', chatId);
  return request<Message[]>(`/api/search?${params.toString()}`);
}

// --- Группы ---

export function apiCreateGroup(body: {
  name: string;
  description?: string;
  avatarId?: string | null;
  memberIds?: string[];
}) {
  return request<ChatInfo>('/api/groups', { method: 'POST', body });
}

export function apiUpdateGroupInfo(
  chatId: string,
  patch: { name?: string; description?: string; avatarId?: string | null },
) {
  return request<ChatInfo>(`/api/groups/${encodeURIComponent(chatId)}`, { method: 'PUT', body: patch });
}

export function apiAddGroupMember(chatId: string, userId: string) {
  return request<ChatInfo>(`/api/groups/${encodeURIComponent(chatId)}/members`, {
    method: 'POST',
    body: { userId },
  });
}

export function apiRemoveGroupMember(chatId: string, userId: string) {
  return request<ChatInfo>(
    `/api/groups/${encodeURIComponent(chatId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
}

export function apiSetGroupRole(chatId: string, userId: string, role: 'admin' | 'member') {
  return request<ChatInfo>(
    `/api/groups/${encodeURIComponent(chatId)}/members/${encodeURIComponent(userId)}`,
    { method: 'PATCH', body: { role } },
  );
}

export function apiLeaveGroup(chatId: string) {
  return request<{ ok: true; deleted?: boolean }>(
    `/api/groups/${encodeURIComponent(chatId)}/leave`,
    { method: 'POST' },
  );
}

export function apiDeleteGroup(chatId: string) {
  return request<{ ok: true }>(`/api/groups/${encodeURIComponent(chatId)}`, { method: 'DELETE' });
}

export function apiCreateGroupInvite(chatId: string) {
  return request<{ code: string; link: string }>(
    `/api/groups/${encodeURIComponent(chatId)}/invites`,
    { method: 'POST' },
  );
}

export function apiJoinGroup(code: string) {
  return request<{ chatId: string; name: string }>('/api/groups/join', {
    method: 'POST',
    body: { code },
  });
}

export function apiRegisterPushTopic(topic: string) {
  return request<{ ok: true }>('/api/push/register', { method: 'POST', body: { topic } });
}

// FCM-токен устройства для push-уведомлений.
export function apiRegisterPushToken(token: string) {
  return request<{ ok: true }>('/api/push/fcm', { method: 'POST', body: { token } });
}

export type UploadResult = { id: string; name: string; mime: string; size: number; url?: string };

export function apiUploadFile(
  uri: string,
  name: string,
  mime: string,
  onProgress?: (progress: number) => void,
  dimensions?: { width: number; height: number },
  timeoutMs = 120_000,
): Promise<UploadResult> {
  return new Promise(async (resolve, reject) => {
    const token = await getToken();
    const xhr = new XMLHttpRequest();
    let settled = false;

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new ApiError(message, 0));
    };

    const timer = setTimeout(() => {
      xhr.abort();
      fail('Загрузка прервана по таймауту');
    }, timeoutMs);

    xhr.open('POST', `${API_URL}/api/uploads`);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = timeoutMs;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };

    xhr.onload = () => {
      if (settled) return;
      let parsed: any = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed) {
        settled = true;
        clearTimeout(timer);
        resolve(parsed as UploadResult);
      } else if (xhr.status === 401) {
        unauthorizedHandler?.();
        fail('Сессия истекла, войдите заново');
      } else {
        // Показываем и текст сервера, и код: по одному «не удалось» невозможно
        // понять, что случилось (413 от лимита, 403, 500).
        fail(parsed?.error ? `${parsed.error} (${xhr.status})` : `Не удалось загрузить файл (HTTP ${xhr.status})`);
      }
    };
    xhr.onerror = () => fail('Сеть недоступна: проверьте подключение к серверу');
    xhr.ontimeout = () => fail('Сервер не ответил вовремя');
    xhr.onabort = () => fail('Загрузка отменена');

    const form = new FormData();
    // Размеры передаём до файла: сервер сохранит их в загрузке, чтобы собеседник
    // увидел правильные пропорции без дополнительного запроса за размером.
    if (dimensions) {
      form.append('width', String(Math.round(dimensions.width)));
      form.append('height', String(Math.round(dimensions.height)));
    }
    form.append('file', { uri, name, type: mime } as any);
    xhr.send(form);
  });
}

// Абсолютный URL для Image/Video/Audio.
// Сервер отдаёт подписанные ссылки относительным путём (/api/uploads/...),
// а React Native грузит только абсолютные URI — без префикса картинки не отображались.
const HAS_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

export function absoluteUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (HAS_SCHEME_RE.test(value)) return value;
  return `${API_URL}${value}`;
}
