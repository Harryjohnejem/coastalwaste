<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Build Detection Reviews table thumbnails for existing reviews (needs the PHP GD extension).
Artisan::command('reviews:thumbnails', function () {
    if (! \App\Support\ReviewThumbnail::available()) {
        $this->error('The PHP GD extension is off. Enable extension=gd in php.ini, then run this again.');

        return 1;
    }
    $made = 0;
    \App\Models\MissedDetectionReport::query()->select(['id', 'image_path'])->orderBy('id')
        ->chunk(200, function ($reports) use (&$made) {
            foreach ($reports as $report) {
                $thumb = \App\Support\ReviewThumbnail::pathFor((string) $report->image_path);
                if (! \Illuminate\Support\Facades\Storage::disk('public')->exists($thumb)
                    && \App\Support\ReviewThumbnail::make((string) $report->image_path)) {
                    $made++;
                }
            }
        });
    $this->info("Thumbnails created: {$made}");

    return 0;
})->purpose('Create small thumbnails for the Detection Reviews table');

// Backups (storage/app/backups). They run while "php artisan schedule:work" is running.
\Illuminate\Support\Facades\Schedule::command('system:backup')->dailyAt('02:00');
\Illuminate\Support\Facades\Schedule::command('system:backup --files')->weeklyOn(0, '02:30');

// Field accounts for the Implementor Dashboard (cleaning tasks). The password is asked, not typed on the command line.
// implementor:create is for waste collectors, barangay personnel or resident representatives.
$createFieldAccount = function (string $role) {
    return function (string $username, string $name) use ($role) {
        $username = trim($username);
        if (\App\Models\User::query()->whereRaw('LOWER(username) = ?', [mb_strtolower($username)])->exists()) {
            $this->error("The username {$username} is already used.");

            return 1;
        }
        $password = (string) $this->secret('Password (at least 8 characters)');
        if (mb_strlen($password) < 8 || $password !== (string) $this->secret('Type the password again')) {
            $this->error('The password is shorter than 8 characters or the two do not match.');

            return 1;
        }
        \App\Models\User::query()->create([
            'name' => $name,
            'username' => $username,
            'email' => $username.'@'.mb_strtolower($role).'.local',
            'password' => $password,
            'role' => $role,
        ]);
        $this->info("{$role} account {$username} created. Sign in on the same login page.");

        return 0;
    };
};
Artisan::command('implementor:create {username} {name}', $createFieldAccount('Implementor'))
    ->purpose('Create an Implementor account (waste collector, barangay personnel or resident representative)');
Artisan::command('resident:create {username} {name}', $createFieldAccount('Resident'))
    ->purpose('Create a Resident account (same dashboard as Implementor)');

// One active cleaning task per camera. Older doubles (opened while the same
// camera already had an Open/Collected task) become "Duplicate" and point to
// the first one. Nothing is deleted. Safe to run again.
Artisan::command('cleaning:mark-duplicates {--dry-run}', function () {
    $active = \App\Models\CleaningTask::query()
        ->whereIn('status', \App\Models\CleaningTask::ACTIVE)
        ->orderBy('triggered_at')->orderBy('id')
        ->get()
        ->groupBy('camera_code');
    $marked = 0;
    foreach ($active as $code => $tasks) {
        $original = $tasks->first();
        foreach ($tasks->slice(1) as $task) {
            // A Collected task has the implementor's report; keep it and do not hide it.
            if ($task->status !== \App\Models\CleaningTask::OPEN) {
                $this->warn("#{$task->id} ({$code}) is {$task->status}; left as it is.");

                continue;
            }
            $this->line("#{$task->id} ({$code}) -> Duplicate of #{$original->id}");
            if (! $this->option('dry-run')) {
                $task->forceFill(['status' => \App\Models\CleaningTask::DUPLICATE, 'duplicate_of' => $original->id])->save();
                if ((int) $task->waste_count > (int) $original->waste_count) {
                    $original->forceFill(['waste_count' => (int) $task->waste_count])->save();
                }
            }
            $marked++;
        }
    }
    if (! $this->option('dry-run')) {
        \App\Support\DashboardCache::flush();
        \Illuminate\Support\Facades\Cache::forget('report:today:v1');
        \Illuminate\Support\Facades\Cache::forget(\App\Support\WasteLoad::STATUS_KEY);
    }
    $this->info(($this->option('dry-run') ? 'Would mark ' : 'Marked ').$marked.' duplicate task(s).');

    return 0;
})->purpose('Mark doubled cleaning tasks of the same camera as Duplicate (kept, not deleted)');

