<?php

use App\Http\Controllers\KtController;
use Illuminate\Support\Facades\Route;

Route::get('/status', [KtController::class, 'status']);
Route::get('/auth/csrf', [KtController::class, 'csrf']);
Route::post('/auth/v2/signup', [KtController::class, 'signup'])->middleware('throttle:10,15');
Route::post('/auth/v2/login', [KtController::class, 'login'])->middleware('throttle:10,15');
Route::get('/auth/v2/me', [KtController::class, 'me']);
Route::post('/auth/v2/logout', [KtController::class, 'logout']);
Route::post('/auth/signup', [KtController::class, 'signup'])->middleware('throttle:10,15');
Route::post('/auth/login', [KtController::class, 'login'])->middleware('throttle:10,15');
Route::get('/auth/me', [KtController::class, 'me']);
Route::post('/auth/logout', [KtController::class, 'logout']);
Route::post('/auth/forgot', [KtController::class, 'forgotPassword']);
Route::get('/state', [KtController::class, 'state']);
Route::post('/state', [KtController::class, 'saveState']);
Route::put('/state', [KtController::class, 'saveState']);
Route::get('/backups', [KtController::class, 'backups']);
Route::post('/backups/restore', [KtController::class, 'restoreBackup']);
Route::post('/tutor', [KtController::class, 'tutor'])->middleware('throttle:30,1');
Route::get('/push/config', [KtController::class, 'pushConfig']);
Route::post('/push/subscribe', [KtController::class, 'savePush']);
Route::delete('/push/subscribe', [KtController::class, 'removePush']);
Route::post('/push/test', [KtController::class, 'testPush']);
Route::get('/documents', [KtController::class, 'documents']);
Route::post('/documents', [KtController::class, 'uploadDocument']);
Route::get('/documents/{id}', [KtController::class, 'document']);
Route::delete('/documents/{id}', [KtController::class, 'document']);
Route::post('/share', [KtController::class, 'createShare']);
Route::get('/share/{token}', [KtController::class, 'readShare']);
Route::delete('/share/{token}', [KtController::class, 'revokeShare']);
Route::delete('/auth/account', [KtController::class, 'deleteAccount']);
Route::post('/admin/login', [KtController::class, 'adminLogin'])->middleware('throttle:10,15');
Route::post('/admin/logout', [KtController::class, 'adminLogout']);
Route::get('/admin/me', [KtController::class, 'adminMe']);
Route::get('/admin/health', [KtController::class, 'adminHealth']);
