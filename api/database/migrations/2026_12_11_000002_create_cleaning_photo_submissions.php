<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;

/**
 * Every "Report Collected" photo, kept even after the BSI returns a task, so
 * the same photo cannot be sent again for any task.
 *  - photo_hash: 256-bit difference hash of the picture (finds the same photo
 *    even after resizing / re-saving); filled by the browser from the pixels.
 *  - photo_sha256: exact copy of the saved file.
 * cleaning_tasks also gets the time the current photo was taken (EXIF), so
 * the BSI sees a warning when it was taken before the alert.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('cleaning_photo_submissions')) {
            Schema::create('cleaning_photo_submissions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('cleaning_task_id')->constrained('cleaning_tasks')->cascadeOnDelete();
                $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('photo_path', 255);
                $table->char('photo_hash', 64)->nullable();
                $table->char('photo_sha256', 64)->nullable();
                $table->dateTime('taken_at')->nullable();
                $table->string('taken_source', 8)->nullable();
                $table->timestamps();

                $table->index('photo_sha256');
            });
        }

        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (! Schema::hasColumn('cleaning_tasks', 'photo_taken_at')) {
                $table->dateTime('photo_taken_at')->nullable()->after('photo_path');
                $table->string('photo_time_source', 8)->nullable()->after('photo_taken_at');
            }
        });

        // Photos already sent before this change.
        $disk = Storage::disk('public');
        foreach (DB::table('cleaning_tasks')->whereNotNull('photo_path')->get() as $task) {
            if (DB::table('cleaning_photo_submissions')->where('cleaning_task_id', $task->id)->where('photo_path', $task->photo_path)->exists()) {
                continue;
            }
            DB::table('cleaning_photo_submissions')->insert([
                'cleaning_task_id' => $task->id,
                'user_id' => $task->submitted_by,
                'photo_path' => $task->photo_path,
                'photo_sha256' => $disk->exists($task->photo_path) ? hash('sha256', $disk->get($task->photo_path)) : null,
                'created_at' => $task->submitted_at ?? now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('cleaning_photo_submissions');
        Schema::table('cleaning_tasks', function (Blueprint $table) {
            if (Schema::hasColumn('cleaning_tasks', 'photo_taken_at')) {
                $table->dropColumn(['photo_taken_at', 'photo_time_source']);
            }
        });
    }
};
