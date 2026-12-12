<?php

namespace App\Support;

/**
 * Start a command in the background and return at once.
 *
 * On Windows, popen('start /B ...') + pclose() waits until the child ends
 * (the child keeps the pipe open), which held up the caller for the whole run.
 * proc_open without a shell, with its own process group and no pipes, returns
 * immediately and the child keeps running after this request ends.
 */
final class Background
{
    /** @param  list<string>  $argv  program and arguments (no shell quoting needed) */
    public static function run(array $argv, ?string $cwd = null): bool
    {
        try {
            if (PHP_OS_FAMILY === 'Windows') {
                $process = proc_open(
                    $argv,
                    [0 => ['file', 'NUL', 'r'], 1 => ['file', 'NUL', 'w'], 2 => ['file', 'NUL', 'w']],
                    $pipes,
                    $cwd,
                    null,
                    ['bypass_shell' => true, 'create_process_group' => true],
                );

                return is_resource($process);
            }
            $command = implode(' ', array_map('escapeshellarg', $argv));
            if ($cwd !== null) {
                $command = 'cd '.escapeshellarg($cwd).' && '.$command;
            }
            exec($command.' > /dev/null 2>&1 &');

            return true;
        } catch (\Throwable $e) {
            report($e);

            return false;
        }
    }

    /** Run an artisan command in the background. */
    public static function artisan(string ...$args): bool
    {
        return self::run([PHP_BINARY, base_path('artisan'), ...$args], base_path());
    }
}
