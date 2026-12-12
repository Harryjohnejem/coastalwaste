<?php

namespace App\Http\Middleware;

use App\Support\Roles;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * role:staff    – everyone except field accounts (the BSI/admin screens).
 * role:resident – field accounts only: Implementor (and older Resident
 *                 accounts), who report waste collection.
 */
class EnsureRole
{
    public function handle(Request $request, Closure $next, string $group): Response
    {
        $isField = Roles::isField($request->user());
        $allowed = $group === 'resident' ? $isField : ! $isField;

        if (! $allowed) {
            return response()->json(['message' => 'This account cannot open this page.'], 403);
        }

        return $next($request);
    }
}
