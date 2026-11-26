import React from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/theme';

export default function MainLayout() {
  const { theme } = useTheme();

  return (
    <Tabs screenOptions={{ 
      tabBarActiveTintColor: theme.icon, 
      tabBarInactiveTintColor: theme.subText, // <-- Делаем неактивные иконки светлее
      headerTitleAlign: 'center',
      tabBarStyle: { backgroundColor: theme.header, borderTopColor: theme.border },
      headerStyle: { backgroundColor: theme.header },
      headerTitleStyle: { color: theme.text }
    }}>
      <Tabs.Screen 
        name="chats" 
        options={{ 
          title: 'Чаты', 
          // Если вкладка выбрана (focused), показываем закрашенную иконку, иначе контурную
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? "chatbubbles" : "chatbubbles-outline"} color={color as string} size={size} /> 
        }} 
      />
      <Tabs.Screen 
        name="contacts" 
        options={{ 
          title: 'Контакты', 
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? "people" : "people-outline"} color={color as string} size={size} /> 
        }} 
      />
      <Tabs.Screen 
        name="settings" 
        options={{ 
          title: 'Настройки', 
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? "settings" : "settings-outline"} color={color as string} size={size} /> 
        }} 
      />
    </Tabs>
  );
}