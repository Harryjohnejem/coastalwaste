<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * "Before" evidence for a cleaning task: the whole camera frame at the moment
 * the camera reached the cleanup limit, with the waste boxes counted then.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (! Schema::hasColumn('cleaning_tasks', 'before_photo_path')) {
                $table->string('before_photo_path')->nullable()->after('triggered_at');
            }
            if (! Schema::hasColumn('cleaning_tasks', 'before_boxes')) {
                $table->json('before_boxes')->nullable()->after('before_photo_path');
            }
            if (! Schema::hasColumn('cleaning_tasks', 'before_captured_at')) {
                $table->timestamp('before_captured_at')->nullable()->after('before_boxes');
            }
        });
    }

    public function down(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            foreach (['before_captured_at', 'before_boxes', 'before_photo_path'] as $column) {
                if (Schema::hasColumn('cleaning_tasks', $column)) {
                    $table->dropColumn($column);
                }
            }
        });
    }
};
