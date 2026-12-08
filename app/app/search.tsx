import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiGetChats, apiSearch, Message } from '../src/api';
import { useTheme } from '../src/theme';
import { formatDate, formatTime, isSameDay } from '../src/format';

const MIN_QUERY = 2;

// Подсветка совпадений: делим строку на части и красим найденные фрагменты.
function HighlightedText({
  text,
  query,
  color,
  highlightColor,
}: {
  text: string;
  query: string;
  color: string;
  highlightColor: string;
}) {
  const parts = useMemo(() => {
    const lowerText = text.toLowerCase();
    const needle = query.toLowerCase();
    const chunks: { value: string; hit: boolean }[] = [];
    let index = 0;

    while (index < text.length) {
      const found = lowerText.indexOf(needle, index);
      if (found < 0) {
        chunks.push({ value: text.slice(index), hit: false });
        break;
      }
      if (found > index) chunks.push({ value: text.slice(index, found), hit: false });
      chunks.push({ value: text.slice(found, found + needle.length), hit: true });
      index = found + needle.length;
    }
    return chunks;
  }, [query, text]);

  return (
    <Text style={{ color, fontSize: 14 }}>
      {parts.map((part, index) => (
        <Text
          key={`${index}-${part.value}`}
          style={part.hit ? { backgroundColor: highlightColor, fontWeight: '700' } : undefined}
        >
          {part.value}
        </Text>
      ))}
    </Text>
  );
}

export default function SearchScreen() {
  const { chatId } = useLocalSearchParams<{ chatId?: string }>();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [chatNames, setChatNames] = useState<Record<string, string>>({});

  useEffect(() => {
    apiGetChats()
      .then((chats) => setChatNames(Object.fromEntries(chats.map((chat) => [chat.id, chat.name]))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY) {
      setResults([]);
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await apiSearch(trimmed, chatId ? String(chatId) : undefined);
        if (!cancelled) setResults(found);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [chatId, query]);

  const openResult = (message: Message) => {
    router.push({ pathname: '/chat/[id]', params: { id: message.chatId, messageId: message.id } });
  };

  const renderItem = ({ item }: { item: Message }) => {
    const timestamp = isSameDay(item.createdAt, Date.now())
      ? formatTime(item.createdAt)
      : formatDate(item.createdAt);

    return (
      <TouchableOpacity
        onPress={() => openResult(item)}
        style={{
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.border,
        }}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
          <Text numberOfLines={1} style={{ color: theme.icon, fontSize: 12, flex: 1 }}>
            {chatNames[item.chatId] ?? item.chatId} · {item.senderName}
          </Text>
          <Text style={{ color: theme.subText, fontSize: 12 }}>{timestamp}</Text>
        </View>
        <HighlightedText
          text={item.text ?? ''}
          query={query.trim()}
          color={theme.text}
          highlightColor={theme.quoteBackground}
        />
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          paddingTop: insets.top + 8,
          paddingBottom: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.border,
          backgroundColor: theme.header,
        }}
      >
        <TouchableOpacity onPress={() => router.back()} style={{ padding: 8 }} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={theme.icon} />
        </TouchableOpacity>

        <TextInput
          style={{
            flex: 1,
            borderWidth: 1,
            borderRadius: 18,
            paddingHorizontal: 12,
            paddingVertical: 8,
            fontSize: 15,
            color: theme.text,
            borderColor: theme.border,
            backgroundColor: theme.bubbleOther,
          }}
          placeholder={chatId ? 'Поиск в чате' : 'Поиск по всем сообщениям'}
          placeholderTextColor={theme.subText}
          value={query}
          onChangeText={setQuery}
          autoFocus
          autoCorrect={false}
        />

        {query.length > 0 && (
          <TouchableOpacity onPress={() => setQuery('')} style={{ padding: 6 }} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={theme.subText} />
          </TouchableOpacity>
        )}
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 24 }} color={theme.icon} />
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
              {query.trim().length < MIN_QUERY
                ? `Введите минимум ${MIN_QUERY} символа`
                : 'Ничего не найдено'}
            </Text>
          }
        />
      )}
    </View>
  );
}
