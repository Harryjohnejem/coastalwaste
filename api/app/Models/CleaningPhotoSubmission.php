<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One "Report Collected" photo (kept after a return, so it cannot be sent again). */
class CleaningPhotoSubmission extends Model
{
    protected $fillable = [
        'cleaning_task_id',
        'user_id',
        'photo_path',
        'photo_hash',
        'photo_sha256',
        'taken_at',
        'taken_source',
    ];

    protected function casts(): array
    {
        return ['taken_at' => 'datetime'];
    }

    public function task(): BelongsTo
    {
        return $this->belongsTo(CleaningTask::class, 'cleaning_task_id');
    }
}
