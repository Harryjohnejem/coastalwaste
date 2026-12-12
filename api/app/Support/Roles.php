<?php

namespace App\Support;

use App\Models\User;

/**
 * Field accounts (Implementor, and Resident for older accounts) only have the
 * field dashboard: they report the waste as collected. Every other role is
 * staff (BSI / admin) and verifies the cleaning on the live camera feed.
 */
final class Roles
{
    public const IMPLEMENTOR = 'Implementor';

    public const RESIDENT = 'Resident';

    public const FIELD = [self::IMPLEMENTOR, self::RESIDENT];

    public static function isField(?User $user): bool
    {
        $role = mb_strtolower(trim((string) $user?->role));

        return in_array($role, array_map('mb_strtolower', self::FIELD), true);
    }
}
