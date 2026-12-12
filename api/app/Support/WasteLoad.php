<?php

namespace App\Support;

use App\Models\Camera;
use App\Models\CleaningTask;
use App\Models\Detection;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Cleanup threshold ("waste load").
 *
 * Counts the waste each camera still sees on the beach (status Present) and
 * compares it with the cleanup limit from Settings > Notifications:
 *   normal  – below the warning level
 *   warning – at or above the warning percent of the limit (waste building up)
 *   full    – at or above the limit (send a cleanup team)
 *
 * Admins get one notification each time a camera climbs to a higher level.
 * A camera only drops back to normal once its count falls below the warning
 * level, so a count that wobbles around the limit does not send repeat alerts.
 */
class WasteLoad
{
    public const DEFAULT_LIMIT = 20;

    public const DEFAULT_WARN_PERCENT = 70;

    private const LEVELS_KEY = 'waste_load_levels';

    /** Entry in the saved levels: the limits they were measured with. */
    private const FOR_KEY = '_limits';

    /** Latest result, refreshed by every detector frame; read by the dashboard poll. */
    public const STATUS_KEY = 'waste-load:status';

    /** Seconds below the warning level before a camera counts as back to normal. */
    public const NORMAL_HOLD_SECONDS = 120;

    private const RANK = ['normal' => 0, 'warning' => 1, 'full' => 2];

    /** @return array{enabled: bool, limit: int, warn_percent: int, warn_at: int} */
    public static function config(): array
    {
        $alerts = SystemSetting::getDefault()['alerts'] ?? [];
        $limit = self::clampInt($alerts['cleanupLimit'] ?? null, 1, 500, self::DEFAULT_LIMIT);
        $warn = self::clampInt($alerts['densityThreshold'] ?? null, 10, 95, self::DEFAULT_WARN_PERCENT);

        return [
            'enabled' => (bool) ($alerts['densityAlerts'] ?? true),
            'limit' => $limit,
            'warn_percent' => $warn,
            'warn_at' => max(1, (int) ceil($limit * $warn / 100)),
        ];
    }

    /** Current load per camera and for the whole site, without sending alerts. */
    public static function status(): array
    {
        WastePresence::sweepStale();
        $config = self::config();
        $counts = Detection::query()
            ->notMovedToReview()
            ->where('status', 'Present')
            ->selectRaw('camera_id, COUNT(*) as total')
            ->groupBy('camera_id')
            ->pluck('total', 'camera_id');

        // Levels already reached stay until the count drops below the warning
        // level, so one missed camera frame does not flip Full -> Warning -> Full.
        $stored = self::storedLevels($config);
        $cameraModels = Camera::query()->orderBy('camera_code')
            ->get(['id', 'camera_code', 'camera_name', 'monitoring_location']);
        $live = self::liveCounts($cameraModels->pluck('camera_code')->all());
        $cleaning = self::latestCleaning();
        $cameras = $cameraModels
            ->map(function (Camera $camera) use ($counts, $config, $stored, $live, $cleaning) {
                // The same number of boxes Live Monitoring shows; saved records only
                // when the detector cannot be reached.
                $liveCount = $live[$camera->camera_code] ?? null;
                $count = $liveCount ?? (int) ($counts[$camera->id] ?? 0);
                $level = self::levelFor($count, $config);
                $held = $stored[$camera->camera_code] ?? 'normal';
                if ($level !== 'normal' && isset(self::RANK[$held]) && self::RANK[$held] > self::RANK[$level]) {
                    $level = $held;
                }

                return [
                    'code' => $camera->camera_code,
                    'name' => $camera->camera_name,
                    'location' => $camera->monitoring_location,
                    'count' => $count,
                    'source' => $liveCount === null ? 'records' : 'live',
                    'percent' => (int) min(999, round($count * 100 / $config['limit'])),
                    'level' => $level,
                    // Newest cleaning incident of this camera (Open, Collected or Cleaning Verified).
                    'cleaning' => $cleaning[$camera->camera_code] ?? null,
                ];
            })->values()->all();

        $worst = 'normal';
        foreach ($cameras as $row) {
            if (self::RANK[$row['level']] > self::RANK[$worst]) {
                $worst = $row['level'];
            }
        }

        return $config + [
            'level' => $config['enabled'] ? $worst : 'normal',
            'total' => array_sum(array_column($cameras, 'count')),
            'cameras' => $cameras,
            'checked_at' => now()->toIso8601String(),
        ];
    }

