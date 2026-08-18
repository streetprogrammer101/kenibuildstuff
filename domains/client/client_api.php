<?php
declare(strict_types=1);

session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function client_json(array $payload, int $status = 200): never { http_response_code($status); echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE); exit; }
function client_input(): array { $raw = file_get_contents('php://input') ?: ''; $data = json_decode($raw, true); return is_array($data) ? $data : $_POST; }
function client_root(string $name): string { return dirname(__DIR__) . '/kbs-client-' . $name . '.json'; }
function client_read(string $name): array { $path = client_root($name); $data = is_file($path) ? json_decode((string) @file_get_contents($path), true) : []; return is_array($data) ? $data : []; }
function client_write(string $name, array $data): void { $path = client_root($name); $tmp = $path . '.tmp'; if (file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) === false || !rename($tmp, $path)) throw new RuntimeException('Could not save client data.'); @chmod($path, 0600); }
function client_now(): string { return date(DATE_RFC3339); }
function client_admin_token(): string { $path = dirname(__DIR__) . '/.kbs_admin_token'; return is_file($path) ? trim((string) @file_get_contents($path)) : ''; }
function client_bearer(): string { $value = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? ''); return preg_match('/^Bearer\s+(.+)$/i', $value, $match) ? trim($match[1]) : ''; }
function client_auth(): string { if (isset($_SESSION['client_email']) && is_string($_SESSION['client_email']) && $_SESSION['client_email'] !== '') { if ((int) ($_SESSION['client_last_activity'] ?? $_SESSION['client_issued_at'] ?? 0) < time() - 7200) { $_SESSION = []; session_destroy(); client_json(['ok' => false, 'error' => 'Client session expired.'], 401); } $_SESSION['client_last_activity'] = time(); return strtolower($_SESSION['client_email']); } $token = client_bearer(); if ($token === '') client_json(['ok' => false, 'error' => 'Client sign-in required.'], 401); $sessions = client_read('sessions'); $hash = hash('sha256', $token); $session = $sessions[$hash] ?? null; if (!is_array($session) || (int) ($session['last_activity'] ?? 0) < time() - 7200) { unset($sessions[$hash]); client_write('sessions', $sessions); client_json(['ok' => false, 'error' => 'Client session expired.'], 401); } $sessions[$hash]['last_activity'] = time(); client_write('sessions', $sessions); return strtolower((string) $session['email']); }
function client_log(string $email, string $type, string $text): void { $activity = client_read('activity'); $items = is_array($activity[$email] ?? null) ? $activity[$email] : []; array_unshift($items, ['type' => $type, 'text' => $text, 'at' => client_now()]); $activity[$email] = array_slice($items, 0, 50); client_write('activity', $activity); }

$input = client_input();
$action = (string) ($input['action'] ?? '');

if ($action === 'admin_provision') {
    $provided = (string) ($_SERVER['HTTP_X_KBS_ADMIN_TOKEN'] ?? '');
    $configured = client_admin_token();
    if ($configured === '' || $provided === '' || !hash_equals($configured, $provided)) client_json(['ok' => false, 'error' => 'Invalid admin authorization.'], 403);
    $email = strtolower(trim((string) ($input['email'] ?? ''))); $password = (string) ($input['password'] ?? ''); $name = trim((string) ($input['name'] ?? 'Client'));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 12) client_json(['ok' => false, 'error' => 'Valid email and password of at least 12 characters are required.'], 422);
    $users = client_read('users'); $users[$email] = ['email' => $email, 'name' => $name, 'password_hash' => password_hash($password, PASSWORD_DEFAULT), 'created_at' => client_now()]; client_write('users', $users);
    $projects = client_read('projects'); $projects[$email] = ['id' => bin2hex(random_bytes(8)), 'name' => (string) ($input['project_name'] ?? 'New project'), 'description' => (string) ($input['project_description'] ?? 'Project workspace'), 'progress' => 0, 'status' => 'Planning', 'milestones' => [['name' => 'Discovery', 'status' => 'current'], ['name' => 'Design', 'status' => 'upcoming'], ['name' => 'Build', 'status' => 'upcoming'], ['name' => 'Launch', 'status' => 'upcoming']]]; client_write('projects', $projects); client_log($email, 'account', 'Client workspace created.'); client_json(['ok' => true, 'email' => $email]);
}

