<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Panel change: the implementor (waste collector, barangay personnel or
 * resident representative) reports the waste as Collected, and the BSI
 * checks the live camera feed and sets Cleaning Verified, or returns the
 * task for re-cleaning. Status flow: Open -> Collected -> Cleaning Verified
 * (Collected -> Open when returned). Tasks already Cleaning Verified stay so.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (! Schema::hasColumn('cleaning_tasks', 'verify_note')) {
                $table->text('verify_note')->nullable()->after('verified_at');
                $table->unsignedInteger('live_count_at_verify')->nullable()->after('verify_note');
                $table->foreignId('returned_by')->nullable()->after('live_count_at_verify')->constrained('users')->nullOnDelete();
                $table->dateTime('returned_at')->nullable()->after('returned_by');
                $table->text('return_note')->nullable()->after('returned_at');
                $table->unsignedInteger('return_count')->default(0)->after('return_note');
            }
        });
    }

    public function down(): void
    {
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (Schema::hasColumn('cleaning_tasks', 'returned_by')) {
                $table->dropConstrainedForeignId('returned_by');
                $table->dropColumn(['verify_note', 'live_count_at_verify', 'returned_at', 'return_note', 'return_count']);
            }
        });
    }
};
