<?php
ini_set('display_errors', 0);
error_reporting(0);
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

function get_db_data_locked($filename) {
    $file = __DIR__ . '/' . $filename;
    if (!file_exists($file)) {
        return [];
    }
    $fp = fopen($file, 'r');
    if (!$fp) return [];
    
    // Shared lock for reading
    flock($fp, LOCK_SH);
    $content = '';
    while (!feof($fp)) {
        $content .= fread($fp, 8192);
    }
    flock($fp, LOCK_UN);
    fclose($fp);

    preg_match('/\/\*\s*(.*?)\s*\*\//s', $content, $matches);
    if (!isset($matches[1])) {
        return [];
    }
    $data = json_decode($matches[1], true);
    return is_array($data) ? $data : [];
}

function save_db_data_locked($filename, $data, $title) {
    $file = __DIR__ . '/' . $filename;
    $fp = fopen($file, 'c+');
    if (!$fp) {
        throw new Exception("Failed to open file: $filename");
    }
    
    // Exclusive lock for writing
    flock($fp, LOCK_EX);
    
    ftruncate($fp, 0);
    rewind($fp);
    
    $json = json_encode($data, JSON_PRETTY_PRINT);
    $content = "<?php
" .
               "// NoteCentral Secure $title Database
" .
               "// This file is protected from direct browser access.
" .
               "if (basename(\$_SERVER['PHP_SELF']) === '$filename') {
" .
               "    http_response_code(403);
" .
               "    exit('Forbidden');
" .
               "}
" .
               "/*
" .
               $json .
               "
*/
";
               
    $result = fwrite($fp, $content);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    
    if ($result === false) {
        throw new Exception("Failed to write data to $filename. Please check directory permissions.");
    }
}

// Route request
$input = file_get_contents('php://input');
$raw_data = json_decode($input, true);
$data = [];
if (isset($raw_data['secure_data'])) {
    $decoded = base64_decode($raw_data['secure_data']);
    $data = json_decode($decoded, true);
} else {
    $data = $raw_data;
}
$action = $data['action'] ?? '';

