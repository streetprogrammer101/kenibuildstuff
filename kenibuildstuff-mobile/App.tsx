import { StatusBar } from 'expo-status-bar';
import * as FileSystem from 'expo-file-system/legacy';
import * as Device from 'expo-device';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';
import * as Calendar from 'expo-calendar';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import * as Speech from 'expo-speech';
import { WebView } from 'react-native-webview';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { analyzeMessage, clearMailboxSession, createFileShare, createFolder, deleteStoredFile, downloadAttachment, downloadStoredFile, loadAdminAudit, loadBroadcasts, loadContacts, loadFolders, loadMessage, loadMessages, loadStoredFiles, loadTeamAssignments, loginMailbox, logoutAllDevices, messageAction, registerPushToken, restoreMailboxSession, rewriteMessage, saveTeamAssignment, searchMessagesWithAI, sendMessage, setMessageSeen, setSenderBlocked, translateMessage, uploadStoredFile, type TeamAssignment } from './src/api';
import { initializeStorage } from './src/storage';
import {
  Alert,
  ActivityIndicator,
  AccessibilityInfo,
  Animated,
  Easing,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { theme } from './src/theme';
import { ThemeProvider, useAppTheme } from './src/ThemeProvider';
import { FilesPanelRefactored } from './src/FilesPanel';
import { SettingsPanelRefactored } from './src/SettingsPanel';
import { AdminPanelRefactored } from './src/AdminPanel';
import { ComposePanelRefactored } from './src/ComposePanel';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

type Message = {
  id: string;
  sender: string;
  email: string;
  subject: string;
  preview: string;
  body: string;
  time: string;
  color: string;
  starred: boolean;
  unread: boolean;
  attachment?: string;
  attachmentPart?: string;
  html?: string;
  broadcast?: boolean;
  threadCount?: number;
  attachments?: Array<{ part: string; filename: string; type: string; bytes: number }>;
};

const initialMessages: Message[] = [
  {
    id: '1', sender: 'cPanel', email: 'cpanel@kenibuildstuff.com',
    subject: 'Client configuration settings for pa@kenibuildstuff.com',
    preview: 'Your secure mail client settings are ready.',
    body: 'Your mailbox is ready. Use the secure IMAP and SMTP settings below to connect your devices.',
    time: '3:30 AM', color: '#2d9bf0', starred: false, unread: true, attachment: 'mail-settings.pdf',
  },
  {
    id: '2', sender: 'KeniBuildStuff Admin', email: 'admin@kenibuildstuff.com',
    subject: 'Welcome to the new company mailbox',
    preview: 'Everything you need to manage company email.',
    body: 'Welcome. The new mailbox app is now available for the team.',
    time: 'Yesterday', color: '#7c5cff', starred: true, unread: false, broadcast: true,
  },
  {
    id: '3', sender: 'Store Alerts', email: 'alerts@kenibuildstuff.com',
    subject: 'Your store report is ready', preview: 'A new weekly performance report is available.',
    body: 'Your latest store performance report is attached for review.', time: 'Mon', color: '#f59e0b', starred: false, unread: false, attachment: 'weekly-report.xlsx',
  },
];

const folders = ['Inbox', 'Starred', 'Archive', 'Sent', 'Drafts', 'Spam', 'Trash'];

async function registerForPushNotifications() {
  if (!Device.isDevice) return;
  const permissions = await Notifications.getPermissionsAsync();
  let status = permissions.status;
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return;
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('mail', { name: 'Mailbox', importance: Notifications.AndroidImportance.DEFAULT });
  const projectId = '7f0bd32c-a467-45c2-95d2-796155f49789';
  const result = await Notifications.getExpoPushTokenAsync({ projectId });
  await registerPushToken(result.data);
}

function calendarAttachment(message: Message) {
  return message.attachments?.find((item) => item.filename.toLowerCase().endsWith('.ics') || item.type.toLowerCase() === 'text/calendar');
}

function parseIcsDate(value: string): Date | null {
  const clean = value.trim().replace(/\r/g, '');
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z)?$/);
  if (!match) return null;
  const [, year, month, day, hour = '00', minute = '00', second = '00', utc] = match;
  return utc ? new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute, +second)) : new Date(+year, +month - 1, +day, +hour, +minute, +second);
}

