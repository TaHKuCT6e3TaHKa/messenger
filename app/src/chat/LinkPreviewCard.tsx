// Карточка превью ссылки внутри сообщения.

import React, { useEffect, useState } from 'react';
import { Image, Linking, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { getLinkPreview, LinkPreview } from '../linkPreview';
import { Theme } from '../theme';

export function LinkPreviewCard({ url, theme }: { url: string; theme: Theme }) {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setResolved(false);
    setPreview(null);
    getLinkPreview(url).then((result) => {
      if (cancelled) return;
      setPreview(result);
      setResolved(true);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!resolved) {
    return (
      <View
        style={{
          marginTop: 6,
          height: 46,
          borderRadius: 8,
          backgroundColor: theme.quoteBackground,
        }}
      />
    );
  }

  if (!preview) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => {
        Linking.openURL(preview.url).catch(() => {});
      }}
      style={{
        marginTop: 6,
        borderRadius: 10,
        overflow: 'hidden',
        backgroundColor: theme.quoteBackground,
      }}
    >
      {preview.image ? (
        <Image
          source={{ uri: preview.image }}
          style={{ width: '100%', height: 120 }}
          resizeMode="cover"
        />
      ) : null}

      <View style={{ padding: 8 }}>
        <Text numberOfLines={2} style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>
          {preview.title}
        </Text>
        {!!preview.description && (
          <Text
            numberOfLines={2}
            style={{ color: theme.subText, fontSize: 12, marginTop: 2 }}
          >
            {preview.description}
          </Text>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
          <Ionicons name="link-outline" size={12} color={theme.icon} />
          <Text numberOfLines={1} style={{ color: theme.icon, fontSize: 11 }}>
            {preview.host}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}