    /**
     * Status plus alerts. Safe to call often: it only writes when a camera
     * changes level, and it runs at most once every 2 seconds.
     */
    public static function check(): array
    {
        $status = self::status();
        Cache::put(self::STATUS_KEY, $status, 3);
        if (! $status['enabled'] || ! Cache::add('waste-load:check-lock', 1, 2)) {
            return $status;
        }

        $saved = SystemSetting::query()->find(self::LEVELS_KEY)?->value ?? [];
        $stored = self::storedLevels($status);
        $next = [self::FOR_KEY => self::limitsKey($status)];
        if ($stored === []) {
            // First run, or the limit / warning level was changed in Settings:
            // the alerts for the new limits are sent at once.
            foreach ($status['cameras'] as $row) {
                Cache::forget(self::normalSinceKey((string) $row['code']));
                foreach (AlertEmail::KINDS as $kind) {
                    Cache::forget('alert-email:'.$row['code'].':'.$kind);
                }
            }
        }
        foreach ($status['cameras'] as $row) {
            $code = (string) $row['code'];
            $before = $stored[$code] ?? 'normal';
            $now = $row['level'];
            if ($now !== 'normal') {
                // Waste is still there: a short dip below the warning level is over.
                Cache::forget(self::normalSinceKey($code));
            }

            if ($now === 'normal') {
                if ($before === 'normal') {
                    $next[$code] = 'normal';
                    Cache::forget(self::normalSinceKey($code));

                    continue;
                }
                // Below the warning level. Boxes drop out for a moment when the
                // detector restarts or misses a frame, so only call it "back to
                // normal" after it stays below the warning level for a while;
                // until then keep the level, so the same waste does not alert again.
                $since = Cache::get(self::normalSinceKey($code));
                if (! is_numeric($since)) {
                    Cache::put(self::normalSinceKey($code), time(), 86400);
                    $next[$code] = $before;

                    continue;
                }
                if (time() - (int) $since < self::NORMAL_HOLD_SECONDS) {
                    $next[$code] = $before;

                    continue;
                }
                $next[$code] = 'normal';
                Cache::forget(self::normalSinceKey($code));
                if ($before === 'full') {
                    self::notify($row, 'cleared', $status);
                }
            } elseif (self::RANK[$now] > self::RANK[$before]) {
                $next[$code] = $now;
                self::notify($row, $now, $status);
            } else {
                // Same level, or slipped from full to warning: keep the higher
                // level so the limit does not alert again until it is cleaned.
                $next[$code] = $before;
            }
        }

        if ($next != $saved) {
            SystemSetting::query()->updateOrCreate(['key' => self::LEVELS_KEY], ['value' => $next]);
        }

        return $status;
    }

    /** The limits a set of saved levels was measured with, e.g. "10:5". */
    private static function limitsKey(array $config): string
    {
        return $config['limit'].':'.$config['warn_at'];
    }

    /**
     * Saved level per camera, only when it was reached with the limits set now.
     * After the cleanup limit (or warning level) is changed, an old "full" says
     * nothing about the new limit, so every camera starts again from normal.
     * Otherwise a camera that was full at 5 would never alert at a limit of 10.
     *
     * @return array<string, string>
     */
    private static function storedLevels(array $config): array
    {
        $saved = SystemSetting::query()->find(self::LEVELS_KEY)?->value ?? [];

        return ($saved[self::FOR_KEY] ?? null) === self::limitsKey($config) ? $saved : [];
    }

