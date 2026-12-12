<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Attachment;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

/**
 * E-mail copy of a waste accumulation alert (the same alert shown on the BSI,
 * Live Monitoring and Implementor dashboards). Sent from the configured Gmail.
 */
class WasteAlertMail extends Mailable
{
    use Queueable, SerializesModels;

    /**
     * @param  array{kind:string,code:string,name:?string,location:?string,count:int,limit:int,percent:int,at:string,task_id:?int,realert:bool}  $alert
     */
    public function __construct(
        public array $alert,
        public ?string $beforeJpeg = null,
    ) {}

    public function envelope(): Envelope
    {
        $a = $this->alert;
        $where = $a['location'] ?: 'Paco Beach';
        $subject = $a['kind'] === 'full'
            ? "Cleanup needed: {$a['code']} · {$where} ({$a['count']} waste items, limit {$a['limit']})"
            : "Waste building up: {$a['code']} · {$where} ({$a['percent']}% of the limit)";

        return new Envelope(subject: $subject);
    }

    public function content(): Content
    {
        $a = $this->alert;
        $full = $a['kind'] === 'full';
        $color = $full ? '#c62828' : '#b26a00';
        $camera = e($a['name'] ?: $a['code']);
        $where = e($a['location'] ?: 'Paco Beach');
        $title = $full ? 'Cleanup needed' : 'Waste building up';
        $lead = $full
            ? "{$camera} ({$a['code']}) at {$where} has reached the cleanup limit: <b>{$a['count']} waste items</b> are on the beach (limit {$a['limit']})."
            : "{$camera} ({$a['code']}) at {$where} is at <b>{$a['percent']}%</b> of the cleanup limit ({$a['count']} of {$a['limit']} items).";
        if ($full && $a['realert']) {
            $lead .= ' The earlier cleaning task is still not collected.';
        }
        $action = $full
            ? 'Implementor: collect the waste, then send the After photo with <b>Report collected</b> on the Implementor Dashboard. BSI: verify the cleaning on the live camera feed.'
            : 'Plan a cleanup soon. A cleaning task opens by itself when the limit is reached.';

        $rows = [
            ['Camera', e($a['code']).' · '.$camera],
            ['Location', $where],
            ['Waste on camera', $a['count'].' of '.$a['limit'].' (limit)'],
            ['Alert time', e($a['at'])],
        ];
        if ($a['task_id']) {
            $rows[] = ['Cleaning task', '#'.(int) $a['task_id']];
        }
        $table = '';
        foreach ($rows as [$k, $v]) {
            $table .= '<tr><td style="padding:6px 12px 6px 0;color:#555;white-space:nowrap">'.$k.'</td><td style="padding:6px 0"><b>'.$v.'</b></td></tr>';
        }
        $photo = $this->beforeJpeg
            ? '<p style="margin:14px 0 0;color:#555">The camera frame at the alert is attached.</p>'
            : '';

        $html = <<<HTML
<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:620px">
  <div style="border-left:5px solid {$color};padding:10px 14px;background:#fafafa">
    <div style="font-size:18px;font-weight:bold;color:{$color}">{$title} · {$a['code']}</div>
    <p style="margin:8px 0 0">{$lead}</p>
  </div>
  <table style="margin:14px 0;border-collapse:collapse;font-size:14px">{$table}</table>
  <p style="margin:0 0 6px">{$action}</p>
  {$photo}
  <p style="margin:18px 0 0;font-size:12px;color:#777">Sent automatically by the Coastal Waste Monitoring and Reporting System, Paco Beach, Barangay Gracia. Do not reply to this e-mail.</p>
</div>
HTML;

        return new Content(htmlString: $html);
    }

    /**
     * @return array<int, Attachment>
     */
    public function attachments(): array
    {
        if (! $this->beforeJpeg) {
            return [];
        }

        return [
            Attachment::fromData(fn () => $this->beforeJpeg, 'alert-'.$this->alert['code'].'.jpg')
                ->withMime('image/jpeg'),
        ];
    }
}
