<?php

namespace App\Models;

use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

class Account extends Authenticatable
{
    use Notifiable;

    protected $table = 'accounts';
    protected $primaryKey = 'id';
    public $incrementing = false;
    protected $keyType = 'string';
    protected $fillable = ['id', 'email', 'password_hash', 'email_verified_at'];
    protected $hidden = ['password_hash', 'remember_token'];
    const CREATED_AT = 'created_at';
    const UPDATED_AT = null;

    public function getAuthPasswordName(): string { return 'password_hash'; }
    public function getAuthPassword(): string { return (string) $this->password_hash; }
    public function getRememberToken(): string { return ''; }
    public function setRememberToken($value): void { }
    public function getRememberTokenName(): string { return ''; }
}
