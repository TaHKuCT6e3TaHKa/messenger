// Тема: палитры и контекст.
// Значение контекста мемоизировано, иначе каждый рендер провайдера перерисовывал
// все экраны, которые вызывают useTheme().

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { useColorScheme } from 'react-native';

const STORAGE_KEY = 'theme';

export const lightTheme = {
  background: '#ffffff',
  header: '#ffffff',
  card: '#f8fafc',
  text: '#0f172a',
  subText: '#64748b',
  border: '#e2e8f0',
  inputBg: '#ffffff',
  icon: '#2563eb',

  bubbleMine: '#dbeafe',
  bubbleMineText: '#0f172a',
  bubbleOther: '#f1f5f9',
  bubbleOtherText: '#0f172a',
  // Время и галочки в своём пузыре: на светлом фоне белый текст не читался.
  bubbleMetaMine: '#3b6fb0',
  bubbleMetaOther: '#64748b',
  quoteBackground: 'rgba(37, 99, 235, 0.10)',

  onAccent: '#ffffff',
  online: '#16a34a',
  danger: '#dc2626',
  success: '#16a34a',
  warning: '#d97706',
  overlay: 'rgba(15, 23, 42, 0.45)',
};

export const darkTheme: typeof lightTheme = {
  background: '#0f172a',
  header: '#1e293b',
  card: '#1e293b',
  text: '#f8fafc',
  subText: '#94a3b8',
  border: '#334155',
  inputBg: '#1e293b',
  icon: '#60a5fa',

  bubbleMine: '#1e3a8a',
  bubbleMineText: '#eff6ff',
  bubbleOther: '#1e293b',
  bubbleOtherText: '#f8fafc',
  bubbleMetaMine: '#bfdbfe',
  bubbleMetaOther: '#94a3b8',
  quoteBackground: 'rgba(96, 165, 250, 0.16)',

  onAccent: '#ffffff',
  online: '#22c55e',
  danger: '#f87171',
  success: '#22c55e',
  warning: '#fbbf24',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

export type Theme = typeof lightTheme;

type ThemeContextValue = {
  isDark: boolean;
  theme: Theme;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  isDark: false,
  theme: lightTheme,
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [isDark, setIsDark] = useState(systemScheme === 'dark');

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(STORAGE_KEY)
      .then((stored) => {
        if (cancelled || !stored) return;
        setIsDark(stored === 'dark');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setIsDark((previous) => {
      const next = !previous;
      // Настройка не критична: не роняем переключение, если хранилище недоступно.
      SecureStore.setItemAsync(STORAGE_KEY, next ? 'dark' : 'light').catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ isDark, theme: isDark ? darkTheme : lightTheme, toggleTheme }),
    [isDark, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
