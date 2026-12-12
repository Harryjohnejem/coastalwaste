<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Repair: live presence updates used to set "Present" on records that a
 * resident's photo had already made "Cleaning Verified" (the camera still saw
 * the object). Those rows still carry their cleaning task and verifier, so the
 * verified status is put back. Nothing is deleted.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('detections')
            ->whereNotNull('cleaning_task_id')
            ->whereNotNull('cleaning_verified_at')
            ->whereIn('status', ['Detected', 'Present', 'No Longer Visible'])
            ->update([
                'status' => 'Cleaning Verified',
                'removed_at' => DB::raw('COALESCE(removed_at, cleaning_verified_at)'),
                'removal_reason' => null,
            ]);
    }

    public function down(): void
    {
        // Data repair only.
    }
};
