<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * When an Open task's camera reaches the cleanup limit again (a repeat alert
 * merged into the same task), the implementor's alert pop-up shows again.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (! Schema::hasColumn('cleaning_tasks', 'realerted_at')) {
                $table->timestamp('realerted_at')->nullable()->after('triggered_at');
            }
        });
    }

    public function down(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (Schema::hasColumn('cleaning_tasks', 'realerted_at')) {
                $table->dropColumn('realerted_at');
            }
        });
    }
};
