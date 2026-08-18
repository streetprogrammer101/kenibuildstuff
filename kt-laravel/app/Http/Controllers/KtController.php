<?php

namespace App\Http\Controllers;

use App\Models\Account;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

class KtController extends Controller
{
    private function user(): Account
    {
        abort_unless(Auth::check(), 401, 'Sign in to access Knowledge Tree.');
        return Auth::user();
    }

    private function legacyPasswordMatches(string $password, string $stored): bool
    {
        $process = proc_open([config('kt.node_binary', 'node'), base_path('bin/verify-legacy.cjs')], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
        if (!is_resource($process)) return false;
        fwrite($pipes[0], json_encode(['password' => $password, 'stored' => $stored])); fclose($pipes[0]);
        $result = trim(stream_get_contents($pipes[1])); fclose($pipes[1]); fclose($pipes[2]); proc_close($process);
        return $result === '1';
    }

    public function csrf(Request $request)
    {
        $token = Str::random(48);
        return response()->json(['csrf' => $token])->cookie('kt_csrf', $token, 1440, '/', null, true, false, false, 'Lax');
    }

    public function status()
    {
        return response()->json(['provider' => config('kt.provider'), 'model' => config('kt.groq_model'), 'database' => true, 'databaseEngine' => DB::connection()->getDriverName(), 'version' => 'laravel-1.0', 'push' => ['configured' => (bool) config('kt.vapid_public_key')]]);
    }

    public function signup(Request $request)
    {
        $data = $request->validate(['email' => ['required', 'email:rfc', 'max:254'], 'password' => ['required', 'string', 'min:8']]);
        if (Account::where('email', strtolower($data['email']))->exists()) return response()->json(['error' => 'An account with that email already exists.'], 409);
        $account = Account::create(['id' => (string) Str::uuid(), 'email' => strtolower($data['email']), 'password_hash' => Hash::make($data['password']), 'email_verified_at' => now()]);
        Auth::login($account, false);
        return response()->json(['authenticated' => true, 'email' => $account->email], 201);
    }

    public function login(Request $request)
    {
        $data = $request->validate(['email' => ['required', 'email:rfc', 'max:254'], 'password' => ['required', 'string']]);
        $account = Account::where('email', strtolower($data['email']))->first();
        $bcryptValid = false;
        if ($account && str_starts_with((string) $account->password_hash, '$2y$')) {
            try { $bcryptValid = Hash::check($data['password'], $account->password_hash); } catch (\Throwable) { $bcryptValid = false; }
        }
        $valid = $account && ($bcryptValid || $this->legacyPasswordMatches($data['password'], $account->password_hash));
        if (!$valid) return response()->json(['error' => 'Email or password is incorrect.'], 401);
        if (str_contains((string) $account->password_hash, ':')) { $account->password_hash = Hash::make($data['password']); $account->save(); }
        Auth::login($account, false);
        $request->session()->regenerate();
        return response()->json(['authenticated' => true, 'email' => $account->email]);
    }

    public function me()
    {
        return response()->json(Auth::check() ? ['authenticated' => true, 'email' => Auth::user()->email] : ['authenticated' => false]);
    }

    public function forgotPassword(Request $request)
    {
        $request->validate(['email' => ['required', 'email:rfc', 'max:254']]);
        return response()->json(['error' => 'Password reset is currently disabled.'], 503);
    }

    public function pushConfig()
    {
        return response()->json(['publicKey' => config('kt.vapid_public_key') ?: null]);
    }

    public function savePush(Request $request)
    {
        $user = $this->user();
        $data = $request->validate(['endpoint' => ['required', 'url', 'max:2048'], 'keys.p256dh' => ['required', 'string', 'max:512'], 'keys.auth' => ['required', 'string', 'max:512']]);
        DB::table('push_subscriptions')->updateOrInsert(['endpoint' => $data['endpoint']], ['subscription' => json_encode($data), 'created_at' => now(), 'updated_at' => now(), 'user_id' => $user->id]);
        return response()->json(['saved' => true, 'account' => true]);
    }

    public function removePush(Request $request)
    {
        $user = $this->user();
        $request->validate(['endpoint' => ['required', 'url', 'max:2048']]);
        DB::table('push_subscriptions')->where('endpoint', $request->input('endpoint'))->where('user_id', $user->id)->delete();
        return response()->json(['removed' => true]);
    }

    public function testPush()
    {
        $this->user();
        if (!config('kt.vapid_public_key')) return response()->json(['error' => 'Push delivery is not configured on this hosting plan.'], 503);
        $process = proc_open([config('kt.node_binary', 'node'), base_path('../push-test-mysql.js')], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
        if (!is_resource($process)) return response()->json(['error' => 'Push worker could not start.'], 503);
        fclose($pipes[0]); $output = trim(stream_get_contents($pipes[1])); fclose($pipes[1]); fclose($pipes[2]); $exit = proc_close($process);
        $result = json_decode($output, true);
        if ($exit !== 0 || !is_array($result)) return response()->json(['error' => 'Push worker failed.'], 503);
        return response()->json($result);
    }

    public function logout(Request $request)
    {
        Auth::logout(); $request->session()->invalidate(); $request->session()->regenerateToken();
        return response()->json(['authenticated' => false]);
    }

    public function state()
    {
        $row = DB::table('kt_state')->where('user_id', $this->user()->id)->first();
        return response()->json($row ? json_decode($row->payload, true) : []);
    }

    public function saveState(Request $request)
    {
        $user = $this->user(); $payload = $request->json()->all();
        if (strlen(json_encode($payload)) > 2 * 1024 * 1024) return response()->json(['error' => 'State payload is too large.'], 413);
        $previous = DB::table('kt_state')->where('user_id', $user->id)->value('payload');
        DB::transaction(function () use ($user, $payload, $previous) {
            if ($previous) DB::table('state_backups')->insert(['user_id' => $user->id, 'payload' => $previous, 'created_at' => now()]);
            DB::table('kt_state')->updateOrInsert(['user_id' => $user->id], ['payload' => json_encode($payload), 'updated_at' => now()]);
        });
        return response()->json(['saved' => true, 'account' => true]);
    }

    public function backups()
    {
        return response()->json(['backups' => DB::table('state_backups')->where('user_id', $this->user()->id)->latest('id')->limit(10)->get(['id', 'created_at'])]);
    }

    public function restoreBackup(Request $request)
    {
        $user = $this->user(); $backup = DB::table('state_backups')->where('id', $request->integer('id'))->where('user_id', $user->id)->first();
        if (!$backup) return response()->json(['error' => 'Backup not found.'], 404);
        DB::table('kt_state')->updateOrInsert(['user_id' => $user->id], ['payload' => $backup->payload, 'updated_at' => now()]);
        return response()->json(['restored' => true]);
    }

    public function tutor(Request $request)
    {
        $key = config('kt.groq_key') ?: config('kt.openai_key');
        if (!$key) return response()->json(['error' => 'AI provider key is not configured.'], 503);
        $endpoint = config('kt.groq_key') ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
        $model = config('kt.groq_key') ? config('kt.groq_model') : config('kt.openai_model');
        $concept = $request->input('concept', []);
        $prompt = 'You are the KT learning tutor. Be concise, practical, and educational. Action: '.($request->input('action', 'explain'))."\nConcept: ".($concept['title'] ?? '')."\nLearner note: ".($concept['description'] ?? '');
        $response = Http::timeout(45)->withToken($key)->acceptJson()->post($endpoint, ['model' => $model, 'messages' => [['role' => 'system', 'content' => 'Use short paragraphs and bullets.'], ['role' => 'user', 'content' => $prompt]], 'temperature' => .4]);
        return response()->json(['text' => data_get($response->json(), 'choices.0.message.content', data_get($response->json(), 'error.message', 'No response returned.'))], $response->status());
    }

    public function documents()
    {
        return response()->json(['documents' => DB::table('documents')->where('user_id', $this->user()->id)->latest('created_at')->get(['id', 'concept_id', 'original_name', 'mime_type', 'size_bytes', 'created_at'])]);
    }

    public function uploadDocument(Request $request)
    {
        $user = $this->user(); $request->validate(['file' => ['required', 'file', 'max:20480', 'mimetypes:application/pdf,text/plain,image/png,image/jpeg,image/webp'], 'conceptId' => ['nullable', 'string', 'max:128']]);
        $file = $request->file('file'); $id = (string) Str::uuid(); $extension = strtolower($file->getClientOriginalExtension() ?: 'bin'); $stored = $id.'.'.$extension;
        Storage::disk('local')->putFileAs('kt/'.$user->id, $file, $stored);
        DB::table('documents')->insert(['id' => $id, 'user_id' => $user->id, 'concept_id' => $request->input('conceptId'), 'original_name' => basename($file->getClientOriginalName()), 'stored_name' => $stored, 'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'created_at' => now()]);
        return response()->json(['id' => $id, 'originalName' => $file->getClientOriginalName()], 201);
    }

    public function document(Request $request, string $id)
    {
        $row = DB::table('documents')->where('id', $id)->where('user_id', $this->user()->id)->first();
        if (!$row) return response('Document not found', 404);
        if ($request->isMethod('delete')) { Storage::disk('local')->delete('kt/'.$row->user_id.'/'.$row->stored_name); DB::table('documents')->where('id', $id)->delete(); return response()->json(['deleted' => true]); }
        $path = Storage::disk('local')->path('kt/'.$row->user_id.'/'.$row->stored_name); abort_unless(is_file($path), 404, 'Document file not found.');
        return response()->file($path, ['Content-Type' => $row->mime_type, 'Content-Disposition' => 'inline; filename="'.addslashes($row->original_name).'"']);
    }

    public function createShare(Request $request)
    {
        $user = $this->user(); $token = Str::random(64); $days = $request->integer('expiresInDays');
        $expires = $days > 0 ? now()->addDays(min(90, max(1, $days))) : null;
        DB::table('shared_branches')->insert(['token_hash' => hash('sha256', $token), 'user_id' => $user->id, 'title' => Str::limit((string) $request->input('title', 'My Knowledge Tree'), 160, ''), 'payload' => json_encode(['version' => 1, 'title' => $request->input('title', 'My Knowledge Tree'), 'concepts' => array_slice((array) $request->input('concepts', []), 0, 100), 'paths' => array_slice((array) $request->input('paths', []), 0, 30), 'projects' => array_slice((array) $request->input('projects', []), 0, 30)]), 'created_at' => now(), 'expires_at' => $expires]);
        return response()->json(['token' => $token, 'url' => url('/?share='.$token), 'expiresAt' => $expires], 201);
    }

    public function readShare(string $token)
    {
        $row = DB::table('shared_branches')->where('token_hash', hash('sha256', $token))->whereNull('revoked_at')->where(function ($query) { $query->whereNull('expires_at')->orWhere('expires_at', '>', now()); })->first();
        return $row ? response($row->payload, 200, ['Content-Type' => 'application/json']) : response()->json(['error' => 'This shared tree is unavailable.'], 404);
    }

    public function revokeShare(string $token)
    {
        DB::table('shared_branches')->where('token_hash', hash('sha256', $token))->where('user_id', $this->user()->id)->update(['revoked_at' => now()]);
        return response()->json(['revoked' => true]);
    }

    public function deleteAccount(Request $request)
    {
        $user = $this->user(); DB::transaction(function () use ($user) { foreach (['documents', 'push_subscriptions', 'state_backups', 'kt_state', 'auth_tokens', 'shared_branches'] as $table) DB::table($table)->where('user_id', $user->id)->delete(); DB::table('accounts')->where('id', $user->id)->delete(); });
        Auth::logout(); $request->session()->invalidate(); return response()->json(['deleted' => true]);
    }

    public function adminLogin(Request $request)
    {
        if (!hash_equals(strtolower((string) config('kt.admin_email')), strtolower((string) $request->input('email'))) || !hash_equals((string) config('kt.admin_password'), (string) $request->input('password'))) return response()->json(['error' => 'Admin email or password is incorrect.'], 401);
        $request->session()->put('kt_admin', true); return response()->json(['authenticated' => true, 'email' => config('kt.admin_email')]);
    }

    public function adminLogout(Request $request) { $request->session()->forget('kt_admin'); return response()->json(['authenticated' => false]); }
    public function adminMe(Request $request) { return response()->json(['authenticated' => (bool) $request->session()->get('kt_admin')]); }
    public function adminHealth(Request $request) { abort_unless($request->session()->get('kt_admin'), 403, 'Admin access required.'); return response()->json(['database' => DB::connection()->getDriverName(), 'users' => Account::count(), 'activeSessions' => DB::table('sessions')->count(), 'documents' => DB::table('documents')->count()]); }
}