/*
 * Before photo for cleaning tasks that opened before the alert frame was
 * saved: reuse the full camera frame the detector already stored (Detection
 * Reviews) from the SAME camera, closest to that task's own alert time. The
 * original review image is copied, never moved or changed. No frame within
 * the window = left empty (nothing is invented).
 */
Artisan::command('cleaning:backfill-before {--window=60 : Max seconds between the alert and the frame} {--dry-run}', function () {
    $window = max(1, (int) $this->option('window'));
    $tasks = \App\Models\CleaningTask::query()
        ->whereNull('before_photo_path')
        ->where('status', '!=', \App\Models\CleaningTask::DUPLICATE)
        ->orderBy('id')
        ->get();
    foreach ($tasks as $task) {
        $cameraId = $task->camera_id
            ?: \App\Models\Camera::query()->where('camera_code', $task->camera_code)->value('id');
        $at = $task->triggered_at;
        if (! $cameraId || ! $at) {
            $this->line("#{$task->id} {$task->camera_code}: no camera or alert time, skipped");

            continue;
        }
        $frame = \App\Models\MissedDetectionReport::query()
            ->where('camera_id', $cameraId)
            ->whereNotNull('image_path')
            ->whereBetween('created_at', [$at->copy()->subSeconds($window), $at->copy()->addSeconds($window)])
            ->get(['id', 'image_path', 'created_at'])
            ->filter(fn ($r) => \Illuminate\Support\Facades\Storage::disk('public')->exists($r->image_path))
            ->sortBy(fn ($r) => abs($r->created_at->diffInSeconds($at, false)))
            ->first();
        if (! $frame) {
            $this->line("#{$task->id} {$task->camera_code}: no saved frame within {$window}s of {$at}, left empty");

            continue;
        }
        $gap = (int) round($frame->created_at->diffInSeconds($at, false));
        $this->info("#{$task->id} {$task->camera_code}: alert {$at} -> frame {$frame->created_at} (review #{$frame->id}, ".abs($gap).'s '.($gap >= 0 ? 'before' : 'after').')');
        if ($this->option('dry-run')) {
            continue;
        }
        $path = 'cleaning-before/task-'.$task->id.'-'.$task->camera_code.'-'.$frame->created_at->format('Ymd-His').'.jpg';
        \Illuminate\Support\Facades\Storage::disk('public')->copy($frame->image_path, $path);
        $task->forceFill([
            'before_photo_path' => $path,
            'before_boxes' => null, // boxes were not recorded with this frame
            'before_captured_at' => $frame->created_at,
        ])->save();
    }
})->purpose('Attach the saved full camera frame nearest each older task\'s own alert time as its Before photo');

Artisan::command('cleaning:capture-before {task} {--frames=10}', function () {
    $task = \App\Models\CleaningTask::query()->find((int) $this->argument('task'));
    if (! $task) {
        $this->error('No such cleaning task.');

        return 1;
    }
    $this->info('#'.$task->id.' '.$task->camera_code.': '.\App\Support\BeforeFrame::captureBest($task, max(1, (int) $this->option('frames'))));

    return 0;
})->purpose('Save the clearest of several live-feed frames as a cleaning task\'s Before photo (runs by itself when a task opens)');

Artisan::command('waste:alert-email {payload} {to?}', function () {
    $alert = \App\Support\AlertEmail::decode((string) $this->argument('payload'));
    if (! $alert) {
        $this->error('Bad alert payload.');

        return 1;
    }
    $this->info(\App\Support\AlertEmail::send($alert, $this->argument('to') ?: null));

    return 0;
})->purpose('E-mail one waste accumulation alert to the BSI and resident addresses (runs by itself when an alert fires)');

Artisan::command('cleaning:report-email {task}', function () {
    $task = \App\Models\CleaningTask::query()->with('submitter')->find((int) $this->argument('task'));
    if (! $task || ! $task->submitted_at) {
        $this->error('No Collected report for this task.');

        return 1;
    }
    $this->info(\App\Support\ReportEmail::send($task));

    return 0;
})->purpose('E-mail a Collected report to the BSI / Admin (runs by itself when an implementor sends a report)');
