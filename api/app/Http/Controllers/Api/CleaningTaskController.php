<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Camera;
use App\Models\CleaningPhotoSubmission;
use App\Models\CleaningTask;
use App\Models\Detection;
use App\Models\Notification;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use App\Support\DashboardCache;
use App\Support\PhotoFingerprint;
use App\Support\ReportEmail;
use Carbon\CarbonImmutable;
use Illuminate\Validation\ValidationException;
use App\Support\Roles;
use App\Support\WasteLoad;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Cleaning tasks made by the cleanup-threshold alert (see WasteLoad::notify).
 *
 * Panel flow:
 *  1. The system notifies (alert + task) when a camera reaches the cleanup limit.
 *  2. The implementor (waste collector, barangay personnel or resident
 *     representative) collects the waste and submits a status report with a
 *     photo: the task becomes "Collected". Waste records are not changed yet.
 *  3. The BSI checks the live camera feed. Verify sets the task and its waste
 *     records to "Cleaning Verified"; Return sends it back to Open for re-cleaning.
 */
class CleaningTaskController extends Controller
{
    private const HISTORY_LIMIT = 50;

    private const RELATIONS = ['submitter:id,name', 'verifier:id,name', 'returner:id,name'];

    /** Implementor Dashboard: newest tasks first, with this user's acknowledgement. */
    public function residentIndex(Request $request): JsonResponse
    {
        $user = $request->user();
        $tasks = CleaningTask::query()
            ->with(self::RELATIONS)
            ->orderByDesc('triggered_at')
            ->orderByDesc('id')
            ->limit(self::HISTORY_LIMIT)
            ->get();
        $acknowledged = $this->acknowledgedIds($user, $tasks->pluck('id')->all());

        return response()->json([
            'tasks' => $tasks->map(fn (CleaningTask $task) => $this->payload($task, $acknowledged))->values(),
            'open' => $tasks->where('status', CleaningTask::OPEN)->count(),
            'collected' => $tasks->where('status', CleaningTask::COLLECTED)->count(),
            'checked_at' => now()->toIso8601String(),
        ])->header('Cache-Control', 'no-store');
    }

    public function residentShow(Request $request, CleaningTask $cleaningTask): JsonResponse
    {
        $cleaningTask->load(self::RELATIONS);
        $acknowledged = $this->acknowledgedIds($request->user(), [$cleaningTask->id]);

        return response()->json($this->payload($cleaningTask, $acknowledged));
    }

    /** The implementor closed the warning modal; do not show it again for this task. */
    public function acknowledge(Request $request, CleaningTask $cleaningTask): JsonResponse
    {
        $cleaningTask->acknowledgedBy()->syncWithoutDetaching([
            $request->user()->id => ['acknowledged_at' => now()],
        ]);

        return response()->json(['acknowledged' => true, 'id' => $cleaningTask->id]);
    }

