<?php

use Illuminate\Support\Facades\Route;

Route::get('/{path?}', function () {
    return response()->file(public_path('kt.html'));
})->where('path', '^(?!api|storage).*$');
