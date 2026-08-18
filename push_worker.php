<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$email = trim((string) getenv('KBS_PUSH_MAILBOX_EMAIL'));
$password = (string) getenv('KBS_PUSH_MAILBOX_PASSWORD');
$imapHost = trim((string) (getenv('KBS_PUSH_IMAP_HOST') ?: 'localhost'));
$imapPort = (int) (getenv('KBS_PUSH_IMAP_PORT') ?: 993);
$tokenPath = (string) (getenv('KBS_PUSH_TOKEN_PATH') ?: dirname(__DIR__) . '/kbs-mail-push-tokens.json');
$statePath = (string) (getenv('KBS_PUSH_STATE_PATH') ?: dirname(__DIR__) . '/kbs-mail-push-state.json');
$lockPath = (string) (getenv('KBS_PUSH_LOCK_PATH') ?: dirname(__DIR__) . '/kbs-mail-push-worker.lock');

if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
    fwrite(STDERR, "Push worker is not configured.\n");
    exit(2);
}
$lock = fopen($lockPath, 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) exit(0);

function json_file(string $path, array $fallback = []): array { $data = is_file($path) ? json_decode((string) file_get_contents($path), true) : null; return is_array($data) ? $data : $fallback; }
function write_json(string $path, array $data): void { file_put_contents($path, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX); @chmod($path, 0600); }

$tokens = json_file($tokenPath);
$mailboxTokens = $tokens[$email] ?? [];
if (is_string($mailboxTokens)) $mailboxTokens = [$mailboxTokens];
$mailboxTokens = array_values(array_filter(array_map(static fn ($item) => is_string($item) ? $item : (string) ($item['token'] ?? ''), is_array($mailboxTokens) ? $mailboxTokens : []), static fn ($item) => preg_match('/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/', $item) === 1));
if ($mailboxTokens === []) exit(0);

$mailbox = @imap_open('{' . $imapHost . ':' . $imapPort . '/imap/ssl/novalidate-cert}INBOX', $email, $password, 0, 1);
if (!$mailbox) { fwrite(STDERR, "IMAP connection failed.\n"); exit(1); }
$uids = imap_search($mailbox, 'ALL', SE_UID) ?: [];
sort($uids, SORT_NUMERIC);
$key = strtolower($email);
$state = json_file($statePath);
$lastUid = (int) ($state[$key] ?? 0);
$newUids = array_values(array_filter($uids, static fn ($uid) => (int) $uid > $lastUid));
if ($lastUid === 0) { $state[$key] = (int) (end($uids) ?: 0); write_json($statePath, $state); imap_close($mailbox); exit(0); }

$messages = [];
foreach (array_slice($newUids, 0, 20) as $uid) {
    $overview = imap_fetch_overview($mailbox, (string) $uid, FT_UID)[0] ?? null;
    if ($overview) $messages[] = ['uid' => (int) $uid, 'from' => trim((string) ($overview->from ?? 'Unknown sender')), 'subject' => trim((string) ($overview->subject ?? '(no subject)'))];
}
imap_close($mailbox);
if ($messages === []) { $state[$key] = (int) (end($uids) ?: $lastUid); write_json($statePath, $state); exit(0); }

$count = count($messages);
$body = $count === 1 ? $messages[0]['from'] . ': ' . $messages[0]['subject'] : $count . ' new messages in your inbox';
$payload = array_map(static fn ($token) => ['to' => $token, 'title' => 'New company mail', 'body' => $body, 'data' => ['type' => 'mail', 'uid' => $messages[0]['uid']], 'sound' => 'default', 'channelId' => 'mail'], $mailboxTokens);
$curl = curl_init('https://exp.host/--/api/v2/push/send');
curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json'], CURLOPT_POSTFIELDS => json_encode($payload), CURLOPT_TIMEOUT => 15]);
$response = curl_exec($curl);
$status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
curl_close($curl);
if ($response === false || $status < 200 || $status >= 300) { fwrite(STDERR, "Expo push request failed.\n"); exit(1); }
$state[$key] = (int) (end($uids) ?: $lastUid);
write_json($statePath, $state);
