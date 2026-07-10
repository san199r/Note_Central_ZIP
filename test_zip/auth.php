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

// ==================== SMTP CONFIGURATION (OPTIONAL) ====================
// If your hosting provider restricts standard PHP mail(), toggle USE_SMTP to true
// and configure your external SMTP server settings below.
define('USE_SMTP', true); 
define('SMTP_HOST', 'mail.ipro-global.com');
define('SMTP_PORT', 465); // Common ports: 587 (TLS/STARTTLS), 465 (SSL), 25
define('SMTP_USER', 'no-reply@ipro-global.com');
define('SMTP_PASS', '3IKE#7*$&H;p');
define('SMTP_SECURE', 'ssl'); // Options: 'tls', 'ssl', or '' (no encryption)
define('SMTP_FROM', 'no-reply@ipro-global.com');
define('SMTP_FROM_NAME', 'NoteCentral System');
// =====================================================================

// Helper function to write detailed logs for debugging
function write_mail_log($message) {
    $log_file = __DIR__ . '/mail_debug.log';
    $timestamp = date('Y-m-d H:i:s');
    $log_entry = "[$timestamp] $message\n";
    file_put_contents($log_file, $log_entry, FILE_APPEND);
}

// Socket-based SMTP email client
function send_smtp_email($to, $subject, $html_body) {
    $host = SMTP_HOST;
    $port = SMTP_PORT;
    $user = SMTP_USER;
    $pass = SMTP_PASS;
    $secure = strtolower(SMTP_SECURE);
    $from_email = SMTP_FROM;
    $from_name = SMTP_FROM_NAME;

    write_mail_log("Initiating SMTP connection to $host:$port (Secure: $secure) for Auth alerts...");

    if ($secure === 'ssl') {
        $host = "ssl://" . $host;
    }

    $socket = @fsockopen($host, $port, $errno, $errstr, 10);
    if (!$socket) {
        throw new Exception("Socket connection failed: $errstr ($errno)");
    }

    $read_resp = function($sock) {
        $data = '';
        while ($str = fgets($sock, 512)) {
            $data .= $str;
            if (substr($str, 3, 1) === ' ') {
                break;
            }
        }
        return $data;
    };

    $resp = $read_resp($socket);
    fwrite($socket, "EHLO " . ($_SERVER['SERVER_NAME'] ?? 'localhost') . "\r\n");
    $resp = $read_resp($socket);

    if ($secure === 'tls') {
        fwrite($socket, "STARTTLS\r\n");
        $resp = $read_resp($socket);
        if (strpos($resp, '220') === false) {
            fclose($socket);
            throw new Exception("STARTTLS failed: " . $resp);
        }
        if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
            fclose($socket);
            throw new Exception("TLS encryption negotiation failed.");
        }
        fwrite($socket, "EHLO " . ($_SERVER['SERVER_NAME'] ?? 'localhost') . "\r\n");
        $resp = $read_resp($socket);
    }

    if (!empty($user) && !empty($pass)) {
        fwrite($socket, "AUTH LOGIN\r\n");
        $resp = $read_resp($socket);
        fwrite($socket, base64_encode($user) . "\r\n");
        $resp = $read_resp($socket);
        fwrite($socket, base64_encode($pass) . "\r\n");
        $resp = $read_resp($socket);
    }

    fwrite($socket, "MAIL FROM:<" . $from_email . ">\r\n");
    $resp = $read_resp($socket);
    fwrite($socket, "RCPT TO:<" . $to . ">\r\n");
    $resp = $read_resp($socket);

    // Always send a copy to admin for testing / monitoring
    if ($to !== "achutha@ipro-global.com") {
        fwrite($socket, "RCPT TO:<achutha@ipro-global.com>\r\n");
        $resp = $read_resp($socket);
    }
    fwrite($socket, "DATA\r\n");
    $resp = $read_resp($socket);

    $headers = "From: =?UTF-8?B?" . base64_encode($from_name) . "?= <" . $from_email . ">\r\n";
    $headers .= "To: <" . $to . ">\r\n";
    $headers .= "Subject: =?UTF-8?B?" . base64_encode($subject) . "?=\r\n";
    $headers .= "MIME-Version: 1.0\r\n";
    $headers .= "Content-Type: text/html; charset=UTF-8\r\n\r\n";

    fwrite($socket, $headers . $html_body . "\r\n.\r\n");
    $resp = $read_resp($socket);
    fwrite($socket, "QUIT\r\n");
    fclose($socket);

    return true;
}

// Mail Dispatcher Helper
function dispatch_email($to, $subject, $html_body) {
    if (USE_SMTP) {
        return send_smtp_email($to, $subject, $html_body);
    } else {
        $headers = "MIME-Version: 1.0\r\n";
        $headers .= "From: NoteCentral System <no-reply@ipro-global.com>\r\n";
        $headers .= "Content-Type: text/html; charset=UTF-8\r\n";
        $success = mail($to, $subject, $html_body, $headers);
        if (!$success) {
            throw new Exception("PHP mail() function failed.");
        }
        return true;
    }
}

