import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiGetChatInfo, apiGetChatMedia, apiUpdateGroup, apiUploadFile, absoluteUrl, ChatInfo, MediaItem } from '../../../src/api';
import { useTheme } from '../../../src/theme';
import { downloadAndShare } from '../../../src/download';
import { formatFileSize } from '../../../src/format';
import { ImageViewer } from '../../../src/chat/ImageViewer';

type Tab = 'photos' | 'videos' | 'files';

export default function ChatInfoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const chatId = String(id);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [info, setInfo] = useState<ChatInfo | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [activeTab, setActiveTab] = useState<Tab>('photos');
  const [error, setError] = useState<string | null>(null);

  const [viewerVisible, setViewerVisible] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);

  const [editVisible, setEditVisible] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editAvatarId, setEditAvatarId] = useState<string | null>(null);
  const [editAvatarUrl, setEditAvatarUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [chatInfo, mediaList] = await Promise.all([apiGetChatInfo(chatId), apiGetChatMedia(chatId)]);
      setInfo(chatInfo);
      setMedia(mediaList);
      setEditName(chatInfo.name);
      setEditDescription(chatInfo.description || chatInfo.bio || '');
      setEditAvatarId(chatInfo.avatarId);
      setEditAvatarUrl(absoluteUrl(chatInfo.avatarUrl));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [chatId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const photos = useMemo(
    () =>
      media
        .filter((item) => item.type === 'image')
        .map((item) => ({ ...item, absolute: absoluteUrl(item.fileUrl) }))
        .filter((item): item is MediaItem & { absolute: string } => !!item.absolute),
    [media],
  );
  const videos = useMemo(() => media.filter((item) => item.type === 'video'), [media]);
  const files = useMemo(() => media.filter((item) => item.type === 'file'), [media]);
  const viewerImages = useMemo(() => photos.map((item) => item.absolute), [photos]);

  const pickAvatar = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.6, mediaTypes: ['images'] });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    setSaving(true);
    try {
      const file = await apiUploadFile(asset.uri, 'avatar.jpg', 'image/jpeg');
      setEditAvatarId(file.id);
      setEditAvatarUrl(file.url ?? null);
    } catch (e) {
      Alert.alert('Ошибка', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }, []);

  const saveChanges = useCallback(async () => {
    if (!editName.trim()) {
      Alert.alert('Нужно название');
      return;
    }
    setSaving(true);
    try {
      await apiUpdateGroup(editName.trim(), editDescription.trim(), editAvatarId);
      setEditVisible(false);
      await loadData();
    } catch (e) {
      Alert.alert('Ошибка', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [editAvatarId, editDescription, editName, loadData]);

  if (!info) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.background }}>
        {error ? (
          <>
            <Text style={{ color: theme.danger, marginBottom: 12 }}>{error}</Text>
            <TouchableOpacity onPress={loadData}>
              <Text style={{ color: theme.icon }}>Повторить</Text>
            </TouchableOpacity>
          </>
        ) : (
          <ActivityIndicator size="large" color={theme.icon} />
        )}
      </View>
    );
  }

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: 'photos', label: 'Фото', count: photos.length },
    { key: 'videos', label: 'Видео', count: videos.length },
    { key: 'files', label: 'Файлы', count: files.length },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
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
        <Text style={{ flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '600', color: theme.text }}>
          Информация
        </Text>
        {info.canEdit ? (
          <TouchableOpacity onPress={() => setEditVisible(true)} style={{ padding: 8 }} hitSlop={8}>
            <Ionicons name="pencil" size={20} color={theme.icon} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 36 }} />
        )}
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={{ alignItems: 'center', padding: 20 }}>
          <View
            style={{
              width: 100,
              height: 100,
              borderRadius: 50,
              overflow: 'hidden',
              backgroundColor: theme.bubbleOther,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 15,
            }}
          >
            {absoluteUrl(info.avatarUrl) ? (
              <Image source={{ uri: absoluteUrl(info.avatarUrl) as string }} style={{ width: '100%', height: '100%' }} />
            ) : (
              <Text style={{ fontSize: 40, fontWeight: 'bold', color: theme.text }}>
                {info.name?.[0]?.toUpperCase() ?? '?'}
              </Text>
            )}
          </View>
          <Text style={{ fontSize: 22, fontWeight: 'bold', color: theme.text }}>{info.name}</Text>
          {info.type === 'dm' && (
            <Text style={{ fontSize: 14, color: theme.icon, marginTop: 2 }}>@{info.username}</Text>
          )}
          <Text style={{ fontSize: 14, color: theme.subText, textAlign: 'center', marginTop: 10 }}>
            {info.description || info.bio || 'Нет описания'}
          </Text>
        </View>

        {info.type === 'group' && (
          <View style={{ marginTop: 4 }}>
            <Text style={{ fontSize: 16, fontWeight: 'bold', paddingHorizontal: 15, marginBottom: 10, color: theme.text }}>
              Участники ({info.members?.length ?? 0})
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 15, gap: 15, paddingVertical: 10 }}
            >
              {info.members?.map((member) => (
                <View key={member.id} style={{ alignItems: 'center', width: 64 }}>
                  <View
                    style={{
                      width: 50,
                      height: 50,
                      borderRadius: 25,
                      overflow: 'hidden',
                      backgroundColor: theme.bubbleOther,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {absoluteUrl(member.avatarUrl) ? (
                      <Image source={{ uri: absoluteUrl(member.avatarUrl) as string }} style={{ width: '100%', height: '100%' }} />
                    ) : (
                      <Text style={{ fontSize: 18, fontWeight: 'bold', color: theme.text }}>
                        {member.displayName?.[0]?.toUpperCase() ?? '?'}
                      </Text>
                    )}
                  </View>
                  <Text numberOfLines={1} style={{ fontSize: 12, color: theme.text, marginTop: 4 }}>
                    {member.displayName}
                  </Text>
                  <Text style={{ fontSize: 10, color: member.online ? theme.online : theme.subText }}>
                    {member.online ? 'онлайн' : 'оффлайн'}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        )}

        <View style={{ marginTop: 20 }}>
          <Text style={{ fontSize: 16, fontWeight: 'bold', paddingHorizontal: 15, marginBottom: 10, color: theme.text }}>
            Вложения
          </Text>
          <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: theme.border }}>
            {tabs.map((tab) => (
              <TouchableOpacity
                key={tab.key}
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  alignItems: 'center',
                  borderBottomWidth: activeTab === tab.key ? 2 : 0,
                  borderBottomColor: theme.icon,
                }}
                onPress={() => setActiveTab(tab.key)}
              >
                <Text
                  style={{
                    color: activeTab === tab.key ? theme.icon : theme.subText,
                    fontWeight: activeTab === tab.key ? 'bold' : 'normal',
                  }}
                >
                  {tab.label} {tab.count > 0 ? tab.count : ''}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ padding: 10 }}>
            {activeTab === 'photos' && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {photos.map((photo, index) => (
                  <TouchableOpacity
                    key={photo.id}
                    onPress={() => {
                      setImageIndex(index);
                      setViewerVisible(true);
                    }}
                  >
                    <Image
                      source={{ uri: photo.absolute }}
                      style={{ width: 80, height: 80, borderRadius: 8, backgroundColor: theme.bubbleOther }}
                    />
                  </TouchableOpacity>
                ))}
                {photos.length === 0 && <Text style={{ color: theme.subText }}>Нет фото</Text>}
              </View>
            )}

            {(activeTab === 'videos' || activeTab === 'files') && (
              <View>
                {(activeTab === 'videos' ? videos : files).map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      padding: 12,
                      backgroundColor: theme.bubbleOther,
                      borderRadius: 8,
                      marginBottom: 8,
                    }}
                    onPress={() => {
                      if (!item.fileUrl) return;
                      downloadAndShare(item.fileUrl, item.fileName || 'file').catch(() =>
                        Alert.alert('Ошибка', 'Не удалось открыть файл'),
                      );
                    }}
                  >
                    <Ionicons
                      name={activeTab === 'videos' ? 'videocam-outline' : 'document-outline'}
                      size={26}
                      color={theme.icon}
                    />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15 }}>
                        {item.fileName || (activeTab === 'videos' ? 'Видео' : 'Файл')}
                      </Text>
                      <Text style={{ color: theme.subText, fontSize: 12 }}>
                        {item.senderName}
                        {formatFileSize(item.fileSize) ? ` · ${formatFileSize(item.fileSize)}` : ''}
                      </Text>
                    </View>
                    <Ionicons name="download-outline" size={22} color={theme.subText} />
                  </TouchableOpacity>
                ))}
                {(activeTab === 'videos' ? videos : files).length === 0 && (
                  <Text style={{ color: theme.subText }}>
                    {activeTab === 'videos' ? 'Нет видео' : 'Нет файлов'}
                  </Text>
                )}
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      <ImageViewer
        images={viewerImages}
        index={imageIndex}
        visible={viewerVisible}
        onClose={() => setViewerVisible(false)}
      />

      <Modal visible={editVisible} transparent animationType="fade" onRequestClose={() => setEditVisible(false)}>
        <View style={[s.modalBg, { backgroundColor: theme.overlay }]}>
          <View style={[s.modalBox, { backgroundColor: theme.header }]}>
            <Text style={[s.modalTitle, { color: theme.text }]}>Редактировать группу</Text>

            <TouchableOpacity style={s.avatarPicker} onPress={pickAvatar} disabled={saving}>
              {editAvatarUrl ? (
                <Image source={{ uri: editAvatarUrl }} style={{ width: '100%', height: '100%' }} />
              ) : (
                <Ionicons name="camera" size={30} color={theme.subText} />
              )}
            </TouchableOpacity>
            <Text style={{ color: theme.icon, marginTop: 6, fontSize: 12, textAlign: 'center' }}>
              Изменить фото
            </Text>

            <Text style={[s.label, { color: theme.subText }]}>Название</Text>
            <TextInput
              style={[s.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bubbleOther }]}
              value={editName}
              onChangeText={setEditName}
              maxLength={64}
            />

            <Text style={[s.label, { color: theme.subText }]}>Описание</Text>
            <TextInput
              style={[
                s.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.bubbleOther, height: 80 },
              ]}
              value={editDescription}
              onChangeText={setEditDescription}
              maxLength={200}
              multiline
            />

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
              <TouchableOpacity onPress={() => setEditVisible(false)} style={{ padding: 10 }}>
                <Text style={{ color: theme.subText, fontSize: 16 }}>Отмена</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={saveChanges} style={{ padding: 10 }} disabled={saving}>
                {saving ? (
                  <ActivityIndicator color={theme.icon} />
                ) : (
                  <Text style={{ color: theme.icon, fontSize: 16, fontWeight: 'bold' }}>Сохранить</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  modalBg: { flex: 1, justifyContent: 'center', padding: 20 },
  modalBox: { borderRadius: 12, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 10 },
  label: { fontSize: 13, marginBottom: 5, marginTop: 10 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 15 },
  avatarPicker: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 90,
    width: 90,
    borderRadius: 45,
    backgroundColor: 'rgba(0,0,0,0.05)',
    alignSelf: 'center',
    overflow: 'hidden',
  },
});
