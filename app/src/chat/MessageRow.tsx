// Одна строка списка сообщений: аватар, имя, пузырь, цитата, медиа, метаданные.
// Вынесено из экрана и обёрнуто в React.memo — раньше inline-renderItem
// перерисовывал весь список при любом изменении состояния экрана.

import React, { memo, useMemo, useRef } from 'react';
import { Animated, Image, PanResponder, Text, View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Message, absoluteUrl } from '../api';
import { Theme } from '../theme';
import { formatDate, formatTime } from '../format';
import { AudioBubble, FileBubble, ImageBubble, VideoBubble } from './media';
import { LinkPreviewCard } from './LinkPreviewCard';
import { firstUrlIn } from '../linkPreview';

type Props = {
  message: Message;
  isMine: boolean;
  showDate: boolean;
  showHeader: boolean;
  theme: Theme;
  // Фото, отправленные одним альбомом: рисуем сеткой в одном пузыре.
  album?: Message[];
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (message: Message) => void;
  onReact?: (message: Message, emoji: string) => void;
  onPressReply?: (message: Message) => void;
  onLongPress: (message: Message) => void;
  onSwipe: (message: Message) => void;
  onOpenImage: (message: Message) => void;
  onRetry: (message: Message) => void;
};

const ALBUM_CELL = 104;

