<?php

namespace App\Support;

use App\Mail\CollectedReportMail;
use App\Models\CleaningTask;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;

/**
 * E-mails the BSI / Admin as soon as an implementor sends a Collected report.
 * Runs in a background process, so "Send report" never waits on Gmail.
 */
class ReportEmail
{
    /** @return list<string> */
    public static function recipients(): array
    {
        $list = preg_split('/[\s,;]+/', (string) config('services.alert_mail.report_recipients', '')) ?: [];

        return array_values(array_unique(array_filter($list, fn ($m) => filter_var($m, FILTER_VALIDATE_EMAIL))));
    }

    public static function spawn(CleaningTask $task): void
    {
        try {
            if (app()->runningUnitTests() || ! config('services.alert_mail.enabled', true) || self::recipients() === []) {
                return;
            }
            Background::artisan('cleaning:report-email', (string) (int) $task->id);
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** Send now (called by the background command). Returns a short result line. */
    public static function send(CleaningTask $task): string
    {
        $failed = 0;
        $to = self::recipients();
        foreach ($to as $address) {
            try {
                Mail::to($address)->send(new CollectedReportMail($task));
            } catch (\Throwable $e) {
                $failed++;
                Log::warning('Report e-mail failed: '.$e->getMessage(), ['task' => $task->id, 'to' => $address]);
            }
        }

        return 'sent to '.(count($to) - $failed).' of '.count($to).' address(es)';
    }
}
