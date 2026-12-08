import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  apiAddGroupMember,
  apiCreateGroupInvite,
  apiDeleteGroup,
  apiGetChatInfo,
  apiGetChatMedia,
  apiGetUsers,
  apiLeaveGroup,
  apiRemoveGroupMember,
  apiSetGroupRole,
  apiUpdateGroupInfo,
  apiUploadFile,
  absoluteUrl,
  ChatInfo,
  ChatMember,
  Contact,
  MediaItem,
} from '../../../src/api';
import { useTheme } from '../../../src/theme';
import { downloadAndShare } from '../../../src/download';
import { formatFileSize, formatLastSeen } from '../../../src/format';
import { getSocket } from '../../../src/socket';
import { ImageViewer } from '../../../src/chat/ImageViewer';

type Tab = 'photos' | 'videos' | 'files';

function roleLabel(role?: string): string {
  if (role === 'owner') return 'владелец';
  if (role === 'admin') return 'админ';
  return 'участник';
}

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
  const [memberTarget, setMemberTarget] = useState<ChatMember | null>(null);
  const [addMemberVisible, setAddMemberVisible] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<Contact[]>([]);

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

  // Онлайн-статус и «был(а) …» обновляем живьём.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onPresence = ({ userId, online }: { userId: string; online: boolean }) => {
      setInfo((previous) => {
        if (!previous) return previous;
        if (previous.type === 'dm' && previous.peerId === userId) {
          return { ...previous, online, lastSeen: online ? previous.lastSeen : Date.now() };
        }
        if (previous.type === 'group' && previous.members) {
          return {
            ...previous,
            members: previous.members.map((member) =>
              member.id === userId ? { ...member, online } : member,
            ),
          };
        }
        return previous;
      });
    };
    socket.on('presence', onPresence);
    return () => {
      socket.off('presence', onPresence);
    };
  }, []);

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
      await apiUpdateGroupInfo(chatId, {
        name: editName.trim(),
        description: editDescription.trim(),
        avatarId: editAvatarId,
      });
      setEditVisible(false);
      await loadData();
    } catch (e) {
      Alert.alert('Ошибка', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [editAvatarId, editDescription, editName, loadData]);

  // --- управление группой ---
  const openAddMember = useCallback(async () => {
    setAddMemberVisible(true);
    try {
      const users = await apiGetUsers();
      const memberIds = new Set((info?.members ?? []).map((member) => member.id));
      setAvailableUsers(users.filter((user) => !memberIds.has(user.id)));
    } catch {
      setAvailableUsers([]);
    }
  }, [info]);

  const addMember = useCallback(
    async (userId: string) => {
      try {
        const updated = await apiAddGroupMember(chatId, userId);
        setInfo(updated);
        setAddMemberVisible(false);
      } catch (e) {
        Alert.alert('Ошибка', (e as Error).message);
      }
    },
    [chatId],
  );

  const removeMember = useCallback(
    async (userId: string) => {
      setMemberTarget(null);
      try {
        setInfo(await apiRemoveGroupMember(chatId, userId));
      } catch (e) {
        Alert.alert('Ошибка', (e as Error).message);
      }
    },
    [chatId],
  );

  const changeRole = useCallback(
    async (userId: string, role: 'admin' | 'member') => {
      setMemberTarget(null);
      try {
        setInfo(await apiSetGroupRole(chatId, userId, role));
      } catch (e) {
        Alert.alert('Ошибка', (e as Error).message);
      }
    },
    [chatId],
  );

  const shareInvite = useCallback(async () => {
    try {
      const invite = await apiCreateGroupInvite(chatId);
      await Clipboard.setStringAsync(invite.link);
      Alert.alert('Ссылка скопирована', `${invite.link}\n\nОтправьте её тому, кого хотите пригласить.`);
    } catch (e) {
      Alert.alert('Ошибка', (e as Error).message);
    }
  }, [chatId]);

  const leaveGroup = useCallback(() => {
    Alert.alert('Выйти из группы?', 'Вы перестанете получать сообщения.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Выйти',
        style: 'destructive',
        onPress: async () => {
          try {
            await apiLeaveGroup(chatId);
            router.replace('/(main)/chats');
          } catch (e) {
            Alert.alert('Ошибка', (e as Error).message);
          }
        },
      },
    ]);
  }, [chatId]);

  const deleteGroup = useCallback(() => {
    Alert.alert('Удалить группу?', 'Группа исчезнет у всех участников.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: async () => {
          try {
            await apiDeleteGroup(chatId);
            router.replace('/(main)/chats');
          } catch (e) {
            Alert.alert('Ошибка', (e as Error).message);
          }
        },
      },
    ]);
  }, [chatId]);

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
          {info.type === 'dm' && (
            <Text style={{ fontSize: 13, color: info.online ? theme.online : theme.subText, marginTop: 4 }}>
              {info.online ? 'онлайн' : formatLastSeen(info.lastSeen ?? 0)}
            </Text>
          )}
          <Text style={{ fontSize: 14, color: theme.subText, textAlign: 'center', marginTop: 10 }}>
            {info.description || info.bio || 'Нет описания'}
          </Text>
        </View>

        {info.type === 'group' && (
          <View style={{ marginTop: 4 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 15,
                marginBottom: 10,
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: 'bold', color: theme.text }}>
                Участники ({info.members?.length ?? 0})
              </Text>
              {info.canManageMembers && (
                <TouchableOpacity onPress={openAddMember} hitSlop={8}>
                  <Ionicons name="person-add-outline" size={20} color={theme.icon} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 15, gap: 15, paddingVertical: 10 }}
            >
              {info.members?.map((member) => (
                <TouchableOpacity
                  key={member.id}
                  style={{ alignItems: 'center', width: 64 }}
                  disabled={!info.canManageMembers || member.role === 'owner'}
                  onPress={() => setMemberTarget(member)}
                >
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
                  <Text
                    style={{
                      fontSize: 10,
                      color: member.role === 'member' ? (member.online ? theme.online : theme.subText) : theme.icon,
                    }}
                  >
                    {member.role === 'member' ? (member.online ? 'онлайн' : 'оффлайн') : roleLabel(member.role)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={{ marginTop: 10 }}>
              {info.canManageMembers && (
                <TouchableOpacity
                  onPress={shareInvite}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 20,
                    paddingVertical: 14,
                    borderTopWidth: 1,
                    borderTopColor: theme.border,
                  }}
                >
                  <Ionicons name="link-outline" size={20} color={theme.icon} />
                  <Text style={{ color: theme.text, fontSize: 16 }}>Пригласить по ссылке</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={leaveGroup}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 20,
                  paddingVertical: 14,
                  borderTopWidth: 1,
                  borderTopColor: theme.border,
                }}
              >
                <Ionicons name="exit-outline" size={20} color={theme.danger} />
                <Text style={{ color: theme.danger, fontSize: 16 }}>Выйти из группы</Text>
              </TouchableOpacity>

              {info.canDelete && (
                <TouchableOpacity
                  onPress={deleteGroup}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 20,
                    paddingVertical: 14,
                    borderTopWidth: 1,
                    borderTopColor: theme.border,
                  }}
                >
                  <Ionicons name="trash-outline" size={20} color={theme.danger} />
                  <Text style={{ color: theme.danger, fontSize: 16 }}>Удалить группу</Text>
                </TouchableOpacity>
              )}
            </View>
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

      {/* Действия с участником */}
      <Modal
        visible={!!memberTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setMemberTarget(null)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: theme.overlay }}
          activeOpacity={1}
          onPress={() => setMemberTarget(null)}
        />
        {memberTarget && (
          <View
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              bottom: 32,
              borderRadius: 14,
              paddingVertical: 6,
              backgroundColor: theme.header,
            }}
          >
            <Text
              style={{ color: theme.subText, fontSize: 12, textAlign: 'center', paddingVertical: 8 }}
              numberOfLines={1}
            >
              {memberTarget.displayName}
            </Text>

            {info.myRole === 'owner' && memberTarget.role === 'member' && (
              <TouchableOpacity
                style={{ paddingVertical: 14, paddingHorizontal: 16 }}
                onPress={() => changeRole(memberTarget.id, 'admin')}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>Назначить администратором</Text>
              </TouchableOpacity>
            )}

            {info.myRole === 'owner' && memberTarget.role === 'admin' && (
              <TouchableOpacity
                style={{ paddingVertical: 14, paddingHorizontal: 16 }}
                onPress={() => changeRole(memberTarget.id, 'member')}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>Снять администратора</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={{ paddingVertical: 14, paddingHorizontal: 16 }}
              onPress={() => removeMember(memberTarget.id)}
            >
              <Text style={{ color: theme.danger, fontSize: 16 }}>Удалить из группы</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                paddingVertical: 14,
                paddingHorizontal: 16,
                borderTopWidth: 1,
                borderTopColor: theme.border,
              }}
              onPress={() => setMemberTarget(null)}
            >
              <Text style={{ color: theme.subText, fontSize: 16 }}>Отмена</Text>
            </TouchableOpacity>
          </View>
        )}
      </Modal>

      {/* Добавление участника */}
      <Modal
        visible={addMemberVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddMemberVisible(false)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: theme.overlay }}
          activeOpacity={1}
          onPress={() => setAddMemberVisible(false)}
        />
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            maxHeight: '70%',
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            backgroundColor: theme.header,
            paddingBottom: Math.max(insets.bottom, 16),
          }}
        >
          <Text
            style={{
              color: theme.text,
              fontSize: 17,
              fontWeight: '600',
              padding: 16,
            }}
          >
            Добавить участника
          </Text>
          <FlatList
            data={availableUsers}
            keyExtractor={(user) => user.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                onPress={() => addMember(item.id)}
                style={{ paddingHorizontal: 16, paddingVertical: 12 }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>{item.displayName}</Text>
                <Text style={{ color: theme.subText, fontSize: 12 }}>@{item.username}</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              <Text style={{ textAlign: 'center', color: theme.subText, padding: 24 }}>
                Некого добавить — все пользователи уже в группе
              </Text>
            }
          />
        </View>
      </Modal>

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
