<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Cleaning is now verified by the resident's photo submission:
 *  - detections.cleaning_task_id links each "Cleaning Verified" record to the
 *    cleaning task (incident) and its photo, so Waste Detection can show it;
 *  - the old "Submitted" step is gone: tasks are Open -> Cleaning Verified.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('detections', 'cleaning_task_id')) {
            Schema::table('detections', function (Blueprint $table) {
                $table->foreignId('cleaning_task_id')->nullable()->after('cleaning_verified_at')
                    ->constrained('cleaning_tasks')->nullOnDelete();
            });
        }

        // Earlier photo submissions already carry the evidence: count them as verified.
        DB::table('cleaning_tasks')->where('status', 'Submitted')->update([
            'status' => 'Cleaning Verified',
            'verified_by' => DB::raw('submitted_by'),
            'verified_at' => DB::raw('submitted_at'),
        ]);
        DB::table('cleaning_tasks')->where('status', 'Verified')->update(['status' => 'Cleaning Verified']);
    }

    public function down(): void
    {
        DB::table('cleaning_tasks')->where('status', 'Cleaning Verified')->update(['status' => 'Verified']);
        if (Schema::hasColumn('detections', 'cleaning_task_id')) {
            Schema::table('detections', function (Blueprint $table) {
                $table->dropConstrainedForeignId('cleaning_task_id');
            });
        }
    }
};
