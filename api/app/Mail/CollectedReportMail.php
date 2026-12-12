<?php

namespace App\Mail;

use App\Models\CleaningTask;
use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Attachment;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Storage;

/** Tells the BSI / Admin that an implementor pressed "Send report" (Collected). */
class CollectedReportMail extends Mailable
{
    use Queueable, SerializesModels;

    public function __construct(public CleaningTask $task) {}

    private function who(): string
    {
        return $this->task->submitter?->name ?: 'The implementor';
    }

    public function envelope(): Envelope
    {
        $t = $this->task;

        return new Envelope(subject: "Collected, please verify: task #{$t->id} · {$t->camera_code} · ".($t->location ?: 'Paco Beach'));
    }

    public function content(): Content
    {
        $t = $this->task;
        $time = fn ($at) => $at ? $at->copy()->timezone(config('app.timezone'))->format('M j, Y g:i A') : 'Not recorded';
        $who = e($this->who());
        $where = e($t->location ?: 'Paco Beach');
        $rows = [
            ['Cleaning task', '#'.$t->id],
            ['Reported by', $who],
            ['Report sent', $time($t->submitted_at)],
            ['Location', $where],
            ['Camera', e($t->camera_code.($t->camera_name ? ' · '.$t->camera_name : ''))],
            ['Alert time', $time($t->triggered_at)],
            ['Waste at the alert', $t->waste_count.' items (limit '.$t->cleanup_limit.')'],
            ['Photo taken', $time($t->photo_taken_at)],
            ['Remarks', $t->resident_note ? nl2br(e($t->resident_note)) : 'None'],
        ];
        if ($t->return_count) {
            $rows[] = ['Returned before', (int) $t->return_count.' time(s)'];
        }
        $table = '';
        foreach ($rows as [$k, $v]) {
            $table .= '<tr><td style="padding:6px 12px 6px 0;color:#555;white-space:nowrap;vertical-align:top">'.$k.'</td><td style="padding:6px 0"><b>'.$v.'</b></td></tr>';
        }
        $photo = $this->hasPhoto() ? '<p style="margin:14px 0 0;color:#555">The photo after collection is attached.</p>' : '';

        $html = <<<HTML
<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:620px">
  <div style="border-left:5px solid #00796b;padding:10px 14px;background:#fafafa">
    <div style="font-size:18px;font-weight:bold;color:#00796b">Collected · awaiting BSI check</div>
    <p style="margin:8px 0 0">{$who} reported the waste at {$where} as collected.</p>
  </div>
  <table style="margin:14px 0;border-collapse:collapse;font-size:14px">{$table}</table>
  <p style="margin:0 0 6px">BSI: check the live camera feed, then choose <b>Verify cleaning</b> or <b>Return for re-cleaning</b> on the Main Dashboard.</p>
  {$photo}
  <p style="margin:18px 0 0;font-size:12px;color:#777">Sent automatically by the Coastal Waste Monitoring and Reporting System, Paco Beach, Barangay Gracia. Do not reply to this e-mail.</p>
</div>
HTML;

        return new Content(htmlString: $html);
    }

    private function hasPhoto(): bool
    {
        return $this->task->photo_path && Storage::disk('public')->exists($this->task->photo_path);
    }

    /** @return array<int, Attachment> */
    public function attachments(): array
    {
        if (! $this->hasPhoto()) {
            return [];
        }
        $path = $this->task->photo_path;

        return [
            Attachment::fromStorageDisk('public', $path)
                ->as('after-task-'.$this->task->id.'.'.pathinfo($path, PATHINFO_EXTENSION)),
        ];
    }
}