if ($action === 'login') {
    $email = strtolower(trim((string) ($input['email'] ?? ''))); $password = (string) ($input['password'] ?? ''); $users = client_read('users'); $user = $users[$email] ?? null;
    if (!is_array($user) || !password_verify($password, (string) ($user['password_hash'] ?? ''))) client_json(['ok' => false, 'error' => 'Invalid client email or password.'], 401);
    session_regenerate_id(true); $_SESSION['client_email'] = $email; $_SESSION['client_issued_at'] = time(); $_SESSION['client_last_activity'] = time(); client_json(['ok' => true, 'user' => ['email' => $email, 'name' => $user['name']]]);
}

if ($action === 'register') {
    $email = strtolower(trim((string) ($input['email'] ?? '')));
    $password = (string) ($input['password'] ?? '');
    $name = trim((string) ($input['name'] ?? ''));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 5 || $name === '' || strlen($name) > 120) {
        client_json(['ok' => false, 'error' => 'Enter your name, a valid email, and a password of at least 5 characters.'], 422);
    }
    $users = client_read('users');
    if (isset($users[$email])) client_json(['ok' => false, 'error' => 'An account already exists for this email.'], 409);
    $users[$email] = ['email' => $email, 'name' => $name, 'password_hash' => password_hash($password, PASSWORD_DEFAULT), 'created_at' => client_now()];
    client_write('users', $users);
    client_log($email, 'account', 'Client account created.');
    session_regenerate_id(true);
    $_SESSION['client_email'] = $email;
    $_SESSION['client_issued_at'] = time();
    $_SESSION['client_last_activity'] = time();
    client_json(['ok' => true, 'user' => ['email' => $email, 'name' => $name]]);
}

if ($action === 'logout') { $_SESSION = []; if (ini_get('session.use_cookies')) { $params = session_get_cookie_params(); setcookie(session_name(), '', time() - 42000, $params['path'], '', (bool) $params['secure'], (bool) $params['httponly']); } session_destroy(); client_json(['ok' => true]); }

$email = client_auth();
if ($action === 'dashboard') { $users = client_read('users'); $projects = client_read('projects'); $activity = client_read('activity'); $files = client_read('files'); $billing = client_read('billing'); client_json(['ok' => true, 'user' => ['email' => $email, 'name' => $users[$email]['name'] ?? 'Client'], 'project' => $projects[$email] ?? null, 'activity' => array_slice(is_array($activity[$email] ?? null) ? $activity[$email] : [], 0, 20), 'files' => array_slice(is_array($files[$email] ?? null) ? $files[$email] : [], 0, 50), 'billing' => array_slice(is_array($billing[$email] ?? null) ? $billing[$email] : [], 0, 50)]); }
if ($action === 'request_project') { $title = trim((string) ($input['title'] ?? '')); $brief = trim((string) ($input['brief'] ?? '')); if ($title === '' || $brief === '') client_json(['ok' => false, 'error' => 'Project title and brief are required.'], 422); $requests = client_read('requests'); $requests[$email] = array_slice(array_merge([['id' => bin2hex(random_bytes(8)), 'title' => $title, 'brief' => $brief, 'status' => 'Submitted', 'created_at' => client_now()]], is_array($requests[$email] ?? null) ? $requests[$email] : []), 0, 20); client_write('requests', $requests); client_log($email, 'request', 'New project request submitted: ' . $title); client_json(['ok' => true]); }
if ($action === 'approve_milestone') { $name = trim((string) ($input['name'] ?? '')); $projects = client_read('projects'); $project = $projects[$email] ?? null; if (!is_array($project) || $name === '') client_json(['ok' => false, 'error' => 'Project milestone not found.'], 404); foreach ($project['milestones'] as &$milestone) if (($milestone['name'] ?? '') === $name) $milestone['status'] = 'approved'; unset($milestone); $projects[$email] = $project; client_write('projects', $projects); client_log($email, 'approval', 'Milestone approved: ' . $name); client_json(['ok' => true, 'project' => $project]); }
client_json(['ok' => false, 'error' => 'Unknown client action.'], 404);
