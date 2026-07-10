<?php
// Restricted CORS origins validation
$allowed_origins = [
    "https://www.ipro-global.com",
    "https://ipro-global.com",
    "http://localhost",
    "http://127.0.0.1"
];
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array(rtrim($origin, '/'), $allowed_origins)) {
    header("Access-Control-Allow-Origin: " . $origin);
} else {
    if (strpos($origin, 'localhost') !== false || strpos($origin, '127.0.0.1') !== false) {
        header("Access-Control-Allow-Origin: " . $origin);
    } else {
        header("Access-Control-Allow-Origin: https://www.ipro-global.com");
    }
}
header("Access-Control-Allow-Headers: Content-Type");
header("Access-Control-Allow-Methods: POST, OPTIONS");
header("Content-Type: application/json");

// Handle preflight CORS request
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit(0);
}

// Only allow POST requests
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(["success" => false, "message" => "Method not allowed"]);
    exit;
}

function get_db_data($filename) {
    $file = __DIR__ . '/' . $filename;
    if (!file_exists($file)) {
        return [];
    }
    $content = file_get_contents($file);
    preg_match('/\/\*\s*(.*?)\s*\*\//s', $content, $matches);
    if (!isset($matches[1])) {
        return [];
    }
    $data = json_decode($matches[1], true);
    return is_array($data) ? $data : [];
}

function save_db_data($filename, $data, $title) {
    $file = __DIR__ . '/' . $filename;
    $json = json_encode($data, JSON_PRETTY_PRINT);
    $content = "<?php\n" .
               "// NoteCentral Secure $title Database\n" .
               "// This file is protected from direct browser access.\n" .
               "if (basename(\$_SERVER['PHP_SELF']) === '$filename') {\n" .
               "    http_response_code(403);\n" .
               "    exit(\"Forbidden\");\n" .
               "}\n" .
               "/*\n" .
               $json .
               "\n*/\n";
    $result = file_put_contents($file, $content);
    if ($result === false) {
        throw new Exception("Failed to write data to $filename. Please check directory permissions.");
    }
}

// Route request
$input = file_get_contents('php://input');
$data = json_decode($input, true);
$action = $data['action'] ?? '';

try {
    if ($action === 'get_notes') {
        echo json_encode(["success" => true, "notes" => get_db_data('notes_db.php')]);
        exit;
    } elseif ($action === 'save_notes') {
        $notes = $data['notes'] ?? [];
        save_db_data('notes_db.php', $notes, 'Notes');
        echo json_encode(["success" => true]);
        exit;
    } elseif ($action === 'get_negotiations') {
        echo json_encode(["success" => true, "negotiations" => get_db_data('negotiations_db.php')]);
        exit;
    } elseif ($action === 'save_negotiations') {
        $negotiations = $data['negotiations'] ?? [];
        save_db_data('negotiations_db.php', $negotiations, 'Negotiations');
        echo json_encode(["success" => true]);
        exit;
    } else {
        http_response_code(400);
        echo json_encode(["success" => false, "message" => "Invalid action"]);
        exit;
    }
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(["success" => false, "message" => $e->getMessage()]);
    exit;
}
