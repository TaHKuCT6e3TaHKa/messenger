// Панель ввода: текст или запись голосового, кнопка вложений и предпросмотр ответа.

import React from 'react';
import { Animated, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Message } from '../api';
import { Theme } from '../theme';
import { formatDuration } from '../format';

type Props = {
  theme: Theme;
  text: string;
  onChangeText: (value: string) => void;
  onSend: () => void;
  onAttach: () => void;
  uploading: boolean;
  uploadProgress: number;
  isRecording: boolean;
  recordDuration: number;
  meterScale: Animated.Value;
  onStartRecord: () => void;
  onStopRecord: () => void;
  bottomInset: number;
  reply: Message | null;
  onCancelReply: () => void;
};

export function Composer({
  theme,
  text,
  onChangeText,
  onSend,
  onAttach,
  uploading,
  uploadProgress,
  isRecording,
  recordDuration,
  meterScale,
  onStartRecord,
  onStopRecord,
  bottomInset,
  reply,
  onCancelReply,
}: Props) {
  const canSend = text.trim().length > 0;

  return (
    <>
      {uploading && (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: theme.header }}>
          <Text style={{ color: theme.text, marginBottom: 4, fontSize: 12 }}>
            Загрузка… {Math.round(uploadProgress * 100)}%
          </Text>
          <View style={{ width: '100%', height: 4, backgroundColor: theme.bubbleOther, borderRadius: 2, overflow: 'hidden' }}>
            <View
              style={{
                height: '100%',
                width: `${Math.round(uploadProgress * 100)}%`,
                backgroundColor: theme.icon,
              }}
            />
          </View>
        </View>
      )}

      {reply && !isRecording && (
        <View
          style={{
            flexDirection: 'row',
            padding: 8,
            backgroundColor: theme.header,
            borderTopWidth: 1,
            borderTopColor: theme.border,
            alignItems: 'center',
          }}
        >
          <Ionicons name="arrow-undo" size={20} color={theme.icon} style={{ marginRight: 10 }} />
          <View style={{ flex: 1, borderLeftWidth: 2, borderLeftColor: theme.icon, paddingLeft: 8 }}>
            <Text style={{ fontSize: 12, color: theme.icon, fontWeight: 'bold' }}>{reply.senderName}</Text>
            <Text numberOfLines={1} style={{ fontSize: 13, color: theme.subText }}>
              {reply.text || 'Вложение'}
            </Text>
          </View>
          <TouchableOpacity onPress={onCancelReply} hitSlop={8}>
            <Ionicons name="close" size={24} color={theme.subText} />
          </TouchableOpacity>
        </View>
      )}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 8,
          padding: 8,
          paddingBottom: Math.max(bottomInset, 8),
          borderTopWidth: 1,
          borderTopColor: theme.border,
          backgroundColor: theme.header,
        }}
      >
        {isRecording ? (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, height: 40 }}>
            <View style={{ width: 30, height: 30, justifyContent: 'center', alignItems: 'center', marginRight: 10 }}>
              <Animated.View
                style={{
                  position: 'absolute',
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  backgroundColor: 'rgba(220, 38, 38, 0.4)',
                  transform: [{ scale: meterScale.interpolate({ inputRange: [1, 1.5], outputRange: [1, 2.5] }) }],
                }}
              />
              <Animated.View
                style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: theme.danger, transform: [{ scale: meterScale }] }}
              />
            </View>
            <Text style={{ color: theme.text, marginLeft: 10, fontSize: 16, fontWeight: 'bold' }}>
              {formatDuration(recordDuration)}
            </Text>
            <Text style={{ color: theme.subText, marginLeft: 15, fontSize: 14 }} numberOfLines={1}>
              Запись… отпустите для отправки
            </Text>
          </View>
        ) : (
          <>
            <TouchableOpacity onPress={onAttach} disabled={uploading} style={{ padding: 6, marginBottom: 2 }} hitSlop={6}>
              <Ionicons name="add" size={28} color={theme.icon} />
            </TouchableOpacity>
            <TextInput
              style={{
                flex: 1,
                borderWidth: 1,
                borderRadius: 20,
                paddingHorizontal: 14,
                paddingVertical: 10,
                fontSize: 15,
                maxHeight: 120,
                backgroundColor: theme.bubbleOther,
                color: theme.text,
                borderColor: theme.border,
              }}
              placeholder="Сообщение"
              placeholderTextColor={theme.subText}
              value={text}
              onChangeText={onChangeText}
              multiline
            />
          </>
        )}

        {canSend ? (
          <TouchableOpacity
            style={{ borderRadius: 20, width: 40, height: 40, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.icon }}
            onPress={onSend}
          >
            <Ionicons name="send" size={20} color={theme.onAccent} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={{
              borderRadius: 20,
              width: 40,
              height: 40,
              justifyContent: 'center',
              alignItems: 'center',
              backgroundColor: isRecording ? theme.danger : theme.icon,
            }}
            onPressIn={onStartRecord}
            onPressOut={onStopRecord}
            disabled={uploading}
          >
            <Ionicons name="mic" size={20} color={theme.onAccent} />
          </TouchableOpacity>
        )}
      </View>
    </>
  );
}
