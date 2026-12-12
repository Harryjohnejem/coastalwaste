<?php

namespace App\Support;

use App\Models\MissedDetectionReport;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;

/**
 * Model metrics for Detection Reviews (Approved by class):
 *
 * - current(): mAP@50, precision and recall of the latest trained Roboflow
 *   version (Roboflow's own validation split), F1 worked out from them.
 * - baseline(): the running model measured on the BSI-approved review samples,
 *   before training (detector/eval_approved.py, started by evaluate()).
 *
 * Nothing here is a forecast: both are measured numbers.
 */
class ModelMetrics
{
    private static function dir(): string
    {
        return storage_path('app/model-eval');
    }

    private static function resultPath(): string
    {
        return self::dir().DIRECTORY_SEPARATOR.'approved-baseline.json';
    }

    private static function markerPath(): string
    {
        return self::dir().DIRECTORY_SEPARATOR.'running.json';
    }

    /** @return array<string, mixed>|null */
    public static function current(bool $refresh = false): ?array
    {
        if ($refresh) {
            Cache::forget('model-metrics:roboflow');
        }

        return Cache::remember('model-metrics:roboflow', now()->addMinutes(10), function () {
            $c = config('services.roboflow');
            if (empty($c['key']) || empty($c['workspace']) || empty($c['project'])) {
                return null;
            }
            $base = rtrim((string) $c['base_url'], '/').'/'.$c['workspace'].'/'.$c['project'];
            $http = fn () => Http::withOptions(['verify' => (bool) $c['verify_ssl']])->timeout(15)->connectTimeout(5);
            try {
                $project = $http()->get($base, ['api_key' => $c['key']]);
                if (! $project->successful()) {
                    return null;
                }
                $numbers = collect((array) $project->json('versions'))
                    ->map(fn ($v) => (int) last(explode('/', (string) ($v['id'] ?? ''))))
                    ->filter()
                    ->sortDesc()
                    ->values();
                foreach ($numbers as $n) {
                    $version = $http()->get($base.'/'.$n, ['api_key' => $c['key']])->json('version') ?? [];
                    $model = is_array($version['model'] ?? null) ? $version['model'] : null;
                    if (! $model || ! is_numeric($model['map'] ?? null)) {
                        continue;
                    }
                    $p = is_numeric($model['precision'] ?? null) ? (float) $model['precision'] / 100 : null;
                    $r = is_numeric($model['recall'] ?? null) ? (float) $model['recall'] / 100 : null;

                    return [
                        'version' => $n,
                        'map50' => round((float) $model['map'] / 100, 3),
                        'precision' => $p === null ? null : round($p, 3),
                        'recall' => $r === null ? null : round($r, 3),
                        'f1' => ($p !== null && $r !== null && $p + $r > 0) ? round(2 * $p * $r / ($p + $r), 3) : null,
                        'images' => (int) ($version['images'] ?? 0),
                        'splits' => is_array($version['splits'] ?? null) ? $version['splits'] : null,
                        'trained_at' => is_numeric($model['end'] ?? null)
                            ? \Illuminate\Support\Carbon::createFromTimestamp((float) $model['end'])->setTimezone(config('app.timezone'))->toIso8601String()
                            : null,
                    ];
                }
            } catch (\Throwable $e) {
                report($e);
            }

            return null;
        });
    }

    /** @return array<string, mixed>|null */
    public static function baseline(): ?array
    {
        $path = self::resultPath();
        if (! is_file($path)) {
            return null;
        }
        $data = json_decode((string) file_get_contents($path), true);

        return is_array($data) ? $data : null;
    }

    public static function running(): bool
    {
        $marker = self::markerPath();
        if (! is_file($marker)) {
            return false;
        }
        // A run that died leaves its marker; give up on it after 20 minutes.
        if (time() - filemtime($marker) > 1200) {
            @unlink($marker);

            return false;
        }

        return true;
    }

    /**
     * Write the approved samples as a YOLO folder and start the evaluation in
     * the background. Returns null when started, or the reason it could not.
     */
    public static function evaluate(int $perClass = 0): ?string
    {
        if (self::running()) {
            return null;
        }
        $ids = MissedDetectionReport::query()
            ->whereIn('status', [MissedDetectionReport::APPROVED, MissedDetectionReport::EXPORTED])
            ->where('include_in_export', true)
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->all();
        $dataset = ReviewDataset::collectByIds($ids);
        if ($dataset['items'] === []) {
            return 'There are no approved samples with boxes to evaluate yet.';
        }
        $items = self::upToPerClass($dataset['items'], $perClass);

        $root = self::dir().DIRECTORY_SEPARATOR.'approved-dataset';
        File::deleteDirectory($root);
        File::ensureDirectoryExists($root.'/valid/images');
        File::ensureDirectoryExists($root.'/valid/labels');
        foreach ($items as $item) {
            $base = 'review-'.$item['report_id'];
            $ext = strtolower(pathinfo((string) $item['filename'], PATHINFO_EXTENSION) ?: 'jpg');
            $ext = $ext === 'jpeg' ? 'jpg' : $ext;
            file_put_contents("{$root}/valid/images/{$base}.{$ext}", $item['bytes']);
            file_put_contents("{$root}/valid/labels/{$base}.txt", $item['yolo']);
        }
        file_put_contents($root.'/data.yaml', WasteClassMap::yaml());
        file_put_contents(self::markerPath(), json_encode(['started_at' => now()->toIso8601String(), 'samples' => count($items), 'per_class' => $perClass ?: null]));

        $detector = realpath(base_path('../detector')) ?: base_path('../detector');
        $started = Background::run([
            (string) config('services.detector.python', 'python'),
            'eval_approved.py',
            '--dataset', $root,
            '--out', self::resultPath(),
            '--marker', self::markerPath(),
            '--per-class', (string) max(0, $perClass),
        ], $detector);
        if (! $started) {
            @unlink(self::markerPath());

            return 'Could not start the evaluation.';
        }

        return null;
    }

    /**
     * Keep images, oldest first, while some class in them still has fewer than
     * $perClass boxes, so the check follows the samples-per-class setting.
     * 0 keeps every image.
     *
     * @param  list<array<string, mixed>>  $items
     * @return list<array<string, mixed>>
     */
    private static function upToPerClass(array $items, int $perClass): array
    {
        if ($perClass <= 0) {
            return $items;
        }
        $counts = [];
        $kept = [];
        foreach ($items as $item) {
            $classes = [];
            foreach (preg_split('/\R/', trim((string) $item['yolo'])) ?: [] as $line) {
                $index = (int) strtok($line, ' ');
                $classes[$index] = ($classes[$index] ?? 0) + 1;
            }
            $needed = false;
            foreach ($classes as $index => $n) {
                if (($counts[$index] ?? 0) < $perClass) {
                    $needed = true;
                    break;
                }
            }
            if (! $needed) {
                continue;
            }
            foreach ($classes as $index => $n) {
                $counts[$index] = ($counts[$index] ?? 0) + $n;
            }
            $kept[] = $item;
        }

        return $kept;
    }

    /** @return array<string, mixed> */
    public static function payload(bool $refresh = false): array
    {
        $marker = self::markerPath();

        return [
            'current' => self::current($refresh),
            'baseline' => self::baseline(),
            'running' => self::running(),
            'running_since' => is_file($marker) ? (json_decode((string) file_get_contents($marker), true)['started_at'] ?? null) : null,
        ];
    }
}
