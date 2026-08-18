import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useAppTheme } from './ThemeProvider';

export function SettingsPanelRefactored({ onLogout, onLogoutAll }: { onLogout: () => void; onLogoutAll: () => void }) {
  const { colors } = useAppTheme();
  const [offline, setOffline] = useState(false);
  const [notifications, setNotifications] = useState(false);

  useEffect(() => {
    Promise.all([SecureStore.getItemAsync('kbs_offline_enabled'), Notifications.getPermissionsAsync()]).then(([offlineValue, permission]) => {
      setOffline(offlineValue !== 'false');
      setNotifications(permission.status === 'granted');
    }).catch(() => undefined);
  }, []);

  const requestNotifications = async () => {
    const permission = await Notifications.requestPermissionsAsync();
    setNotifications(permission.status === 'granted');
    Alert.alert('Notifications', permission.status === 'granted' ? 'Notifications are enabled.' : 'Notification permission was not granted.');
  };
  const toggleOffline = async (value: boolean) => {
    setOffline(value);
    await SecureStore.setItemAsync('kbs_offline_enabled', String(value));
  };
  const rowStyle = { backgroundColor: colors.surface, borderColor: colors.border };
  return <ScrollView contentContainerStyle={[styles.panel, { backgroundColor: colors.background }]}>
    <Text style={[styles.title, { color: colors.text }]}>Settings</Text>
    <Text style={[styles.meta, { color: colors.muted }]}>Mailbox preferences and security</Text>
    <Pressable style={[styles.row, rowStyle]} onPress={requestNotifications}><Text style={[styles.rowText, { color: colors.text }]}>Notifications</Text><Text style={[styles.status, { color: notifications ? colors.accent : colors.muted }]}>{notifications ? 'Enabled' : 'Enable'}</Text></Pressable>
    <Pressable style={[styles.row, rowStyle]} onPress={() => Alert.alert('Spam protection', 'Use Block sender from an opened message. Blocked senders are stored on the mailbox backend.')}><Text style={[styles.rowText, { color: colors.text }]}>Spam protection</Text><Text style={[styles.chevron, { color: colors.muted }]}>›</Text></Pressable>
    <View style={[styles.row, rowStyle]}><Text style={[styles.rowText, { color: colors.text }]}>Offline mailbox</Text><Switch value={offline} onValueChange={toggleOffline} trackColor={{ false: colors.border, true: colors.primary }} thumbColor={colors.text} /></View>
    <Pressable style={[styles.row, rowStyle]} onPress={() => Alert.alert('Accessibility', 'Use device Accessibility settings for larger text, screen reader support, and reduced motion.')}><Text style={[styles.rowText, { color: colors.text }]}>Accessibility</Text><Text style={[styles.chevron, { color: colors.muted }]}>›</Text></Pressable>
    <Pressable style={[styles.logout, { borderColor: colors.danger }]} onPress={onLogoutAll}><Text style={[styles.logoutText, { color: colors.danger }]}>Log out all devices</Text></Pressable>
    <Pressable style={[styles.logout, { borderColor: colors.danger }]} onPress={onLogout}><Text style={[styles.logoutText, { color: colors.danger }]}>Log out</Text></Pressable>
  </ScrollView>;
}

const styles = StyleSheet.create({ panel: { flexGrow: 1, padding: 20 }, title: { fontSize: 28, fontWeight: '700' }, meta: { fontSize: 13, marginTop: 4, marginBottom: 18 }, row: { minHeight: 54, borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, marginBottom: 8, flexDirection: 'row', alignItems: 'center' }, rowText: { fontSize: 15, flex: 1 }, chevron: { fontSize: 24 }, status: { fontSize: 12, fontWeight: '700' }, logout: { borderWidth: 1, borderRadius: 12, padding: 15, alignItems: 'center', marginTop: 14 }, logoutText: { fontWeight: '800' } });
