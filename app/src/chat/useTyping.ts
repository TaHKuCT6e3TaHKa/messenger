// Индикатор «печатает…»: отправка с дебаунсом и приём чужих событий.
//
// Клиент шлёт typing: true не чаще раза в 2 секунды и сам гасит индикатор через
// 3 секунды бездействия либо при отправке сообщения. Сервер только пересылает
// событие, поэтому состояние нигде не хранится.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSocket } from '../socket';

const TYPING_THROTTLE_MS = 2000;
const TYPING_RESET_MS = 3000;
const TYPING_TTL_MS = 5000;

type TypingEvent = { chatId: string; userId: string; name: string; typing: boolean };
type Typers = Record<string, { name: string; at: number }>;

export function useTyping(chatId: string, meId: string) {
  const [typers, setTypers] = useState<Typers>({});
  const lastSentRef = useRef(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;

    const onTyping = (event: TypingEvent) => {
      if (event.chatId !== chatId || event.userId === meId) return;
      setTypers((previous) => {
        const next = { ...previous };
        if (event.typing) next[event.userId] = { name: event.name, at: Date.now() };
        else delete next[event.userId];
        return next;
      });
    };

    socket.on('typing', onTyping);
    return () => {
      socket.off('typing', onTyping);
    };
  }, [chatId, meId]);

  // Убираем «зависшие» индикаторы, если событие о завершении потерялось.
  useEffect(() => {
    if (Object.keys(typers).length === 0) return undefined;
    const interval = setInterval(() => {
      setTypers((previous) => {
        const now = Date.now();
        const fresh = Object.fromEntries(
          Object.entries(previous).filter(([, typer]) => now - typer.at < TYPING_TTL_MS),
        );
        return Object.keys(fresh).length === Object.keys(previous).length ? previous : fresh;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [typers]);

  // При уходе из чата гасим индикатор, чтобы собеседник не видел его вечно.
  useEffect(
    () => () => {
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      getSocket()?.emit('typing', { chatId, typing: false });
    },
    [chatId],
  );

  const notifyTyping = useCallback(
    (isTyping: boolean) => {
      const socket = getSocket();
      if (!socket?.connected) return;

      if (!isTyping) {
        if (stopTimerRef.current) {
          clearTimeout(stopTimerRef.current);
          stopTimerRef.current = null;
        }
        lastSentRef.current = 0;
        socket.emit('typing', { chatId, typing: false });
        return;
      }

      const now = Date.now();
      if (now - lastSentRef.current < TYPING_THROTTLE_MS) return;
      lastSentRef.current = now;
      socket.emit('typing', { chatId, typing: true });

      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      stopTimerRef.current = setTimeout(() => {
        stopTimerRef.current = null;
        getSocket()?.emit('typing', { chatId, typing: false });
      }, TYPING_RESET_MS);
    },
    [chatId],
  );

  const typingLabel = useMemo(() => {
    const names = Object.values(typers).map((typer) => typer.name).filter(Boolean);
    if (names.length === 0) return null;
    if (names.length === 1) return `${names[0]} печатает…`;
    return `${names[0]} и ещё ${names.length - 1} печатают…`;
  }, [typers]);

  return { typingLabel, notifyTyping };
}