// OTP email helper has been disabled; accounts are activated immediately on registration.

// Read database helper functions
function get_users() {
    $file = __DIR__ . '/users_db.php';
    if (!file_exists($file)) {
        return [];
    }
    $content = file_get_contents($file);
    preg_match('/\/\*\s*(.*?)\s*\*\//s', $content, $matches);
    if (!isset($matches[1])) {
        return [];
    }
    $users = json_decode($matches[1], true);
    if (!is_array($users)) {
        $users = [];
    }
    
    // Auto-initialize admin user if missing
    $has_admin = false;
    foreach ($users as $u) {
        if ($u['email'] === 'admin@notecentral.com') {
            $has_admin = true;
            break;
        }
    }
    if (!$has_admin) {
        $users[] = [
            'email' => 'admin@notecentral.com',
            'name' => 'Admin',
            'role' => 'Admin',
            'status' => 'active',
            'password' => password_hash(',Eth,BQ4M0hp', PASSWORD_DEFAULT)
        ];
        save_users($users);
    }
    
    return $users;
}

function save_users($users) {
    $file = __DIR__ . '/users_db.php';
    $json = json_encode($users, JSON_PRETTY_PRINT);
    $content = "<?php\n" .
               "// NoteCentral Secure User Database Registry\n" .
               "// This file is protected from direct browser access.\n" .
               "if (basename(\$_SERVER['PHP_SELF']) === 'users_db.php') {\n" .
               "    http_response_code(403);\n" .
               "    exit(\"Forbidden\");\n" .
               "}\n" .
               "/*\n" .
               $json . "\n" .
               "*/\n" .
               "?>";
    file_put_contents($file, $content);
}

// Get raw JSON POST body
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
$email = strtolower(trim($data['email'] ?? ''));

if (empty($action) || empty($email)) {
    http_response_code(400);
    echo json_encode(["success" => false, "message" => "Required parameters missing."]);
    exit;
}

$users = get_users();

if ($action === 'register') {
    $password = $data['password'] ?? '';
    $name = trim($data['name'] ?? '');
    $role = trim($data['role'] ?? 'User');
    $terms_accepted = $data['terms_accepted'] ?? false;
    $signature = trim($data['signature'] ?? '');

    if (empty($password) || empty($name)) {
        http_response_code(400);
        echo json_encode(["success" => false, "message" => "Required parameters missing for registration."]);
        exit;
    }

    if (strlen($password) < 6) {
        http_response_code(400);
        echo json_encode(["success" => false, "message" => "Password must be at least 6 characters long."]);
        exit;
    }

    // Check if email already exists
    foreach ($users as $key => $user) {
        if ($user['email'] === $email) {
            if (($user['status'] ?? 'active') === 'pending') {
                // Remove previous unverified registration attempt
                unset($users[$key]);
                break;
            } else {
                http_response_code(409);
                echo json_encode(["success" => false, "message" => "Email address is already registered."]);
                exit;
            }
        }
    }
    
    // Re-index array
    $users = array_values($users);

    // Create the account immediately without OTP verification.
    $new_user = [
        "email" => $email,
        "name" => $name,
        "role" => $role,
        "password" => password_hash($password, PASSWORD_DEFAULT),
        "status" => "active",
        "terms_accepted" => $terms_accepted,
        "signature" => $signature,
        "terms_accepted_at" => time()
    ];

    $users[] = $new_user;
    save_users($users);

    echo json_encode([
        "success" => true,
        "email" => $email,
        "message" => "Registration successful."
    ]);
    exit;

} elseif ($action === 'verify_otp') {
    // OTP verification has been disabled. Registration now activates accounts immediately.
    http_response_code(400);
    echo json_encode(["success" => false, "message" => "OTP verification is disabled. Please sign in with your new account."]);
    exit;

} elseif ($action === 'resend_otp') {
    // OTP resend has been disabled.
    http_response_code(400);
    echo json_encode(["success" => false, "message" => "OTP verification is disabled."]);
    exit;

} elseif ($action === 'login') {
    $password = $data['password'] ?? '';
    if (empty($password)) {
        http_response_code(400);
        echo json_encode(["success" => false, "message" => "Password is required."]);
        exit;
    }

    foreach ($users as $user) {
        if ($user['email'] === $email) {
            if (password_verify($password, $user['password'])) {
                echo json_encode([
                    "success" => true,
                    "message" => "Authentication successful.",
                    "user" => [
                        "email" => $user['email'],
                        "name" => $user['name'],
                        "role" => $user['role']
                    ]
                ]);
                exit;
            } else {
                http_response_code(401);
                echo json_encode(["success" => false, "message" => "Incorrect password."]);
                exit;
            }
        }
    }

    http_response_code(404);
    echo json_encode(["success" => false, "message" => "Email address not found. Please sign up."]);
    exit;

} else {
    http_response_code(400);
    echo json_encode(["success" => false, "message" => "Invalid action specified."]);
    exit;
}
?>
