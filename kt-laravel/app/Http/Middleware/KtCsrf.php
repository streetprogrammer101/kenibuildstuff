<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

class KtCsrf
{
    public function handle(Request $request, Closure $next)
    {
        if (!$request->isMethodSafe() && !str_starts_with($request->path(), 'api/auth/') && $request->path() !== 'api/admin/login' && $request->path() !== 'api/admin/logout') {
            $cookie = (string) $request->cookie('kt_csrf');
            $header = (string) $request->header('X-KT-CSRF');
            if ($cookie === '' || $header === '' || !hash_equals($cookie, $header)) {
                return response()->json(['error' => 'Security token expired. Refresh and try again.'], 403);
            }
        }
        return $next($request);
    }
}
