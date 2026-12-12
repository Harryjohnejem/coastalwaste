<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One active cleaning task per camera. A task opened while the same camera
 * already had an Open/Collected task is marked "Duplicate" and points to the
 * original (kept for the audit trail, never deleted).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (! Schema::hasColumn('cleaning_tasks', 'duplicate_of')) {
                $table->foreignId('duplicate_of')->nullable()->after('status')->constrained('cleaning_tasks')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (Schema::hasColumn('cleaning_tasks', 'duplicate_of')) {
                $table->dropConstrainedForeignId('duplicate_of');
            }
        });
    }
};
