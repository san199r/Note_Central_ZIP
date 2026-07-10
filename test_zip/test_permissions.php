<?php
header("Content-Type: application/json");
$results = [];

$files = ['users_db.php', 'negotiations_db.php', 'notes_db.php'];

foreach ($files as $file) {
    $path = __DIR__ . '/' . $file;
    $results[$file] = [
        'exists' => file_exists($path),
        'readable' => is_readable($path),
        'writable' => is_writable($path),
        'owner' => function_exists('posix_getpwuid') ? posix_getpwuid(fileowner($path))['name'] : fileowner($path),
        'permissions' => substr(sprintf('%o', fileperms($path)), -4)
    ];
}

// Test writing to a temp file
$temp_file = __DIR__ . '/test_write_permission.txt';
$write_test = @file_put_contents($temp_file, 'test');
if ($write_test !== false) {
    $results['directory_writable'] = true;
    @unlink($temp_file);
} else {
    $results['directory_writable'] = false;
    $results['directory_error'] = error_get_last();
}

$results['php_user'] = function_exists('get_current_user') ? get_current_user() : 'unknown';
if (function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
    $results['php_effective_user'] = posix_getpwuid(posix_geteuid())['name'];
}

echo json_encode($results, JSON_PRETTY_PRINT);