function parseIcs(text: string): { title: string; startDate: Date; endDate: Date; location?: string; notes?: string } | null {
  const lines = text.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
  const value = (name: string) => lines.find((line) => line.startsWith(`${name}:`) || line.startsWith(`${name};`))?.split(':').slice(1).join(':').trim();
  const startDate = parseIcsDate(value('DTSTART') || '');
  if (!startDate) return null;
  const endDate = parseIcsDate(value('DTEND') || '') || new Date(startDate.getTime() + 60 * 60 * 1000);
  return { title: value('SUMMARY') || 'Calendar invitation', startDate, endDate, location: value('LOCATION'), notes: value('DESCRIPTION') };
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let speechActive = false;

function speakMailboxUpdate(messages: Array<{ from: string; seen: boolean }>, welcome = false) {
  const unread = messages.filter((item) => !item.seen);
  if ((!unread.length && !welcome) || speechActive) return;
  const names = unread.map((item) => item.from.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3);
  const countText = unread.length === 0 ? 'no new messages' : unread.length === 1 ? 'one new message' : `${unread.length} new messages`;
  const senderText = names.length ? ` from ${names.join(', ')}.` : '.';
  const greeting = welcome ? 'Welcome back. ' : '';
  speechActive = true;
  Speech.speak(`${greeting}You have ${countText}${senderText}`, { rate: 0.86, pitch: 1, volume: 0.86, onDone: () => { speechActive = false; }, onStopped: () => { speechActive = false; }, onError: () => { speechActive = false; } });
}

const mailboxCachePath = `${FileSystem.documentDirectory || ''}mailbox-cache.json`;
const composeDraftPath = `${FileSystem.documentDirectory || ''}compose-draft.json`;
const loginKeyboardStyle = { flex: 1 } as const;
const loginScrollStyle = { flexGrow: 1 } as const;
const passwordWrapStyle = { alignItems: 'center', borderRadius: 13, borderWidth: 1, flexDirection: 'row', marginBottom: 12 } as const;
const passwordInputStyle = { flex: 1, fontSize: 16, padding: 15 } as const;
const passwordToggleStyle = { alignItems: 'center', justifyContent: 'center', minHeight: 52, paddingHorizontal: 15 } as const;
const eyeIconStyle = { fontSize: 21, fontWeight: '700' } as const;

function mapApiMessage(item: { uid: number; from: string; subject: string; date: string; flagged: boolean; seen: boolean; attachments?: Array<{ part: string; filename: string; type?: string; bytes?: number }> }): Message {
  return {
    id: String(item.uid), sender: item.from || 'Unknown sender', email: item.from || '', subject: item.subject,
    preview: 'Open message to read its contents.', body: 'Message content will load from the mailbox.', time: item.date,
    color: '#2d9bf0', starred: item.flagged, unread: !item.seen,
    attachment: item.attachments?.[0]?.filename, attachmentPart: item.attachments?.[0]?.part, attachments: item.attachments?.map((attachment) => ({ part: attachment.part, filename: attachment.filename, type: attachment.type || 'application/octet-stream', bytes: attachment.bytes || 0 })),
  };
}

function threadKey(subject: string): string {
  return subject.replace(/^(re|fw|fwd):\s*/gi, '').trim().toLowerCase() || '(no subject)';
}

function friendlyFolderLabel(label: string): string {
  const clean = label.replace(/^INBOX[./]/i, '');
  if (label.toUpperCase() === 'INBOX') return 'Inbox';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function drawerGlyph(label: string): string {
  const value = friendlyFolderLabel(label).toLowerCase();
  if (value === 'inbox') return '▣';
  if (value === 'archive') return '▱';
  if (value === 'drafts') return '✎';
  if (value === 'junk' || value === 'spam') return '⚠';
  if (value === 'sent') return '➤';
  if (value === 'trash') return '▥';
  if (value === 'starred') return '☆';
  return '□';
}

function DrawerIcon({ glyph, danger = false }: { glyph: string; danger?: boolean }) {
  return <View style={[styles.drawerIconWrap, danger && styles.drawerIconDanger]}><Text style={styles.drawerIcon}>{glyph}</Text></View>;
}

function groupThreads(items: Message[]): Message[] {
  const counts = new Map<string, number>();
  items.forEach((item) => counts.set(threadKey(item.subject), (counts.get(threadKey(item.subject)) || 0) + 1));
  return items.map((item) => ({ ...item, threadCount: counts.get(threadKey(item.subject)) || 1 }));
}

async function saveMailboxCache(items: Message[]) {
  if (!FileSystem.documentDirectory) return;
  await FileSystem.writeAsStringAsync(mailboxCachePath, JSON.stringify(items.slice(0, 60)));
}

async function loadMailboxCache(): Promise<Message[]> {
  try {
    const info = await FileSystem.getInfoAsync(mailboxCachePath);
    if (!info.exists) return [];
    const raw = await FileSystem.readAsStringAsync(mailboxCachePath);
    const items = JSON.parse(raw) as Message[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export default function App() {
  return <SafeAreaProvider><ThemeProvider><MailApp /></ThemeProvider></SafeAreaProvider>;
}

function MailApp() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState('');
  const [folder, setFolder] = useState('INBOX');
  const [folderOptions, setFolderOptions] = useState(folders.map((label) => ({ raw: label === 'Inbox' ? 'INBOX' : label, label })));
  const [selected, setSelected] = useState<Message | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'mail' | 'files' | 'assistant' | 'settings' | 'admin'>('mail');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const lastUnreadCount = useRef<number | null>(null);
  const voiceGreetingSpoken = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [contacts, setContacts] = useState<string[]>([]);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [broadcast, setBroadcast] = useState<{ subject: string; body: string } | null>(null);
  const [storedFiles, setStoredFiles] = useState<Array<{ id: string; name: string; mime: string; bytes: number; created_at: string }>>([]);
  const [teamAssignments, setTeamAssignments] = useState<Record<string, TeamAssignment>>({});
  const [reduceMotion, setReduceMotion] = useState(false);
  const drawerProgress = useRef(new Animated.Value(0)).current;
  const { mode, colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const lightMode = mode === 'light';
  const isTablet = width >= 600;

  useEffect(() => {
    initializeStorage();
    loadMailboxCache().then((cached) => { if (cached.length) setMessages(cached); }).catch(() => undefined);
    restoreMailboxSession().then((storedEmail) => {
      if (storedEmail) {
        setEmail(storedEmail);
        setLoggedIn(true);
        return loadMessages().then(async (mailbox) => { if (!voiceGreetingSpoken.current) { voiceGreetingSpoken.current = true; speakMailboxUpdate(mailbox.messages, true); } lastUnreadCount.current = mailbox.messages.filter((item) => !item.seen).length; const mapped = groupThreads(mailbox.messages.map(mapApiMessage)); setMessages(mapped); await saveMailboxCache(mapped); });
      }
    }).catch((error) => { if (error instanceof Error && error.message.includes('Session expired')) clearMailboxSession(); });
  }, []);

  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => undefined); const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion); return () => subscription.remove(); }, []);
  useEffect(() => { if (!drawerOpen) return; drawerProgress.setValue(0); Animated.timing(drawerProgress, { toValue: 1, duration: reduceMotion ? 0 : 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [drawerOpen, reduceMotion, drawerProgress]);

  useEffect(() => {
    if (!loggedIn) return;
    registerForPushNotifications().catch(() => undefined);
    loadFolders().then((result) => setFolderOptions(result.folders)).catch(() => undefined);
    loadContacts().then((result) => setContacts(result.contacts)).catch(() => undefined);
    loadBroadcasts().then((result) => setBroadcast(result.broadcasts[0] || null)).catch(() => undefined);
    loadStoredFiles().then((result) => setStoredFiles(result.files)).catch(() => undefined);
    loadTeamAssignments().then((result) => setTeamAssignments(Object.fromEntries(result.assignments.map((item) => [`${item.folder}:${item.uid}`, item])))).catch(() => undefined);
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(() => { setTab('mail'); setSelected(null); });
    return () => responseSubscription.remove();
  }, [loggedIn]);

  useEffect(() => {
    if (!loggedIn) return;
    const refresh = async () => {
      try {
        const mailbox = await loadMessages();
        const unreadCount = mailbox.messages.filter((item) => !item.seen).length;
        if (lastUnreadCount.current !== null && unreadCount > lastUnreadCount.current) {
          speakMailboxUpdate(mailbox.messages);
          const increase = unreadCount - lastUnreadCount.current;
          await Notifications.scheduleNotificationAsync({ content: { title: 'New company mail', body: `${increase} new message${increase === 1 ? '' : 's'} in your inbox.` }, trigger: null });
        }
        lastUnreadCount.current = unreadCount;
      } catch (error) {
        if (error instanceof Error && error.message.includes('Session expired')) { await clearMailboxSession(); setLoggedIn(false); }
      }
    };
    refresh();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => subscription.remove();
  }, [loggedIn]);

  const visibleMessages = useMemo(() => messages.filter((message) => {
    const matchesSearch = `${message.sender} ${message.subject} ${message.preview}`.toLowerCase().includes(search.toLowerCase());
    const matchesFolder = folder === 'Inbox' ? !message.broadcast : folder === 'Starred' ? message.starred : folder === 'Archive' ? false : folder === 'Spam' ? false : true;
    return matchesSearch && matchesFolder;
  }), [messages, search, folder]);

  const updateMessage = (id: string, update: Partial<Message>) => setMessages((current) => current.map((item) => item.id === id ? { ...item, ...update } : item));
  const refreshInbox = async () => {
    setSyncing(true);
    setLoadingInbox(true);
    setInboxError('');
    try {
      const rawFolder = folderOptions.find((item) => item.label === folder || item.raw === folder)?.raw || folder;
      const mailbox = await loadMessages(rawFolder);
      const mapped = mailbox.messages.map(mapApiMessage);
      setMessages(groupThreads(mapped));
      await saveMailboxCache(mapped);
    } catch (error) {
      setInboxError(error instanceof Error ? error.message : 'Could not load mailbox.');
    } finally {
      setLoadingInbox(false);
      setSyncing(false);
    }
  };
  useEffect(() => {
    if (loggedIn && folder !== 'Starred') refreshInbox();
  }, [folder, loggedIn]);
  const logout = async () => { await clearMailboxSession(); setLoggedIn(false); };
  const openMessage = async (item: Message) => {
      updateMessage(item.id, { unread: false });
      setMessageSeen(Number(item.id), true, folderOptions.find((option) => option.label === folder || option.raw === folder)?.raw || folder).catch(() => undefined);
      setSelected(item);
      try {
      const rawFolder = folderOptions.find((option) => option.label === folder || option.raw === folder)?.raw || folder;
      const result = await loadMessage(Number(item.id), rawFolder);
      setSelected((current) => current ? { ...current, body: result.message.plain || 'No plain-text content available.', html: result.message.html, email: result.message.from, time: result.message.date, starred: result.message.flagged, attachment: result.message.attachments?.[0]?.filename, attachmentPart: result.message.attachments?.[0]?.part, attachments: result.message.attachments } : current);
    } catch (error) {
      Alert.alert('Message unavailable', error instanceof Error ? error.message : 'Could not load this message.');
    }
  };
  const toggleStar = async (item: Message) => {
    const next = !item.starred;
    updateMessage(item.id, { starred: next });
    try {
      const rawFolder = folderOptions.find((option) => option.label === folder || option.raw === folder)?.raw || folder;
      const result = await messageAction('toggle_star', Number(item.id), rawFolder);
      updateMessage(item.id, { starred: result.starred ?? next });
    } catch (error) {
      updateMessage(item.id, { starred: item.starred });
      Alert.alert('Star failed', error instanceof Error ? error.message : 'Could not update star.');
    }
  };
  const performMessageAction = async (item: Message, action: 'archive' | 'trash' | 'spam' | 'read' | 'unread') => {
    const rawFolder = folderOptions.find((option) => option.label === folder || option.raw === folder)?.raw || folder;
    try {
      if (action === 'read' || action === 'unread') {
        await setMessageSeen(Number(item.id), action === 'read', rawFolder);
        updateMessage(item.id, { unread: action !== 'read' });
      } else {
        await messageAction(action, Number(item.id), rawFolder);
        const mailbox = await loadMessages(rawFolder);
        const mapped = groupThreads(mailbox.messages.map(mapApiMessage));
        setMessages(mapped);
        await saveMailboxCache(mapped);
      }
    } catch (error) {
      Alert.alert('Action failed', error instanceof Error ? error.message : 'Could not update this message.');
    }
  };
  const addInviteToCalendar = async (item: Message) => {
    const attachment = calendarAttachment(item);
    if (!attachment) return Alert.alert('Calendar invite', 'No .ics calendar attachment was found.');
    try {
      const result = await downloadAttachment(Number(item.id), attachment.part, 'INBOX');
      const path = `${FileSystem.cacheDirectory || FileSystem.documentDirectory || ''}invite-${item.id}.ics`;
      await FileSystem.writeAsStringAsync(path, result.data, { encoding: FileSystem.EncodingType.Base64 });
      const invite = parseIcs(await FileSystem.readAsStringAsync(path));
      if (!invite) return Alert.alert('Calendar invite', 'This calendar file could not be read.');
      const permission = await Calendar.requestCalendarPermissionsAsync();
      if (permission.status !== 'granted') return Alert.alert('Calendar permission needed', 'Allow calendar access to export this invitation.');
      const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
      const calendar = calendars.find((item) => item.allowsModifications) || calendars[0];
      if (!calendar) return Alert.alert('Calendar unavailable', 'No writable calendar is available on this device.');
      await Calendar.createEventAsync(calendar.id, invite);
      Alert.alert('Added to calendar', invite.title);
    } catch (error) {
      Alert.alert('Calendar export failed', error instanceof Error ? error.message : 'Could not export this invitation.');
    }
  };

  if (!loggedIn) {
    return (
      <KeyboardAvoidingView style={[loginKeyboardStyle, { backgroundColor: colors.background }]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}>
      <ScrollView contentContainerStyle={[styles.loginPage, loginScrollStyle, { backgroundColor: colors.background, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }, lightMode && styles.loginPageLight]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <StatusBar style={lightMode ? 'dark' : 'light'} />
        <View style={styles.loginGlow} />
        <Image source={require('./assets/kbs-logo.png')} style={styles.logo} />
        <Text style={[styles.brand, { color: colors.text }]}>KeniBuildStuff Mail</Text>
        <Text style={[styles.loginSubtitle, { color: colors.muted }]}>Your focused company inbox.</Text>
        <View style={[styles.loginCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={styles.cardEyebrow}>SECURE MAILBOX</Text>
          <Text style={[styles.loginTitle, { color: colors.text }]}>Sign in</Text>
          <TextInput value={email} onChangeText={setEmail} placeholder="Email address" placeholderTextColor={colors.muted} autoCapitalize="none" keyboardType="email-address" style={[styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} />
          <View style={[passwordWrapStyle, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <TextInput value={password} onChangeText={setPassword} placeholder="Mailbox password" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry={!showPassword} style={[passwordInputStyle, { color: colors.text }]} />
            <Pressable style={passwordToggleStyle} onPress={() => setShowPassword((current) => !current)} accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}>
              <Text style={[eyeIconStyle, { color: colors.muted }]}>{showPassword ? '◉' : '◌'}</Text>
            </Pressable>
          </View>
          <Pressable style={styles.primaryButton} disabled={loggingIn} onPress={async () => {
            setLoginError('');
            setLoggingIn(true);
            try {
              await loginMailbox(email, password);
              setLoadingInbox(true);
              setInboxError('');
              const mailbox = await loadMessages();
              if (!voiceGreetingSpoken.current) { voiceGreetingSpoken.current = true; speakMailboxUpdate(mailbox.messages, true); }
              lastUnreadCount.current = mailbox.messages.filter((item) => !item.seen).length;
              const mapped = mailbox.messages.map(mapApiMessage);
              setMessages(groupThreads(mapped));
              await saveMailboxCache(mapped);
              setLoggedIn(true);
              setLoadingInbox(false);
            } catch (error) {
              setLoadingInbox(false);
              setInboxError(error instanceof Error ? error.message : 'Could not load mailbox.');
              setLoginError(error instanceof Error ? error.message : 'Mailbox login failed.');
            } finally {
              setLoggingIn(false);
            }
          }}><Text style={styles.primaryButtonText}>{loggingIn ? 'Connecting...' : 'Open inbox'}</Text></Pressable>
          {loginError !== '' && <Text style={styles.loginError}>{loginError}</Text>}
          <Text style={[styles.helper, { color: colors.muted }]}>Connects to your existing company mailbox.</Text>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (selected) { const selectedFolder = folderOptions.find((option) => option.label === folder || option.raw === folder)?.raw || folder; return <ThemedMessageReader message={selected} assignment={teamAssignments[`${selectedFolder}:${selected.id}`]} onSaveAssignment={async (assignee, note) => { const result = await saveTeamAssignment(selectedFolder, Number(selected.id), assignee, note); setTeamAssignments((current) => ({ ...current, [`${selectedFolder}:${selected.id}`]: result.assignment })); }} onBack={() => setSelected(null)} onArchive={async () => { await messageAction('archive', Number(selected.id), 'INBOX'); setSelected(null); }} onStar={() => toggleStar(selected)} onSpam={async () => { await messageAction('spam', Number(selected.id), 'INBOX'); setSelected(null); }} onBlock={async () => { const sender = selected.email.match(/<([^>]+)>/)?.[1] || selected.email; if (!sender.includes('@')) return Alert.alert('Block sender', 'Sender address is unavailable.'); await setSenderBlocked(sender, true); Alert.alert('Sender blocked', sender); setSelected(null); await refreshInbox(); }} onCalendar={() => addInviteToCalendar(selected)} onDownload={async (part?: string) => { const attachment = selected.attachments?.find((item) => item.part === part) || selected.attachments?.[0]; if (!attachment) return; const result = await downloadAttachment(Number(selected.id), attachment.part, 'INBOX'); const path = `${FileSystem.documentDirectory || ''}${attachment.filename}`; await FileSystem.writeAsStringAsync(path, result.data, { encoding: FileSystem.EncodingType.Base64 }); Alert.alert('Attachment saved', path); }} />; }

  return (
      <View style={[styles.app, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }, lightMode && styles.appLight, isTablet && styles.tabletApp]}>
      <StatusBar style={lightMode ? 'dark' : 'light'} />
      <View style={[styles.topbar, styles.mobileHeader, lightMode && styles.topbarLight]}>
        <Pressable style={styles.iconButton} onPress={() => setDrawerOpen(!drawerOpen)}><Text style={styles.iconText}>☰</Text></Pressable>
        <Image source={require('./assets/kbs-logo.png')} style={[styles.topLogo, styles.mobileTopLogo]} />
        <View style={styles.topTitle}><Text style={styles.appTitle}>Mail</Text><Text style={styles.account}>pa@kenibuildstuff.com</Text></View>
        <Pressable style={styles.iconButton} onPress={refreshInbox} disabled={syncing}><Text style={styles.iconText}>{syncing ? '...' : '↻'}</Text></Pressable>
        <Pressable style={styles.composeCircle} onPress={() => setComposeOpen(true)}><Text style={styles.composeIcon}>+</Text></Pressable>
      </View>
      <View style={[styles.searchWrap, lightMode && styles.searchWrapLight]}><Text style={styles.searchIcon}>⌕</Text><TextInput value={search} onChangeText={setSearch} placeholder="Search mail" placeholderTextColor={lightMode ? '#64748b' : '#8295b4'} style={[styles.searchInput, lightMode && styles.lightInputText]} /></View>

      {drawerOpen && <Animated.View style={[styles.drawer, styles.mobileDrawer, { opacity: drawerProgress, transform: [{ translateX: drawerProgress.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) }] }]}>{folderOptions.map((item) => <Pressable key={item.raw} style={[styles.drawerItemEnhanced, (folder === item.label || folder === item.raw) && styles.drawerActive]} onPress={() => { setFolder(item.label); setDrawerOpen(false); }}><DrawerIcon glyph={drawerGlyph(item.label)} /><Text style={styles.drawerText}>{friendlyFolderLabel(item.label)}</Text></Pressable>)}<Pressable style={styles.drawerItemEnhanced} onPress={() => { setDrawerOpen(false); setFolderModalOpen(true); }}><DrawerIcon glyph="＋" /><Text style={styles.drawerText}>New folder</Text></Pressable><Pressable style={styles.drawerItemEnhanced} onPress={logout}><DrawerIcon glyph="↪" danger /><Text style={styles.drawerText}>Log out</Text></Pressable></Animated.View>}


      {tab === 'mail' && <>
        <View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>{folder === 'INBOX' ? 'Inbox' : folder}</Text><Text style={styles.sectionMeta}>{visibleMessages.length} messages</Text></View><Pressable style={styles.broadcastPill} onPress={() => setFolder('INBOX')}><Text style={styles.broadcastText}>Broadcasts</Text></Pressable></View>
        {folder === 'INBOX' && broadcast && <Pressable style={styles.broadcastBanner} onPress={() => Alert.alert(broadcast.subject, broadcast.body)}><Text style={styles.bannerIcon}>✦</Text><View><Text style={styles.bannerTitle}>{broadcast.subject}</Text><Text style={styles.bannerSubtitle}>Admin broadcast</Text></View><Text style={styles.chevron}>›</Text></Pressable>}
        <FlatList data={visibleMessages} keyExtractor={(item) => item.id} contentContainerStyle={styles.list} refreshing={syncing} onRefresh={refreshInbox} renderItem={({ item }) => <ThemedMessageCard message={item} onPress={() => openMessage(item)} onStar={() => toggleStar(item)} onAction={(action) => performMessageAction(item, action)} />} ListEmptyComponent={loadingInbox ? <ActivityIndicator color="#55b9ff" size="large" style={styles.loading} /> : <View style={styles.emptyState}><Text style={styles.empty}>{inboxError || 'No messages here.'}</Text><Pressable onPress={refreshInbox}><Text style={styles.retry}>Retry</Text></Pressable></View>} />
      </>}
      {tab === 'assistant' && <AssistantPanel message={messages[0]} messages={messages} assignments={teamAssignments} onOpenMessage={openMessage} />}
      {tab === 'files' && <FilesPanelRefactored files={storedFiles} onRefresh={async () => { const result = await loadStoredFiles(); setStoredFiles(result.files); }} onUpload={async () => { const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true }); if (picked.canceled) return; const file = picked.assets[0]; if ((file.size || 0) > 500 * 1024 * 1024) throw new Error('Maximum file size is 500 MB.'); const data = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 }); await uploadStoredFile(file.name, file.mimeType || 'application/octet-stream', data); const result = await loadStoredFiles(); setStoredFiles(result.files); }} onShare={async (id) => { const result = await createFileShare(id, 24); Alert.alert('Share link created', `${result.share.url}\nExpires: ${result.share.expires_at}`); }} onDelete={async (id) => { await deleteStoredFile(id); setStoredFiles((current) => current.filter((file) => file.id !== id)); }} onDownload={async (id, name) => { const result = await downloadStoredFile(id); const path = `${FileSystem.documentDirectory || ''}${name}`; await FileSystem.writeAsStringAsync(path, result.data, { encoding: FileSystem.EncodingType.Base64 }); if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path, { dialogTitle: `Share ${name}` }); else Alert.alert('File saved', path); }} />}
      {tab === 'settings' && <SettingsPanelRefactored onLogout={logout} onLogoutAll={async () => { Alert.alert('Log out all devices?', 'Every active session for this mailbox will be revoked.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Log out all', style: 'destructive', onPress: async () => { try { await logoutAllDevices(); await clearMailboxSession(); setLoggedIn(false); } catch (error) { Alert.alert('Could not revoke sessions', error instanceof Error ? error.message : 'Try again.'); } } }]); }} />}
      {tab === 'admin' && <AdminPanelRefactored />}
      <Modal visible={composeOpen} animationType={reduceMotion ? 'none' : 'slide'} transparent onRequestClose={() => setComposeOpen(false)}><ComposePanelRefactored contacts={contacts} onClose={() => setComposeOpen(false)} onSend={async (to, subject, body, attachment) => { await new Promise<void>((resolve, reject) => { let settled = false; const finish = (callback: () => void) => { if (settled) return; settled = true; callback(); }; const timer = setTimeout(() => finish(resolve), 8000); Alert.alert('Undo send?', 'Your message will be sent in 8 seconds.', [{ text: 'Undo', style: 'cancel', onPress: () => { clearTimeout(timer); finish(() => reject(new Error('Send canceled.'))); } }, { text: 'Send now', onPress: () => { clearTimeout(timer); finish(resolve); } }], { cancelable: false }); }); await sendMessage(to, subject, body, attachment); Alert.alert('Sent', 'Your message was sent.'); }} /></Modal>
      <Modal visible={folderModalOpen} animationType={reduceMotion ? 'none' : 'fade'} transparent onRequestClose={() => setFolderModalOpen(false)}><FolderModal onClose={() => setFolderModalOpen(false)} onCreate={async (name) => { const result = await createFolder(name); setFolderOptions(result.folders); setFolder(name); setFolderModalOpen(false); }} /></Modal>
      <View style={[styles.bottomNav, styles.mobileFooter, { backgroundColor: colors.background, borderTopColor: colors.border }]}><Pressable style={[styles.bottomItem, tab === 'mail' && { backgroundColor: colors.elevated }]} onPress={() => setTab('mail')}><Text style={[styles.bottomIcon, { color: colors.muted }]}>Inbox</Text></Pressable><Pressable style={[styles.bottomItem, tab === 'files' && { backgroundColor: colors.elevated }]} onPress={() => setTab('files')}><Text style={[styles.bottomIcon, { color: colors.muted }]}>Files</Text></Pressable><Pressable onPress={() => setComposeOpen(true)} style={styles.fab}><Text style={styles.fabText}>+</Text></Pressable><Pressable style={[styles.bottomItem, tab === 'assistant' && { backgroundColor: colors.elevated }]} onPress={() => setTab('assistant')}><Text style={[styles.bottomIcon, { color: colors.muted }]}>AI</Text></Pressable><Pressable style={[styles.bottomItem, tab === 'settings' && { backgroundColor: colors.elevated }]} onPress={() => setTab('settings')}><Text style={[styles.bottomIcon, { color: colors.muted }]}>More</Text></Pressable></View>
    </View>
  );
}

function ThemedMessageCard({ message, onPress, onStar, onAction }: { message: Message; onPress: () => void; onStar: () => void; onAction: (action: 'archive' | 'trash' | 'spam' | 'read' | 'unread') => void }) {
  const { colors } = useAppTheme();
  return <View style={[styles.messageCard, styles.messageCardStack, { backgroundColor: colors.surface, borderColor: colors.border }]}><Pressable style={({ pressed }) => [styles.messageMain, pressed && styles.messagePressed, pressed && { backgroundColor: colors.elevated }]} onPress={onPress}><View style={[styles.avatar, { backgroundColor: message.color }]}><Text style={styles.avatarText}>{message.sender.slice(0, 1)}</Text></View><View style={styles.messageCopy}><View style={styles.messageLine}><Text style={[styles.sender, { color: colors.text }, message.unread && styles.unread]} numberOfLines={1}>{message.sender}</Text><Text style={[styles.time, { color: colors.muted }]}>{message.time}</Text></View><Text style={[styles.subject, { color: colors.text }, message.unread && styles.unread]} numberOfLines={1}>{message.subject}{(message.threadCount || 1) > 1 ? `  (${message.threadCount})` : ''}</Text><Text style={[styles.preview, { color: colors.muted }]} numberOfLines={1}>{message.preview}</Text>{message.attachment && <View style={[styles.attachment, { backgroundColor: colors.elevated }]}><Text style={[styles.attachmentIcon, { color: colors.accent }]}>FILE</Text><Text style={[styles.attachmentText, { color: colors.muted }]}>{message.attachment}</Text></View>}</View><Pressable onPress={onStar} hitSlop={12}><Text style={[styles.star, { color: colors.muted }, message.starred && styles.starred]}>{message.starred ? '★' : '☆'}</Text></Pressable></Pressable><View style={styles.messageActions}><Pressable onPress={() => onAction('archive')}><Text style={[styles.messageActionText, { color: colors.accent }]}>Archive</Text></Pressable><Pressable onPress={() => onAction('trash')}><Text style={[styles.messageActionText, { color: colors.accent }]}>Delete</Text></Pressable><Pressable onPress={() => onAction(message.unread ? 'read' : 'unread')}><Text style={[styles.messageActionText, { color: colors.accent }]}>{message.unread ? 'Read' : 'Unread'}</Text></Pressable><Pressable onPress={() => onAction('spam')}><Text style={[styles.messageActionText, { color: colors.accent }]}>Spam</Text></Pressable></View></View>;
}

function MessageCard({ message, onPress, onStar, onAction }: { message: Message; onPress: () => void; onStar: () => void; onAction: (action: 'archive' | 'trash' | 'spam' | 'read' | 'unread') => void }) {
  return <View style={styles.messageCard}><Pressable style={({ pressed }) => [styles.messageMain, pressed && styles.messagePressed]} onPress={onPress}><View style={[styles.avatar, { backgroundColor: message.color }]}><Text style={styles.avatarText}>{message.sender.slice(0, 1)}</Text></View><View style={styles.messageCopy}><View style={styles.messageLine}><Text style={[styles.sender, message.unread && styles.unread]} numberOfLines={1}>{message.sender}</Text><Text style={styles.time}>{message.time}</Text></View><Text style={[styles.subject, message.unread && styles.unread]} numberOfLines={1}>{message.subject}{(message.threadCount || 1) > 1 ? `  (${message.threadCount})` : ''}</Text><Text style={styles.preview} numberOfLines={1}>{message.preview}</Text>{message.attachment && <View style={styles.attachment}><Text style={styles.attachmentIcon}>▣</Text><Text style={styles.attachmentText}>{message.attachment}</Text></View>}</View><Pressable onPress={onStar} hitSlop={12}><Text style={[styles.star, message.starred && styles.starred]}>{message.starred ? '★' : '☆'}</Text></Pressable></Pressable><View style={styles.messageActions}><Pressable onPress={() => onAction('archive')}><Text style={styles.messageActionText}>Archive</Text></Pressable><Pressable onPress={() => onAction('trash')}><Text style={styles.messageActionText}>Delete</Text></Pressable><Pressable onPress={() => onAction(message.unread ? 'read' : 'unread')}><Text style={styles.messageActionText}>{message.unread ? 'Read' : 'Unread'}</Text></Pressable><Pressable onPress={() => onAction('spam')}><Text style={styles.messageActionText}>Spam</Text></Pressable></View></View>;
}

function TeamAssignmentPanel({ assignment, onSave }: { assignment?: TeamAssignment; onSave: (assignee: string, note: string) => Promise<void> }) {
  const { colors } = useAppTheme();
  const [editing, setEditing] = useState(false);
  const [assignee, setAssignee] = useState(assignment?.assignee || '');
  const [note, setNote] = useState(assignment?.note || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setAssignee(assignment?.assignee || ''); setNote(assignment?.note || ''); }, [assignment]);
  return <View style={[styles.teamCard, { backgroundColor: colors.elevated, borderColor: colors.border }]}><View style={styles.teamHeader}><View><Text style={[styles.summaryLabel, { color: colors.accent }]}>TEAM OWNERSHIP</Text><Text style={[styles.teamOwner, { color: colors.text }]}>{assignment ? `Assigned to ${assignment.assignee}` : 'Unassigned'}</Text></View><Pressable onPress={() => setEditing(!editing)}><Text style={[styles.teamEdit, { color: colors.accent }]}>{editing ? 'Close' : 'Assign'}</Text></Pressable></View>{assignment?.note && !editing && <Text style={[styles.teamNote, { color: colors.muted }]}>Internal note: {assignment.note}</Text>}{editing && <><TextInput value={assignee} onChangeText={setAssignee} placeholder="Staff name or email" placeholderTextColor={colors.muted} style={[styles.teamInput, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} /><TextInput value={note} onChangeText={setNote} placeholder="Internal note" placeholderTextColor={colors.muted} multiline style={[styles.teamInput, styles.teamNoteInput, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} /><Pressable style={[styles.teamSave, { backgroundColor: colors.primary }]} disabled={busy || !assignee.trim()} onPress={async () => { setBusy(true); try { await onSave(assignee.trim(), note.trim()); setEditing(false); } catch (error) { Alert.alert('Assignment failed', error instanceof Error ? error.message : 'Could not save assignment.'); } finally { setBusy(false); } }}><Text style={styles.sendText}>{busy ? 'Saving...' : 'Save ownership'}</Text></Pressable></>}</View>;
}

function ThemedMessageReader({ message, assignment, onSaveAssignment, onBack, onArchive, onStar, onSpam, onBlock, onCalendar, onDownload }: { message: Message; assignment?: TeamAssignment; onSaveAssignment: (assignee: string, note: string) => Promise<void>; onBack: () => void; onArchive: () => void; onStar: () => void; onSpam: () => void; onBlock: () => void; onCalendar: () => void; onDownload: (...args: any[]) => void }) {
  const { colors, mode } = useAppTheme();
  const invite = calendarAttachment(message);
  return <SafeAreaView style={[styles.app, { backgroundColor: colors.background }]}><StatusBar style={mode === 'light' ? 'dark' : 'light'} /><View style={[styles.readerTop, { borderBottomColor: colors.border }]}><Pressable onPress={onBack} accessibilityLabel="Back to inbox"><Text style={[styles.back, { color: colors.text }]}>‹</Text></Pressable><Text style={[styles.readerFolder, { color: colors.muted }]}>Inbox</Text><View style={styles.readerActions}><Pressable onPress={onArchive} accessibilityLabel="Archive message"><Text style={[styles.actionIcon, { color: colors.muted }]}>□</Text></Pressable><Pressable onPress={onStar} accessibilityLabel={message.starred ? 'Unstar message' : 'Star message'}><Text style={[styles.actionIcon, { color: message.starred ? '#ffc44d' : colors.muted }]}>{message.starred ? '★' : '☆'}</Text></Pressable><Pressable onPress={onSpam} accessibilityLabel="Report spam"><Text style={[styles.actionIcon, { color: colors.danger }]}>!</Text></Pressable></View></View><ScrollView contentContainerStyle={styles.reader}><Text style={[styles.readerSubject, { color: colors.text }]}>{message.subject}</Text><View style={[styles.senderRow, { borderBottomColor: colors.border }]}><View style={[styles.avatar, { backgroundColor: message.color }]}><Text style={styles.avatarText}>{message.sender.slice(0, 1)}</Text></View><View><Text style={[styles.sender, { color: colors.text }]}>{message.sender}</Text><Text style={[styles.readerEmail, { color: colors.muted }]}>{message.email} · {message.time}</Text></View></View><TeamAssignmentPanel assignment={assignment} onSave={onSaveAssignment} /><View style={[styles.summaryCard, { backgroundColor: colors.elevated }]}><Text style={[styles.summaryLabel, { color: colors.accent }]}>SMART SUMMARY</Text><Text style={[styles.summaryText, { color: colors.text }]}>Mailbox setup information and secure connection details are included in this message.</Text></View><EmailBody html={message.html} plain={message.body} />{message.attachment && <Pressable style={[styles.filePreview, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => onDownload(message.attachmentPart, message.attachment)}><Text style={styles.fileType}>FILE</Text><View><Text style={[styles.fileName, { color: colors.text }]}>{message.attachment}</Text><Text style={[styles.fileMeta, { color: colors.muted }]}>Tap to save securely</Text></View><Text style={[styles.download, { color: colors.accent }]}>↓</Text></Pressable>}{invite && <Pressable style={[styles.calendarButton, { backgroundColor: colors.elevated, borderColor: colors.border }]} onPress={onCalendar}><Text style={[styles.calendarIcon, { color: colors.accent }]}>CAL</Text><Text style={[styles.calendarText, { color: colors.text }]}>Add invitation to calendar</Text></Pressable>}<View style={styles.replyRow}><Pressable style={[styles.replyButton, { borderColor: colors.border }]}><Text style={[styles.replyText, { color: colors.accent }]}>Reply</Text></Pressable><Pressable style={[styles.replyButton, { borderColor: colors.border }]}><Text style={[styles.replyText, { color: colors.accent }]}>Forward</Text></Pressable><Pressable style={[styles.replyButton, { borderColor: colors.border }]} onPress={onBlock}><Text style={[styles.replyText, { color: colors.danger }]}>Block</Text></Pressable></View></ScrollView></SafeAreaView>;
}

function MessageReader({ message, onBack, onArchive, onStar, onSpam, onBlock, onDownload }: { message: Message; onBack: () => void; onArchive: () => void; onStar: () => void; onSpam: () => void; onBlock: () => void; onDownload: (...args: any[]) => void }) {
  return <SafeAreaView style={styles.app}><StatusBar style="light" /><View style={styles.readerTop}><Pressable onPress={onBack}><Text style={styles.back}>‹</Text></Pressable><Text style={styles.readerFolder}>Inbox</Text><View style={styles.readerActions}><Pressable onPress={onArchive}><Text style={styles.actionIcon}>□</Text></Pressable><Pressable onPress={onStar}><Text style={styles.actionIcon}>{message.starred ? '★' : '☆'}</Text></Pressable><Pressable onPress={onSpam}><Text style={styles.actionIcon}>!</Text></Pressable></View></View><ScrollView contentContainerStyle={styles.reader}><Text style={styles.readerSubject}>{message.subject}</Text><View style={styles.senderRow}><View style={[styles.avatar, { backgroundColor: message.color }]}><Text style={styles.avatarText}>{message.sender.slice(0, 1)}</Text></View><View><Text style={styles.sender}>{message.sender}</Text><Text style={styles.readerEmail}>{message.email} · {message.time}</Text></View></View><View style={styles.summaryCard}><Text style={styles.summaryLabel}>SMART SUMMARY</Text><Text style={styles.summaryText}>Mailbox setup information and secure connection details are included in this message.</Text></View><EmailBody html={message.html} plain={message.body} />{message.attachment && <Pressable style={styles.filePreview} onPress={onDownload}><Text style={styles.fileType}>FILE</Text><View><Text style={styles.fileName}>{message.attachment}</Text><Text style={styles.fileMeta}>Tap to save securely</Text></View><Text style={styles.download}>↓</Text></Pressable>}<View style={styles.replyRow}><Pressable style={styles.replyButton}><Text style={styles.replyText}>Reply</Text></Pressable><Pressable style={styles.replyButton}><Text style={styles.replyText}>Forward</Text></Pressable></View></ScrollView></SafeAreaView>;
}

function EmailBody({ html, plain }: { html?: string; plain: string }) {
  if (!html) return <Text style={styles.body}>{plain}</Text>;
  const styledHtml = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"><style>html,body{margin:0;padding:0;background:#fff;color:#102039;font-family:Arial,Helvetica,sans-serif;font-size:17px!important;line-height:1.7!important;overflow-wrap:anywhere}body{padding:20px!important}p,div,span,td,li{font-size:17px!important;line-height:1.7!important;color:#102039!important}h1{font-size:26px!important;line-height:1.25!important}h2{font-size:22px!important;line-height:1.3!important}h3{font-size:19px!important;line-height:1.35!important}a{color:#087bd1!important}img,table,video{max-width:100%!important;height:auto!important}table{border-collapse:collapse!important}</style></head><body>${html}</body></html>`;
  return <WebView originWhitelist={['*']} javaScriptEnabled={false} domStorageEnabled={false} textZoom={100} style={[styles.emailHtml, styles.emailHtmlLarge]} source={{ html: styledHtml }} onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:blank')} />;
}

function AssistantPanel({ message, messages, assignments, onOpenMessage }: { message?: Message; messages: Message[]; assignments: Record<string, TeamAssignment>; onOpenMessage: (message: Message) => Promise<void> }) {
  return <AssistantPanelLegacy message={message} messages={messages} assignments={assignments} onOpenMessage={onOpenMessage} />;
}

function attentionScore(message: Message): number {
  const text = `${message.subject} ${message.preview}`.toLowerCase();
  let score = message.unread ? 35 : 10;
  if (/urgent|asap|immediately|deadline|overdue|payment|invoice|problem|failure/.test(text)) score += 45;
  if (/meeting|today|tomorrow|due/.test(text)) score += 15;
  return Math.min(100, score);
}

function AttentionDashboard({ messages }: { messages: Message[] }) {
  const urgent = [...messages].sort((a, b) => attentionScore(b) - attentionScore(a)).slice(0, 3);
  return <View style={styles.attentionCard}><Text style={styles.cardEyebrow}>WHAT NEEDS YOUR ATTENTION</Text>{urgent.length === 0 ? <Text style={styles.aiCopy}>Your attention queue is empty.</Text> : urgent.map((item) => <View key={item.id} style={styles.attentionRow}><View style={styles.attentionCopy}><Text style={styles.attentionSubject} numberOfLines={1}>{item.subject}</Text><Text style={styles.attentionSender} numberOfLines={1}>{item.sender}</Text></View><Text style={styles.attentionScore}>{attentionScore(item)}</Text></View>)}</View>;
}

function RelationshipGraph({ messages }: { messages: Message[] }) {
  const contacts = Array.from(new Map(messages.map((item) => [item.email || item.sender, item.sender])).entries()).slice(0, 6);
  const threads = Array.from(new Map(messages.map((item) => [threadKey(item.subject), item])).values()).slice(0, 6);
  const attachments = messages.flatMap((item) => (item.attachments || []).map((attachment) => ({ ...attachment, subject: item.subject }))).slice(0, 6);
  return <View style={styles.graphCard}><Text style={styles.cardEyebrow}>MESSAGE RELATIONSHIP GRAPH</Text><Text style={styles.aiTitle}>People, threads, and files connected to this mailbox</Text><View style={styles.graphRoot}><Text style={styles.graphRootText}>KeniBuildStuff Mailbox</Text></View><View style={styles.graphColumn}><Text style={styles.graphLabel}>CONTACTS</Text>{contacts.map(([email, name]) => <Pressable key={email} style={styles.graphNode} onPress={() => Alert.alert(name, email)}><Text style={styles.graphNodeIcon}>●</Text><Text style={styles.graphNodeText} numberOfLines={1}>{name}</Text><Text style={styles.graphLink}>→</Text></Pressable>)}</View><View style={styles.graphColumn}><Text style={styles.graphLabel}>THREADS</Text>{threads.map((item) => <Pressable key={item.id} style={styles.graphNode} onPress={() => Alert.alert('Thread', item.subject)}><Text style={styles.graphNodeIcon}>◈</Text><Text style={styles.graphNodeText} numberOfLines={1}>{item.subject}</Text><Text style={styles.graphMeta}>{item.threadCount || 1}</Text></Pressable>)}</View>{attachments.length > 0 && <View style={styles.graphColumn}><Text style={styles.graphLabel}>RELATED FILES</Text>{attachments.map((item, index) => <Pressable key={`${item.part}-${index}`} style={styles.graphNode} onPress={() => Alert.alert('Attachment', `${item.filename}\n${item.subject}`)}><Text style={styles.graphNodeIcon}>□</Text><Text style={styles.graphNodeText} numberOfLines={1}>{item.filename}</Text></Pressable>)}</View>}</View>;
}

function CommandCenter({ messages, assignments, onOpenMessage }: { messages: Message[]; assignments: Record<string, TeamAssignment>; onOpenMessage: (message: Message) => Promise<void> }) {
  const { colors } = useAppTheme();
  const urgent = messages.filter((item) => attentionScore(item) >= 70).sort((a, b) => attentionScore(b) - attentionScore(a));
  const unread = messages.filter((item) => item.unread);
  const assigned = messages.filter((item) => Object.values(assignments).some((assignment) => assignment.uid === Number(item.id)));
  const calendar = messages.filter((item) => calendarAttachment(item));
  const actions = [...urgent, ...assigned, ...calendar, ...unread].filter((item, index, list) => list.findIndex((candidate) => candidate.id === item.id) === index).slice(0, 3);
  return <View style={[styles.commandCard, { backgroundColor: colors.surface, borderColor: colors.border }]}><View style={styles.commandHeader}><View><Text style={[styles.cardEyebrow, { color: colors.accent }]}>INBOX COMMAND CENTER</Text><Text style={[styles.commandTitle, { color: colors.text }]}>What needs action?</Text></View><Text style={[styles.commandCount, { color: colors.accent }]}>{actions.length}</Text></View><View style={styles.commandStats}><View style={styles.commandStat}><Text style={[styles.commandNumber, { color: colors.danger }]}>{urgent.length}</Text><Text style={[styles.commandLabel, { color: colors.muted }]}>Urgent</Text></View><View style={styles.commandStat}><Text style={[styles.commandNumber, { color: colors.accent }]}>{unread.length}</Text><Text style={[styles.commandLabel, { color: colors.muted }]}>Unread</Text></View><View style={styles.commandStat}><Text style={[styles.commandNumber, { color: '#ffcf70' }]}>{assigned.length}</Text><Text style={[styles.commandLabel, { color: colors.muted }]}>Assigned</Text></View><View style={styles.commandStat}><Text style={[styles.commandNumber, { color: '#8fe0c0' }]}>{calendar.length}</Text><Text style={[styles.commandLabel, { color: colors.muted }]}>Calendar</Text></View></View>{actions.length === 0 ? <Text style={[styles.commandEmpty, { color: colors.muted }]}>Nothing urgent right now.</Text> : actions.map((item) => <Pressable key={item.id} style={[styles.commandRow, { borderTopColor: colors.border }]} onPress={() => onOpenMessage(item)}><View style={[styles.commandDot, { backgroundColor: item.color }]} /><View style={styles.commandCopy}><Text style={[styles.commandSubject, { color: colors.text }]} numberOfLines={1}>{item.subject}</Text><Text style={[styles.commandReason, { color: colors.muted }]} numberOfLines={1}>{calendarAttachment(item) ? 'Calendar invitation' : assigned.some((candidate) => candidate.id === item.id) ? 'Assigned team work' : item.unread ? 'Unread message' : 'High-priority message'}</Text></View><Text style={[styles.commandArrow, { color: colors.accent }]}>›</Text></Pressable>)}</View>;
}

function AssistantPanelLegacy({ message, messages, assignments, onOpenMessage }: { message?: Message; messages: Message[]; assignments: Record<string, TeamAssignment>; onOpenMessage: (message: Message) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [query, setQuery] = useState('');
  const context = message ? `From: ${message.sender}\nSubject: ${message.subject}\n\n${message.body}` : '';
  const run = async (task: 'analyze' | 'rewrite' | 'translate' | 'search') => {
    if (!context && task !== 'search') return;
    setBusy(true);
    try {
      if (task === 'analyze') {
        const response = await analyzeMessage(context);
        setResult(`${response.result.summary}\nCategory: ${response.result.category}\nPriority: ${response.result.priority}\nDeadlines: ${response.result.deadlines.join(', ') || 'None'}\nTasks: ${response.result.tasks.join(', ') || 'None'}`);
      } else if (task === 'rewrite') {
        const response = await rewriteMessage(context, 'professional and friendly');
        setResult(response.result.text);
      } else if (task === 'translate') {
        const response = await translateMessage(context, 'Spanish');
        setResult(response.result.text);
      } else {
        const response = await searchMessagesWithAI(context, query);
        setResult(`${response.result.explanation}\nMatching message IDs: ${response.result.matching_uids.join(', ') || 'None'}`);
      }
    } catch (error) {
      Alert.alert('AI unavailable', error instanceof Error ? error.message : 'AI request failed.');
    } finally {
      setBusy(false);
    }
  };
  const detectDates = () => { if (!message) return; const source = `${message.subject} ${message.body}`; const matches = source.match(/\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?)\b/gi) || []; Alert.alert(matches.length ? 'Possible dates found' : 'No date found', matches.length ? matches.join(', ') : 'No recognizable deadline or calendar date was found.'); };
  return <ScrollView contentContainerStyle={styles.panel}><Text style={styles.sectionTitle}>AI assistant</Text><Text style={styles.sectionMeta}>One place for mailbox insight, search, and writing help.</Text><CommandCenter messages={messages} assignments={assignments} onOpenMessage={onOpenMessage} /><AttentionDashboard messages={messages} /><RelationshipGraph messages={messages} /><View style={styles.aiCard}><Text style={styles.cardEyebrow}>QUICK ACTIONS</Text><Text style={styles.aiTitle}>{message ? `Working with “${message.subject}”` : 'Open a message to unlock message tools'}</Text><View style={styles.aiChoices}><Pressable style={styles.choice} disabled={!message || busy} onPress={() => run('analyze')}><Text style={styles.choiceText}>Analyze</Text></Pressable><Pressable style={styles.choice} disabled={!message} onPress={detectDates}><Text style={styles.choiceText}>Find dates</Text></Pressable><Pressable style={styles.choice} disabled={!message} onPress={async () => { await Notifications.scheduleNotificationAsync({ content: { title: 'KeniBuildStuff follow-up', body: `Review: ${message?.subject}` }, trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 3600, repeats: false } }); Alert.alert('Reminder set', 'You will be reminded in one hour.'); }}><Text style={styles.choiceText}>Remind me</Text></Pressable></View></View><View style={styles.aiCard}><Text style={styles.cardEyebrow}>WRITE BETTER</Text><Text style={styles.aiTitle}>Improve or translate the selected message</Text><View style={styles.aiChoices}><Pressable style={styles.choice} disabled={!message || busy} onPress={() => run('rewrite')}><Text style={styles.choiceText}>Improve tone</Text></Pressable><Pressable style={styles.choice} disabled={!message || busy} onPress={() => run('translate')}><Text style={styles.choiceText}>Spanish</Text></Pressable></View></View><View style={styles.aiCard}><Text style={styles.cardEyebrow}>SEARCH YOUR MAIL</Text><TextInput value={query} onChangeText={setQuery} placeholder="Ask about your mail" placeholderTextColor="#7286a7" style={styles.aiInput} /><Pressable style={styles.aiButton} disabled={busy || !query.trim()} onPress={() => run('search')}><Text style={styles.aiButtonText}>{busy ? 'Working...' : 'Search with AI'}</Text></Pressable></View>{result !== '' && <View style={styles.resultCard}><Text style={styles.resultText}>{result}</Text></View>}</ScrollView>;
}

function FilesPanel({ files, onRefresh, onUpload, onShare, onDelete, onDownload }: { files: Array<{ id: string; name: string; mime: string; bytes: number; created_at: string }>; onRefresh: () => Promise<void>; onUpload: () => Promise<void>; onShare: (id: string) => Promise<void>; onDelete: (id: string) => Promise<void>; onDownload: (id: string, name: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const formatBytes = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return <ScrollView contentContainerStyle={styles.panel}><View style={styles.fileHeader}><View><Text style={styles.sectionTitle}>Files</Text><Text style={styles.sectionMeta}>{files.length} stored files</Text></View><View style={styles.fileHeaderActions}><Pressable style={styles.refreshSmall} disabled={busy} onPress={async () => { setBusy(true); try { await onRefresh(); } finally { setBusy(false); } }}><Text style={styles.refreshText}>{busy ? '...' : 'Refresh'}</Text></Pressable><Pressable style={styles.uploadButton} disabled={busy} onPress={async () => { setBusy(true); try { await onUpload(); } catch (error) { Alert.alert('Upload failed', error instanceof Error ? error.message : 'Could not upload file.'); } finally { setBusy(false); } }}><Text style={styles.uploadText}>{busy ? '...' : 'Upload'}</Text></Pressable></View></View>{files.length === 0 ? <Text style={styles.empty}>No stored files yet.</Text> : files.map((file) => <View key={file.id} style={styles.fileRow}><View style={styles.fileBadge}><Text style={styles.fileBadgeText}>FILE</Text></View><View style={styles.fileCopy}><Text style={styles.fileName} numberOfLines={1}>{file.name}</Text><Text style={styles.fileMeta}>{formatBytes(file.bytes)} · {file.mime}</Text></View><Pressable onPress={() => onShare(file.id)}><Text style={styles.fileAction}>Share</Text></Pressable><Pressable onPress={() => onDownload(file.id, file.name)}><Text style={styles.fileAction}>Save</Text></Pressable><Pressable onPress={() => Alert.alert('Delete file?', file.name, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => onDelete(file.id) }])}><Text style={styles.fileDelete}>×</Text></Pressable></View>)}</ScrollView>;
}

function AdminPanel() {
  const [token, setToken] = useState('');
  const [items, setItems] = useState<Array<{ at: string; mailbox: string; action: string }>>([]);
  const [busy, setBusy] = useState(false);
  return <ScrollView contentContainerStyle={styles.panel}><Text style={styles.sectionTitle}>Admin console</Text><Text style={styles.sectionMeta}>Separate admin token. Never stored in mailbox session.</Text><TextInput value={token} onChangeText={setToken} placeholder="Admin token" placeholderTextColor="#7286a7" secureTextEntry style={styles.input} /><Pressable style={styles.primaryButton} disabled={busy || token.length < 8} onPress={async () => { setBusy(true); try { setItems(await loadAdminAudit(token)); } catch (error) { Alert.alert('Admin access denied', error instanceof Error ? error.message : 'Invalid admin token.'); } finally { setBusy(false); } }}><Text style={styles.primaryButtonText}>{busy ? 'Loading...' : 'Open audit log'}</Text></Pressable>{items.map((item, index) => <View key={`${item.at}-${index}`} style={styles.auditRow}><Text style={styles.auditAction}>{item.action}</Text><Text style={styles.auditMeta}>{item.mailbox} · {item.at}</Text></View>)}</ScrollView>;
}

function SettingsPanel({ onLogout, onLogoutAll }: { onLogout: () => void; onLogoutAll: () => void }) { return <ScrollView contentContainerStyle={styles.panel}><Text style={styles.sectionTitle}>Settings</Text><Text style={styles.sectionMeta}>pa@kenibuildstuff.com</Text>{['Notifications', 'Spam protection', 'Offline mailbox', 'Security'].map((item) => <View key={item} style={styles.settingRow}><Text style={styles.settingText}>{item}</Text><Text style={styles.chevron}>›</Text></View>)}<Pressable style={styles.logoutButton} onPress={onLogoutAll}><Text style={styles.logoutText}>Log out all devices</Text></Pressable><Pressable style={styles.logoutButton} onPress={onLogout}><Text style={styles.logoutText}>Log out</Text></Pressable></ScrollView>; }

function FolderModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return <View style={styles.modalBackdrop}><View style={styles.folderModal}><Text style={styles.composeTitle}>New folder</Text><Text style={styles.folderHint}>Creates a real mailbox folder.</Text><TextInput value={name} onChangeText={setName} placeholder="Folder name" placeholderTextColor="#7286a7" style={styles.composeInput} autoFocus /><View style={styles.toolbar}><Pressable onPress={onClose}><Text style={styles.tool}>Cancel</Text></Pressable><Pressable style={styles.sendButton} disabled={busy || name.trim() === ''} onPress={async () => { setBusy(true); try { await onCreate(name.trim()); } catch (error) { Alert.alert('Folder failed', error instanceof Error ? error.message : 'Could not create folder.'); } finally { setBusy(false); } }}><Text style={styles.sendText}>{busy ? 'Creating...' : 'Create'}</Text></Pressable></View></View></View>;
}

function ComposeModal({ contacts, onClose, onSend }: { contacts: string[]; onClose: () => void; onSend: (to: string, subject: string, body: string, attachment?: { filename: string; mime: string; data: string }) => Promise<void> }) {
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<{ filename: string; mime: string; data: string }>();
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    FileSystem.getInfoAsync(composeDraftPath).then(async (info) => {
      if (info.exists) {
        try { const draft = JSON.parse(await FileSystem.readAsStringAsync(composeDraftPath)) as { to?: string; subject?: string; body?: string }; setTo(draft.to || ''); setSubject(draft.subject || ''); setBody(draft.body || ''); setRestored(Boolean(draft.to || draft.subject || draft.body)); } catch { /* Ignore invalid local draft. */ }
      }
    }).catch(() => undefined);
  }, []);
  useEffect(() => { FileSystem.writeAsStringAsync(composeDraftPath, JSON.stringify({ to, subject, body })).catch(() => undefined); }, [to, subject, body]);
  const pick = async () => { const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true }); if (result.canceled) return; const file = result.assets[0]; if ((file.size || 0) > 50 * 1024 * 1024) return Alert.alert('Attachment too large', 'Maximum size is 50 MB.'); const data = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 }); setAttachment({ filename: file.name, mime: file.mimeType || 'application/octet-stream', data }); };
  const useTemplate = (kind: 'followup' | 'support' | 'invoice') => { const templates = { followup: ['Following up', 'Hello,\n\nI am following up on our previous conversation.\n\nRegards,\nKeniBuildStuff'], support: ['Support request received', 'Hello,\n\nThank you for contacting KeniBuildStuff. We have received your request and will review it shortly.\n\nRegards,\nKeniBuildStuff'], invoice: ['Invoice follow-up', 'Hello,\n\nPlease find the invoice details below. Let me know if you have any questions.\n\nRegards,\nKeniBuildStuff'] }[kind]; setSubject(templates[0]); setBody(templates[1]); };
  const suggestions = contacts.filter((contact) => to.length > 0 && contact.includes(to.toLowerCase())).slice(0, 5);
  return <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><View style={styles.composeModal}><View style={styles.composeHeader}><View style={styles.topTitle}><Text style={styles.composeTitle}>New message</Text>{restored && <Text style={styles.draftStatus}>Draft restored</Text>}</View><Pressable onPress={onClose}><Text style={styles.close}>X</Text></Pressable></View><View style={styles.templateRow}><Text style={styles.templateLabel}>Templates</Text><Pressable style={styles.templateButton} onPress={() => useTemplate('followup')}><Text style={styles.templateText}>Follow-up</Text></Pressable><Pressable style={styles.templateButton} onPress={() => useTemplate('support')}><Text style={styles.templateText}>Support</Text></Pressable><Pressable style={styles.templateButton} onPress={() => useTemplate('invoice')}><Text style={styles.templateText}>Invoice</Text></Pressable></View><TextInput value={to} onChangeText={setTo} placeholder="To" placeholderTextColor="#7286a7" style={styles.composeInput} />{suggestions.map((contact) => <Pressable key={contact} style={styles.contactSuggestion} onPress={() => setTo(contact)}><Text style={styles.contactText}>{contact}</Text></Pressable>)}<TextInput value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor="#7286a7" style={styles.composeInput} /><TextInput value={body} onChangeText={setBody} placeholder="Write your message..." placeholderTextColor="#7286a7" multiline style={[styles.composeInput, styles.composeBody]} />{attachment && <Text style={styles.attachmentText}>Attached: {attachment.filename}</Text>}<View style={styles.toolbar}><Pressable onPress={pick}><Text style={styles.tool}>Attach</Text></Pressable><Pressable style={styles.sendButton} disabled={busy} onPress={async () => { setBusy(true); try { await onSend(to, subject, body, attachment); await FileSystem.deleteAsync(composeDraftPath, { idempotent: true }); onClose(); } catch (error) { Alert.alert('Send failed', error instanceof Error ? error.message : 'Could not send message.'); } finally { setBusy(false); } }}><Text style={styles.sendText}>{busy ? 'Sending...' : 'Send'}</Text></Pressable></View></View></KeyboardAvoidingView>;
}

