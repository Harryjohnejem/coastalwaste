<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

/**
 * A cleanup job (waste accumulation incident), made by the cleanup-threshold
 * alert when a camera reaches the cleanup limit.
 *   Open       -> the implementor still has to collect the waste
 *   Collected  -> the implementor reported it collected (photo); waiting for the BSI
 *   Cleaning Verified -> the BSI checked the live camera feed and confirmed it
 * The BSI can also return a Collected task to Open for re-cleaning.
 * Only one Open/Collected task per camera: a second alert for the same camera
 * updates that task. Older doubles are "Duplicate" (kept, linked by duplicate_of).
 */
class CleaningTask extends Model
{
    public const OPEN = 'Open';

    public const COLLECTED = 'Collected';

    public const VERIFIED = 'Cleaning Verified';

    public const DUPLICATE = 'Duplicate';

    /** Still waiting for collection or for the BSI check. */
    public const ACTIVE = [self::OPEN, self::COLLECTED];

    public const STATUSES = [self::OPEN, self::COLLECTED, self::VERIFIED, self::DUPLICATE];

    protected $fillable = [
        'camera_id',
        'camera_code',
        'camera_name',
        'location',
        'waste_count',
        'cleanup_limit',
        'status',
        'duplicate_of',
        'triggered_at',
        'realerted_at',
        'before_photo_path',
        'before_boxes',
        'before_captured_at',
        'submitted_by',
        'submitted_at',
        'photo_path',
        'photo_taken_at',
        'photo_time_source',
        'resident_note',
        'verified_by',
        'verified_at',
        'verify_note',
        'live_count_at_verify',
        'returned_by',
        'returned_at',
        'return_note',
        'return_count',
    ];

    protected function casts(): array
    {
        return [
            'triggered_at' => 'datetime',
            'realerted_at' => 'datetime',
            'before_boxes' => 'array',
            'before_captured_at' => 'datetime',
            'submitted_at' => 'datetime',
            'verified_at' => 'datetime',
            'returned_at' => 'datetime',
            'photo_taken_at' => 'datetime',
            'live_count_at_verify' => 'integer',
            'return_count' => 'integer',
            'waste_count' => 'integer',
            'cleanup_limit' => 'integer',
        ];
    }

    public function camera(): BelongsTo
    {
        return $this->belongsTo(Camera::class);
    }

    public function submitter(): BelongsTo
    {
        return $this->belongsTo(User::class, 'submitted_by');
    }

    public function verifier(): BelongsTo
    {
        return $this->belongsTo(User::class, 'verified_by');
    }

    public function original(): BelongsTo
    {
        return $this->belongsTo(self::class, 'duplicate_of');
    }

    public function returner(): BelongsTo
    {
        return $this->belongsTo(User::class, 'returned_by');
    }

    /** Waste records closed by this cleaning (kept, only their status changes). */
    public function detections(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(Detection::class);
    }

    /** Residents who already closed the warning modal for this task. */
    public function acknowledgedBy(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'cleaning_task_acknowledgements')
            ->withPivot('acknowledged_at')
            ->withTimestamps();
    }
}
