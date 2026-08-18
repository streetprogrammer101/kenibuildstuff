<?php
declare(strict_types=1);

session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function admin_json(array $data, int $status = 200): never { http_response_code($status); echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE); exit; }
function admin_input(): array { $data = json_decode((string) file_get_contents('php://input'), true); return is_array($data) ? $data : $_POST; }
function admin_file(string $name): string { return dirname(__DIR__) . '/kbs-client-' . $name . '.json'; }
function admin_read(string $name): array { $path = admin_file($name); $data = is_file($path) ? json_decode((string) file_get_contents($path), true) : []; return is_array($data) ? $data : []; }
function admin_write(string $name, array $data): void { $path = admin_file($name); $tmp = $path . '.tmp'; if (file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) === false || !rename($tmp, $path)) admin_json(['ok' => false, 'error' => 'Could not save workspace data.'], 500); @chmod($path, 0600); }
function admin_config(): array { $config = []; $path = dirname(__DIR__) . '/kt.kenibuildstuff.com/.env'; if (!is_file($path)) return $config; foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) { if (str_starts_with(trim($line), '#') || !str_contains($line, '=')) continue; [$key, $value] = explode('=', $line, 2); $config[trim($key)] = trim($value, " \t\n\r\0\x0B'\""); } return $config; }
function admin_required(): void { if (empty($_SESSION['kbs_admin'])) admin_json(['ok' => false, 'error' => 'Admin sign-in required.'], 401); }

$input = admin_input(); $action = (string) ($input['action'] ?? '');
if ($action === 'login') { $config = admin_config(); $email = strtolower(trim((string) ($input['email'] ?? ''))); $password = (string) ($input['password'] ?? ''); if ($email === '' || !hash_equals(strtolower((string) ($config['ADMIN_EMAIL'] ?? '')), $email) || !hash_equals((string) ($config['ADMIN_PASSWORD'] ?? ''), $password)) admin_json(['ok' => false, 'error' => 'Admin email or password is incorrect.'], 401); session_regenerate_id(true); $_SESSION['kbs_admin'] = true; $_SESSION['kbs_admin_email'] = $email; admin_json(['ok' => true]); }
if ($action === 'logout') { $_SESSION = []; session_destroy(); admin_json(['ok' => true]); }
if ($action === 'me') admin_json(['ok' => true, 'authenticated' => !empty($_SESSION['kbs_admin'])]);
admin_required();

if ($action === 'dashboard') {
    $users = admin_read('users'); $projects = admin_read('projects'); $requests = admin_read('requests'); $files = admin_read('files'); $activity = admin_read('activity'); $events = [];
    foreach ($activity as $email => $items) foreach ((array) $items as $item) $events[] = ['email' => $email, 'text' => $item['text'] ?? 'Workspace update', 'at' => $item['at'] ?? ''];
    usort($events, fn ($a, $b) => strcmp((string) $b['at'], (string) $a['at']));
    admin_json(['ok' => true, 'adminEmail' => $_SESSION['kbs_admin_email'] ?? 'Admin', 'clients' => count($users), 'projects' => count($projects), 'requests' => array_sum(array_map('count', $requests)), 'files' => array_sum(array_map('count', $files)), 'clientList' => array_values(array_map(fn ($user) => ['email' => $user['email'] ?? '', 'name' => $user['name'] ?? 'Client', 'created_at' => $user['created_at'] ?? ''], $users)), 'activity' => array_slice($events, 0, 20)]);
}
if ($action === 'provision') {
    $email = strtolower(trim((string) ($input['email'] ?? ''))); $name = trim((string) ($input['name'] ?? '')); $password = (string) ($input['password'] ?? '');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $name === '' || strlen($name) > 120 || strlen($password) < 12) admin_json(['ok' => false, 'error' => 'Name, valid email, and password of at least 12 characters are required.'], 422);
    $users = admin_read('users'); if (isset($users[$email])) admin_json(['ok' => false, 'error' => 'A client account already exists for this email.'], 409);
    $now = date(DATE_RFC3339); $users[$email] = ['email' => $email, 'name' => $name, 'password_hash' => password_hash($password, PASSWORD_DEFAULT), 'created_at' => $now]; admin_write('users', $users);
    $projects = admin_read('projects'); $projects[$email] = ['id' => bin2hex(random_bytes(8)), 'name' => trim((string) ($input['project_name'] ?? 'New project')) ?: 'New project', 'description' => 'Project workspace', 'progress' => 0, 'status' => 'Planning', 'milestones' => [['name' => 'Discovery', 'status' => 'current'], ['name' => 'Design', 'status' => 'upcoming'], ['name' => 'Build', 'status' => 'upcoming'], ['name' => 'Launch', 'status' => 'upcoming']]]; admin_write('projects', $projects); admin_json(['ok' => true, 'email' => $email]);
}
admin_json(['ok' => false, 'error' => 'Unknown admin action.'], 404);