function ComposeModalLegacy({ contacts, onClose, onSend }: { contacts: string[]; onClose: () => void; onSend: (to: string, subject: string, body: string, attachment?: { filename: string; mime: string; data: string }) => Promise<void> }) {
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<{ filename: string; mime: string; data: string }>();
  const [sending, setSending] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  useEffect(() => {
    FileSystem.getInfoAsync(composeDraftPath).then(async (info) => {
      if (info.exists) {
        try {
          const draft = JSON.parse(await FileSystem.readAsStringAsync(composeDraftPath)) as { to?: string; subject?: string; body?: string };
          setTo(draft.to || '');
          setSubject(draft.subject || '');
          setBody(draft.body || '');
        } catch { /* Ignore a damaged local draft. */ }
      }
      setDraftReady(true);
    }).catch(() => setDraftReady(true));
  }, []);
  useEffect(() => {
    if (!draftReady || !FileSystem.documentDirectory) return;
    FileSystem.writeAsStringAsync(composeDraftPath, JSON.stringify({ to, subject, body })).catch(() => undefined);
  }, [to, subject, body, draftReady]);
  const pickAttachment = async () => {
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (result.canceled) return;
    const file = result.assets[0];
    if ((file.size || 0) > 50 * 1024 * 1024) { Alert.alert('Attachment too large', 'Maximum size is 50 MB.'); return; }
    const data = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
    setAttachment({ filename: file.name, mime: file.mimeType || 'application/octet-stream', data });
  };
  const suggestions = contacts.filter((contact) => to.length > 0 && contact.includes(to.toLowerCase())).slice(0, 5);
  return <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><View style={styles.composeModal}><View style={styles.composeHeader}><View style={styles.topTitle}><Text style={styles.composeTitle}>New message</Text>{draftReady && <Text style={styles.draftStatus}>Draft saved on this device</Text>}</View><Pressable onPress={onClose}><Text style={styles.close}>×</Text></Pressable></View><TextInput value={to} onChangeText={setTo} placeholder="To" placeholderTextColor="#7286a7" style={styles.composeInput} />{suggestions.map((contact) => <Pressable key={contact} style={styles.contactSuggestion} onPress={() => setTo(contact)}><Text style={styles.contactText}>{contact}</Text></Pressable>)}<TextInput value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor="#7286a7" style={styles.composeInput} /><TextInput value={body} onChangeText={setBody} placeholder="Write your message..." placeholderTextColor="#7286a7" multiline style={[styles.composeInput, styles.composeBody]} />{attachment && <Text style={styles.attachmentText}>Attached: {attachment.filename}</Text>}<View style={styles.toolbar}><Pressable onPress={pickAttachment}><Text style={styles.tool}>▣ Attach</Text></Pressable><Pressable style={styles.sendButton} disabled={sending} onPress={async () => { setSending(true); try { await onSend(to, subject, body, attachment); await FileSystem.deleteAsync(composeDraftPath, { idempotent: true }); onClose(); } catch (error) { Alert.alert('Send failed', error instanceof Error ? error.message : 'Could not send message.'); } finally { setSending(false); } }}><Text style={styles.sendText}>{sending ? 'Sending...' : 'Send'}</Text></Pressable></View></View></KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  emailHtmlLarge: { height: 440, borderWidth: 1, borderColor: '#dbe5ef', borderRadius: 16 },
  appLight: { backgroundColor: theme.light.background },
  tabletApp: { maxWidth: 900, width: '100%', alignSelf: 'center' },
  tabletTopbar: { paddingHorizontal: 28 },
  tabletSectionHeader: { paddingHorizontal: 28 },
  mobileHeader: { minHeight: 78, paddingTop: 10, paddingBottom: 12 },
  mobileTopLogo: { width: 48, height: 48, borderRadius: 24, marginLeft: 8, marginRight: 8 },
  mobileFooter: { minHeight: 72, paddingTop: 10, paddingBottom: Platform.OS === 'android' ? 14 : 10, borderTopWidth: 1 },
  mobileDrawer: { width: '82%', maxWidth: 340, top: 76, left: 12, borderRadius: 22, paddingVertical: 12 },
  loginPageLight: { backgroundColor: theme.light.background },
  topbarLight: { backgroundColor: theme.light.background },
  searchWrapLight: { backgroundColor: theme.light.elevated, borderColor: theme.light.border, borderWidth: 1 },
  lightInputText: { color: theme.light.text },
  bottomItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 12 },
  bottomItemActive: { backgroundColor: '#123f6c' },
  bottomIcon: { color: '#a8bedc', fontSize: 11, fontWeight: '800' },
  messageMain: { flexDirection: 'row', alignItems: 'flex-start' },
  messageCardStack: { flexDirection: 'column', alignItems: 'stretch' },
  messageActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, borderTopColor: '#173d66', borderTopWidth: 1, marginTop: 10, paddingTop: 8, width: '100%' },
  messageActionText: { color: '#79c9ff', fontSize: 11, fontWeight: '700' },
  folderModal: { backgroundColor: '#0b2340', borderColor: '#25557d', borderWidth: 1, borderRadius: 22, padding: 20, marginHorizontal: 24 },
  folderHint: { color: '#8fa9c7', fontSize: 12, marginTop: 5, marginBottom: 16 },
  contactSuggestion: { backgroundColor: '#12385e', borderRadius: 8, padding: 9, marginTop: -6, marginBottom: 8 },
  contactText: { color: '#bfe2ff', fontSize: 13 },
  templateRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  templateLabel: { color: '#8fa9c7', fontSize: 11, marginRight: 2 },
  templateButton: { backgroundColor: '#123c65', borderRadius: 10, paddingVertical: 6, paddingHorizontal: 8 },
  templateText: { color: '#9bd7ff', fontSize: 11, fontWeight: '700' },
  fileHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fileHeaderActions: { flexDirection: 'row', gap: 8 },
  refreshSmall: { borderColor: '#27689d', borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  refreshText: { color: '#8fd3ff', fontSize: 12, fontWeight: '700' },
  uploadButton: { backgroundColor: '#168cf0', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  uploadText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  assistantWrap: { flex: 1 },
  reminderButton: { backgroundColor: '#123c65', borderColor: '#27689d', borderWidth: 1, borderRadius: 13, padding: 14, marginHorizontal: 20, marginBottom: 20, alignItems: 'center' },
  reminderText: { color: '#9bd7ff', fontWeight: '800' },
  attentionCard: { backgroundColor: '#0d2949', borderColor: '#1e4b77', borderWidth: 1, borderRadius: 18, padding: 16, margin: 20 },
  attentionRow: { flexDirection: 'row', alignItems: 'center', borderTopColor: '#1b436a', borderTopWidth: 1, paddingVertical: 10 },
  attentionCopy: { flex: 1, marginRight: 10 },
  attentionSubject: { color: '#fff', fontWeight: '800' },
  attentionSender: { color: '#8fa9c7', fontSize: 11, marginTop: 3 },
  attentionScore: { color: '#ffcf70', fontWeight: '900', fontSize: 18 },
  auditRow: { backgroundColor: '#0d2949', borderBottomColor: '#1b436a', borderBottomWidth: 1, padding: 13 },
  auditAction: { color: '#fff', fontWeight: '800' },
  auditMeta: { color: '#8fa9c7', fontSize: 11, marginTop: 4 },
  fileRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d2949', borderColor: '#1e4b77', borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 10 },
  fileBadge: { backgroundColor: '#168cf0', borderRadius: 8, padding: 8, marginRight: 10 },
  fileBadgeText: { color: '#fff', fontSize: 9, fontWeight: '900' },
  fileCopy: { flex: 1, marginRight: 8 },
  fileAction: { color: '#8fd3ff', fontSize: 12, fontWeight: '700', marginHorizontal: 6 },
  fileDelete: { color: '#ff9cac', fontSize: 22, paddingHorizontal: 4 },
  app: { flex: 1, backgroundColor: '#06182d' }, loginPage: { flex: 1, backgroundColor: '#06182d', alignItems: 'center', justifyContent: 'center', padding: 24 }, loginGlow: { position: 'absolute', width: 280, height: 280, borderRadius: 140, backgroundColor: '#0a3970', opacity: 0.55, top: 80 }, logo: { width: 84, height: 84, borderRadius: 42, marginBottom: 18 }, brand: { color: '#f5f8ff', fontSize: 30, fontWeight: '800' }, loginSubtitle: { color: '#9bb0d0', fontSize: 15, marginTop: 8, marginBottom: 30 }, loginCard: { width: '100%', maxWidth: 440, backgroundColor: '#0b2441', borderColor: '#1d4777', borderWidth: 1, borderRadius: 26, padding: 24 }, cardEyebrow: { color: '#55b9ff', fontSize: 11, fontWeight: '800', letterSpacing: 1.6, marginBottom: 10 }, loginTitle: { color: '#fff', fontSize: 26, fontWeight: '800', marginBottom: 18 }, input: { backgroundColor: '#081b32', color: '#fff', borderColor: '#21466f', borderWidth: 1, borderRadius: 13, padding: 15, marginBottom: 12, fontSize: 16 }, primaryButton: { backgroundColor: '#168cf0', borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 4 }, primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '800' }, helper: { color: '#8199bc', fontSize: 12, textAlign: 'center', marginTop: 14 }, topbar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 }, iconButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#102c4d', alignItems: 'center', justifyContent: 'center' }, iconText: { color: '#b7cee9', fontSize: 22 }, topTitle: { flex: 1, marginLeft: 12 }, appTitle: { color: '#fff', fontSize: 22, fontWeight: '800' }, account: { color: '#8fa6c8', fontSize: 12, marginTop: 2 }, composeCircle: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#168cf0', alignItems: 'center', justifyContent: 'center', marginLeft: 10 }, composeIcon: { color: '#fff', fontSize: 28, lineHeight: 30 }, searchWrap: { marginHorizontal: 16, backgroundColor: '#102a49', borderRadius: 16, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, marginBottom: 12 }, searchIcon: { color: '#50b7ff', fontSize: 26 }, searchInput: { color: '#fff', fontSize: 15, padding: 13, flex: 1 }, tabs: { flexDirection: 'row', paddingHorizontal: 16, gap: 8, marginBottom: 12 }, tab: { paddingVertical: 10, paddingHorizontal: 17, borderRadius: 20 }, tabActive: { backgroundColor: '#123f6c' }, tabText: { color: '#a8bedc', fontWeight: '700' }, sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14 }, sectionTitle: { color: '#fff', fontSize: 26, fontWeight: '800' }, sectionMeta: { color: '#8fa6c8', fontSize: 13, marginTop: 3 }, broadcastPill: { borderColor: '#27689d', borderWidth: 1, borderRadius: 18, paddingVertical: 9, paddingHorizontal: 12 }, broadcastText: { color: '#75c7ff', fontSize: 12, fontWeight: '700' }, broadcastBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#102f50', borderRadius: 16, marginHorizontal: 16, marginBottom: 10, padding: 14 }, bannerIcon: { color: '#55b9ff', fontSize: 24, marginRight: 12 }, bannerTitle: { color: '#fff', fontWeight: '800' }, bannerSubtitle: { color: '#90a9ca', fontSize: 12, marginTop: 3 }, chevron: { color: '#76a4cb', fontSize: 25, marginLeft: 'auto' }, list: { padding: 16, paddingTop: 4 }, messageCard: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#0b2340', borderColor: '#173d66', borderWidth: 1, borderRadius: 18, padding: 14, marginBottom: 10 }, messagePressed: { backgroundColor: '#12375d', transform: [{ scale: 0.99 }] }, avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginRight: 12 }, avatarText: { color: '#fff', fontSize: 17, fontWeight: '800' }, messageCopy: { flex: 1 }, messageLine: { flexDirection: 'row', alignItems: 'center' }, sender: { color: '#dce9fb', fontSize: 14, fontWeight: '700', flex: 1 }, unread: { color: '#fff', fontWeight: '900' }, time: { color: '#8ea6c7', fontSize: 11, marginLeft: 6 }, subject: { color: '#c7d9ef', fontSize: 14, marginTop: 5 }, preview: { color: '#7e99bc', fontSize: 12, marginTop: 4 }, star: { color: '#6d86a7', fontSize: 24, paddingLeft: 8 }, starred: { color: '#ffc44d' }, attachment: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#102f50', alignSelf: 'flex-start', paddingVertical: 5, paddingHorizontal: 8, borderRadius: 8, marginTop: 8 }, attachmentIcon: { color: '#5cbcff', marginRight: 5 }, attachmentText: { color: '#b7d4ef', fontSize: 11 }, empty: { color: '#91a7c5', textAlign: 'center', marginTop: 50 }, drawer: { position: 'absolute', zIndex: 5, top: 72, left: 12, width: 220, backgroundColor: '#0d2949', borderColor: '#27547f', borderWidth: 1, borderRadius: 18, padding: 10, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 18, elevation: 10 }, drawerItem: { flexDirection: 'row', alignItems: 'center', padding: 13, borderRadius: 12 }, drawerActive: { backgroundColor: '#164a7a' }, drawerIcon: { color: '#91cfff', width: 27, fontSize: 18 }, drawerText: { color: '#e5effc', fontSize: 15 }, bottomNav: { paddingHorizontal: 20, paddingVertical: 8, flexDirection: 'row', alignItems: 'center' }, bottomHint: { color: '#617e9f', fontSize: 11 }, fab: { marginLeft: 'auto', backgroundColor: '#168cf0', width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }, fabText: { color: '#fff', fontSize: 28 }, readerTop: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomColor: '#17385f', borderBottomWidth: 1 }, back: { color: '#d4e6fb', fontSize: 38, lineHeight: 38, marginRight: 12 }, readerFolder: { color: '#a9c1de', fontWeight: '700', flex: 1 }, readerActions: { flexDirection: 'row', gap: 15 }, actionIcon: { color: '#b6cce5', fontSize: 21 }, reader: { padding: 20 }, readerSubject: { color: '#fff', fontSize: 25, lineHeight: 31, fontWeight: '800', marginBottom: 20 }, senderRow: { flexDirection: 'row', alignItems: 'center', paddingBottom: 20, borderBottomColor: '#183858', borderBottomWidth: 1 }, readerEmail: { color: '#849ebe', fontSize: 12, marginTop: 4 }, summaryCard: { backgroundColor: '#102f50', borderRadius: 16, padding: 15, marginTop: 20 }, summaryLabel: { color: '#59c0ff', fontSize: 10, letterSpacing: 1.4, fontWeight: '800' }, summaryText: { color: '#c6d9ef', fontSize: 13, lineHeight: 19, marginTop: 8 }, body: { color: '#d6e3f2', fontSize: 16, lineHeight: 26, marginTop: 24 }, filePreview: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d2948', borderColor: '#22557f', borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 24 }, fileType: { color: '#fff', backgroundColor: '#e64d5e', padding: 8, borderRadius: 8, fontSize: 10, fontWeight: '900', marginRight: 10 }, fileName: { color: '#fff', fontWeight: '700' }, fileMeta: { color: '#82a0c3', fontSize: 11, marginTop: 3 }, download: { color: '#65c4ff', fontSize: 22, marginLeft: 'auto' }, replyRow: { flexDirection: 'row', gap: 10, marginTop: 28 }, replyButton: { borderColor: '#24618e', borderWidth: 1, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 19 }, replyText: { color: '#8bd0ff', fontWeight: '700' }, panel: { padding: 20 }, aiCard: { backgroundColor: '#0d2949', borderColor: '#1e4b77', borderWidth: 1, borderRadius: 18, padding: 18, marginTop: 16 }, aiTitle: { color: '#fff', fontSize: 18, fontWeight: '800' }, aiCopy: { color: '#91a9c8', fontSize: 14, lineHeight: 20, marginTop: 8 }, aiChoices: { flexDirection: 'row', gap: 8, marginTop: 16 }, choice: { color: '#8fd3ff', backgroundColor: '#123c65', borderRadius: 15, paddingVertical: 7, paddingHorizontal: 10, fontSize: 12 }, settingRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d2949', borderBottomColor: '#1b436a', borderBottomWidth: 1, padding: 18 }, settingText: { color: '#e5effc', fontSize: 15 }, logoutButton: { borderColor: '#a64658', borderWidth: 1, borderRadius: 13, padding: 15, alignItems: 'center', marginTop: 25 }, logoutText: { color: '#ff9cac', fontWeight: '800' }, modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.58)' }, composeModal: { backgroundColor: '#0b2340', borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, paddingBottom: Platform.OS === 'ios' ? 30 : 20, minHeight: 420 }, composeHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 15 }, composeTitle: { color: '#fff', fontSize: 21, fontWeight: '800', flex: 1 }, close: { color: '#a6bdd9', fontSize: 30 }, composeInput: { backgroundColor: '#071a31', borderColor: '#21466e', borderWidth: 1, borderRadius: 12, color: '#fff', padding: 13, marginBottom: 10, fontSize: 15 }, composeBody: { flex: 1, minHeight: 150, textAlignVertical: 'top' }, toolbar: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 8 }, tool: { color: '#a6c6e5', fontWeight: '700' }, sendButton: { marginLeft: 'auto', backgroundColor: '#168cf0', borderRadius: 12, paddingVertical: 11, paddingHorizontal: 20 }, sendText: { color: '#fff', fontWeight: '800' },
  loginError: { color: '#ff9cac', fontSize: 13, textAlign: 'center', marginTop: 12 }, emailHtml: { height: 360, backgroundColor: '#fff', marginTop: 24, borderRadius: 14 }, topLogo: { width: 38, height: 38, borderRadius: 19, marginLeft: 10, marginRight: 8 }, loading: { marginTop: 50 }, emptyState: { alignItems: 'center', marginTop: 50 }, retry: { color: '#55b9ff', fontWeight: '800', marginTop: 12 }, aiButton: { backgroundColor: '#168cf0', borderRadius: 13, padding: 14, alignItems: 'center', marginTop: 14 }, aiButtonText: { color: '#fff', fontWeight: '800' }, choiceText: { color: '#8fd3ff', fontSize: 12, fontWeight: '700' }, aiInput: { backgroundColor: '#071a31', color: '#fff', borderColor: '#21466e', borderWidth: 1, borderRadius: 13, padding: 13, marginTop: 12 }, resultCard: { backgroundColor: '#102f50', borderRadius: 16, padding: 16, marginTop: 16 }, draftStatus: { color: '#7ca5c9', fontSize: 11, marginTop: 2 }, resultText: { color: '#d5e5f6', fontSize: 14, lineHeight: 21 }, drawerItemEnhanced: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 13, marginBottom: 2 }, drawerIconWrap: { width: 32, height: 32, borderRadius: 10, backgroundColor: '#123b64', alignItems: 'center', justifyContent: 'center', marginRight: 11 }, drawerIconDanger: { backgroundColor: '#4e2639' }, calendarButton: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 13, marginTop: 14 }, calendarIcon: { fontSize: 10, fontWeight: '900', marginRight: 10 }, calendarText: { fontWeight: '800' }, teamCard: { borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 18 }, teamHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, teamOwner: { fontSize: 15, fontWeight: '800', marginTop: 4 }, teamEdit: { fontWeight: '800' }, teamNote: { fontSize: 13, lineHeight: 19, marginTop: 10 }, teamInput: { borderWidth: 1, borderRadius: 11, padding: 12, marginTop: 10, fontSize: 14 }, teamNoteInput: { minHeight: 80, textAlignVertical: 'top' }, teamSave: { borderRadius: 11, padding: 12, alignItems: 'center', marginTop: 10 }, graphCard: { backgroundColor: '#0d2949', borderColor: '#1e4b77', borderWidth: 1, borderRadius: 18, padding: 16, marginHorizontal: 20, marginBottom: 4 }, graphRoot: { alignSelf: 'center', backgroundColor: '#168cf0', borderRadius: 18, paddingVertical: 10, paddingHorizontal: 16, marginVertical: 14 }, graphRootText: { color: '#fff', fontWeight: '800', fontSize: 12 }, graphColumn: { borderTopColor: '#1b436a', borderTopWidth: 1, paddingTop: 10, marginTop: 8 }, graphLabel: { color: '#72c8ff', fontSize: 10, fontWeight: '900', letterSpacing: 1.2, marginBottom: 6 }, graphNode: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }, graphNodeIcon: { color: '#55b9ff', width: 24, fontSize: 14 }, graphNodeText: { color: '#dce9fb', flex: 1, fontSize: 13, fontWeight: '700' }, graphLink: { color: '#6d9fc6', marginLeft: 8 }, graphMeta: { color: '#ffcf70', fontWeight: '800', marginLeft: 8 }, commandCard: { borderWidth: 1, borderRadius: 18, padding: 16, marginHorizontal: 20, marginBottom: 4 }, commandHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, commandTitle: { fontSize: 20, fontWeight: '800' }, commandCount: { fontSize: 26, fontWeight: '900' }, commandStats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 18 }, commandStat: { alignItems: 'center' }, commandNumber: { fontSize: 19, fontWeight: '900' }, commandLabel: { fontSize: 10, marginTop: 2 }, commandEmpty: { marginTop: 16, fontSize: 13 }, commandRow: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, paddingVertical: 11, marginTop: 10 }, commandDot: { width: 9, height: 9, borderRadius: 5, marginRight: 10 }, commandCopy: { flex: 1 }, commandSubject: { fontWeight: '800', fontSize: 13 }, commandReason: { fontSize: 11, marginTop: 3 }, commandArrow: { fontSize: 24, marginLeft: 8 },
});
