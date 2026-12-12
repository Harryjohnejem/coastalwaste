<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Cleaning tasks for Resident users.
 *
 * One row is made by the existing cleanup-threshold alert (WasteLoad) each
 * time a camera reaches the cleanup limit. The resident cleans the area,
 * uploads a photo (Submitted), and the BSI checks it and marks it Verified.
 * Acknowledgements remember which resident already closed the warning modal.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('cleaning_tasks')) {
            Schema::create('cleaning_tasks', function (Blueprint $table) {
                $table->id();
                $table->foreignId('camera_id')->nullable()->constrained('cameras')->nullOnDelete();
                $table->string('camera_code', 32);
                $table->string('camera_name', 120)->nullable();
                $table->string('location', 120)->nullable();
                $table->unsignedInteger('waste_count')->default(0);
                $table->unsignedInteger('cleanup_limit')->default(0);
                $table->string('status', 20)->default('Open');
                $table->dateTime('triggered_at');
                $table->foreignId('submitted_by')->nullable()->constrained('users')->nullOnDelete();
                $table->dateTime('submitted_at')->nullable();
                $table->string('photo_path', 255)->nullable();
                $table->text('resident_note')->nullable();
                $table->foreignId('verified_by')->nullable()->constrained('users')->nullOnDelete();
                $table->dateTime('verified_at')->nullable();
                $table->timestamps();

                $table->index('status');
                $table->index('triggered_at');
            });
        }

        if (! Schema::hasTable('cleaning_task_acknowledgements')) {
            Schema::create('cleaning_task_acknowledgements', function (Blueprint $table) {
                $table->id();
                $table->foreignId('cleaning_task_id')->constrained('cleaning_tasks')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->dateTime('acknowledged_at');
                $table->timestamps();

                $table->unique(['cleaning_task_id', 'user_id']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('cleaning_task_acknowledgements');
        Schema::dropIfExists('cleaning_tasks');
    }
};
