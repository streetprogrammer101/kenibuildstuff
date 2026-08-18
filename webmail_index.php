<?php
declare(strict_types=1);

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => true,
    'httponly' => true,
    'samesite' => 'Strict',
]);
session_start();

const DEFAULT_IMAP_HOST = 'localhost';
const DEFAULT_IMAP_PORT = 993;
const DEFAULT_SMTP_HOST = 'localhost';
const DEFAULT_SMTP_PORT = 465;
const DEFAULT_LOGO_URL = '/assets/kbs/mail-logo.png';

function h($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function flash(?string $message = null, string $type = 'error'): ?array
{
    if ($message !== null) {
        $_SESSION['flash'] = ['message' => $message, 'type' => $type];
        return null;
    }

    if (!isset($_SESSION['flash'])) {
        return null;
    }

    $flash = $_SESSION['flash'];
    unset($_SESSION['flash']);
    return is_array($flash) ? $flash : null;
}

function config_value(string $key, $default = null)
{
    return $_SESSION['mail_cfg'][$key] ?? $default;
}

function api_session_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-api-sessions.json';
}

function api_session_secret_path(): string
{
    return dirname(__DIR__) . '/.kbs_mail_session_secret';
}

function api_session_secret(): string
{
    $env = trim((string) getenv('KBS_SESSION_SECRET'));
    if ($env !== '') return $env;
    $path = api_session_secret_path();
    if (!is_file($path)) {
        file_put_contents($path, base64_encode(random_bytes(32)), LOCK_EX);
        @chmod($path, 0600);
    }
    $secret = trim((string) @file_get_contents($path));
    if ($secret === '') throw new RuntimeException('Session security is not configured.');
    return $secret;
}