function AlbumGrid({
  items,
  onOpen,
  selectionMode,
  onSelect,
}: {
  items: Message[];
  onOpen: (message: Message) => void;
  selectionMode?: boolean;
  onSelect?: (message: Message) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, width: ALBUM_CELL * 2 + 2 }}>
      {items.map((item) => {
        const uri = absoluteUrl(item.localUri || item.fileUrl);
        if (!uri) return null;
        return (
          <TouchableOpacity
            key={item.id}
            onPress={() => (selectionMode ? onSelect?.(item) : onOpen(item))}
            activeOpacity={0.85}
          >
            <Image
              source={{ uri }}
              style={{
                width: ALBUM_CELL,
                height: ALBUM_CELL,
                borderRadius: 6,
                backgroundColor: 'rgba(148, 163, 184, 0.35)',
              }}
              resizeMode="cover"
            />
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const SwipeableRow = ({
  children,
  onSwipe,
  enabled,
}: {
  children: React.ReactNode;
  onSwipe: () => void;
  enabled: boolean;
}) => {
  const translateX = useRef(new Animated.Value(0)).current;

  // Значения через ref: PanResponder создаётся один раз, но видит актуальные props.
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          enabledRef.current && gesture.dx > 15 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderMove: (_, gesture) => {
          if (gesture.dx > 0) translateX.setValue(Math.min(gesture.dx, 90));
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dx > 60) onSwipeRef.current();
          Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 8 }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [translateX],
  );

  return (
    <Animated.View style={{ transform: [{ translateX }] }} {...panResponder.panHandlers}>
      {children}
    </Animated.View>
  );
};

function StatusIcon({ status, theme }: { status: Message['status']; theme: Theme }) {
  if (status === 'sending') return <Ionicons name="time-outline" size={13} color={theme.bubbleMetaMine} />;
  if (status === 'failed') return <Ionicons name="alert-circle" size={13} color={theme.danger} />;
  if (status === 'read') return <Ionicons name="checkmark-done" size={14} color={theme.icon} />;
  return <Ionicons name="checkmark" size={13} color={theme.bubbleMetaMine} />;
}

function MessageRowComponent({
  message,
  isMine,
  showDate,
  showHeader,
  theme,
  album,
  selectionMode,
  selected,
  onToggleSelect,
  onReact,
  onPressReply,
  onLongPress,
  onSwipe,
  onOpenImage,
  onRetry,
}: Props) {
  const bubbleColor = isMine ? theme.bubbleMine : theme.bubbleOther;
  const textColor = isMine ? theme.bubbleMineText : theme.bubbleOtherText;
  const metaColor = isMine ? theme.bubbleMetaMine : theme.bubbleMetaOther;
  const failed = message.status === 'failed';

  // Локальный файл — для мгновенного превью, серверный (абсолютный) — для истории.
  const mediaUri = absoluteUrl(message.localUri || message.fileUrl);
  const avatarUri = absoluteUrl(message.senderAvatarUrl);
  const linkUrl = message.type === 'text' ? firstUrlIn(message.text) : null;
  const albumItems =
    album && album.length > 1 && message.type === 'image'
      ? album.filter((item) => absoluteUrl(item.localUri || item.fileUrl))
      : null;

  return (
    <View>
      {showDate && (
        <View style={{ alignItems: 'center', marginVertical: 12 }}>
          <View style={{ backgroundColor: theme.bubbleOther, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12 }}>
            <Text style={{ fontSize: 12, color: theme.subText, fontWeight: '600' }}>
              {formatDate(message.createdAt)}
            </Text>
          </View>
        </View>
      )}

      <SwipeableRow enabled={!isMine} onSwipe={() => onSwipe(message)}>
        <TouchableOpacity
          activeOpacity={0.85}
          onLongPress={() => onLongPress(message)}
          onPress={
            selectionMode
              ? () => onToggleSelect?.(message)
              : failed
                ? () => onRetry(message)
                : undefined
          }
          style={{
            flexDirection: 'row',
            marginVertical: 1,
            paddingHorizontal: 8,
            justifyContent: isMine ? 'flex-end' : 'flex-start',
          }}
        >
          {selectionMode && (
            <View style={{ width: 28, justifyContent: 'center', alignItems: 'center', marginRight: 6 }}>
              <Ionicons
                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={selected ? theme.icon : theme.subText}
              />
            </View>
          )}

          {!isMine && (
            <View style={{ width: 36, marginRight: 8, justifyContent: 'flex-end' }}>
              {showHeader ? (
                <View style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', backgroundColor: theme.bubbleOther, alignItems: 'center', justifyContent: 'center' }}>
                  {avatarUri ? (
                    <Image source={{ uri: avatarUri }} style={{ width: '100%', height: '100%' }} />
                  ) : (
                    <Text style={{ fontSize: 16, fontWeight: 'bold', color: theme.text }}>
                      {message.senderName?.[0]?.toUpperCase() ?? '?'}
                    </Text>
                  )}
                </View>
              ) : (
                <View style={{ width: 36, height: 36 }} />
              )}
            </View>
          )}

          <View
            style={{
              maxWidth: '78%',
              borderRadius: 12,
              padding: 8,
              backgroundColor: bubbleColor,
              borderTopLeftRadius: !isMine && !showHeader ? 4 : 12,
              borderTopRightRadius: isMine && !showHeader ? 4 : 12,
              opacity: failed ? 0.7 : 1,
            }}
          >
            {message.replyTo && (
              <TouchableOpacity
                onPress={() => onPressReply?.(message)}
                style={{
                  backgroundColor: theme.quoteBackground,
                  padding: 6,
                  borderRadius: 6,
                  marginBottom: 6,
                  borderLeftWidth: 3,
                  borderLeftColor: theme.icon,
                }}
              >
                <Text style={{ fontSize: 12, color: theme.icon, fontWeight: 'bold' }}>
                  {message.replyTo.senderName}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: 13, color: textColor }}>
                  {message.replyTo.text}
                </Text>
              </TouchableOpacity>
            )}

            {!isMine && showHeader && (
              <Text style={{ fontSize: 13, color: theme.icon, marginBottom: 4, fontWeight: '600' }}>
                {message.senderName}
              </Text>
            )}

            {!!message.forwardFromName && (
              <Text style={{ fontSize: 12, color: theme.icon, marginBottom: 3, fontStyle: 'italic' }}>
                Переслано от {message.forwardFromName}
              </Text>
            )}

            {message.type === 'text' && (
              <Text style={{ fontSize: 15, color: textColor, lineHeight: 20 }}>{message.text}</Text>
            )}

            {linkUrl && <LinkPreviewCard url={linkUrl} theme={theme} />}

            {albumItems ? (
              <AlbumGrid
                items={albumItems}
                onOpen={onOpenImage}
                selectionMode={selectionMode}
                onSelect={onToggleSelect}
              />
            ) : (
              message.type === 'image' &&
              mediaUri && (
                <ImageBubble
                  uri={mediaUri}
                  naturalSize={
                    message.fileWidth && message.fileHeight
                      ? { width: message.fileWidth, height: message.fileHeight }
                      : null
                  }
                  onOpen={() => (selectionMode ? onToggleSelect?.(message) : onOpenImage(message))}
                />
              )
            )}

            {message.type === 'video' && mediaUri && <VideoBubble uri={mediaUri} theme={theme} />}

            {message.type === 'audio' && mediaUri && (
              <AudioBubble uri={mediaUri} duration={message.duration} theme={theme} />
            )}

            {message.type === 'file' && (
              <FileBubble
                fileUrl={mediaUri}
                fileName={message.fileName}
                fileSize={message.fileSize}
                theme={theme}
              />
            )}

            <View style={{ alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
              {failed ? (
                <Text style={{ fontSize: 10, color: theme.danger }}>Не отправлено · нажмите, чтобы повторить</Text>
              ) : (
                <>
                  {!!message.editedAt && (
                    <Text style={{ fontSize: 10, color: metaColor }}>изменено</Text>
                  )}
                  <Text style={{ fontSize: 10, color: metaColor }}>{formatTime(message.createdAt)}</Text>
                  {isMine && <StatusIcon status={message.status} theme={theme} />}
                </>
              )}
            </View>

            {!!message.reactions?.length && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                {message.reactions.map((reaction) => (
                  <TouchableOpacity
                    key={reaction.emoji}
                    onPress={() => onReact?.(message, reaction.emoji)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 3,
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: reaction.mine ? theme.icon : theme.border,
                      backgroundColor: reaction.mine ? theme.quoteBackground : 'transparent',
                    }}
                  >
                    <Text style={{ fontSize: 12 }}>{reaction.emoji}</Text>
                    <Text style={{ fontSize: 11, color: theme.subText }}>{reaction.count}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        </TouchableOpacity>
      </SwipeableRow>
    </View>
  );
}

export const MessageRow = memo(MessageRowComponent);
