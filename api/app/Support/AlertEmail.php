<?php

namespace App\Support;

use App\Mail\WasteAlertMail;
use App\Models\CleaningTask;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;

/**
 * E-mails each waste accumulation alert ("Waste building up" and "Cleanup
 * needed") to the BSI and the resident addresses, at the same moment the alert
 * appears on the dashboards.
 *
 * Sending through Gmail takes a few seconds, so it runs in a separate
 * background process (like BeforeFrame): the detector ingest never waits on it.
 */
class AlertEmail
{
    public const KINDS = ['warning', 'full'];

    /** @return list<string> */
    public static function recipients(): array
    {
        $list = preg_split('/[\s,;]+/', (string) config('services.alert_mail.recipients', '')) ?: [];

        return array_values(array_unique(array_filter($list, fn ($m) => filter_var($m, FILTER_VALIDATE_EMAIL))));
    }

    /** Start sending the e-mail for this alert; returns at once. */
    public static function spawn(string $kind, array $row, array $status, ?CleaningTask $task = null): void
    {
        try {
            if (app()->runningUnitTests() || ! config('services.alert_mail.enabled', true) || ! in_array($kind, self::KINDS, true) || self::recipients() === []) {
                return;
            }
            // The same camera and level is e-mailed once a minute at most.
            if (! Cache::add('alert-email:'.$row['code'].':'.$kind, 1, 60)) {
                return;
            }
            $payload = [
                'kind' => $kind,
                'code' => (string) $row['code'],
                'name' => $row['name'] ?: null,
                'location' => $row['location'] ?: null,
                'count' => (int) $row['count'],
                'limit' => (int) $status['limit'],
                'percent' => (int) ($row['percent'] ?? 0),
                'at' => now()->format('M j, Y g:i:s A'),
                'task_id' => $task?->id,
                'realert' => $task !== null && ! $task->wasRecentlyCreated && $task->status === CleaningTask::OPEN,
            ];
            $arg = rtrim(strtr(base64_encode(json_encode($payload)), '+/', '-_'), '=');
            // One process per address, started together: the BSI and the
            // resident get it at the same time (no one waits for the other send).
            foreach (self::recipients() as $address) {
                Background::artisan('waste:alert-email', $arg, $address);
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** Decode the background command's argument. */
    public static function decode(string $arg): ?array
    {
        $json = base64_decode(strtr($arg, '-_', '+/'), true);
        $data = $json === false ? null : json_decode($json, true);

        return is_array($data) && isset($data['kind'], $data['code']) ? $data : null;
    }

    /** Send now (called by the background command). Returns a short result line. */
    public static function send(array $alert, ?string $only = null): string
    {
        $to = self::recipients();
        if ($only !== null) {
            // Only an address that is on the list (the argument is never trusted blindly).
            $to = in_array($only, $to, true) ? [$only] : [];
        }
        if ($to === []) {
            return 'no recipients';
        }
        $jpeg = null;
        if (! empty($alert['task_id'])) {
            $path = CleaningTask::query()->whereKey($alert['task_id'])->value('before_photo_path');
            if ($path && Storage::disk('public')->exists($path)) {
                $jpeg = Storage::disk('public')->get($path);
            }
        }
        try {
            // One message per address, so no one sees the other address.
            foreach ($to as $address) {
                Mail::to($address)->send(new WasteAlertMail($alert, $jpeg));
            }
        } catch (\Throwable $e) {
            Log::warning('Alert e-mail failed: '.$e->getMessage(), ['camera' => $alert['code'], 'kind' => $alert['kind'], 'to' => $to]);

            return 'failed: '.$e->getMessage();
        }
        Log::info('Alert e-mail sent', ['camera' => $alert['code'], 'kind' => $alert['kind'], 'to' => $to, 'alert_at' => $alert['at'] ?? null]);

        return 'sent to '.count($to).' address(es)';
    }
}