try {
    if ($action === 'get_notes') {
        echo json_encode(["success" => true, "notes" => get_db_data_locked('notes_db.php')]);
        exit;
    } elseif ($action === 'save_notes') {
        $notes = $data['notes'] ?? [];
        save_db_data_locked('notes_db.php', $notes, 'Notes');
        echo json_encode(["success" => true]);
        exit;
    } elseif ($action === 'get_negotiations') {
        echo json_encode(["success" => true, "negotiations" => get_db_data_locked('negotiations_db.php')]);
        exit;
    } elseif ($action === 'save_negotiations') {
        $negotiations = $data['negotiations'] ?? [];
        save_db_data_locked('negotiations_db.php', $negotiations, 'Negotiations');
        echo json_encode(["success" => true]);
        exit;
    } elseif ($action === 'get_chat') {
        $chat_id = $data['chat_id'] ?? '';
        if (empty($chat_id)) {
            http_response_code(400);
            echo json_encode(["success" => false, "message" => "chat_id is required"]);
            exit;
        }
        $negotiations = get_db_data_locked('negotiations_db.php');
        $chat = null;
        foreach ($negotiations as $neg) {
            if ($neg['id'] == $chat_id || $neg['transactionId'] == $chat_id) {
                $chat = $neg;
                break;
            }
        }
        if (!$chat) {
            http_response_code(404);
            echo json_encode(["success" => false, "message" => "Chat not found"]);
            exit;
        }
        echo json_encode(["success" => true, "history" => $chat['history'] ?? []]);
        exit;
    } elseif ($action === 'append_message') {
        $chat_id = $data['chat_id'] ?? '';
        $message = $data['message'] ?? [];
        if (empty($chat_id) || empty($message)) {
            http_response_code(400);
            echo json_encode(["success" => false, "message" => "chat_id and message are required"]);
            exit;
        }
        
        $file = __DIR__ . '/negotiations_db.php';
        $fp = fopen($file, 'c+');
        if (!$fp) {
            http_response_code(500);
            echo json_encode(["success" => false, "message" => "Cannot open database file"]);
            exit;
        }
        
        flock($fp, LOCK_EX);
        $content = '';
        while (!feof($fp)) {
            $content .= fread($fp, 8192);
        }
        
        $negotiations = [];
        if (preg_match('/\/\*\s*(.*?)\s*\*\//s', $content, $matches) && isset($matches[1])) {
            $parsed = json_decode($matches[1], true);
            if (is_array($parsed)) $negotiations = $parsed;
        }
        
        $found = false;
        foreach ($negotiations as &$neg) {
            if ($neg['id'] == $chat_id || $neg['transactionId'] == $chat_id) {
                if (!isset($neg['history']) || !is_array($neg['history'])) {
                    $neg['history'] = [];
                }
                $neg['history'][] = $message;
                $found = true;
                break;
            }
        }
        
        if (!$found) {
            flock($fp, LOCK_UN);
            fclose($fp);
            http_response_code(404);
            echo json_encode(["success" => false, "message" => "Chat not found"]);
            exit;
        }
        
        ftruncate($fp, 0);
        rewind($fp);
        $json = json_encode($negotiations, JSON_PRETTY_PRINT);
        $new_content = "<?php
// NoteCentral Secure Negotiations Database
// This file is protected from direct browser access.
if (basename(\$_SERVER['PHP_SELF']) === 'negotiations_db.php') {
    http_response_code(403);
    exit('Forbidden');
}
/*
" . $json . "
*/
";
        fwrite($fp, $new_content);
        fflush($fp);
        flock($fp, LOCK_UN);
        fclose($fp);
        
        echo json_encode(["success" => true]);
        exit;
    } elseif ($action === 'get_user_chats') {
        $email = strtolower(trim($data['email'] ?? ''));
        if (empty($email)) {
            http_response_code(400);
            echo json_encode(["success" => false, "message" => "Email is required"]);
            exit;
        }
        $negotiations = get_db_data_locked('negotiations_db.php');
        $user_chats = [];
        foreach ($negotiations as $neg) {
            if (strtolower($neg['buyerEmail']) === $email || strtolower($neg['note']['submitterEmail']) === $email) {
                $chat_copy = $neg;
                unset($chat_copy['history']);
                $user_chats[] = $chat_copy;
            }
        }
        echo json_encode(["success" => true, "chats" => $user_chats]);
        exit;
    } elseif ($action === 'save_buyer_criteria') {
        $email = strtolower(trim($data['email'] ?? ''));
        $criteria = $data['criteria'] ?? [];
        if (empty($email)) {
            http_response_code(400);
            echo json_encode(["success" => false, "message" => "Email is required"]);
            exit;
        }
        $all_criteria = get_db_data_locked('buyer_criteria_db.php');
        // Replace or add criteria for this buyer
        $found = false;
        foreach ($all_criteria as &$bc) {
            if (strtolower($bc['email']) === $email) {
                $bc['criteria'] = $criteria;
                $bc['updatedAt'] = date('c');
                $found = true;
                break;
            }
        }
        if (!$found) {
            $all_criteria[] = [
                'email' => $email,
                'criteria' => $criteria,
                'createdAt' => date('c'),
                'updatedAt' => date('c')
            ];
        }
        save_db_data_locked('buyer_criteria_db.php', $all_criteria, 'BuyerCriteria');
        echo json_encode(["success" => true]);
        exit;
    } elseif ($action === 'get_buyer_criteria') {
        $email = strtolower(trim($data['email'] ?? ''));
        $all_criteria = get_db_data_locked('buyer_criteria_db.php');
        if ($email) {
            foreach ($all_criteria as $bc) {
                if (strtolower($bc['email']) === $email) {
                    echo json_encode(["success" => true, "criteria" => $bc['criteria']]);
                    exit;
                }
            }
            echo json_encode(["success" => true, "criteria" => null]);
        } else {
            echo json_encode(["success" => true, "all" => $all_criteria]);
        }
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
