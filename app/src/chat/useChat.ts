// Вся логика чата: загрузка истории с пагинацией, подписки на сокет,
// оптимистичная отправка с подтверждением и ретраем.
//
// Раньше это было размазано по 480-строчному экрану, а отправка игнорировала ack:
// при офлайне сообщение просто исчезало.

import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken } from '../auth';
import { apiGetMessages, Message, MessageType } from '../api';
import { connectSocket, getSocket } from '../socket';

const PAGE_SIZE = 30;
// Сколько ждём подтверждение сервера, прежде чем сверяться с историей.
const ACK_TIMEOUT_MS = 8000;
// Сколько ждём переподключения сокета (после возврата из галереи он часто ещё не готов).
const CONNECT_TIMEOUT_MS = 10_000;

export type SendInput = {
  type: MessageType;
  text?: string;
  fileId?: string;
  fileUrl?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSize?: number | null;
  duration?: number;
  localUri?: string | null;
  // Повтор использует исходный clientId — сервер по нему поймёт, что это не новое
  // сообщение, а повторная попытка после потерянного ack.
  clientId?: string;
  replyToId?: string | null;
  replyToPreview?: { senderName: string; text: string } | null;
};

function sortMessages(list: Message[]): Message[] {
  return list
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function mergeMessages(previous: Message[], incoming: Message[]): Message[] {
  if (incoming.length === 0) return previous;
  const byId = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return sortMessages([...byId.values()]);
}

export function useChat(chatId: string, meId: string) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meRef = useRef(meId);
  meRef.current = meId;
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  const loadingOlderRef = useRef(false);
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;

  // Защита от повторной отправки одного и того же файла: двойной тап по «Повторить»
  // или по кнопке «отправить» создавал в БД дубликаты сообщений с тем же fileId.
  const sentFileIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setMessages([]);
    setHasMore(false);

    (async () => {
      try {
        const page = await apiGetMessages(chatId, { limit: PAGE_SIZE });
        if (cancelled) return;
        setMessages(page);
        setHasMore(page.length === PAGE_SIZE);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chatId]);

  // Подписки на сокет: сначала пробуем существующее соединение, иначе подключаемся.
  useEffect(() => {
    let cancelled = false;
    let detach: (() => void) | undefined;

    const attach = (socket: NonNullable<ReturnType<typeof getSocket>>) => {
      const joinRoom = () => socket.emit('chat:join', chatId);

      const onNew = (message: Message) => {
        if (message.chatId !== chatId) return;
        setMessages((previous) => {
          // Заменяем оптимистичный пузырь по clientId, иначе получился бы дубликат.
          const withoutTemp = message.clientId
            ? previous.filter((item) => item.clientId !== message.clientId)
            : previous;
          return mergeMessages(withoutTemp, [message]);
        });
        if (message.senderId !== meRef.current) socket.emit('chat:read', chatId);
      };

      const onRead = ({ chatId: incomingChatId }: { chatId: string }) => {
        if (incomingChatId !== chatId) return;
        setMessages((previous) =>
          previous.map((message) =>
            message.senderId === meRef.current && message.status !== 'sending'
              ? { ...message, status: 'read' }
              : message,
          ),
        );
      };

      const onDeleted = ({ messageId }: { messageId: string }) => {
        setMessages((previous) => previous.filter((message) => message.id !== messageId));
      };

      socket.on('connect', joinRoom);
      socket.on('message:new', onNew);
      socket.on('messages:read', onRead);
      socket.on('message:deleted', onDeleted);
      if (socket.connected) joinRoom();

      return () => {
        socket.off('connect', joinRoom);
        socket.off('message:new', onNew);
        socket.off('messages:read', onRead);
        socket.off('message:deleted', onDeleted);
      };
    };

    const existing = getSocket();
    if (existing) {
      detach = attach(existing);
    } else {
      (async () => {
        const token = await getToken();
        if (cancelled || !token) return;
        const socket = connectSocket(token);
        if (!cancelled) detach = attach(socket);
      })();
    }

    return () => {
      cancelled = true;
      detach?.();
    };
  }, [chatId]);

  const markRead = useCallback(() => {
    getSocket()?.emit('chat:read', chatId);
  }, [chatId]);

  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreRef.current) return;
    const current = messagesRef.current;
    if (current.length === 0) return;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const page = await apiGetMessages(chatId, { limit: PAGE_SIZE, before: current[0].createdAt });
      setMessages((previous) => mergeMessages(previous, page));
      setHasMore(page.length === PAGE_SIZE);
    } catch {
      // Не роняем экран: просто оставляем кнопку «показать раньше».
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [chatId]);

  const send = useCallback(
    (input: SendInput) => {
      if (input.fileId) {
        if (sentFileIdsRef.current.has(input.fileId)) return;
        sentFileIdsRef.current.add(input.fileId);
      }

      const clientId = input.clientId ?? `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: Message = {
        id: clientId,
        clientId,
        senderId: meRef.current,
        senderName: 'Вы',
        senderAvatarId: null,
        chatId,
        type: input.type,
        text: input.text ?? null,
        fileId: input.fileId ?? null,
        fileUrl: input.fileUrl ?? null,
        localUri: input.localUri ?? null,
        fileName: input.fileName ?? null,
        fileMime: input.fileMime ?? null,
        fileSize: input.fileSize ?? null,
        duration: input.duration ?? 0,
        replyToId: input.replyToId ?? null,
        replyTo: input.replyToPreview ?? null,
        status: 'sending',
        createdAt: Date.now(),
      };

      setMessages((previous) => mergeMessages(previous, [optimistic]));

      let settled = false;

      const markFailed = (reason: string) => {
        if (input.fileId) sentFileIdsRef.current.delete(input.fileId);
        setMessages((previous) =>
          previous.map((message) =>
            message.clientId === clientId ? { ...message, status: 'failed', error: reason } : message,
          ),
        );
      };

      const accept = (confirmed: Partial<Message>) => {
        setMessages((previous) =>
          mergeMessages(
            previous.filter((message) => message.clientId !== clientId),
            [{ ...optimistic, ...confirmed, id: confirmed.id ?? optimistic.id, clientId: undefined, status: 'sent' }],
          ),
        );
      };

      const finish = (response: { ok?: boolean; id?: string; message?: Message; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(ackTimer);
        if (response?.ok) {
          accept({
            ...(response.message ?? {}),
            id: response.message?.id ?? response.id ?? optimistic.id,
          });
        } else {
          markFailed(response?.error || 'Не отправлено');
        }
      };

      // Если ack потерялся (приложение уходило в фон, пока открывалась галерея),
      // сообщение всё равно могло сохраниться. Тогда не показываем ложную ошибку:
      // сверяемся с историей по clientId.
      const reconcile = async () => {
        if (settled) return;
        if (!messagesRef.current.some((message) => message.clientId === clientId)) {
          // Пузырь уже заменило событие message:new — сообщение доставлено.
          settled = true;
          clearTimeout(ackTimer);
          return;
        }
        try {
          const recent = await apiGetMessages(chatId, { limit: 20 });
          const found = recent.find((message) => message.clientId === clientId);
          if (settled) return;
          if (found) {
            settled = true;
            clearTimeout(ackTimer);
            accept(found);
            return;
          }
        } catch {
          // сеть недоступна — ниже покажем ошибку
        }
        if (settled) return;
        settled = true;
        markFailed('Не удалось подтвердить отправку');
      };

      const ackTimer = setTimeout(() => {
        void reconcile();
      }, ACK_TIMEOUT_MS);

      const payload = {
        chatId,
        type: input.type,
        text: input.text,
        fileId: input.fileId,
        duration: input.duration,
        replyToId: input.replyToId ?? null,
        clientId,
      };

      const socket = getSocket();
      if (!socket) {
        settled = true;
        clearTimeout(ackTimer);
        markFailed('Нет соединения');
        return;
      }

      // После галереи сокет мог ещё не переподключиться: ждём connect, а не
      // помечаем сообщение ошибкой сразу.
      if (socket.connected) {
        socket.emit('message:send', payload, finish);
        return;
      }

      let connectTimer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (connectTimer) clearTimeout(connectTimer);
        connectTimer = null;
        socket.off('connect', onConnect);
      };
      const onConnect = () => {
        cleanup();
        socket.emit('message:send', payload, finish);
      };
      socket.on('connect', onConnect);
      connectTimer = setTimeout(() => {
        cleanup();
        if (!settled) {
          settled = true;
          clearTimeout(ackTimer);
          markFailed('Нет соединения');
        }
      }, CONNECT_TIMEOUT_MS);
      socket.connect();
    },
    [chatId],
  );

  const retry = useCallback(
    (message: Message) => {
      setMessages((previous) => previous.filter((item) => item.id !== message.id));
      // Повтор — это осознанное действие, снимаем защиту от дублей для этого файла.
      if (message.fileId) sentFileIdsRef.current.delete(message.fileId);
      send({
        type: message.type,
        text: message.text ?? undefined,
        fileId: message.fileId ?? undefined,
        fileUrl: message.fileUrl ?? null,
        localUri: message.localUri ?? null,
        fileName: message.fileName,
        fileMime: message.fileMime,
        fileSize: message.fileSize,
        duration: message.duration,
        clientId: message.clientId,
        replyToId: message.replyToId,
        replyToPreview: message.replyTo,
      });
    },
    [send],
  );

  const deleteMessage = useCallback((messageId: string, forEveryone: boolean) => {
    getSocket()?.emit('message:delete', { messageId, forEveryone });
  }, []);

  return {
    messages,
    loading,
    loadingOlder,
    hasMore,
    error,
    markRead,
    loadOlder,
    send,
    retry,
    deleteMessage,
  };
}