function encrypt_api_session(array $config): string
{
    $key = hash('sha256', api_session_secret(), true);
    $iv = random_bytes(12);
    $tag = '';
    $cipher = openssl_encrypt(json_encode($config, JSON_THROW_ON_ERROR), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
    if ($cipher === false) throw new RuntimeException('Could not protect mailbox session.');
    return base64_encode($iv . $tag . $cipher);
}

function decrypt_api_session(string $value): ?array
{
    $raw = base64_decode($value, true);
    if ($raw === false || strlen($raw) < 28) return null;
    $key = hash('sha256', api_session_secret(), true);
    $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
    $config = $plain === false ? null : json_decode($plain, true);
    return is_array($config) ? $config : null;
}

function api_sessions(): array
{
    $data = is_file(api_session_path()) ? json_decode((string) @file_get_contents(api_session_path()), true) : [];
    return is_array($data) ? $data : [];
}

function save_api_sessions(array $items): void
{
    file_put_contents(api_session_path(), json_encode($items, JSON_UNESCAPED_SLASHES), LOCK_EX);
    @chmod(api_session_path(), 0600);
}

function issue_api_session(string $token, array $config): void
{
    $items = api_sessions();
    $now = time();
    foreach ($items as $hash => $item) {
        if (!is_array($item) || (int) ($item['last_activity'] ?? 0) < $now - 7200) unset($items[$hash]);
    }
    $items[hash('sha256', $token)] = ['email' => strtolower((string) ($config['email'] ?? '')), 'issued_at' => $now, 'last_activity' => $now, 'config' => encrypt_api_session($config)];
    save_api_sessions($items);
}

function remove_api_session(string $token): void
{
    $items = api_sessions();
    unset($items[hash('sha256', $token)]);
    save_api_sessions($items);
}

function remove_api_sessions_for_mailbox(string $email): void
{
    $items = api_sessions();
    $email = strtolower($email);
    foreach ($items as $hash => $item) if (is_array($item) && strtolower((string) ($item['email'] ?? '')) === $email) unset($items[$hash]);
    save_api_sessions($items);
}

function restore_api_session_from_token(string $token): ?array
{
    $items = api_sessions();
    $hash = hash('sha256', $token);
    $item = $items[$hash] ?? null;
    if (!is_array($item)) return null;
    $now = time();
    $config = decrypt_api_session((string) ($item['config'] ?? ''));
    $email = strtolower((string) ($config['email'] ?? $item['email'] ?? ''));
    $revokedAt = (int) (session_revocations()[$email] ?? 0);
    if (!$config || (int) ($item['last_activity'] ?? 0) < $now - 7200 || $revokedAt > (int) ($item['issued_at'] ?? 0)) {
        unset($items[$hash]);
        save_api_sessions($items);
        return null;
    }
    $items[$hash]['last_activity'] = $now;
    save_api_sessions($items);
    $_SESSION['mail_cfg'] = $config;
    $_SESSION['api_token'] = $token;
    $_SESSION['auth_issued_at'] = (int) ($item['issued_at'] ?? $now);
    return $config;
}

function mailbox_path(string $folder = 'INBOX'): string
{
    $host = config_value('imap_host', DEFAULT_IMAP_HOST);
    $port = (int) config_value('imap_port', DEFAULT_IMAP_PORT);
    return '{' . $host . ':' . $port . '/imap/ssl/novalidate-cert}' . $folder;
}

function imap_login(string $email, string $password): bool
{
    $stream = @imap_open(mailbox_path('INBOX'), $email, $password, OP_HALFOPEN, 1);
    if (!$stream) {
        return false;
    }

    imap_close($stream);
    return true;
}

function open_mailbox(string $folder = 'INBOX')
{
    $email = config_value('email');
    $password = config_value('password');

    if (!$email || !$password) {
        return false;
    }

    return @imap_open(mailbox_path($folder), $email, $password, 0, 1);
}

function decode_mime(?string $value): string
{
    if (!$value) {
        return '';
    }

    $parts = imap_mime_header_decode($value);
    $out = '';
    foreach ($parts as $part) {
        $charset = strtoupper($part->charset ?? 'UTF-8');
        $text = $part->text ?? '';
        if ($charset !== 'DEFAULT' && $charset !== 'UTF-8') {
            $converted = @iconv($charset, 'UTF-8//IGNORE', $text);
            $out .= $converted !== false ? $converted : $text;
        } else {
            $out .= $text;
        }
    }

    return $out;
}

function decode_transfer(string $body, int $encoding): string
{
    switch ($encoding) {
        case ENCBASE64:
            return base64_decode($body, true) ?: '';
        case ENCQUOTEDPRINTABLE:
            return quoted_printable_decode($body);
        default:
            return $body;
    }
}

function extract_body($imap, int $msgNo, $structure = null): array
{
    $structure = $structure ?: imap_fetchstructure($imap, $msgNo);
    $result = ['plain' => '', 'html' => ''];

    if (!$structure) {
        return $result;
    }

    if (!isset($structure->parts) || !is_array($structure->parts)) {
        $raw = imap_body($imap, $msgNo, FT_PEEK) ?: '';
        $decoded = decode_transfer($raw, (int) ($structure->encoding ?? 0));
        $subtype = strtoupper((string) ($structure->subtype ?? 'PLAIN'));
        if ($subtype === 'PLAIN') {
            $result['plain'] = $decoded;
        } else {
            $result['html'] = $decoded;
        }
        return $result;
    }

    $walk = function ($parts, string $prefix = '') use (&$walk, $imap, $msgNo, &$result): void {
        foreach ($parts as $index => $part) {
            $number = $prefix === '' ? (string) ($index + 1) : $prefix . '.' . ($index + 1);

            if (isset($part->parts) && is_array($part->parts)) {
                $walk($part->parts, $number);
                continue;
            }

            $type = (int) ($part->type ?? 0);
            $subtype = strtoupper((string) ($part->subtype ?? ''));
            if ($type !== TYPETEXT) {
                continue;
            }

            $raw = imap_fetchbody($imap, $msgNo, $number, FT_PEEK) ?: '';
            $decoded = decode_transfer($raw, (int) ($part->encoding ?? 0));
            $charset = 'UTF-8';

            if (!empty($part->parameters)) {
                foreach ($part->parameters as $parameter) {
                    if (strtolower($parameter->attribute ?? '') === 'charset') {
                        $charset = $parameter->value;
                    }
                }
            }

            if (strtoupper($charset) !== 'UTF-8') {
                $converted = @iconv($charset, 'UTF-8//IGNORE', $decoded);
                $decoded = $converted !== false ? $converted : $decoded;
            }

            if ($subtype === 'HTML' && $result['html'] === '') {
                $result['html'] = $decoded;
            }

            if ($subtype === 'PLAIN' && $result['plain'] === '') {
                $result['plain'] = $decoded;
            }
        }
    };

    $walk($structure->parts);
    return $result;
}

function extract_attachments($imap, int $msgNo, $structure = null, string $prefix = ''): array
{
    $structure = $structure ?: imap_fetchstructure($imap, $msgNo);
    if (!$structure) return [];
    $attachments = [];
    $parts = isset($structure->parts) && is_array($structure->parts) ? $structure->parts : [$structure];

    foreach ($parts as $index => $part) {
        $number = $prefix === '' ? (string) ($index + 1) : $prefix . '.' . ($index + 1);
        if (isset($part->parts) && is_array($part->parts)) {
            $attachments = array_merge($attachments, extract_attachments($imap, $msgNo, $part, $number));
            continue;
        }

        $filename = '';
        foreach (array_merge($part->dparameters ?? [], $part->parameters ?? []) as $parameter) {
            $attribute = strtolower((string) ($parameter->attribute ?? ''));
            if (in_array($attribute, ['filename', 'name'], true)) $filename = decode_mime((string) ($parameter->value ?? ''));
        }
        $disposition = strtolower((string) ($part->disposition ?? ''));
        if ($filename === '' && $disposition !== 'attachment') continue;

        $attachments[] = [
            'part' => $number,
            'filename' => $filename !== '' ? $filename : 'attachment',
            'type' => strtolower((string) ($part->subtype ?? '')),
            'encoding' => (int) ($part->encoding ?? 0),
            'bytes' => (int) ($part->bytes ?? 0),
        ];
    }

    return $attachments;
}

function find_mime_part($structure, string $partNumber)
{
    $current = $structure;
    foreach (explode('.', $partNumber) as $segment) {
        if (!isset($current->parts[(int) $segment - 1])) return null;
        $current = $current->parts[(int) $segment - 1];
    }
    return $current;
}

function clean_html_email(string $html): string
{
    $html = preg_replace('~<(script|style)\b[^>]*>.*?</\1>~is', '', $html);
    $html = preg_replace('/\son[a-z]+="[^"]*"/i', '', $html);
    $html = preg_replace("/\son[a-z]+='[^']*'/i", '', $html);
    $html = preg_replace('/javascript:/i', '', $html);
    return $html ?: '';
}

function html_mail_srcdoc(string $html): string
{
    $shell = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<style>'
        . ':root{color-scheme:light;}'
        . 'html,body{margin:0;padding:0;min-height:100%;background:#ffffff !important;color:#111827 !important;font:15px/1.7 "Segoe UI",Tahoma,Geneva,Verdana,sans-serif;}'
        . 'body{padding:20px;overflow-wrap:anywhere;}'
        . 'img,table,iframe,video,canvas{max-width:100% !important;}'
        . 'table{width:auto !important;}'
        . 'a{color:#0b79ff !important;}'
        . '*{scrollbar-color:#94a3b8 #ffffff;}'
        . '</style></head><body>'
        . $html
        . '</body></html>';

    return htmlspecialchars($shell, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function list_folders(): array
{
    $imap = open_mailbox('INBOX');
    if (!$imap) {
        return [];
    }

    $base = mailbox_path('');
    $mailboxes = imap_getmailboxes($imap, $base, '*') ?: [];
    $folders = [];

    foreach ($mailboxes as $mailbox) {
        $name = str_replace($base, '', $mailbox->name);
        $folders[] = [
            'raw' => $name,
            'label' => imap_utf7_decode($name),
        ];
    }

    imap_close($imap);

    usort($folders, static function (array $a, array $b): int {
        return strcmp($a['label'], $b['label']);
    });

    return $folders;
}

function create_mail_folder(string $name): bool
{
    $name = trim($name);
    if ($name === '' || strlen($name) > 64 || !preg_match('/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/', $name)) return false;
    $root = '{' . config_value('imap_host', DEFAULT_IMAP_HOST) . ':' . (int) config_value('imap_port', DEFAULT_IMAP_PORT) . '/imap/ssl/novalidate-cert}';
    $imap = @imap_open($root, (string) config_value('email'), (string) config_value('password'), 0, 1);
    if (!$imap) return false;
    $created = @imap_createmailbox($imap, imap_utf7_encode($root . $name));
    imap_close($imap);
    return (bool) $created;
}

function fetch_messages(string $folder): array
{
    $imap = open_mailbox($folder);
    if (!$imap) {
        return [];
    }

    $uids = imap_search($imap, 'ALL', SE_UID) ?: [];
    rsort($uids, SORT_NUMERIC);
    $uids = array_slice($uids, 0, 60);
    $messages = [];

    foreach ($uids as $uid) {
        $overviewSet = imap_fetch_overview($imap, (string) $uid, FT_UID);
        if (!$overviewSet || empty($overviewSet[0])) {
            continue;
        }

        $overview = $overviewSet[0];
        $from = decode_mime($overview->from ?? '');
        if (in_array(strtolower(extract_email_address($from)), blocked_senders(), true)) continue;
        $messages[] = [
            'uid' => (int) $uid,
            'subject' => decode_mime($overview->subject ?? '(No subject)'),
            'from' => $from,
            'date' => $overview->date ?? '',
            'seen' => !empty($overview->seen),
            'flagged' => !empty($overview->flagged),
        ];
    }

    imap_close($imap);
    return $messages;
}

function list_contacts(): array
{
    $imap = open_mailbox('Sent');
    if (!$imap) return [];
    $uids = imap_search($imap, 'ALL', SE_UID) ?: [];
    rsort($uids, SORT_NUMERIC);
    $contacts = [];
    foreach (array_slice($uids, 0, 100) as $uid) {
        $overview = imap_fetch_overview($imap, (string) $uid, FT_UID)[0] ?? null;
        $to = decode_mime($overview->to ?? '');
        foreach (preg_split('/,\s*/', $to) ?: [] as $recipient) {
            $address = strtolower(extract_email_address($recipient));
            if (filter_var($address, FILTER_VALIDATE_EMAIL)) $contacts[$address] = true;
        }
    }
    imap_close($imap);
    return array_slice(array_keys($contacts), 0, 100);
}

function fetch_message(string $folder, int $uid): ?array
{
    $imap = open_mailbox($folder);
    if (!$imap) {
        return null;
    }

    $overviewSet = imap_fetch_overview($imap, (string) $uid, FT_UID);
    if (!$overviewSet || empty($overviewSet[0])) {
        imap_close($imap);
        return null;
    }

    $overview = $overviewSet[0];
    $msgNo = imap_msgno($imap, $uid);
    $structure = imap_fetchstructure($imap, $msgNo);
    $body = extract_body($imap, $msgNo, $structure);
    $attachments = extract_attachments($imap, $msgNo, $structure);
    imap_setflag_full($imap, (string) $uid, '\\Seen', ST_UID);
    imap_close($imap);

    return [
        'subject' => decode_mime($overview->subject ?? '(No subject)'),
        'from' => decode_mime($overview->from ?? ''),
        'to' => decode_mime($overview->to ?? ''),
        'date' => $overview->date ?? '',
        'plain' => trim($body['plain']),
        'html' => clean_html_email(trim($body['html'])),
        'flagged' => !empty($overview->flagged),
        'attachments' => $attachments,
    ];
}

function append_to_sent(string $to, string $subject, string $body): void
{
    $imap = open_mailbox('Sent');
    if (!$imap) {
        return;
    }

    $email = config_value('email');
    $headers = "From: {$email}\r\nTo: {$to}\r\nSubject: {$subject}\r\nDate: " . date(DATE_RFC2822) . "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n";
    @imap_append($imap, mailbox_path('Sent'), $headers . "\r\n" . $body);
    imap_close($imap);
}

function smtp_expect($socket, array $codes): array
{
    $response = '';
    while (($line = fgets($socket, 515)) !== false) {
        $response .= $line;
        if (strlen($line) >= 4 && $line[3] === ' ') {
            break;
        }
    }

    $code = (int) substr($response, 0, 3);
    if (!in_array($code, $codes, true)) {
        throw new RuntimeException(trim($response));
    }

    return [$code, $response];
}

function smtp_send(string $to, string $subject, string $body, ?array $attachment = null): void
{
    $host = config_value('smtp_host', DEFAULT_SMTP_HOST);
    $port = (int) config_value('smtp_port', DEFAULT_SMTP_PORT);
    $email = config_value('email');
    $password = config_value('password');
    $context = stream_context_create([
        'ssl' => [
            'verify_peer' => false,
            'verify_peer_name' => false,
            'allow_self_signed' => true,
        ],
    ]);
    $socket = @stream_socket_client('ssl://' . $host . ':' . $port, $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $context);

    if (!$socket) {
        throw new RuntimeException('SMTP connect failed: ' . $errstr);
    }

    stream_set_timeout($socket, 15);
    smtp_expect($socket, [220]);
    fwrite($socket, "EHLO mail.kenibuildstuff.com\r\n");
    smtp_expect($socket, [250]);
    fwrite($socket, "AUTH LOGIN\r\n");
    smtp_expect($socket, [334]);
    fwrite($socket, base64_encode($email) . "\r\n");
    smtp_expect($socket, [334]);
    fwrite($socket, base64_encode($password) . "\r\n");
    smtp_expect($socket, [235]);
    fwrite($socket, 'MAIL FROM:<' . $email . ">\r\n");
    smtp_expect($socket, [250]);
    fwrite($socket, 'RCPT TO:<' . $to . ">\r\n");
    smtp_expect($socket, [250, 251]);
    fwrite($socket, "DATA\r\n");
    smtp_expect($socket, [354]);

    $encodedSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $headers = [
        'From: ' . $email,
        'To: ' . $to,
        'Subject: ' . $encodedSubject,
        'Date: ' . date(DATE_RFC2822),
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
    ];
    $content = str_replace(["\r\n.", "\n."], ["\r\n..", "\n.."], $body);
    if (is_array($attachment)) {
        $filename = preg_replace('/[^A-Za-z0-9._-]/', '_', (string) ($attachment['filename'] ?? 'attachment')) ?: 'attachment';
        $mime = preg_match('/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/', (string) ($attachment['mime'] ?? '')) ? $attachment['mime'] : 'application/octet-stream';
        $bytes = null;
        if (!empty($attachment['path']) && is_string($attachment['path'])) {
            $bytes = @file_get_contents($attachment['path']);
        } else {
            $bytes = base64_decode((string) ($attachment['data'] ?? ''), true);
        }
        if (!is_string($bytes) || $bytes === '' || strlen($bytes) > 50 * 1024 * 1024) throw new RuntimeException('Attachment is invalid or exceeds the 50 MB limit.');
        $boundary = '=_KBS_' . bin2hex(random_bytes(12));
        $headers = array_values(array_diff($headers, ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit']));
        $headers[] = 'Content-Type: multipart/mixed; boundary="' . $boundary . '"';
        $content = '--' . $boundary . "\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" . $content . "\r\n\r\n--" . $boundary . "\r\nContent-Type: " . $mime . "; name=\"" . $filename . "\"\r\nContent-Disposition: attachment; filename=\"" . $filename . "\"\r\nContent-Transfer-Encoding: base64\r\n\r\n" . rtrim(chunk_split(base64_encode($bytes), 76, "\r\n")) . "\r\n--" . $boundary . "--";
    }
    $payload = implode("\r\n", $headers) . "\r\n\r\n" . $content . "\r\n.\r\n";
    fwrite($socket, $payload);
    smtp_expect($socket, [250]);
    fwrite($socket, "QUIT\r\n");
    fclose($socket);
}

function logo_url(): string
{
    $env = getenv('KBS_LOGO_URL');
    return $env !== false && trim($env) !== '' ? trim($env) : DEFAULT_LOGO_URL;
}

function folder_label(string $raw): string
{
    $label = imap_utf7_decode($raw);
    $label = preg_replace('/^INBOX\.?/i', '', $label) ?? $label;
    $label = str_replace('.', ' / ', $label);
    $label = trim($label);
    return $label === '' ? 'Inbox' : $label;
}

function message_date_label(string $value): string
{
    $timestamp = strtotime($value);
    if ($timestamp === false) {
        return $value;
    }

    if (date('Y-m-d', $timestamp) === date('Y-m-d')) {
        return date('g:i A', $timestamp);
    }

    if (date('Y', $timestamp) === date('Y')) {
        return date('M j', $timestamp);
    }

    return date('M j, Y', $timestamp);
}

function extract_email_address(string $value): string
{
    if (preg_match('/<([^>]+)>/', $value, $matches) === 1) {
        return trim($matches[1]);
    }

    return trim($value);
}

function sender_initial(string $value): string
{
    $value = trim(preg_replace('/<[^>]+>/', '', $value) ?? $value);
    return strtoupper(substr($value !== '' ? $value : 'M', 0, 1));
}

function sender_avatar_style(string $value): string
{
    $palettes = [
        ['#1d4ed8', '#38bdf8'],
        ['#0f766e', '#2dd4bf'],
        ['#7c3aed', '#60a5fa'],
        ['#be185d', '#fb7185'],
        ['#b45309', '#f59e0b'],
        ['#166534', '#4ade80'],
    ];
    $index = abs(crc32(strtolower($value))) % count($palettes);
    [$from, $to] = $palettes[$index];
    return 'background:linear-gradient(135deg,' . $from . ',' . $to . ');';
}

function resolve_folder_name(array $candidates): ?string
{
    $folders = list_folders();
    foreach ($folders as $folder) {
        $raw = strtolower($folder['raw']);
        $label = strtolower(folder_label($folder['raw']));
        foreach ($candidates as $candidate) {
            $needle = strtolower($candidate);
            if ($raw === $needle || $label === $needle || str_ends_with($raw, '.' . $needle) || str_ends_with($label, $needle)) {
                return $folder['raw'];
            }
        }
    }

    return null;
}

function move_message(string $sourceFolder, int $uid, array $targets): bool
{
    $imap = open_mailbox($sourceFolder);
    if (!$imap || $uid <= 0) {
        return false;
    }

    $target = resolve_folder_name($targets);
    if ($target === null) {
        imap_close($imap);
        return false;
    }

    $moved = @imap_mail_move($imap, (string) $uid, $target, CP_UID);
    @imap_expunge($imap);
    imap_close($imap);

    return (bool) $moved;
}

function delete_message_permanently(string $folder, int $uid): bool
{
    $imap = open_mailbox($folder);
    if (!$imap || $uid <= 0) return false;
    $deleted = @imap_delete($imap, (string) $uid, FT_UID);
    @imap_expunge($imap);
    imap_close($imap);
    return (bool) $deleted;
}

function toggle_starred(string $folder, int $uid): ?bool
{
    $imap = open_mailbox($folder);
    if (!$imap || $uid <= 0) {
        return null;
    }

    $overviewSet = imap_fetch_overview($imap, (string) $uid, FT_UID);
    if (!$overviewSet || empty($overviewSet[0])) {
        imap_close($imap);
        return null;
    }

    $flagged = !empty($overviewSet[0]->flagged);
    if ($flagged) {
        @imap_clearflag_full($imap, (string) $uid, '\\Flagged', ST_UID);
    } else {
        @imap_setflag_full($imap, (string) $uid, '\\Flagged', ST_UID);
    }

    imap_close($imap);
    return !$flagged;
}

function api_json(array $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function api_input(): array
{
    $raw = file_get_contents('php://input') ?: '';
    $data = json_decode($raw, true);
    return is_array($data) ? $data : $_POST;
}

function api_header_token(): string
{
    return trim((string) ($_SERVER['HTTP_X_KBS_API_TOKEN'] ?? ''));
}

function push_token_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-push-tokens.json';
}

function block_list_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-blocks.json';
}

function broadcast_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-broadcasts.json';
}

function session_revocation_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-session-revocations.json';
}

function file_storage_path(): string
{
    return dirname(__DIR__) . '/kbs-file-storage';
}

function file_index_path(): string
{
    return dirname(__DIR__) . '/kbs-file-index.json';
}

function audit_log_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-audit.jsonl';
}

function team_assignment_path(): string
{
    return dirname(__DIR__) . '/kbs-mail-team-assignments.json';
}

function team_assignments(): array
{
    $data = is_file(team_assignment_path()) ? json_decode((string) @file_get_contents(team_assignment_path()), true) : [];
    return is_array($data) ? $data : [];
}

function save_team_assignment(string $folder, int $uid, string $assignee, string $note): array
{
    if ($uid <= 0 || !preg_match('/^[A-Za-z0-9._-]{1,80}$/', $folder)) throw new RuntimeException('Invalid message reference.');
    $assignee = trim($assignee);
    $note = trim($note);
    if ($assignee === '' || strlen($assignee) > 120) throw new RuntimeException('Staff member is required.');
    if (strlen($note) > 4000) throw new RuntimeException('Internal note is too long.');
    $owner = file_owner_key();
    $data = team_assignments();
    $data[$owner] = is_array($data[$owner] ?? null) ? $data[$owner] : [];
    $key = $folder . ':' . $uid;
    $data[$owner][$key] = ['folder' => $folder, 'uid' => $uid, 'assignee' => $assignee, 'note' => $note, 'updated_at' => date(DATE_RFC3339)];
    file_put_contents(team_assignment_path(), json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX);
    @chmod(team_assignment_path(), 0600);
    return $data[$owner][$key];
}

function write_audit(string $action, array $meta = []): void
{
    $entry = ['at' => date(DATE_RFC3339), 'mailbox' => file_owner_key(), 'action' => $action, 'meta' => $meta];
    file_put_contents(audit_log_path(), json_encode($entry, JSON_UNESCAPED_SLASHES) . PHP_EOL, FILE_APPEND | LOCK_EX);
    @chmod(audit_log_path(), 0600);
}

function read_audit(int $limit = 200): array
{
    if (!is_file(audit_log_path())) return [];
    $lines = array_slice(file(audit_log_path(), FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [], -$limit);
    $items = [];
    foreach (array_reverse($lines) as $line) {
        $item = json_decode($line, true);
        if (is_array($item)) $items[] = $item;
    }
    return $items;
}

function file_index(): array
{
    $data = is_file(file_index_path()) ? json_decode((string) file_get_contents(file_index_path()), true) : [];
    return is_array($data) ? $data : [];
}

function file_owner_key(): string
{
    return strtolower((string) config_value('email'));
}

function safe_file_name(string $name): string
{
    $name = preg_replace('/[^A-Za-z0-9._-]+/', '-', basename($name)) ?: 'file';
    return trim($name, '.-') ?: 'file';
}

function save_uploaded_file(array $input): array
{
    $name = safe_file_name((string) ($input['filename'] ?? 'file'));
    $mime = trim((string) ($input['mime'] ?? 'application/octet-stream')) ?: 'application/octet-stream';
    $encoded = (string) ($input['data'] ?? '');
    $bytes = base64_decode($encoded, true);
    if ($bytes === false || $bytes === '' || strlen($bytes) > 500 * 1024 * 1024) throw new RuntimeException('File is invalid or exceeds the 500 MB limit.');
    if (preg_match('/\.(php|phtml|phar|cgi|pl|sh|exe|bat|cmd)$/i', $name)) throw new RuntimeException('Executable files are not allowed.');
    $id = bin2hex(random_bytes(16));
    if (!is_dir(file_storage_path())) mkdir(file_storage_path(), 0700, true);
    $path = file_storage_path() . '/' . $id . '.bin';
    if (file_put_contents($path, $bytes, LOCK_EX) === false) throw new RuntimeException('Could not store file.');
    @chmod($path, 0600);
    $items = file_index();
    $items[$id] = ['id' => $id, 'owner' => file_owner_key(), 'name' => $name, 'mime' => $mime, 'bytes' => strlen($bytes), 'created_at' => date(DATE_RFC3339)];
    file_put_contents(file_index_path(), json_encode($items, JSON_UNESCAPED_SLASHES), LOCK_EX);
    @chmod(file_index_path(), 0600);
    return $items[$id];
}

function compose_upload(): ?array
{
    if (!isset($_FILES['attachment']) || !is_array($_FILES['attachment'])) return null;

    $upload = $_FILES['attachment'];
    $error = (int) ($upload['error'] ?? UPLOAD_ERR_NO_FILE);
    if ($error === UPLOAD_ERR_NO_FILE) return null;
    if ($error !== UPLOAD_ERR_OK) {
        throw new RuntimeException($error === UPLOAD_ERR_INI_SIZE || $error === UPLOAD_ERR_FORM_SIZE
            ? 'Attachment exceeds the 50 MB limit.'
            : 'Attachment upload failed.');
    }

    $path = (string) ($upload['tmp_name'] ?? '');
    $size = (int) ($upload['size'] ?? 0);
    $name = safe_file_name((string) ($upload['name'] ?? 'attachment'));
    if (!is_uploaded_file($path) || $size <= 0) throw new RuntimeException('Attachment upload is invalid.');
    if ($size > 50 * 1024 * 1024) throw new RuntimeException('Attachment exceeds the 50 MB limit.');
    if (preg_match('/\.(php|phtml|phar|cgi|pl|sh|exe|bat|cmd)$/i', $name)) {
        throw new RuntimeException('Executable files are not allowed.');
    }

    $mime = 'application/octet-stream';
    if (class_exists('finfo')) {
        $detector = new finfo(FILEINFO_MIME_TYPE);
        $detected = $detector->file($path);
        if (is_string($detected) && preg_match('/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/', $detected)) $mime = $detected;
    }

    return ['path' => $path, 'filename' => $name, 'mime' => $mime];
}

function stage_compose_upload(): array
{
    $upload = compose_upload();
    if ($upload === null) throw new RuntimeException('Choose a file first.');
    $directory = sys_get_temp_dir() . '/kbs-mail-attachments';
    if (!is_dir($directory) && !mkdir($directory, 0700, true)) throw new RuntimeException('Could not prepare attachment storage.');
    $token = bin2hex(random_bytes(24));
    $path = $directory . '/' . $token . '.bin';
    if (!move_uploaded_file((string) $upload['path'], $path)) throw new RuntimeException('Could not stage attachment.');
    @chmod($path, 0600);
    $_SESSION['compose_uploads'] = is_array($_SESSION['compose_uploads'] ?? null) ? $_SESSION['compose_uploads'] : [];
    $_SESSION['compose_uploads'][$token] = ['path' => $path, 'filename' => $upload['filename'], 'mime' => $upload['mime'], 'bytes' => filesize($path), 'expires' => time() + 1800];
    return ['token' => $token, 'filename' => $upload['filename'], 'mime' => $upload['mime'], 'bytes' => filesize($path)];
}

function staged_compose_attachment(string $token): ?array
{
    $item = $_SESSION['compose_uploads'][$token] ?? null;
    if (!is_array($item) || !preg_match('/^[a-f0-9]{48}$/', $token) || (int) ($item['expires'] ?? 0) < time() || !is_file((string) ($item['path'] ?? ''))) return null;
    return ['path' => (string) $item['path'], 'filename' => (string) $item['filename'], 'mime' => (string) $item['mime']];
}

function remove_staged_compose_upload(string $token): void
{
    $item = $_SESSION['compose_uploads'][$token] ?? null;
    if (is_array($item) && !empty($item['path'])) @unlink((string) $item['path']);
    unset($_SESSION['compose_uploads'][$token]);
}

function owned_file(string $id): ?array
{
    $item = file_index()[$id] ?? null;
    return is_array($item) && ($item['owner'] ?? '') === file_owner_key() ? $item : null;
}

function file_share_path(): string
{
    return dirname(__DIR__) . '/kbs-file-shares.json';
}

function file_shares(): array
{
    $data = is_file(file_share_path()) ? json_decode((string) file_get_contents(file_share_path()), true) : [];
    return is_array($data) ? $data : [];
}

function create_file_share(string $id, int $hours): array
{
    $file = owned_file($id);
    if (!$file) throw new RuntimeException('File not found.');
    $hours = max(1, min(168, $hours));
    $token = bin2hex(random_bytes(32));
    $shares = file_shares();
    $shares[$token] = ['id' => $id, 'owner' => file_owner_key(), 'expires_at' => date(DATE_RFC3339, time() + ($hours * 3600))];
    file_put_contents(file_share_path(), json_encode($shares, JSON_UNESCAPED_SLASHES), LOCK_EX);
    @chmod(file_share_path(), 0600);
    return ['token' => $token, 'expires_at' => $shares[$token]['expires_at'], 'url' => 'https://mail.kenibuildstuff.com/?share=' . rawurlencode($token)];
}

function session_revocations(): array
{
    $data = is_file(session_revocation_path()) ? json_decode((string) file_get_contents(session_revocation_path()), true) : [];
    return is_array($data) ? $data : [];
}

function revoke_mailbox_sessions(string $email): void
{
    $items = session_revocations();
    $items[strtolower($email)] = time();
    file_put_contents(session_revocation_path(), json_encode($items, JSON_UNESCAPED_SLASHES), LOCK_EX);
    @chmod(session_revocation_path(), 0600);
}

function admin_token(): string
{
    $env = getenv('KBS_ADMIN_TOKEN');
    if ($env !== false && trim($env) !== '') return trim($env);
    $path = dirname(__DIR__) . '/.kbs_admin_token';
    return is_file($path) ? trim((string) file_get_contents($path)) : '';
}

function broadcasts(): array
{
    $data = is_file(broadcast_path()) ? json_decode((string) file_get_contents(broadcast_path()), true) : [];
    if (!is_array($data)) return [];
    $now = time();
    return array_slice(array_values(array_filter($data, static function ($item) use ($now): bool {
        $scheduled = strtotime((string) ($item['scheduled_at'] ?? ''));
        return $scheduled === false || $scheduled <= $now;
    })), 0, 50);
}

function blocked_senders(): array
{
    $stored = is_file(block_list_path()) ? json_decode((string) file_get_contents(block_list_path()), true) : [];
    $email = strtolower((string) config_value('email'));
    return is_array($stored) && is_array($stored[$email] ?? null) ? $stored[$email] : [];
}

function set_blocked_sender(string $sender, bool $blocked): array
{
    $path = block_list_path();
    $stored = is_file($path) ? json_decode((string) file_get_contents($path), true) : [];
    $stored = is_array($stored) ? $stored : [];
    $email = strtolower((string) config_value('email'));
    $list = is_array($stored[$email] ?? null) ? $stored[$email] : [];
    $sender = strtolower(trim($sender));
    $list = $blocked ? array_values(array_unique(array_merge($list, [$sender]))) : array_values(array_diff($list, [$sender]));
    $stored[$email] = $list;
    file_put_contents($path, json_encode($stored, JSON_UNESCAPED_SLASHES), LOCK_EX);
    @chmod($path, 0600);
    return $list;
}

function ai_key(): string
{
    $env = getenv('OPENAI_API_KEY');
    if ($env !== false && trim($env) !== '') return trim($env);
    $path = dirname(__DIR__) . '/.openai_api_key';
    return is_file($path) ? trim((string) file_get_contents($path)) : '';
}

function ai_generate(string $instruction, string $context): string
{
    $key = ai_key();
    if ($key === '') throw new RuntimeException('AI service is not configured.');
    $window = (int) ($_SESSION['ai_window'] ?? 0);
    $now = time();
    if ($window < $now - 3600) {
        $_SESSION['ai_window'] = $now;
        $_SESSION['ai_calls'] = 0;
    }
    if ((int) ($_SESSION['ai_calls'] ?? 0) >= 20) throw new RuntimeException('AI usage limit reached. Try again later.');
    $_SESSION['ai_calls'] = (int) ($_SESSION['ai_calls'] ?? 0) + 1;
    $payload = json_encode([
        'model' => getenv('OPENAI_MODEL') ?: 'gpt-5-mini',
        'input' => $instruction . "\n\nEMAIL CONTEXT:\n" . substr($context, 0, 12000),
        'max_output_tokens' => 1200,
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $curl = curl_init('https://api.openai.com/v1/responses');
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
        CURLOPT_POSTFIELDS => $payload,
    ]);
    $raw = curl_exec($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $error = curl_error($curl);
    curl_close($curl);
    if ($raw === false || $status < 200 || $status >= 300) {
        $apiError = is_string($raw) ? json_decode($raw, true) : null;
        $detail = is_array($apiError) ? (string) ($apiError['error']['message'] ?? $apiError['error'] ?? '') : '';
        throw new RuntimeException($error !== '' ? $error : ($detail !== '' ? $detail : 'AI request failed.'));
    }
    $response = json_decode($raw, true);
    $text = $response['output_text'] ?? $response['output'][0]['content'][0]['text'] ?? '';
    if (!is_string($text) || trim($text) === '') throw new RuntimeException('AI returned no usable response.');
    return trim($text);
}

function ai_json(string $instruction, string $context): array
{
    $text = ai_generate($instruction . ' Return valid JSON only. No markdown.', $context);
    $text = preg_replace('/^```(?:json)?\s*|\s*```$/i', '', $text) ?? $text;
    $data = json_decode(trim($text), true);
    if (!is_array($data)) throw new RuntimeException('AI returned invalid structured data.');
    return $data;
}

$shareToken = trim((string) ($_GET['share'] ?? ''));
if ($shareToken !== '') {
    $share = file_shares()[$shareToken] ?? null;
    $file = is_array($share) ? (file_index()[$share['id'] ?? ''] ?? null) : null;
    $path = is_array($share) ? file_storage_path() . '/' . ($share['id'] ?? '') . '.bin' : '';
    if (!is_array($share) || !is_array($file) || strtotime((string) ($share['expires_at'] ?? '')) < time() || !is_file($path)) { http_response_code(404); exit('Share link expired or unavailable.'); }
    header('Content-Type: ' . ($file['mime'] ?? 'application/octet-stream'));
    header('Content-Disposition: inline; filename="' . safe_file_name((string) ($file['name'] ?? 'file')) . '"');
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
}

$isApiRequest = isset($_GET['api']) && $_GET['api'] === '1';

if ($isApiRequest) {
    $input = api_input();
    $action = (string) ($input['action'] ?? $_GET['action'] ?? '');

    if ($action === 'login') {
        $email = trim((string) ($input['email'] ?? ''));
        $password = (string) ($input['password'] ?? '');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
            api_json(['ok' => false, 'error' => 'Email and password are required.'], 422);
        }

        $_SESSION['mail_cfg'] = [
            'email' => $email,
            'password' => $password,
            'imap_host' => DEFAULT_IMAP_HOST,
            'imap_port' => DEFAULT_IMAP_PORT,
            'smtp_host' => DEFAULT_SMTP_HOST,
            'smtp_port' => DEFAULT_SMTP_PORT,
        ];

        if (!imap_login($email, $password)) {
            unset($_SESSION['mail_cfg']);
            api_json(['ok' => false, 'error' => 'Login failed. Check mailbox email and password.'], 401);
        }

        session_regenerate_id(true);
        $_SESSION['api_token'] = bin2hex(random_bytes(32));
        $_SESSION['auth_issued_at'] = time();
        issue_api_session($_SESSION['api_token'], $_SESSION['mail_cfg']);
        write_audit('login');
        api_json(['ok' => true, 'email' => $email, 'token' => $_SESSION['api_token']]);
    }

    if ($action === 'admin_publish_broadcast') {
        $provided = trim((string) ($_SERVER['HTTP_X_KBS_ADMIN_TOKEN'] ?? ''));
        if (admin_token() === '' || !hash_equals(admin_token(), $provided)) api_json(['ok' => false, 'error' => 'Invalid admin token.'], 403);
        $subject = trim((string) ($input['subject'] ?? ''));
        $body = trim((string) ($input['body'] ?? ''));
        $scheduledAt = trim((string) ($input['scheduled_at'] ?? ''));
        if ($subject === '' || $body === '') api_json(['ok' => false, 'error' => 'Subject and body are required.'], 422);
        if ($scheduledAt !== '' && strtotime($scheduledAt) === false) api_json(['ok' => false, 'error' => 'scheduled_at must be a valid date.'], 422);
        $items = broadcasts();
        array_unshift($items, ['id' => bin2hex(random_bytes(8)), 'subject' => $subject, 'body' => $body, 'scheduled_at' => $scheduledAt, 'created_at' => date(DATE_RFC3339)]);
        file_put_contents(broadcast_path(), json_encode(array_slice($items, 0, 50), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX);
        @chmod(broadcast_path(), 0600);
        write_audit('admin_publish_broadcast', ['subject' => $subject]);
        api_json(['ok' => true]);
    }

    if ($action === 'admin_audit') {
        $provided = trim((string) ($_SERVER['HTTP_X_KBS_ADMIN_TOKEN'] ?? ''));
        if (admin_token() === '' || !hash_equals(admin_token(), $provided)) api_json(['ok' => false, 'error' => 'Invalid admin token.'], 403);
        api_json(['ok' => true, 'items' => read_audit((int) ($input['limit'] ?? 200))]);
    }

    $providedToken = api_header_token();
    $restoredToken = $providedToken !== '' ? restore_api_session_from_token($providedToken) : null;
    if ($providedToken !== '' && $restoredToken === null) {
        api_json(['ok' => false, 'error' => 'Session expired. Please sign in again.'], 401);
    }
    if (!isset($_SESSION['mail_cfg'])) {
        api_json(['ok' => false, 'error' => 'Not authenticated.'], 401);
    }

    $mailboxEmail = (string) ($_SESSION['mail_cfg']['email'] ?? '');
    $revokedAt = (int) (session_revocations()[strtolower($mailboxEmail)] ?? 0);
    if ($revokedAt > (int) ($_SESSION['auth_issued_at'] ?? 0)) {
        session_destroy();
        api_json(['ok' => false, 'error' => 'Session expired. Please sign in again.'], 401);
    }

    if ($providedToken === '' || !isset($_SESSION['api_token']) || !hash_equals((string) $_SESSION['api_token'], $providedToken)) {
        api_json(['ok' => false, 'error' => 'Invalid API token.'], 401);
    }

    if ($action === 'logout') {
        remove_api_session($providedToken);
        session_destroy();
        api_json(['ok' => true]);
    }

    if ($action === 'logout_all_devices') {
        revoke_mailbox_sessions($mailboxEmail);
        remove_api_sessions_for_mailbox($mailboxEmail);
        write_audit('logout_all_devices');
        session_destroy();
        api_json(['ok' => true]);
    }

    if ($action === 'folders') {
        api_json(['ok' => true, 'folders' => list_folders()]);
    }

    if ($action === 'create_folder') {
        $name = trim((string) ($input['name'] ?? ''));
        $created = create_mail_folder($name);
        if ($created) write_audit('create_folder', ['name' => $name]);
        api_json($created ? ['ok' => true, 'folders' => list_folders()] : ['ok' => false, 'error' => 'Could not create folder. Use letters, numbers, spaces, dots, hyphens, or underscores.'], 400);
    }

    if ($action === 'contacts') {
        api_json(['ok' => true, 'contacts' => list_contacts()]);
    }

    if ($action === 'files') {
        $items = array_values(array_filter(file_index(), static fn ($item) => is_array($item) && ($item['owner'] ?? '') === file_owner_key()));
        usort($items, static fn ($a, $b) => strcmp((string) ($b['created_at'] ?? ''), (string) ($a['created_at'] ?? '')));
        api_json(['ok' => true, 'files' => array_slice($items, 0, 200)]);
    }

    if ($action === 'create_file_share') {
        try { api_json(['ok' => true, 'share' => create_file_share((string) ($input['id'] ?? ''), (int) ($input['hours'] ?? 24))]); } catch (Throwable $e) { api_json(['ok' => false, 'error' => $e->getMessage()], 404); }
    }

    if ($action === 'upload_file') {
        try { api_json(['ok' => true, 'file' => save_uploaded_file($input)]); } catch (Throwable $e) { api_json(['ok' => false, 'error' => $e->getMessage()], 422); }
    }

    if ($action === 'download_file') {
        $id = preg_replace('/[^a-f0-9]/', '', (string) ($input['id'] ?? ''));
        $item = owned_file($id);
        $path = file_storage_path() . '/' . $id . '.bin';
        if (!$item || !is_file($path)) api_json(['ok' => false, 'error' => 'File not found.'], 404);
        api_json(['ok' => true, 'file' => $item, 'data' => base64_encode((string) file_get_contents($path))]);
    }

    if ($action === 'delete_file') {
        $id = preg_replace('/[^a-f0-9]/', '', (string) ($input['id'] ?? ''));
        $item = owned_file($id);
        if (!$item) api_json(['ok' => false, 'error' => 'File not found.'], 404);
        @unlink(file_storage_path() . '/' . $id . '.bin');
        $items = file_index(); unset($items[$id]);
        file_put_contents(file_index_path(), json_encode($items, JSON_UNESCAPED_SLASHES), LOCK_EX);
        api_json(['ok' => true]);
    }

    if ($action === 'broadcasts') api_json(['ok' => true, 'broadcasts' => broadcasts()]);

    if ($action === 'messages') {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        api_json(['ok' => true, 'folder' => $folder, 'messages' => fetch_messages($folder)]);
    }

    if ($action === 'message') {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        $uid = (int) ($input['uid'] ?? 0);
        $message = fetch_message($folder, $uid);
        api_json($message ? ['ok' => true, 'message' => $message] : ['ok' => false, 'error' => 'Message not found.'], $message ? 200 : 404);
    }

    if (in_array($action, ['archive', 'trash', 'spam'], true)) {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        $uid = (int) ($input['uid'] ?? 0);
        $targets = $action === 'archive' ? ['archive'] : ($action === 'spam' ? ['junk', 'spam'] : ['trash']);
        api_json(move_message($folder, $uid, $targets) ? ['ok' => true] : ['ok' => false, 'error' => 'Could not move message.'], 200);
    }

    if ($action === 'restore') {
        $folder = trim((string) ($input['folder'] ?? 'Trash')) ?: 'Trash';
        api_json(move_message($folder, (int) ($input['uid'] ?? 0), ['INBOX']) ? ['ok' => true] : ['ok' => false, 'error' => 'Could not restore message.']);
    }

    if ($action === 'delete_permanently') {
        $folder = trim((string) ($input['folder'] ?? 'Trash')) ?: 'Trash';
        api_json(delete_message_permanently($folder, (int) ($input['uid'] ?? 0)) ? ['ok' => true] : ['ok' => false, 'error' => 'Could not permanently delete message.']);
    }

    if ($action === 'blocked_senders') api_json(['ok' => true, 'senders' => blocked_senders()]);

    if ($action === 'block_sender' || $action === 'unblock_sender') {
        $sender = trim((string) ($input['sender'] ?? ''));
        if (!filter_var($sender, FILTER_VALIDATE_EMAIL)) api_json(['ok' => false, 'error' => 'Sender email is invalid.'], 422);
        api_json(['ok' => true, 'senders' => set_blocked_sender($sender, $action === 'block_sender')]);
    }

    if ($action === 'toggle_star') {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        $starred = toggle_starred($folder, (int) ($input['uid'] ?? 0));
        api_json($starred === null ? ['ok' => false, 'error' => 'Could not update star.'] : ['ok' => true, 'starred' => $starred], $starred === null ? 400 : 200);
    }

    if ($action === 'set_seen') {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        $uid = (int) ($input['uid'] ?? 0);
        $imap = open_mailbox($folder);
        $seen = filter_var($input['seen'] ?? true, FILTER_VALIDATE_BOOLEAN);
        $updated = $imap && $uid > 0
            ? ($seen ? @imap_setflag_full($imap, (string) $uid, '\\Seen', ST_UID) : @imap_clearflag_full($imap, (string) $uid, '\\Seen', ST_UID))
            : false;
        if ($imap) imap_close($imap);
        api_json($updated ? ['ok' => true, 'seen' => $seen] : ['ok' => false, 'error' => 'Could not update read status.'], $updated ? 200 : 400);
    }

    if ($action === 'register_push') {
        $token = trim((string) ($input['token'] ?? ''));
        if (!preg_match('/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/', $token)) {
            api_json(['ok' => false, 'error' => 'Invalid push token.'], 422);
        }
        $path = push_token_path();
        $stored = is_file($path) ? json_decode((string) file_get_contents($path), true) : [];
        $stored = is_array($stored) ? $stored : [];
        $email = (string) config_value('email');
        $stored[$email] = array_values(array_unique(array_merge($stored[$email] ?? [], [$token])));
        file_put_contents($path, json_encode($stored, JSON_UNESCAPED_SLASHES), LOCK_EX);
        @chmod($path, 0600);
        api_json(['ok' => true]);
    }

    if ($action === 'team_assignments') {
        $owner = file_owner_key();
        api_json(['ok' => true, 'assignments' => is_array(team_assignments()[$owner] ?? null) ? team_assignments()[$owner] : []]);
    }

    if ($action === 'team_assign') {
        try {
            $assignment = save_team_assignment((string) ($input['folder'] ?? 'INBOX'), (int) ($input['uid'] ?? 0), (string) ($input['assignee'] ?? ''), (string) ($input['note'] ?? ''));
            write_audit('team_assign', ['uid' => $assignment['uid'], 'assignee' => $assignment['assignee']]);
            api_json(['ok' => true, 'assignment' => $assignment]);
        } catch (Throwable $e) {
            api_json(['ok' => false, 'error' => $e->getMessage()], 422);
        }
    }

    if (in_array($action, ['ai_analyze', 'ai_rewrite', 'ai_translate', 'ai_search'], true)) {
        try {
            $context = (string) ($input['context'] ?? '');
            if ($action === 'ai_analyze') {
                $result = ai_json('Analyze this email. Return keys: summary, category (client|billing|support|urgent|admin|other), priority (low|normal|high|urgent), deadlines (array of strings), tasks (array of strings), commitments (array of strings), attachment_details (array of strings), explanation.', $context);
            } elseif ($action === 'ai_rewrite') {
                $tone = trim((string) ($input['tone'] ?? 'professional'));
                $result = ['text' => ai_generate('Rewrite this email for clarity and grammar. Tone: ' . $tone . '. Preserve facts. Return only the rewritten email.', $context)];
            } elseif ($action === 'ai_translate') {
                $language = trim((string) ($input['language'] ?? 'English'));
                $result = ['text' => ai_generate('Translate this email into ' . $language . '. Preserve names, dates, links, and meaning. Return only the translation.', $context)];
            } else {
                $query = trim((string) ($input['query'] ?? ''));
                $result = ai_json('Find the messages most relevant to this query. Return keys: matching_uids (array of integers), explanation.', 'QUERY: ' . $query . "\n" . $context);
            }
            api_json(['ok' => true, 'result' => $result]);
        } catch (Throwable $e) {
            api_json(['ok' => false, 'error' => $e->getMessage()], 502);
        }
    }

    if ($action === 'attachment') {
        $folder = trim((string) ($input['folder'] ?? 'INBOX')) ?: 'INBOX';
        $uid = (int) ($input['uid'] ?? 0);
        $partNumber = trim((string) ($input['part'] ?? ''));
        $imap = open_mailbox($folder);
        if (!$imap || $uid <= 0 || !preg_match('/^[0-9]+(?:\.[0-9]+)*$/', $partNumber)) {
            if ($imap) imap_close($imap);
            api_json(['ok' => false, 'error' => 'Invalid attachment request.'], 422);
        }
        $msgNo = imap_msgno($imap, $uid);
        $raw = imap_fetchbody($imap, $msgNo, $partNumber, FT_PEEK) ?: '';
        $structure = imap_fetchstructure($imap, $msgNo);
        imap_close($imap);
        $part = find_mime_part($structure, $partNumber);
        $bytes = decode_transfer($raw, (int) ($part->encoding ?? 0));
        if (strlen($bytes) > 50 * 1024 * 1024) api_json(['ok' => false, 'error' => 'Attachment exceeds the 50 MB mobile limit.'], 413);
        api_json(['ok' => true, 'data' => base64_encode($bytes)]);
    }

    if ($action === 'send') {
        $to = trim((string) ($input['to'] ?? ''));
        $subject = trim((string) ($input['subject'] ?? '')) ?: '(No subject)';
        $body = trim((string) ($input['body'] ?? ''));
        if (!filter_var($to, FILTER_VALIDATE_EMAIL) || $body === '') {
            api_json(['ok' => false, 'error' => 'Recipient email and message body are required.'], 422);
        }
        try {
            $attachment = is_array($input['attachment'] ?? null) ? $input['attachment'] : null;
            smtp_send($to, $subject, $body, $attachment);
            append_to_sent($to, $subject, $body);
            api_json(['ok' => true]);
        } catch (Throwable $e) {
            api_json(['ok' => false, 'error' => $e->getMessage()], 502);
        }
    }

    api_json(['ok' => false, 'error' => 'Unknown API action.'], 404);
}

if (isset($_GET['logout'])) {
    session_destroy();
    header('Location: /');
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $action = $_POST['action'] ?? '';

    if ($action === 'upload_attachment') {
        header('Content-Type: application/json; charset=utf-8');
        if (!isset($_SESSION['mail_cfg'])) {
            http_response_code(401);
            echo json_encode(['ok' => false, 'error' => 'Mailbox session expired. Please sign in again.']);
            exit;
        }
        try { echo json_encode(['ok' => true, 'attachment' => stage_compose_upload()], JSON_UNESCAPED_SLASHES); }
        catch (Throwable $e) { http_response_code(422); echo json_encode(['ok' => false, 'error' => $e->getMessage()]); }
        exit;
    }

    if ($action === 'login') {
        $email = trim((string) ($_POST['email'] ?? ''));
        $password = (string) ($_POST['password'] ?? '');

        $_SESSION['mail_cfg'] = [
            'email' => $email,
            'password' => $password,
            'imap_host' => DEFAULT_IMAP_HOST,
            'imap_port' => DEFAULT_IMAP_PORT,
            'smtp_host' => DEFAULT_SMTP_HOST,
            'smtp_port' => DEFAULT_SMTP_PORT,
        ];

        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '' || !imap_login($email, $password)) {
            unset($_SESSION['mail_cfg']);
            flash('Login failed. Check mailbox email and password.');
            header('Location: /');
            exit;
        }

        flash('Mailbox connected.', 'success');
        header('Location: /');
        exit;
    }

    if ($action === 'send') {
        $to = trim((string) ($_POST['to'] ?? ''));
        $subject = trim((string) ($_POST['subject'] ?? ''));
        $body = trim((string) ($_POST['body'] ?? ''));
        $attachment = null;
        $attachmentToken = trim((string) ($_POST['attachment_token'] ?? ''));

        try {
            if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
                throw new RuntimeException('Recipient email is invalid.');
            }

            if ($body === '') {
                throw new RuntimeException('Message body is empty.');
            }

            if ($attachmentToken !== '') {
                $attachment = staged_compose_attachment($attachmentToken);
                if ($attachment === null) throw new RuntimeException('Attachment expired. Please choose it again.');
            } else {
                $attachment = compose_upload();
            }
            smtp_send($to, $subject !== '' ? $subject : '(No subject)', $body, $attachment);
            append_to_sent($to, $subject !== '' ? $subject : '(No subject)', $body);
            flash('Message sent.', 'success');
        } catch (Throwable $e) {
            flash($e->getMessage());
        } finally {
            if ($attachmentToken !== '') remove_staged_compose_upload($attachmentToken);
            elseif (is_array($attachment) && !empty($attachment['path']) && is_uploaded_file((string) $attachment['path'])) @unlink((string) $attachment['path']);
        }

        header('Location: /?folder=' . rawurlencode((string) ($_GET['folder'] ?? 'INBOX')));
        exit;
    }

    if ($action === 'trash') {
        $folder = (string) ($_POST['folder'] ?? 'INBOX');
        $uid = (int) ($_POST['uid'] ?? 0);
        if (move_message($folder, $uid, ['trash'])) {
            flash('Moved to Trash.', 'success');
        } else {
            flash('Could not move message.');
        }

        header('Location: /?folder=' . rawurlencode($folder));
        exit;
    }

    if ($action === 'archive') {
        $folder = (string) ($_POST['folder'] ?? 'INBOX');
        $uid = (int) ($_POST['uid'] ?? 0);
        if (move_message($folder, $uid, ['archive'])) {
            flash('Archived message.', 'success');
        } else {
            flash('Could not archive message.');
        }

        header('Location: /?folder=' . rawurlencode($folder));
        exit;
    }

    if ($action === 'toggle_star') {
        $folder = (string) ($_POST['folder'] ?? 'INBOX');
        $uid = (int) ($_POST['uid'] ?? 0);
        $returnUid = (int) ($_POST['return_uid'] ?? 0);
        $starred = toggle_starred($folder, $uid);

        if ($starred === null) {
            flash('Could not update star.');
        } else {
            flash($starred ? 'Star added.' : 'Star removed.', 'success');
        }

        $redirect = '/?folder=' . rawurlencode($folder);
        if ($returnUid > 0) {
            $redirect .= '&uid=' . $returnUid;
        }
        header('Location: ' . $redirect);
        exit;
    }
}

$loggedIn = isset($_SESSION['mail_cfg']);
$flash = flash();
$folder = (string) ($_GET['folder'] ?? 'INBOX');
$folders = $loggedIn ? list_folders() : [];
$messages = $loggedIn ? fetch_messages($folder) : [];
$selectedUid = isset($_GET['uid']) ? (int) $_GET['uid'] : 0;
$message = ($loggedIn && $selectedUid > 0) ? fetch_message($folder, $selectedUid) : null;
$showCompose = $loggedIn && isset($_GET['compose']);
$replyTo = $message ? extract_email_address($message['from']) : trim((string) ($_GET['reply_to'] ?? ''));
$replySubject = trim((string) ($_GET['reply_subject'] ?? ''));
$replyBody = trim((string) ($_GET['reply_body'] ?? ''));
$bodyClass = !$loggedIn
    ? 'login-mode'
    : 'app-mode' . ($message ? ' has-message' : ' no-message') . ($showCompose ? ' compose-open' : '');

header('X-Frame-Options: DENY');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('X-Content-Type-Options: nosniff');
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Company Email | KENIBUILDSTUFF</title>
  <style>
    :root {
      --bg: #04152b;
      --surface: rgba(11, 28, 52, 0.92);
      --surface-2: rgba(8, 22, 43, 0.98);
      --line: rgba(72, 115, 170, 0.22);
      --line-soft: rgba(120, 167, 229, 0.12);
      --text: #eef6ff;
      --muted: #9eb6d4;
      --primary: #21a0ff;
      --primary-soft: rgba(33, 160, 255, 0.16);
      --success: #7fe2bd;
      --shadow: 0 26px 70px rgba(0, 0, 0, 0.35);
      --radius-xl: 30px;
      --radius-lg: 22px;
      --radius-md: 16px;
    }
    * { box-sizing: border-box; }
    html { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      background:
        radial-gradient(circle at top left, rgba(33, 160, 255, 0.14), transparent 24%),
        radial-gradient(circle at right, rgba(0, 102, 255, 0.18), transparent 24%),
        linear-gradient(180deg, #051327, #03101f 62%, #020c18);
      color: var(--text);
      font-family: "Segoe UI", Tahoma, Geneva, Verdana, sans-serif;
      overflow-x: hidden;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      background-image:
        linear-gradient(rgba(85, 143, 218, 0.06) 1px, transparent 1px),
        linear-gradient(90deg, rgba(85, 143, 218, 0.06) 1px, transparent 1px);
      background-size: 64px 64px;
      mask-image: radial-gradient(circle at center, black 18%, transparent 82%);
      pointer-events: none;
      opacity: 0.32;
    }
    a { color: inherit; text-decoration: none; }
    img { max-width: 100%; display: block; }
    .hero-shell, .app-shell {
      width: min(1540px, calc(100vw - 24px));
      margin: 12px auto;
      position: relative;
      z-index: 1;
    }
    .hero-shell {
      min-height: calc(100vh - 24px);
      display: grid;
      place-items: center;
    }
    .hero-card, .app-frame, .compose-modal {
      border: 1px solid var(--line);
      border-radius: var(--radius-xl);
      background: linear-gradient(180deg, rgba(11, 28, 52, 0.94), rgba(6, 18, 36, 0.98));
      box-shadow: var(--shadow);
      backdrop-filter: blur(18px);
    }
    .hero-card {
      width: min(460px, 100%);
      padding: 30px;
      animation: rise-in 0.55s ease both;
    }
    .brand-logo-wrap {
      width: 120px;
      height: 120px;
      margin: 0 auto 18px;
      padding: 10px;
      border-radius: 50%;
      background:
        linear-gradient(180deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02)),
        rgba(255, 255, 255, 0.02);
      border: 1px solid rgba(255, 255, 255, 0.08);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.32);
    }
    .brand-logo-wrap img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      border-radius: 50%;
    }
    .wordmark {
      margin: 0 0 18px;
      text-align: center;
      font-size: 28px;
      font-weight: 900;
      letter-spacing: -0.04em;
    }
    .field {
      display: grid;
      gap: 8px;
      margin-bottom: 14px;
    }
    label {
      color: var(--muted);
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    input, textarea {
      width: 100%;
      padding: 14px 15px;
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      background: rgba(255, 255, 255, 0.04);
      color: var(--text);
      font: inherit;
    }
    input::placeholder, textarea::placeholder {
      color: #7e97b7;
    }
    textarea {
      min-height: 240px;
      resize: vertical;
    }
    .password-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 10px;
    }
    .btn, button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 50px;
      padding: 0 20px;
      border: 0;
      border-radius: 18px;
      background: linear-gradient(135deg, #0b79ff, #21a0ff);
      color: #fff;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 14px 28px rgba(11, 121, 255, 0.28);
      transition: transform 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease;
    }
    .btn:hover, button:hover {
      transform: translateY(-1px);
      box-shadow: 0 18px 34px rgba(11, 121, 255, 0.34);
    }
    .ghost {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--line);
      color: var(--text);
      box-shadow: none;
    }
    .flash {
      margin-bottom: 14px;
      padding: 13px 14px;
      border-radius: 14px;
      font-size: 14px;
      font-weight: 600;
      animation: fade-slide 0.3s ease both;
    }
    .flash.error {
      background: rgba(197, 34, 31, 0.18);
      color: #ffb4ab;
      border: 1px solid rgba(255, 180, 171, 0.18);
    }
    .flash.success {
      background: rgba(127, 226, 189, 0.12);
      color: var(--success);
      border: 1px solid rgba(127, 226, 189, 0.14);
    }
    .app-frame {
      min-height: calc(100vh - 24px);
      padding: 14px;
      position: relative;
    }
    .rail {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 18px 0;
      width: min(290px, calc(100vw - 24px));
      position: absolute;
      top: 14px;
      left: 14px;
      bottom: 14px;
      z-index: 50;
      border: 1px solid var(--line);
      border-radius: 28px;
      background: linear-gradient(180deg, rgba(11, 28, 52, 0.99), rgba(6, 18, 36, 0.99));
      box-shadow: var(--shadow);
      transform: translateX(-118%);
      opacity: 0;
      pointer-events: none;
      transition: transform 0.24s ease, opacity 0.24s ease;
    }
    .rail.mobile-open {
      transform: translateX(0);
      opacity: 1;
      pointer-events: auto;
    }
    .sidebar-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(1, 8, 16, 0.56);
      backdrop-filter: blur(4px);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.22s ease;
      z-index: 45;
    }
    .sidebar-backdrop.active {
      opacity: 1;
      pointer-events: auto;
    }
    .rail-top {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 6px 10px;
    }
    .rail-top img {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.12);
      object-fit: cover;
    }
    .rail-top strong {
      display: block;
      font-size: 20px;
      line-height: 1;
      letter-spacing: -0.03em;
    }
    .rail-top span {
      display: block;
      margin-top: 4px;
      color: var(--muted);
      font-size: 12px;
      line-height: 1.4;
    }
    .compose-trigger {
      margin: 4px 10px 6px;
      justify-content: flex-start;
      gap: 10px;
      min-height: 56px;
      border-radius: 20px;
    }
    .folder-list {
      display: grid;
      gap: 4px;
      padding-right: 10px;
    }
    .folder-link {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px 12px 18px;
      border-radius: 0 999px 999px 0;
      color: var(--muted);
      transition: background 0.2s ease, color 0.2s ease, transform 0.2s ease;
    }
    .folder-link:hover {
      background: rgba(255, 255, 255, 0.05);
      color: var(--text);
    }
    .folder-link.active {
      background: var(--primary-soft);
      color: #8fd2ff;
      transform: translateX(2px);
    }
    .folder-main {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .folder-name, .folder-count {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .folder-name {
      font-weight: 600;
    }
    .folder-count {
      font-size: 12px;
      color: #76c5ff;
    }
    .workspace {
      display: grid;
      grid-template-rows: auto 1fr;
      gap: 14px;
      min-width: 0;
      min-height: calc(100vh - 52px);
    }
    .topbar {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 14px;
      padding: 8px 8px 0;
    }
    .topbar-main {
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 28px;
      background: linear-gradient(180deg, rgba(13, 31, 57, 0.9), rgba(8, 22, 43, 0.82));
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.03);
    }
    .topbar-side {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .mail-heading {
      display: grid;
      gap: 2px;
      min-width: 170px;
    }
    .mail-heading strong {
      font-size: 15px;
      letter-spacing: -0.02em;
    }
    .mail-heading span {
      color: var(--muted);
      font-size: 12px;
    }
    .search {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 0 18px;
      min-height: 60px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.05);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }
    .search svg {
      width: 18px;
      height: 18px;
      stroke: #7dc4ff;
      fill: none;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 18px;
    }
    .search input {
      padding: 0;
      min-height: 0;
      border: 0;
      background: transparent;
      border-radius: 0;
    }
    .search input:focus { outline: none; }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .toolbar-chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 46px;
      padding: 0 16px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.04);
      color: var(--muted);
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .toolbar-chip strong {
      color: var(--text);
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .icon-btn {
      width: 46px;
      height: 46px;
      border-radius: 50%;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.04);
      color: var(--muted);
      box-shadow: none;
      padding: 0;
    }
    .icon-btn svg, .folder-link svg {
      width: 18px;
      height: 18px;
      stroke: currentColor;
      fill: none;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 18px;
    }
    .board {
      min-height: 0;
      border: 1px solid var(--line);
      border-radius: 28px;
      background: linear-gradient(180deg, rgba(9, 24, 44, 0.98), rgba(4, 15, 31, 0.98));
      overflow: hidden;
      display: grid;
      grid-template-columns: minmax(320px, 430px) minmax(0, 1fr);
    }
    .list-pane,
    .preview-pane {
      min-width: 0;
      min-height: 0;
    }
    .list-pane {
      border-right: 1px solid var(--line-soft);
      background: linear-gradient(180deg, rgba(13, 31, 57, 0.98), rgba(7, 20, 38, 0.98));
      display: grid;
      grid-template-rows: auto 1fr;
    }
    .preview-pane {
      display: grid;
      grid-template-rows: auto 1fr;
    }
    .pane-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 20px 22px 18px;
      border-bottom: 1px solid var(--line-soft);
    }
    .pane-head h2 {
      margin: 0;
      font-size: 22px;
      letter-spacing: -0.03em;
    }
    .pane-head .meta {
      margin-top: 4px;
    }
    .account-chip {
      padding: 8px 12px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.04);
      color: var(--muted);
      font-size: 12px;
      max-width: 240px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .meta, .empty-state {
      color: var(--muted);
      font-size: 13px;
      line-height: 1.6;
    }
    .error-text {
      color: #ff9eaf !important;
    }
    .upload-progress {
      height: 6px;
      margin-top: 9px;
      overflow: hidden;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
    }
    .upload-progress[hidden] { display: none; }
    .upload-progress-bar {
      width: 0;
      height: 100%;
      border-radius: inherit;
      background: linear-gradient(90deg, #168cff, #26d6e8);
      transition: width 0.16s ease;
    }
    .mail-scroll {
      overflow: auto;
      padding: 8px 10px 12px;
    }
    .mail-card {
      position: relative;
      margin-bottom: 10px;
      border-radius: 22px;
      border: 1px solid rgba(255, 255, 255, 0.03);
      background: linear-gradient(180deg, rgba(255,255,255,0.03), rgba(255,255,255,0.01));
      transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease, background 0.22s ease;
      overflow: hidden;
      animation: fade-slide 0.28s ease both;
    }
    .mail-card:hover {
      transform: translateY(-2px);
      border-color: rgba(78, 160, 255, 0.16);
      box-shadow: 0 18px 30px rgba(0, 0, 0, 0.18);
      background: linear-gradient(180deg, rgba(24, 54, 94, 0.28), rgba(9, 24, 44, 0.28));
    }
    .mail-card.active {
      border-color: rgba(33, 160, 255, 0.28);
      box-shadow: inset 0 0 0 1px rgba(33, 160, 255, 0.12), 0 18px 30px rgba(0, 0, 0, 0.18);
      background: linear-gradient(180deg, rgba(30, 77, 134, 0.32), rgba(14, 38, 68, 0.34));
    }
    .mail-item {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: start;
      gap: 12px;
      padding: 14px 16px;
      color: var(--text);
      min-width: 0;
    }
    .mail-avatar {
      width: 42px;
      height: 42px;
      border-radius: 14px;
      display: grid;
      place-items: center;
      color: #bfe3ff;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
    .mail-main {
      min-width: 0;
      display: grid;
      gap: 4px;
      padding-top: 2px;
    }
    .mail-topline,
    .mail-bottomline {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .mail-from, .mail-subject, .mail-date, .mail-snippet {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .mail-from {
      font-weight: 700;
    }
    .mail-snippet {
      color: #7f96b6;
      font-size: 13px;
    }
    .mail-subject {
      color: var(--muted);
    }
    .mail-cta {
      display: flex;
      align-items: center;
      gap: 10px;
      padding-top: 2px;
      color: var(--muted);
    }
    .mini-star-form,
    .toolbar-form,
    .toolbar-link {
      display: inline-flex;
      margin: 0;
    }
    .star-btn {
      width: 34px;
      height: 34px;
      min-height: 34px;
      border-radius: 12px;
      padding: 0;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid transparent;
      color: #8da6c5;
      box-shadow: none;
    }
    .star-btn svg {
      width: 16px;
      height: 16px;
      stroke: currentColor;
      fill: none;
      stroke-width: 2;
      stroke-linejoin: round;
    }
    .star-btn.is-on {
      color: #ffd36b;
      background: rgba(255, 211, 107, 0.12);
      border-color: rgba(255, 211, 107, 0.18);
    }
    .star-btn:hover {
      transform: translateY(-1px);
      box-shadow: none;
    }
    .unread-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #3db6ff;
      box-shadow: 0 0 0 5px rgba(61, 182, 255, 0.14);
      flex: 0 0 8px;
    }
    .mail-item.unread .mail-subject,
    .mail-item.unread .mail-from {
      color: var(--text);
      font-weight: 700;
    }
    .detail-view, .detail-empty {
      height: 100%;
      overflow: auto;
      padding: 22px;
    }
    .detail-empty {
      display: grid;
      place-items: center;
      text-align: center;
    }
    .detail-empty strong {
      display: block;
      margin-bottom: 8px;
      font-size: 24px;
      letter-spacing: -0.03em;
    }
    .message-head {
      display: grid;
      gap: 10px;
      margin-bottom: 22px;
      padding-bottom: 18px;
      border-bottom: 1px solid var(--line-soft);
    }
    .message-head h2 {
      margin: 0 0 8px;
      font-size: 28px;
      letter-spacing: -0.04em;
    }
    .message-actions {
      display: none;
    }
    .message-toolbar {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .message-toolbar .ghost,
    .toolbar-link {
      min-height: 42px;
      padding: 0 16px;
      border-radius: 14px;
      font-size: 13px;
      font-weight: 700;
    }
    .toolbar-link {
      align-items: center;
      justify-content: center;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.04);
      color: var(--text);
    }
    .toolbar-link.primary {
      background: linear-gradient(135deg, rgba(20, 117, 220, 0.26), rgba(33, 160, 255, 0.18));
      border-color: rgba(33, 160, 255, 0.24);
    }
    .message-body {
      font-size: 15px;
      line-height: 1.8;
      animation: fade-slide 0.3s ease both;
    }
    .message-html-frame {
      width: 100%;
      min-height: 68vh;
      border: 1px solid var(--line);
      border-radius: 20px;
      background: #ffffff;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }
    .message-body pre {
      margin: 0;
      white-space: pre-wrap;
      font: inherit;
    }
    .compose-overlay {
      position: fixed;
      inset: 0;
      padding: 20px;
      display: grid;
      place-items: end;
      background: rgba(1, 8, 16, 0.52);
      backdrop-filter: blur(8px);
      z-index: 40;
      animation: fade-in 0.22s ease both;
    }
    .compose-modal {
      width: min(720px, 100%);
      max-height: min(88vh, 860px);
      display: grid;
      grid-template-rows: auto 1fr;
      overflow: hidden;
      animation: modal-in 0.34s cubic-bezier(.2,.9,.2,1) both;
      position: relative;
    }
    .compose-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 18px;
      border-bottom: 1px solid var(--line-soft);
      background: linear-gradient(180deg, rgba(19, 48, 88, 0.88), rgba(10, 24, 43, 0.55));
    }
    .compose-head strong {
      font-size: 18px;
      letter-spacing: -0.02em;
    }
    .compose-head span {
      display: block;
      margin-top: 4px;
      color: var(--muted);
      font-size: 12px;
    }
    .compose-body {
      padding: 18px;
      overflow: auto;
    }
    .compose-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-top: 18px;
      padding-top: 14px;
      position: sticky;
      bottom: 0;
      background: linear-gradient(180deg, rgba(8, 22, 43, 0), rgba(8, 22, 43, 0.96) 35%);
    }
    .compose-actions .action-cluster {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .compose-textarea {
      min-height: 320px;
      line-height: 1.7;
    }
    .empty-state {
      padding: 18px 22px 24px;
    }
    .reader-card {
      border: 1px solid var(--line-soft);
      border-radius: 24px;
      background: rgba(5, 18, 35, 0.72);
      padding: 18px;
    }
    @keyframes rise-in {
      from { opacity: 0; transform: translateY(18px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes fade-slide {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes fade-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes modal-in {
      from { opacity: 0; transform: translateY(22px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }
    }
    @media (max-width: 1080px) {
      .board { grid-template-columns: 1fr; }
      .list-pane { border-right: 0; border-bottom: 1px solid var(--line-soft); }
    }
    @media (max-width: 760px) {
      body.app-mode {
        background:
          radial-gradient(circle at top center, rgba(33, 160, 255, 0.2), transparent 26%),
          linear-gradient(180deg, #07152a 0%, #061120 100%);
      }
      body.app-mode::before {
        opacity: 0.14;
        background-size: 42px 42px;
      }
      .hero-shell, .app-shell { width: calc(100vw - 8px); margin: 4px auto; }
      .hero-card { border-radius: 24px; }
      .app-frame {
        min-height: calc(100vh - 8px);
        padding: 8px;
        border-radius: 28px;
      }
      .workspace {
        gap: 10px;
        min-height: calc(100vh - 24px);
      }
      .topbar {
        grid-template-columns: 1fr;
        gap: 10px;
        padding: 4px 4px 0;
      }
      .topbar-main {
        display: grid;
        grid-template-columns: auto auto 1fr auto auto;
        align-items: center;
        gap: 8px;
        padding: 10px;
        border-radius: 24px;
      }
      .topbar-side {
        display: none;
      }
      .top-actions {
        gap: 8px;
      }
      .mail-heading {
        min-width: 0;
        gap: 0;
      }
      .mail-heading strong {
        font-size: 14px;
      }
      .mail-heading span {
        display: none;
      }
      .search {
        min-height: 48px;
        padding: 0 14px;
      }
      .search input {
        font-size: 14px;
      }
      .toolbar-chip {
        display: none;
      }
      .icon-btn {
        width: 42px;
        height: 42px;
      }
      .board {
        grid-template-columns: 1fr;
        border-radius: 24px;
        min-height: calc(100vh - 110px);
      }
      .list-pane,
      .preview-pane {
        border: 0;
        background: transparent;
      }
      body.app-mode.no-message .preview-pane {
        display: none;
      }
      body.app-mode.has-message .list-pane {
        display: none;
      }
      .pane-head {
        padding: 16px 16px 14px;
      }
      .pane-head h2 {
        font-size: 18px;
      }
      .pane-head .meta {
        font-size: 12px;
      }
      .account-chip {
        display: none;
      }
      .mail-scroll {
        padding: 4px 8px 12px;
      }
      .mail-card {
        margin-bottom: 12px;
        border-radius: 20px;
      }
      .mail-card:hover {
        transform: none;
      }
      .mail-item {
        grid-template-columns: auto minmax(0, 1fr);
        gap: 12px;
        padding: 14px;
      }
      .mail-avatar {
        width: 46px;
        height: 46px;
        border-radius: 16px;
      }
      .mail-main {
        gap: 6px;
      }
      .mail-topline, .mail-bottomline {
        flex-wrap: wrap;
      }
      .mail-from {
        font-size: 15px;
      }
      .mail-subject {
        width: 100%;
        font-size: 13px;
      }
      .mail-snippet,
      .mail-date {
        font-size: 12px;
      }
      .mail-cta {
        width: 100%;
        justify-content: space-between;
        padding-top: 8px;
      }
      .detail-view,
      .detail-empty {
        padding: 10px;
      }
      .reader-card {
        padding: 14px;
        border-radius: 20px;
      }
      .message-toolbar {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        width: 100%;
      }
      .message-toolbar .ghost,
      .toolbar-link,
      .toolbar-form,
      .toolbar-form button {
        width: 100%;
      }
      .message-toolbar .ghost,
      .toolbar-link {
        justify-content: center;
        min-height: 44px;
      }
      .message-head, .compose-actions {
        flex-direction: column;
        align-items: stretch;
      }
      .message-html-frame {
        min-height: 58vh;
        border-radius: 18px;
      }
      .password-row { grid-template-columns: 1fr; }
      .compose-overlay {
        padding: 0;
        place-items: stretch;
      }
      .compose-modal {
        width: 100%;
        max-height: 100vh;
        height: 100vh;
        border-radius: 0;
      }
      .compose-head {
        padding: 14px 16px;
      }
      .compose-body {
        padding: 14px;
      }
      .compose-textarea {
        min-height: 42vh;
      }
      .compose-actions .action-cluster {
        width: 100%;
        justify-content: stretch;
      }
    }
  </style>
</head>
<body class="<?= h($bodyClass) ?>">
<?php if (!$loggedIn): ?>
  <div class="hero-shell">
    <div class="hero-card">
      <div class="brand-logo-wrap">
        <img src="<?= h(logo_url()) ?>" alt="KENIBUILDSTUFF logo">
      </div>
      <div class="wordmark">KENIBUILDSTUFF</div>
      <?php if ($flash): ?>
        <div class="flash <?= h((string) ($flash['type'] ?? 'error')) ?>"><?= h((string) ($flash['message'] ?? '')) ?></div>
      <?php endif; ?>
      <form method="post">
        <input type="hidden" name="action" value="login">
        <div class="field">
          <label for="email">Email address</label>
          <input id="email" type="email" name="email" placeholder="name@kenibuildstuff.com" required>
        </div>
        <div class="field">
          <label for="password">Password</label>
          <div class="password-row">
            <input id="password" type="password" name="password" placeholder="Enter password" required>
            <button class="ghost" type="button" id="togglePassword">Show</button>
          </div>
        </div>
        <button type="submit" style="width:100%;">Login</button>
      </form>
    </div>
  </div>
<?php else: ?>
  <div class="app-shell">
    <div class="app-frame">
      <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
      <aside class="rail" id="sidebar">
        <div class="rail-top">
          <img src="<?= h(logo_url()) ?>" alt="KENIBUILDSTUFF logo">
          <div>
            <strong>Mail</strong>
            <span><?= h((string) config_value('email')) ?></span>
          </div>
        </div>

        <a class="btn compose-trigger" href="/?compose=1&folder=<?= rawurlencode($folder) ?>">
          <span>+</span>
          <span>Compose</span>
        </a>

        <div class="folder-list">
          <?php foreach ($folders as $item): ?>
            <a class="folder-link <?= $item['raw'] === $folder ? 'active' : '' ?>" href="/?folder=<?= rawurlencode($item['raw']) ?>">
              <span class="folder-main">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M4 7l8 6 8-6"/></svg>
                <span class="folder-name"><?= h(folder_label($item['raw'])) ?></span>
              </span>
              <span class="folder-count"><?= $item['raw'] === 'INBOX' ? count($messages) : '' ?></span>
            </a>
          <?php endforeach; ?>
        </div>

        <a class="ghost logout-link" href="/?logout=1" style="margin:10px 10px 0;">Logout</a>
      </aside>

      <section class="workspace">
        <div class="topbar">
          <div class="topbar-main">
            <button class="icon-btn" type="button" id="menuToggle" aria-label="Folders">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></svg>
            </button>
            <div class="mail-heading">
              <strong>Company Mail</strong>
              <span><?= h((string) config_value('email')) ?></span>
            </div>
            <div class="search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>
              <input type="text" placeholder="Search mail" aria-label="Search mail" id="mailSearch">
            </div>
          </div>
          <div class="topbar-side">
            <div class="toolbar-chip"><strong>Folder</strong> <?= h(folder_label($folder)) ?></div>
            <div class="toolbar-chip"><strong>Total</strong> <?= count($messages) ?></div>
          </div>
          <div class="top-actions">
            <button class="icon-btn" type="button" aria-label="Refresh" onclick="window.location.reload()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
            </button>
            <a class="icon-btn" href="/?compose=1&folder=<?= rawurlencode($folder) ?>" aria-label="Compose">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </a>
          </div>
        </div>

        <div class="board">
          <section class="list-pane">
            <div class="pane-head">
              <div>
                <h2><?= h(folder_label($folder)) ?></h2>
                <div class="meta"><?= count($messages) ?> messages</div>
              </div>
              <div class="account-chip"><?= h((string) config_value('email')) ?></div>
            </div>
            <div class="mail-scroll" id="mailScroll">
              <?php if ($flash && !$message && !$showCompose): ?>
                <div class="flash <?= h((string) ($flash['type'] ?? 'error')) ?>"><?= h((string) ($flash['message'] ?? '')) ?></div>
              <?php endif; ?>
              <?php if (!$messages): ?>
                <div class="empty-state">No messages in this folder yet.</div>
              <?php else: ?>
                <?php foreach ($messages as $item): ?>
                  <div class="mail-card <?= $selectedUid === $item['uid'] ? 'active' : '' ?>" data-search="<?= h(strtolower($item['from'] . ' ' . $item['subject'] . ' ' . $item['date'])) ?>">
                    <a class="mail-item <?= !$item['seen'] ? 'unread' : '' ?>" href="/?folder=<?= rawurlencode($folder) ?>&uid=<?= $item['uid'] ?>">
                      <div class="mail-avatar" style="<?= h(sender_avatar_style($item['from'])) ?>"><?= h(sender_initial($item['from'])) ?></div>
                      <div class="mail-main">
                        <div class="mail-topline">
                          <?php if (!$item['seen']): ?><span class="unread-dot" aria-hidden="true"></span><?php endif; ?>
                          <div class="mail-from"><?= h($item['from']) ?></div>
                        </div>
                        <div class="mail-bottomline">
                          <div class="mail-subject"><?= h($item['subject']) ?></div>
                          <div class="mail-snippet"><?= h(message_date_label($item['date'])) ?></div>
                        </div>
                      </div>
                      <div class="mail-cta">
                        <form class="mini-star-form" method="post" onclick="event.stopPropagation();">
                          <input type="hidden" name="action" value="toggle_star">
                          <input type="hidden" name="folder" value="<?= h($folder) ?>">
                          <input type="hidden" name="uid" value="<?= $item['uid'] ?>">
                          <button class="star-btn <?= !empty($item['flagged']) ? 'is-on' : '' ?>" type="submit" aria-label="<?= !empty($item['flagged']) ? 'Unstar message' : 'Star message' ?>">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z"/></svg>
                          </button>
                        </form>
                        <div class="mail-date meta"><?= h(message_date_label($item['date'])) ?></div>
                      </div>
                    </a>
                  </div>
                <?php endforeach; ?>
              <?php endif; ?>
            </div>
          </section>

          <section class="preview-pane">
            <?php if ($message): ?>
            <div class="pane-head">
              <div>
                <h2><?= h($message['subject']) ?></h2>
                <div class="meta"><?= h(folder_label($folder)) ?></div>
              </div>
              <div class="message-toolbar">
                <a class="toolbar-link primary" href="/?folder=<?= rawurlencode($folder) ?>&compose=1&reply_to=<?= rawurlencode(extract_email_address($message['from'])) ?>&reply_subject=<?= rawurlencode(str_starts_with(strtolower($message['subject']), 're:') ? $message['subject'] : 'Re: ' . $message['subject']) ?>">Reply</a>
                <a class="toolbar-link" href="/?compose=1&folder=<?= rawurlencode($folder) ?>&reply_subject=<?= rawurlencode(str_starts_with(strtolower($message['subject']), 'fwd:') ? $message['subject'] : 'Fwd: ' . $message['subject']) ?>&reply_body=<?= rawurlencode("\n\n--- Forwarded Message ---\nFrom: " . $message['from'] . "\nDate: " . $message['date'] . "\nSubject: " . $message['subject'] . "\nTo: " . $message['to'] . "\n\n" . ($message['plain'] !== '' ? $message['plain'] : strip_tags($message['html']))) ?>">Forward</a>
                <form class="toolbar-form" method="post">
                  <input type="hidden" name="action" value="toggle_star">
                  <input type="hidden" name="folder" value="<?= h($folder) ?>">
                  <input type="hidden" name="uid" value="<?= $selectedUid ?>">
                  <input type="hidden" name="return_uid" value="<?= $selectedUid ?>">
                  <button class="ghost star-btn <?= !empty($message['flagged']) ? 'is-on' : '' ?>" type="submit" aria-label="<?= !empty($message['flagged']) ? 'Unstar message' : 'Star message' ?>">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z"/></svg>
                  </button>
                </form>
                <form class="toolbar-form" method="post" onsubmit="return confirm('Archive this message?');">
                  <input type="hidden" name="action" value="archive">
                  <input type="hidden" name="folder" value="<?= h($folder) ?>">
                  <input type="hidden" name="uid" value="<?= $selectedUid ?>">
                  <button class="ghost" type="submit">Archive</button>
                </form>
                <form class="toolbar-form" method="post" onsubmit="return confirm('Move this message to Trash?');">
                  <input type="hidden" name="action" value="trash">
                  <input type="hidden" name="folder" value="<?= h($folder) ?>">
                  <input type="hidden" name="uid" value="<?= $selectedUid ?>">
                  <button class="ghost" type="submit">Trash</button>
                </form>
                <a class="toolbar-link" href="/?folder=<?= rawurlencode($folder) ?>">Back</a>
              </div>
            </div>
            <div class="detail-view">
              <?php if ($flash): ?>
                <div class="flash <?= h((string) ($flash['type'] ?? 'error')) ?>"><?= h((string) ($flash['message'] ?? '')) ?></div>
              <?php endif; ?>
              <div class="reader-card">
                <div class="message-head">
                  <div>
                    <div class="meta">From: <?= h($message['from']) ?></div>
                    <div class="meta">To: <?= h($message['to']) ?></div>
                    <div class="meta"><?= h($message['date']) ?></div>
                  </div>
                </div>
                <div class="message-body">
                  <?php if ($message['html'] !== ''): ?>
                    <iframe
                      class="message-html-frame"
                      title="Email message"
                      sandbox="allow-same-origin"
                      srcdoc="<?= html_mail_srcdoc($message['html']) ?>"
                    ></iframe>
                  <?php else: ?>
                    <pre><?= h($message['plain'] !== '' ? $message['plain'] : '(No readable body)') ?></pre>
                  <?php endif; ?>
                </div>
              </div>
            </div>
            <?php else: ?>
            <div class="pane-head">
              <div>
                <h2>Select a message</h2>
                <div class="meta">Open inbox mail on the left to read it here.</div>
              </div>
            </div>
            <div class="detail-empty">
              <div>
                <strong><?= count($messages) > 0 ? 'Reader ready' : 'Inbox empty' ?></strong>
                <div class="meta">
                  <?= count($messages) > 0
                    ? 'Choose any message to open the reading pane, reply, forward, or move to trash.'
                    : 'New mail will appear here as soon as the mailbox receives it.' ?>
                </div>
              </div>
            </div>
            <?php endif; ?>
          </section>
        </div>
      </section>
    </div>
  </div>

  <?php if ($showCompose): ?>
    <div class="compose-overlay">
      <div class="compose-modal">
        <div class="compose-head">
          <div>
            <strong>New message</strong>
            <span>Send from <?= h((string) config_value('email')) ?></span>
          </div>
          <a class="ghost" href="/?folder=<?= rawurlencode($folder) ?>">Close</a>
        </div>
        <div class="compose-body">
          <?php if ($flash): ?>
            <div class="flash <?= h((string) ($flash['type'] ?? 'error')) ?>"><?= h((string) ($flash['message'] ?? '')) ?></div>
          <?php endif; ?>
          <form method="post" enctype="multipart/form-data" id="composeForm">
            <input type="hidden" name="action" value="send">
            <input type="hidden" name="attachment_token" id="attachment_token" value="">
            <div class="field">
              <label for="compose_to">To</label>
              <input id="compose_to" type="email" name="to" value="<?= h($replyTo) ?>" required>
            </div>
            <div class="field">
              <label for="compose_subject">Subject</label>
              <input id="compose_subject" type="text" name="subject" value="<?= h($replySubject) ?>">
            </div>
            <div class="field">
              <label for="compose_body">Message</label>
              <textarea id="compose_body" class="compose-textarea" name="body" required><?= h($replyBody) ?></textarea>
            </div>
            <div class="field attachment-field">
              <label for="compose_attachment">Attachment <span class="meta">up to 50 MB</span></label>
              <input id="compose_attachment" type="file" name="attachment" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.zip,.txt">
              <div class="meta" id="attachmentHelp">Optional. Executable files are blocked.</div>
              <div class="upload-progress" id="attachmentProgress" hidden aria-hidden="true"><div class="upload-progress-bar" id="attachmentProgressBar"></div></div>
            </div>
            <div class="compose-actions">
              <div class="action-cluster">
                <button type="submit">Send</button>
                <a class="ghost" href="/?folder=<?= rawurlencode($folder) ?>">Discard</a>
              </div>
              <div class="meta">Outgoing mail uses your cPanel mailbox SMTP.</div>
            </div>
          </form>
        </div>
      </div>
    </div>
  <?php endif; ?>
<?php endif; ?>
<script>
  const togglePassword = document.getElementById('togglePassword');
  const passwordInput = document.getElementById('password');
  const menuToggle = document.getElementById('menuToggle');
  const sidebar = document.getElementById('sidebar');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');
  const mailSearch = document.getElementById('mailSearch');
  const mailItems = Array.from(document.querySelectorAll('.mail-card[data-search]'));
  const folderLinks = Array.from(document.querySelectorAll('.folder-link'));
  const attachmentInput = document.getElementById('compose_attachment');
  const attachmentHelp = document.getElementById('attachmentHelp');
  const composeForm = document.getElementById('composeForm');
  const attachmentToken = document.getElementById('attachment_token');
  const attachmentProgress = document.getElementById('attachmentProgress');
  const attachmentProgressBar = document.getElementById('attachmentProgressBar');

  function closeSidebar() {
    if (sidebar) {
      sidebar.classList.remove('mobile-open');
    }
    if (sidebarBackdrop) {
      sidebarBackdrop.classList.remove('active');
    }
  }

  function toggleSidebar() {
    if (!sidebar) {
      return;
    }
    const open = !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', open);
    if (sidebarBackdrop) {
      sidebarBackdrop.classList.toggle('active', open);
    }
  }

  if (togglePassword && passwordInput) {
    togglePassword.addEventListener('click', function () {
      const isPassword = passwordInput.getAttribute('type') === 'password';
      passwordInput.setAttribute('type', isPassword ? 'text' : 'password');
      togglePassword.textContent = isPassword ? 'Hide' : 'Show';
    });
  }

  if (menuToggle && sidebar) {
    menuToggle.addEventListener('click', function () {
      toggleSidebar();
    });
  }

  if (sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', closeSidebar);
  }

  folderLinks.forEach(function (link) {
    link.addEventListener('click', closeSidebar);
  });

  window.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      closeSidebar();
    }
  });

  if (mailSearch && mailItems.length > 0) {
    mailSearch.addEventListener('input', function () {
      const query = mailSearch.value.trim().toLowerCase();
      mailItems.forEach(function (item) {
        const hit = query === '' || item.dataset.search.indexOf(query) !== -1;
        item.style.display = hit ? '' : 'none';
      });
    });
  }

  if (attachmentInput && attachmentHelp) {
    attachmentInput.addEventListener('change', async function () {
      return;
      const file = attachmentInput.files && attachmentInput.files[0];
      if (!file) {
        attachmentHelp.textContent = 'Optional. Executable files are blocked.';
        return;
      }
      const maxBytes = 50 * 1024 * 1024;
      if (file.size > maxBytes) {
        attachmentInput.value = '';
        attachmentHelp.textContent = 'That file is larger than 50 MB.';
        attachmentHelp.classList.add('error-text');
        return;
      }
      attachmentHelp.textContent = 'Uploading ' + file.name + '…';
      attachmentHelp.classList.remove('error-text');
      const payload = new FormData();
      payload.append('action', 'upload_attachment');
      payload.append('attachment', file, file.name);
      try {
        const response = await fetch('/', { method: 'POST', body: payload, credentials: 'same-origin' });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'Attachment upload failed.');
        attachmentToken.value = result.attachment.token;
        attachmentInput.disabled = true;
        attachmentHelp.textContent = result.attachment.filename + ' • ' + (result.attachment.bytes / (1024 * 1024)).toFixed(1) + ' MB ready';
      } catch (error) {
        attachmentToken.value = '';
        attachmentHelp.textContent = error.message || 'Attachment upload failed.';
        attachmentHelp.classList.add('error-text');
      }
    });
  }

  if (attachmentInput && attachmentHelp) {
    attachmentInput.addEventListener('change', function () {
      const file = attachmentInput.files && attachmentInput.files[0];
      if (!file) return;
      const maxBytes = 50 * 1024 * 1024;
      if (file.size > maxBytes) {
        attachmentInput.value = '';
        attachmentHelp.textContent = 'That file is larger than 50 MB.';
        attachmentHelp.classList.add('error-text');
        if (attachmentProgress) attachmentProgress.hidden = true;
        return;
      }
      attachmentToken.value = '';
      attachmentHelp.textContent = 'Uploading ' + file.name + '... 0%';
      attachmentHelp.classList.remove('error-text');
      if (attachmentProgress && attachmentProgressBar) {
        attachmentProgress.hidden = false;
        attachmentProgress.setAttribute('aria-hidden', 'false');
        attachmentProgressBar.style.width = '0%';
      }
      const payload = new FormData();
      payload.append('action', 'upload_attachment');
      payload.append('attachment', file, file.name);
      const request = new XMLHttpRequest();
      request.open('POST', '/', true);
      request.withCredentials = true;
      request.upload.addEventListener('progress', function (event) {
        if (!event.lengthComputable) return;
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        attachmentHelp.textContent = 'Uploading ' + file.name + '... ' + percent + '%';
        if (attachmentProgressBar) attachmentProgressBar.style.width = percent + '%';
      });
      request.addEventListener('load', function () {
        let result;
        try { result = JSON.parse(request.responseText); } catch (_) { result = { ok: false, error: 'Attachment upload returned an invalid response.' }; }
        if (request.status < 200 || request.status >= 300 || !result.ok) {
          attachmentToken.value = '';
          attachmentHelp.textContent = result.error || 'Attachment upload failed.';
          attachmentHelp.classList.add('error-text');
          if (attachmentProgress) attachmentProgress.hidden = true;
          return;
        }
        attachmentToken.value = result.attachment.token;
        attachmentInput.disabled = true;
        attachmentHelp.textContent = result.attachment.filename + ' ready';
        if (attachmentProgressBar) attachmentProgressBar.style.width = '100%';
      });
      request.addEventListener('error', function () {
        attachmentToken.value = '';
        attachmentHelp.textContent = 'Attachment upload failed. Check your connection.';
        attachmentHelp.classList.add('error-text');
        if (attachmentProgress) attachmentProgress.hidden = true;
      });
      request.addEventListener('abort', function () {
        attachmentToken.value = '';
        attachmentHelp.textContent = 'Attachment upload was cancelled.';
        attachmentHelp.classList.add('error-text');
        if (attachmentProgress) attachmentProgress.hidden = true;
      });
      request.send(payload);
    });
  }

  composeForm?.addEventListener('submit', function (event) {
    if (attachmentInput?.disabled && !attachmentToken?.value) { event.preventDefault(); attachmentHelp.textContent = 'Attachment is still uploading.'; }
  });
</script>
</body>
</html>
