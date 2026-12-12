<?php

namespace App\Support;

use App\Models\CleaningPhotoSubmission;

/**
 * Finds a "Report Collected" photo that was already sent.
 * The fingerprint is a 256-bit difference hash made in the browser
 * (web/src/lib/photoCheck.js). The same photo, even resized or re-saved,
 * differs in only a few bits; another shot of the same area differs in many.
 */
final class PhotoFingerprint
{
    /** Bits (of 256) that may differ and still count as the same photo. */
    public const SAME_PHOTO_MAX_BITS = 12;

    private const POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

    public static function distance(string $a, string $b): int
    {
        if (strlen($a) !== strlen($b)) {
            return PHP_INT_MAX;
        }
        $bits = 0;
        for ($i = 0, $n = strlen($a); $i < $n; $i++) {
            $bits += self::POPCOUNT[hexdec($a[$i]) ^ hexdec($b[$i])];
        }

        return $bits;
    }

    /** The earlier submission with the same photo, or null. */
    public static function findSame(?string $hash, string $sha256): ?CleaningPhotoSubmission
    {
        $exact = CleaningPhotoSubmission::query()->where('photo_sha256', $sha256)->oldest('id')->first();
        if ($exact) {
            return $exact;
        }
        if (! $hash) {
            return null;
        }
        foreach (CleaningPhotoSubmission::query()->whereNotNull('photo_hash')->orderBy('id')->cursor() as $row) {
            if (self::distance($hash, $row->photo_hash) <= self::SAME_PHOTO_MAX_BITS) {
                return $row;
            }
        }

        return null;
    }
}
