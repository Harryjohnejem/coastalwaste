<?php

namespace App\Support;

use App\Models\Camera;
use App\Models\CleaningTask;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

/**
 * Clear "Before" photo for a cleaning task.
 *
 * When the camera reaches the cleanup limit, WasteLoad saves the detector's
 * frame at once (so a Before photo always exists). Then this runs in the
 * background: it takes several full-resolution frames from the same camera's
 * live feed (go2rtc), keeps the clearest one and puts it in Before.
 *
 * "Clearest" = the largest JPEG: at the same camera and quality, a sharp frame
 * keeps more detail and compresses less than one smeared by motion blur or
 * video-decoding artefacts.
 */
class BeforeFrame
{
    public const FRAMES = 10;

    /** Start the background capture for this task; returns at once. */
    public static function spawn(CleaningTask $task): void
    {
        Background::artisan('cleaning:capture-before', (string) (int) $task->id);
    }

    /**
     * Take $frames frames from the task camera's live feed and save the
     * clearest as the task's Before photo. Returns a short result line.
     */
    public static function captureBest(CleaningTask $task, int $frames = self::FRAMES): string
    {
        $src = Camera::query()->where('camera_code', $task->camera_code)->value('go2rtc_src');
        if (! $src) {
            return "no go2rtc stream for {$task->camera_code}";
        }
        $base = rtrim((string) config('services.go2rtc.base', 'http://127.0.0.1:1990'), '/');

        $best = null;
        $taken = 0;
        $tries = 0;
        while ($taken < $frames && $tries < $frames * 2) {
            $tries++;
            try {
                $response = Http::timeout(4)->connectTimeout(1)
                    ->get($base.'/api/frame.jpeg', ['src' => $src]);
            } catch (\Throwable) {
                usleep(300_000);

                continue;
            }
            $jpeg = $response->successful() ? $response->body() : '';
            if (strlen($jpeg) < 5000 || ! str_starts_with($jpeg, "\xFF\xD8")) {
                usleep(300_000);

                continue;
            }
            $taken++;
            if ($best === null || strlen($jpeg) > strlen($best['jpeg'])) {
                $best = ['jpeg' => $jpeg, 'at' => Carbon::now()];
            }
            usleep(250_000);
        }
        if ($best === null) {
            return "no frame from {$src}; kept the detector frame";
        }

        $old = $task->before_photo_path;
        $path = 'cleaning-before/task-'.$task->id.'-'.$task->camera_code.'-'.$best['at']->format('Ymd-His').'-best.jpg';
        Storage::disk('public')->put($path, $best['jpeg']);
        $task->forceFill([
            'before_photo_path' => $path,
            'before_captured_at' => $best['at'],
        ])->save();
        if ($old && $old !== $path) {
            Storage::disk('public')->delete($old);
        }

        return "kept the clearest of {$taken} frames from {$src} (".round(strlen($best['jpeg']) / 1024).' KB, '.$best['at']->format('H:i:s').')';
    }
}