    /**
     * "Report Collected": the implementor's status report that the waste was
     * collected, with a photo. Only the task changes (Open -> Collected); the
     * waste records stay as they are until the BSI verifies on the live feed.
     */
    public function submit(Request $request, CleaningTask $cleaningTask): JsonResponse
    {
        if ($cleaningTask->status !== CleaningTask::OPEN) {
            return response()->json(['message' => $this->notOpenMessage($cleaningTask->status)], 422);
        }
        $data = $request->validate([
            'photo' => ['required', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:2048'],
            'note' => ['nullable', 'string', 'max:500'],
            'photo_hash' => ['required', 'string', 'regex:/^[0-9a-f]{64}$/'],
            'taken_at' => ['nullable', 'date_format:Y-m-d H:i:s'],
            'taken_offset' => ['nullable', 'string', 'regex:/^[+-]\d{2}:\d{2}$/'],
            'taken_source' => ['nullable', 'in:exif,live,file'],
        ], [
            'photo_hash.required' => 'Reload the page and choose the photo again.',
        ]);
        $user = $request->user();
        $file = $request->file('photo');

        // The same photo may not be sent twice, for this task or any other.
        $sha256 = hash_file('sha256', $file->getRealPath());
        $same = PhotoFingerprint::findSame($data['photo_hash'], $sha256);
        if ($same) {
            $when = $same->created_at?->timezone(config('app.timezone'))->format('M j, Y g:i A');
            throw ValidationException::withMessages([
                'photo' => "This photo was already sent (cleaning task #{$same->cleaning_task_id}".($when ? ", {$when}" : '').'). Take a new photo of the area after collecting the waste.',
            ]);
        }
        $takenAt = $this->takenAt($data);
        $extension = strtolower($file->extension() ?: 'jpg');
        $path = $file->storeAs(
            'cleaning-tasks',
            'task-'.$cleaningTask->id.'-'.now()->format('YmdHis').'.'.$extension,
            'public'
        );
        if (! $path) {
            return response()->json(['message' => 'The photo could not be saved. Try again.'], 500);
        }

        try {
            DB::transaction(function () use ($cleaningTask, $user, $path, $data, $sha256, $takenAt) {
                // Lock the task so two implementors cannot report the same incident twice.
                $task = CleaningTask::query()->lockForUpdate()->findOrFail($cleaningTask->id);
                if ($task->status !== CleaningTask::OPEN) {
                    throw new \RuntimeException('not-open:'.$task->status);
                }
                $task->fill([
                    'status' => CleaningTask::COLLECTED,
                    'submitted_by' => $user->id,
                    'submitted_at' => now(),
                    'photo_path' => $path,
                    'photo_taken_at' => $takenAt,
                    'photo_time_source' => $takenAt ? ($data['taken_source'] ?? 'file') : null,
                    'resident_note' => $data['note'] ?? null,
                ])->save();
                CleaningPhotoSubmission::query()->create([
                    'cleaning_task_id' => $task->id,
                    'user_id' => $user->id,
                    'photo_path' => $path,
                    'photo_hash' => $data['photo_hash'],
                    'photo_sha256' => $sha256,
                    'taken_at' => $takenAt,
                    'taken_source' => $takenAt ? ($data['taken_source'] ?? 'file') : null,
                ]);
            });
        } catch (\Throwable $e) {
            Storage::disk('public')->delete($path);
            if ($e instanceof \RuntimeException && str_starts_with($e->getMessage(), 'not-open:')) {
                return response()->json(['message' => $this->notOpenMessage(substr($e->getMessage(), 9))], 422);
            }
            report($e);

            return response()->json(['message' => 'The report was not saved. Try again.'], 500);
        }

        $cleaningTask->refresh();
        $cleaningTask->acknowledgedBy()->syncWithoutDetaching([$user->id => ['acknowledged_at' => now()]]);
        $this->afterChange();

        $where = $cleaningTask->location ?: 'the beach';
        $this->notifyStaff(
            "Collected · awaiting BSI check · {$cleaningTask->camera_code}",
            "{$user->name} reported the waste at {$where} as collected (cleaning task #{$cleaningTask->id}). Check the live camera feed, then Verify or Return for re-cleaning on the Main Dashboard.",
            'warning'
        );
        // The same notice by e-mail to the BSI / Admin (background).
        ReportEmail::spawn($cleaningTask);

        $cleaningTask->load(self::RELATIONS);

        return response()->json($this->payload($cleaningTask, [$cleaningTask->id]));
    }

    /**
     * BSI: after checking the live camera feed, confirm the collection.
     * The task and the waste records it covered (that camera's records
     * detected up to the implementor's report) become "Cleaning Verified".
     */
    public function verify(Request $request, CleaningTask $cleaningTask): JsonResponse
    {
        $data = $request->validate(['note' => ['nullable', 'string', 'max:500']]);
        $user = $request->user();
        $liveCount = $this->liveCountFor($cleaningTask->camera_code);

        try {
            $closed = DB::transaction(function () use ($cleaningTask, $user, $data, $liveCount) {
                $task = CleaningTask::query()->lockForUpdate()->findOrFail($cleaningTask->id);
                if ($task->status !== CleaningTask::COLLECTED) {
                    throw new \RuntimeException('not-collected:'.$task->status);
                }
                $now = now();
                $task->fill([
                    'status' => CleaningTask::VERIFIED,
                    'verified_by' => $user->id,
                    'verified_at' => $now,
                    'verify_note' => $data['note'] ?? null,
                    'live_count_at_verify' => $liveCount,
                ])->save();

                $cameraId = $task->camera_id
                    ?: Camera::query()->where('camera_code', $task->camera_code)->value('id');
                $until = $task->submitted_at ?? $now;

                // Records moved to review stay as they are; data and images are kept.
                return $cameraId ? Detection::query()
                    ->where('camera_id', $cameraId)
                    ->whereIn('status', [Detection::DETECTED, Detection::PRESENT, Detection::NOT_VISIBLE])
                    ->notMovedToReview()
                    ->where('detected_at', '<=', $until)
                    ->update([
                        'status' => Detection::VERIFIED,
                        'cleaning_verified_by' => $user->id,
                        'cleaning_verified_at' => $now,
                        'cleaning_task_id' => $task->id,
                        'removed_at' => DB::raw('COALESCE(removed_at, '.DB::getPdo()->quote($now->format('Y-m-d H:i:s')).')'),
                        'updated_at' => $now,
                    ]) : 0;
            });
        } catch (\Throwable $e) {
            if ($e instanceof \RuntimeException && str_starts_with($e->getMessage(), 'not-collected:')) {
                return response()->json(['message' => $this->notCollectedMessage(substr($e->getMessage(), 14))], 422);
            }
            report($e);

            return response()->json(['message' => 'The verification was not saved. Try again.'], 500);
        }

        $cleaningTask->refresh();
        // Start the camera again from normal: waste still on camera alerts again
        // (new task, pop-up, e-mails) on the next detector frame.
        WasteLoad::resetCamera((string) $cleaningTask->camera_code);
        $this->afterChange();
        $this->refreshDetectionsFeed();

        $this->notifyStaff(
            "Cleaning Verified · {$cleaningTask->camera_code}",
            "{$user->name} checked the live camera feed and verified cleaning task #{$cleaningTask->id}. {$closed} waste record".($closed === 1 ? ' is' : 's are').' now Cleaning Verified.',
            'success'
        );

        $cleaningTask->load(self::RELATIONS);

        return response()->json($this->payload($cleaningTask) + ['records_verified' => $closed]);
    }

    /** BSI: the live feed still shows waste; send the task back to Open for re-cleaning. */
    public function returnForCleaning(Request $request, CleaningTask $cleaningTask): JsonResponse
    {
        $data = $request->validate(['note' => ['required', 'string', 'min:3', 'max:500']]);
        $user = $request->user();

        try {
            DB::transaction(function () use ($cleaningTask, $user, $data) {
                $task = CleaningTask::query()->lockForUpdate()->findOrFail($cleaningTask->id);
                if ($task->status !== CleaningTask::COLLECTED) {
                    throw new \RuntimeException('not-collected:'.$task->status);
                }
                $task->fill([
                    'status' => CleaningTask::OPEN,
                    'returned_by' => $user->id,
                    'returned_at' => now(),
                    'return_note' => $data['note'],
                    'return_count' => (int) $task->return_count + 1,
                ])->save();
            });
        } catch (\Throwable $e) {
            if ($e instanceof \RuntimeException && str_starts_with($e->getMessage(), 'not-collected:')) {
                return response()->json(['message' => $this->notCollectedMessage(substr($e->getMessage(), 14))], 422);
            }
            report($e);

            return response()->json(['message' => 'The task was not returned. Try again.'], 500);
        }

        $cleaningTask->refresh();
        // Show the warning again to field users so they see it came back.
        $cleaningTask->acknowledgedBy()->detach();
        $this->afterChange();

        $cleaningTask->load(self::RELATIONS);

        return response()->json($this->payload($cleaningTask));
    }

    /** BSI / admin: every task with its photo; Collected ones wait for verification. */
    public function index(Request $request): JsonResponse
    {
        $status = $request->query('status');
        $tasks = CleaningTask::query()
            ->with(self::RELATIONS)
            ->when(in_array($status, CleaningTask::STATUSES, true),
                fn ($query) => $query->where('status', $status))
            ->orderByDesc('triggered_at')
            ->orderByDesc('id')
            ->limit(200)
            ->get();

        return response()->json([
            'tasks' => $tasks->map(fn (CleaningTask $task) => $this->payload($task))->values(),
            'counts' => [
                'open' => CleaningTask::query()->where('status', CleaningTask::OPEN)->count(),
                'collected' => CleaningTask::query()->where('status', CleaningTask::COLLECTED)->count(),
                'verified' => CleaningTask::query()->where('status', CleaningTask::VERIFIED)->count(),
                'duplicate' => CleaningTask::query()->where('status', CleaningTask::DUPLICATE)->count(),
            ],
        ])->header('Cache-Control', 'no-store');
    }

    /**
     * @param  list<int>|null  $acknowledged  ids this user acknowledged; null for the staff list
     */
    private function payload(CleaningTask $task, ?array $acknowledged = null): array
    {
        $row = [
            'id' => $task->id,
            'camera_code' => $task->camera_code,
            'camera_name' => $task->camera_name,
            'location' => $task->location,
            'waste_count' => $task->waste_count,
            'cleanup_limit' => $task->cleanup_limit,
            'status' => $task->status,
            'duplicate_of' => $task->duplicate_of,
            'triggered_at' => $task->triggered_at?->toIso8601String(),
            'realerted_at' => $task->realerted_at?->toIso8601String(),
            // Whole camera frame when the cleanup limit was reached, with its boxes.
            'before_photo' => $task->before_photo_path ? [
                'url' => '/storage/'.$task->before_photo_path,
                'boxes' => $task->before_boxes, // null = boxes not recorded with this frame
                'captured_at' => $task->before_captured_at?->toIso8601String(),
            ] : null,
            'submitted_at' => $task->submitted_at?->toIso8601String(),
            'submitted_by' => $task->submitter?->name,
            'photo_url' => $task->photo_path ? '/storage/'.$task->photo_path : null,
            'photo_taken_at' => $task->photo_taken_at?->toIso8601String(),
            'photo_time_source' => $task->photo_time_source,
            'photo_time_warning' => $this->photoTimeWarning($task),
            'note' => $task->resident_note,
            'verified_at' => $task->verified_at?->toIso8601String(),
            'verified_by' => $task->verifier?->name,
            'verify_note' => $task->verify_note,
            'live_count_at_verify' => $task->live_count_at_verify,
            'returned_at' => $task->returned_at?->toIso8601String(),
            'returned_by' => $task->returner?->name,
            'return_note' => $task->return_note,
            'return_count' => (int) $task->return_count,
            'records_verified' => $task->detections()->count(),
        ];
        if ($acknowledged !== null) {
            $row['acknowledged'] = in_array($task->id, $acknowledged, true);
        }

        return $row;
    }

    /** @return list<int> */
    private function acknowledgedIds(User $user, array $taskIds): array
    {
        if ($taskIds === []) {
            return [];
        }

        return array_map('intval', $user->belongsToMany(CleaningTask::class, 'cleaning_task_acknowledgements')
            ->whereIn('cleaning_tasks.id', $taskIds)
            ->pluck('cleaning_tasks.id')
            ->all());
    }

    /** Waste boxes this camera shows right now (the same number Live Monitoring draws). */
    private function liveCountFor(string $code): ?int
    {
        try {
            foreach ((array) (WasteLoad::latest()['cameras'] ?? []) as $row) {
                if (strcasecmp((string) ($row['code'] ?? ''), $code) === 0) {
                    return ($row['source'] ?? '') === 'live' ? (int) $row['count'] : null;
                }
            }
        } catch (\Throwable $e) {
            report($e);
        }

        return null;
    }

    /** Time the photo was taken, in the app time zone, or null. */
    private function takenAt(array $data): ?CarbonImmutable
    {
        if (empty($data['taken_at'])) {
            return null;
        }
        try {
            $tz = $data['taken_offset'] ?? config('app.timezone');
            $at = CarbonImmutable::createFromFormat('Y-m-d H:i:s', $data['taken_at'], $tz)->setTimezone(config('app.timezone'));
        } catch (\Throwable) {
            return null;
        }
        // A clock far in the future is wrong; keep the value but it will show as a warning.
        return $at->year < 2000 ? null : $at;
    }

    /**
     * For the BSI only (does not block the report):
     * before_alert – the photo was taken before the cleanup alert
     * future       – the photo time is later than the report (wrong clock)
     * missing      – the photo has no time
     */
    private function photoTimeWarning(CleaningTask $task): ?string
    {
        if (! $task->photo_path) {
            return null;
        }
        if (! $task->photo_taken_at) {
            return 'missing';
        }
        if ($task->triggered_at && $task->photo_taken_at->lt($task->triggered_at->copy()->subMinutes(2))) {
            return 'before_alert';
        }
        if ($task->submitted_at && $task->photo_taken_at->gt($task->submitted_at->copy()->addMinutes(10))) {
            return 'future';
        }

        return null;
    }

    private function notOpenMessage(string $status): string
    {
        return match ($status) {
            CleaningTask::COLLECTED => 'This task was already reported as Collected. The BSI is checking it on the live camera feed.',
            CleaningTask::DUPLICATE => 'This alert is a duplicate of another open task for the same camera. Report that task instead.',
            default => 'This cleaning task is already Cleaning Verified.',
        };
    }

    private function notCollectedMessage(string $status): string
    {
        return $status === CleaningTask::VERIFIED
            ? 'This cleaning task is already Cleaning Verified.'
            : 'The implementor has not reported this task as Collected yet.';
    }

    private function afterChange(): void
    {
        DashboardCache::flush();
        Cache::forget('report:today:v1');
        Cache::forget(WasteLoad::STATUS_KEY);
    }

    private function notifyStaff(string $title, string $message, string $type): void
    {
        foreach ($this->staff() as $admin) {
            Notification::query()->create([
                'user_id' => $admin->id,
                'title' => $title,
                'message' => $message,
                'type' => $type,
                'is_read' => false,
            ]);
        }
    }

    /** Same refresh the detection list did after a manual verify (cache + static fallback feed). */
    private function refreshDetectionsFeed(): void
    {
        try {
            $rows = Detection::query()
                ->with(['camera:id,camera_code', 'classification:id,waste_type,category_id', 'classification.category:id,category_name', 'latestImage', 'latestLog', 'verifier:id,name', 'cleaningTask:id,photo_path,resident_note'])
                ->where('status', '!=', Detection::IGNORED)
                ->notMovedToReview()
                ->orderByDesc('detected_at')
                ->limit(200)
                ->get()
                ->map(fn (Detection $detection) => $detection->toApiArray())
                ->values()
                ->all();
            Cache::put(DashboardCache::detectionsKey(200), $rows, 30);
            Cache::put(DashboardCache::detectionsKey(50), array_slice($rows, 0, 50), 30);
            Storage::disk('public')->put('detections-feed.json', json_encode($rows, JSON_UNESCAPED_SLASHES));
        } catch (\Throwable $e) {
            report($e);
        }
    }

    private function staff()
    {
        $admins = User::query()->where('role', 'Admin')->get();

        return $admins->isEmpty()
            ? User::query()->whereNotIn('role', Roles::FIELD)->orderBy('id')->limit(1)->get()
            : $admins;
    }
}
