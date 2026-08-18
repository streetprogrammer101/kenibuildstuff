import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { loadAdminAudit } from './api';
import { useAppTheme } from './ThemeProvider';

export function AdminPanelRefactored() {
  const { colors } = useAppTheme();
  const [token, setToken] = useState('');
  const [items, setItems] = useState<Array<{ at: string; mailbox: string; action: string }>>([]);
  const [busy, setBusy] = useState(false);
  const openAudit = async () => { setBusy(true); try { setItems(await loadAdminAudit(token)); } catch (error) { Alert.alert('Admin access denied', error instanceof Error ? error.message : 'Invalid admin token.'); } finally { setBusy(false); } };
  return <ScrollView contentContainerStyle={[styles.panel, { backgroundColor: colors.background }]}><Text style={[styles.title, { color: colors.text }]}>Admin console</Text><Text style={[styles.meta, { color: colors.muted }]}>Separate admin authentication and audit access.</Text><TextInput value={token} onChangeText={setToken} placeholder="Admin token" placeholderTextColor={colors.muted} secureTextEntry style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]} /><Pressable style={[styles.button, { backgroundColor: colors.primary }]} disabled={busy || token.length < 8} onPress={openAudit}><Text style={styles.buttonText}>{busy ? 'Loading...' : 'Open audit log'}</Text></Pressable>{items.map((item, index) => <View key={`${item.at}-${index}`} style={[styles.audit, { backgroundColor: colors.surface, borderColor: colors.border }]}><Text style={[styles.action, { color: colors.text }]}>{item.action}</Text><Text style={[styles.auditMeta, { color: colors.muted }]}>{item.mailbox} · {item.at}</Text></View>)}</ScrollView>;
}

const styles = StyleSheet.create({ panel: { flexGrow: 1, padding: 20 }, title: { fontSize: 28, fontWeight: '700' }, meta: { fontSize: 13, marginTop: 4, marginBottom: 18 }, input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 15, marginBottom: 10 }, button: { borderRadius: 12, padding: 15, alignItems: 'center' }, buttonText: { color: '#fff', fontWeight: '800' }, audit: { borderWidth: 1, borderRadius: 12, padding: 13, marginTop: 10 }, action: { fontWeight: '800' }, auditMeta: { fontSize: 11, marginTop: 4 } });
