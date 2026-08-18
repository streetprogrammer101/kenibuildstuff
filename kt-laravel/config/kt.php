<?php

return [
    'node_binary' => env('NODE_BINARY', 'node'),
    'provider' => env('KT_PROVIDER', 'groq'),
    'groq_key' => env('GROQ_API_KEY'),
    'groq_model' => env('GROQ_MODEL', 'llama-3.3-70b-versatile'),
    'openai_key' => env('OPENAI_API_KEY'),
    'openai_model' => env('OPENAI_MODEL', 'gpt-4o-mini'),
    'vapid_public_key' => env('VAPID_PUBLIC_KEY'),
    'admin_email' => env('ADMIN_EMAIL'),
    'admin_password' => env('ADMIN_PASSWORD'),
];