    /**
     * After the BSI verifies a cleaning, start this camera again from "normal".
     * If waste is still at the warning level or the limit, the next check
     * (the next detector frame, within about 2 seconds) alerts again: a new
     * cleaning task, the pop-up and the e-mails. Without this, a level that was
     * already "full" stayed full and the remaining waste never alerted again.
     */
    public static function resetCamera(string $code): void
    {
        try {
            $setting = SystemSetting::query()->find(self::LEVELS_KEY);
            $stored = $setting?->value ?? [];
            if (($stored[$code] ?? 'normal') !== 'normal') {
                $stored[$code] = 'normal';
                SystemSetting::query()->updateOrCreate(['key' => self::LEVELS_KEY], ['value' => $stored]);
            }
            Cache::forget(self::normalSinceKey($code));
            Cache::forget(self::STATUS_KEY);
            Cache::forget('waste-load:check-lock');
            // A new alert for this camera is e-mailed at once, not held back by the last one.
            foreach (AlertEmail::KINDS as $kind) {
                Cache::forget('alert-email:'.$code.':'.$kind);
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** The saved result when it is under 3 seconds old, otherwise a fresh check. */
    public static function latest(): array
    {
        $cached = Cache::get(self::STATUS_KEY);

        return is_array($cached) ? $cached : self::check();
    }

    /**
     * Waste boxes each live camera shows right now, read from the detector
     * (the same feed Live Monitoring draws). Uses the screen's rule: a tracked
     * box is drawn; an untracked one needs 50% (provisional) or 80%.
     * Cached for 1 s. A camera is missing when the detector does not answer.
     *
     * @param  list<string>  $codes
     * @return array<string, int>
     */
    public static function liveCounts(array $codes): array
    {
        if (! config('services.detector.live_counts', true) || $codes === []) {
            return [];
        }

        return Cache::remember('waste-load:live-counts', 1, function () use ($codes) {
            $base = rtrim((string) config('services.detector.url', 'http://127.0.0.1:8092'), '/');
            $out = [];
            foreach ($codes as $code) {
                try {
                    $response = Http::timeout(1)->connectTimeout(0.5)
                        ->get($base.'/overlay', ['camera_id' => $code]);
                } catch (\Throwable) {
                    continue;
                }
                $body = $response->successful() ? $response->json() : null;
                if (! is_array($body) || ($body['connected'] ?? true) === false) {
                    continue;
                }
                $age = $body['overlay_age_ms'] ?? null;
                if (is_numeric($age) && (float) $age > 30000) {
                    // Old picture: the camera stopped; nothing is on screen.
                    $out[$code] = 0;

                    continue;
                }
                $count = 0;
                foreach ((array) ($body['boxes'] ?? []) as $box) {
                    if (! is_array($box)) {
                        continue;
                    }
                    $boxCamera = strtoupper((string) ($box['camera_id'] ?? $code));
                    if ($boxCamera !== strtoupper($code)) {
                        continue;
                    }
                    $score = (float) ($box['confidence'] ?? 0);
                    $score = $score > 1.5 ? $score / 100 : $score;
                    $tracked = ($box['track_id'] ?? null) !== null || ($box['held'] ?? false) === true;
                    $provisional = ($box['provisional'] ?? false) === true;
                    if ($tracked || ($provisional ? $score >= 0.5 : $score >= 0.8)) {
                        $count++;
                    }
                }
                $out[$code] = $count;
            }

            return $out;
        });
    }

    private static function levelFor(int $count, array $config): string
    {
        if ($count >= $config['limit']) {
            return 'full';
        }

        return $count >= $config['warn_at'] ? 'warning' : 'normal';
    }

    private static function notify(array $row, string $kind, array $status): void
    {
        $camera = $row['name'] ?: $row['code'];
        $where = $row['location'] ?: 'the beach';
        [$title, $message, $type] = match ($kind) {
            'full' => [
                "Cleanup needed · {$row['code']}",
                "{$camera} at {$where} has reached the cleanup limit: {$row['count']} waste items are still on the beach (limit {$status['limit']}). Send a cleanup team now.",
                'danger',
            ],
            'warning' => [
                "Waste building up · {$row['code']}",
                "{$camera} at {$where} is at {$row['percent']}% of the cleanup limit ({$row['count']} of {$status['limit']} items). Plan a cleanup soon.",
                'warning',
            ],
            default => [
                "Back to normal · {$row['code']}",
                "{$camera} at {$where} is back below the warning level ({$row['count']} items on camera). This is what the camera sees; it does not verify cleaning.",
                'success',
            ],
        };

        $admins = User::query()->where('role', 'Admin')->get();
        if ($admins->isEmpty()) {
            $admins = User::query()->orderBy('id')->limit(1)->get();
        }
        foreach ($admins as $admin) {
            Notification::query()->create([
                'user_id' => $admin->id,
                'title' => $title,
                'message' => $message,
                'type' => $type,
                'is_read' => false,
            ]);
        }

        $task = $kind === 'full' ? self::openCleaningTask($row, $status) : null;

        // Same alert by e-mail to the BSI and resident addresses (background).
        AlertEmail::spawn($kind, $row, $status, $task);
    }

    /**
     * The same "Cleanup needed" event also opens a cleaning task for the
     * Implementor Dashboard, so the BSI and the implementors share one incident.
     * A failure here must never stop the admin alert above.
     */
    private static function openCleaningTask(array $row, array $status): ?CleaningTask
    {
        try {
            // One active task per camera: the same waste is not a new job. Update
            // the open (or collected) task instead; the BSI closes it, not the camera.
            $active = CleaningTask::query()
                ->where('camera_code', (string) $row['code'])
                ->whereIn('status', CleaningTask::ACTIVE)
                ->orderBy('id')
                ->first();
            if ($active) {
                if ((int) $row['count'] > (int) $active->waste_count) {
                    $active->forceFill(['waste_count' => (int) $row['count']])->save();
                }
                if ($active->status === CleaningTask::OPEN) {
                    // The limit was reached again and the waste is still not
                    // collected: show the alert pop-up to the implementors again.
                    // The task shows the limit that is set now.
                    $active->forceFill(['realerted_at' => now(), 'cleanup_limit' => (int) $status['limit']])->save();
                    $active->acknowledgedBy()->detach();
                }

                return $active;
            }
            $task = CleaningTask::query()->create([
                'camera_id' => Camera::query()->where('camera_code', $row['code'])->value('id'),
                'camera_code' => (string) $row['code'],
                'camera_name' => $row['name'] ?: null,
                'location' => $row['location'] ?: null,
                'waste_count' => (int) $row['count'],
                'cleanup_limit' => (int) $status['limit'],
                'status' => CleaningTask::OPEN,
                'triggered_at' => now(),
            ]);
            // Detector frame now (always a Before photo), then the clearest of
            // several live-feed frames in the background.
            self::captureBefore($task);
            BeforeFrame::spawn($task);

            return $task;
        } catch (\Throwable $e) {
            report($e);

            return null;
        }
    }

    /**
     * "Before" photo: the whole frame the detector is looking at the moment the
     * camera reaches the cleanup limit, plus the waste boxes counted on it
     * (same rule as liveCounts). Saved once, when the task opens.
     */
    public static function captureBefore(CleaningTask $task): bool
    {
        $code = (string) $task->camera_code;
        $base = rtrim((string) config('services.detector.url', 'http://127.0.0.1:8092'), '/');
        try {
            $overlay = Http::timeout(2)->connectTimeout(1)->get($base.'/overlay', ['camera_id' => $code]);
            $frame = Http::timeout(3)->connectTimeout(1)->get($base.'/frame.jpeg', ['camera_id' => $code]);
        } catch (\Throwable $e) {
            report($e);

            return false;
        }
        $jpeg = $frame->successful() ? $frame->body() : '';
        if (strlen($jpeg) < 1000 || ! str_starts_with($jpeg, "\xFF\xD8")) {
            return false;
        }
        $age = $overlay->successful() ? $overlay->json('overlay_age_ms') : null;
        if (is_numeric($age) && (float) $age > 30000) {
            // The camera stopped: this frame is not what it sees now.
            return false;
        }
        // The time this camera's frame was grabbed by the detector (not a shared clock).
        $grabbed = $overlay->successful() ? $overlay->json('frame_captured_at') : null;
        $capturedAt = is_numeric($grabbed) && abs(time() - (float) $grabbed) < 120
            ? \Illuminate\Support\Carbon::createFromTimestamp((float) $grabbed)->setTimezone(config('app.timezone'))
            : now();

        $boxes = [];
        foreach ((array) ($overlay->successful() ? ($overlay->json('boxes') ?? []) : []) as $box) {
            if (! is_array($box) || strtoupper((string) ($box['camera_id'] ?? $code)) !== strtoupper($code)) {
                continue;
            }
            $score = (float) ($box['confidence'] ?? 0);
            $score = $score > 1.5 ? $score / 100 : $score;
            $tracked = ($box['track_id'] ?? null) !== null || ($box['held'] ?? false) === true;
            $provisional = ($box['provisional'] ?? false) === true;
            if (! ($tracked || ($provisional ? $score >= 0.5 : $score >= 0.8))) {
                continue;
            }
            $boxes[] = [
                'label' => (string) ($box['class'] ?? 'Waste'),
                'confidence' => round($score, 3),
                'left' => round((float) ($box['left'] ?? 0), 2),
                'top' => round((float) ($box['top'] ?? 0), 2),
                'width' => round((float) ($box['width'] ?? 0), 2),
                'height' => round((float) ($box['height'] ?? 0), 2),
            ];
        }

        $path = 'cleaning-before/task-'.$task->id.'-'.$code.'-'.$capturedAt->format('Ymd-His').'.jpg';
        \Illuminate\Support\Facades\Storage::disk('public')->put($path, $jpeg);
        $task->forceFill([
            'before_photo_path' => $path,
            'before_boxes' => $boxes,
            'before_captured_at' => $capturedAt,
        ])->save();

        return true;
    }

    /**
     * Newest cleaning task per camera, for the cleaning status shown on Live
     * Monitoring and the Main Dashboard.
     *
     * @return array<string, array<string, mixed>>
     */
    private static function latestCleaning(): array
    {
        try {
            $ids = CleaningTask::query()->where('status', '!=', CleaningTask::DUPLICATE)
                ->selectRaw('MAX(id) as id')->groupBy('camera_code')->pluck('id');

            return CleaningTask::query()->with('verifier:id,name')->whereIn('id', $ids)->get()
                ->mapWithKeys(fn (CleaningTask $task) => [$task->camera_code => [
                    'id' => $task->id,
                    'status' => $task->status,
                    'triggered_at' => $task->triggered_at?->toIso8601String(),
                    'submitted_at' => $task->submitted_at?->toIso8601String(),
                    'verified_at' => $task->verified_at?->toIso8601String(),
                    'verified_by' => $task->verifier?->name,
                    'photo_url' => $task->photo_path ? '/storage/'.$task->photo_path : null,
                ]])->all();
        } catch (\Throwable $e) {
            report($e);

            return [];
        }
    }

    private static function normalSinceKey(string $code): string
    {
        return 'waste-load:normal-since:'.strtoupper($code);
    }

    private static function clampInt(mixed $value, int $min, int $max, int $fallback): int
    {
        if (! is_numeric($value)) {
            return $fallback;
        }

        return max($min, min($max, (int) $value));
    }
}
