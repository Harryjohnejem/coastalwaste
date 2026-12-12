<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Support\ModelMetrics;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Current-model metrics and the before-training check (admin only). */
class ModelMetricsController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        if (! $this->isAdmin($request)) {
            return response()->json(['message' => 'Only an administrator can see model metrics.'], 403);
        }

        return response()->json(ModelMetrics::payload($request->boolean('refresh')));
    }

    public function evaluate(Request $request): JsonResponse
    {
        if (! $this->isAdmin($request)) {
            return response()->json(['message' => 'Only an administrator can run the evaluation.'], 403);
        }
        $data = $request->validate(['per_class' => ['nullable', 'integer', 'min:1', 'max:100000']]);
        $problem = ModelMetrics::evaluate((int) ($data['per_class'] ?? 0));
        if ($problem !== null) {
            return response()->json(['message' => $problem], 422);
        }

        return response()->json(ModelMetrics::payload());
    }

    private function isAdmin(Request $request): bool
    {
        $user = $request->user();

        return $user !== null && strcasecmp((string) $user->role, 'Admin') === 0;
    }
}
