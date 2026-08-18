import * as SecureStore from 'expo-secure-store';

const API_URL = 'https://mail.kenibuildstuff.com/?api=1';
let apiToken = '';

export type ApiMessage = {
  uid: number;
  subject: string;
  from: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  attachments?: Array<{ part: string; filename: string; type: string; bytes: number }>;
};

export type TeamAssignment = { folder: string; uid: number; assignee: string; note: string; updated_at: string };

async function request<T>(body: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(apiToken ? { 'X-KBS-API-TOKEN': apiToken } : {}) },
      credentials: 'include',
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Secure connection failed. The mail server certificate chain is not trusted on this device. Update the server TLS full chain and try again.');
  }
  const raw = await response.text();
  let payload: (T & { error?: string; ok?: boolean }) | null = null;
  try { payload = JSON.parse(raw) as T & { error?: string; ok?: boolean }; } catch { /* Surface non-JSON server failures below. */ }
  if (response.status === 401) {
    apiToken = '';
    await SecureStore.deleteItemAsync('kbs_api_token');
    throw new Error('Session expired. Please sign in again.');
  }
  if (!response.ok || payload?.ok === false || !payload) throw new Error(payload?.error || `Mailbox request failed (${response.status}).`);
  return payload;
}

export async function loginMailbox(email: string, password: string) {
  const response = await request<{ ok: true; email: string; token: string }>({ action: 'login', email, password });
  apiToken = response.token;
  await SecureStore.setItemAsync('kbs_api_token', response.token);
  await SecureStore.setItemAsync('kbs_mailbox_email', response.email);
  return response;
}

export async function restoreMailboxSession() {
  const [token, email] = await Promise.all([
    SecureStore.getItemAsync('kbs_api_token'),
    SecureStore.getItemAsync('kbs_mailbox_email'),
  ]);
  apiToken = token || '';
  if (!apiToken || !email) return null;
  await loadMessages();
  return email;
}

export async function clearMailboxSession() {
  apiToken = '';
  await SecureStore.deleteItemAsync('kbs_api_token');
  await SecureStore.deleteItemAsync('kbs_mailbox_email');
}

export function logoutAllDevices() {
  return request<{ ok: true }>({ action: 'logout_all_devices' });
}

export function loadMessages(folder = 'INBOX') {
  return request<{ ok: true; folder: string; messages: ApiMessage[] }>({ action: 'messages', folder });
}

export function loadFolders() {
  return request<{ ok: true; folders: Array<{ raw: string; label: string }> }>({ action: 'folders' });
}

export function createFolder(name: string) {
  return request<{ ok: true; folders: Array<{ raw: string; label: string }> }>({ action: 'create_folder', name });
}

export function loadContacts() {
  return request<{ ok: true; contacts: string[] }>({ action: 'contacts' });
}

export function loadStoredFiles() {
  return request<{ ok: true; files: Array<{ id: string; name: string; mime: string; bytes: number; created_at: string }> }>({ action: 'files' });
}

export function uploadStoredFile(filename: string, mime: string, data: string) {
  return request<{ ok: true; file: { id: string; name: string; mime: string; bytes: number } }>({ action: 'upload_file', filename, mime, data });
}

export function downloadStoredFile(id: string) {
  return request<{ ok: true; file: { id: string; name: string; mime: string; bytes: number }; data: string }>({ action: 'download_file', id });
}

export function deleteStoredFile(id: string) {
  return request<{ ok: true }>({ action: 'delete_file', id });
}

export function createFileShare(id: string, hours = 24) {
  return request<{ ok: true; share: { token: string; expires_at: string; url: string } }>({ action: 'create_file_share', id, hours });
}

export async function loadAdminAudit(adminToken: string) {
  const response = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-KBS-ADMIN-TOKEN': adminToken }, body: JSON.stringify({ action: 'admin_audit', limit: 200 }) });
  const payload = await response.json() as { ok?: boolean; error?: string; items?: Array<{ at: string; mailbox: string; action: string; meta?: Record<string, string> }> };
  if (!response.ok || payload.ok === false) throw new Error(payload.error || 'Admin authentication failed.');
  return payload.items || [];
}

export function loadBroadcasts() {
  return request<{ ok: true; broadcasts: Array<{ id: string; subject: string; body: string; created_at: string }> }>({ action: 'broadcasts' });
}

export function loadMessage(uid: number, folder = 'INBOX') {
  return request<{ ok: true; message: { subject: string; from: string; to: string; date: string; plain: string; html: string; flagged: boolean; attachments?: Array<{ part: string; filename: string; type: string; bytes: number }> } }>({ action: 'message', folder, uid });
}

export function messageAction(action: 'archive' | 'trash' | 'spam' | 'toggle_star', uid: number, folder = 'INBOX') {
  return request<{ ok: true; starred?: boolean }>({ action, folder, uid });
}

export function setMessageSeen(uid: number, seen: boolean, folder = 'INBOX') {
  return request<{ ok: true; seen: boolean }>({ action: 'set_seen', folder, uid, seen });
}

export function restoreMessage(uid: number, folder = 'Trash') {
  return request<{ ok: true }>({ action: 'restore', folder, uid });
}

export function deleteMessagePermanently(uid: number, folder = 'Trash') {
  return request<{ ok: true }>({ action: 'delete_permanently', folder, uid });
}

export function setSenderBlocked(sender: string, blocked: boolean) {
  return request<{ ok: true; senders: string[] }>({ action: blocked ? 'block_sender' : 'unblock_sender', sender });
}

export function downloadAttachment(uid: number, part: string, folder = 'INBOX') {
  return request<{ ok: true; data: string }>({ action: 'attachment', folder, uid, part });
}

export function registerPushToken(token: string) {
  return request<{ ok: true }>({ action: 'register_push', token });
}

export function loadTeamAssignments() {
  return request<{ ok: true; assignments: TeamAssignment[] }>({ action: 'team_assignments' });
}

export function saveTeamAssignment(folder: string, uid: number, assignee: string, note: string) {
  return request<{ ok: true; assignment: TeamAssignment }>({ action: 'team_assign', folder, uid, assignee, note });
}

export function analyzeMessage(context: string) {
  return request<{ ok: true; result: { summary: string; category: string; priority: string; deadlines: string[]; tasks: string[]; commitments: string[]; attachment_details: string[] } }>({ action: 'ai_analyze', context });
}

export function rewriteMessage(context: string, tone: string) {
  return request<{ ok: true; result: { text: string } }>({ action: 'ai_rewrite', context, tone });
}

export function translateMessage(context: string, language: string) {
  return request<{ ok: true; result: { text: string } }>({ action: 'ai_translate', context, language });
}

export function searchMessagesWithAI(context: string, query: string) {
  return request<{ ok: true; result: { matching_uids: number[]; explanation: string } }>({ action: 'ai_search', context, query });
}

export function sendMessage(to: string, subject: string, body: string, attachment?: { filename: string; mime: string; data: string }) {
  return request<{ ok: true }>({ action: 'send', to, subject, body, ...(attachment ? { attachment } : {}) });
}
