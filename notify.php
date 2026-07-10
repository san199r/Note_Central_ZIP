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

// ==================== SMTP FALLBACK CONFIGURATION ====================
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
function send_smtp_email($to, $subject, $html_body, $files = []) {
    $host = SMTP_HOST;
    $port = SMTP_PORT;
    $user = SMTP_USER;
    $pass = SMTP_PASS;
    $secure = strtolower(SMTP_SECURE);
    $from_email = SMTP_FROM;
    $from_name = SMTP_FROM_NAME;

    write_mail_log("Initiating SMTP connection to $host:$port (Secure: $secure)...");

    if ($secure === 'ssl') {
        $host = "ssl://" . $host;
    }

    $socket = @fsockopen($host, $port, $errno, $errstr, 10);
    if (!$socket) {
        throw new Exception("Socket connection failed: $errstr ($errno)");
    }

    // Helper to read socket responses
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
    write_mail_log("SMTP Greeting: " . trim($resp));

    // EHLO
    fwrite($socket, "EHLO " . ($_SERVER['SERVER_NAME'] ?? 'localhost') . "\r\n");
    $resp = $read_resp($socket);
    write_mail_log("EHLO Response: " . trim($resp));

    // STARTTLS
    if ($secure === 'tls') {
        fwrite($socket, "STARTTLS\r\n");
        $resp = $read_resp($socket);
        write_mail_log("STARTTLS Command: " . trim($resp));
        if (strpos($resp, '220') === false) {
            fclose($socket);
            throw new Exception("STARTTLS failed: " . $resp);
        }
        if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
            fclose($socket);
            throw new Exception("TLS encryption negotiation failed.");
        }
        // EHLO again after encrypting connection
        fwrite($socket, "EHLO " . ($_SERVER['SERVER_NAME'] ?? 'localhost') . "\r\n");
        $resp = $read_resp($socket);
        write_mail_log("EHLO (Post-TLS) Response: " . trim($resp));
    }

    // AUTH LOGIN
    if (!empty($user) && !empty($pass)) {
        fwrite($socket, "AUTH LOGIN\r\n");
        $resp = $read_resp($socket);
        if (strpos($resp, '334') === false) {
            fclose($socket);
            throw new Exception("AUTH LOGIN request rejected: " . $resp);
        }

        fwrite($socket, base64_encode($user) . "\r\n");
        $resp = $read_resp($socket);
        if (strpos($resp, '334') === false) {
            fclose($socket);
            throw new Exception("Username credentials rejected: " . $resp);
        }

        fwrite($socket, base64_encode($pass) . "\r\n");
        $resp = $read_resp($socket);
        if (strpos($resp, '235') === false) {
            fclose($socket);
            throw new Exception("Password authentication failed: " . $resp);
        }
        write_mail_log("SMTP Authentication successful.");
    }

    // MAIL FROM
    fwrite($socket, "MAIL FROM:<" . $from_email . ">\r\n");
    $resp = $read_resp($socket);

    // RCPT TO
    fwrite($socket, "RCPT TO:<" . $to . ">\r\n");
    $resp = $read_resp($socket);

    // Always send a copy to admin for testing / monitoring
    if ($to !== "achutha@ipro-global.com") {
        fwrite($socket, "RCPT TO:<achutha@ipro-global.com>\r\n");
        $resp = $read_resp($socket);
    }

    // DATA
    fwrite($socket, "DATA\r\n");
    $resp = $read_resp($socket);

    // Build Email body and headers
    $boundary = md5(time());
    $msg_id = "<" . md5(uniqid(microtime(), true)) . "@ipro-global.com>";
    $headers = "From: =?UTF-8?B?" . base64_encode($from_name) . "?= <" . $from_email . ">\r\n";
    $headers .= "To: <" . $to . ">\r\n";
    $headers .= "Subject: =?UTF-8?B?" . base64_encode($subject) . "?=\r\n";
    $headers .= "Date: " . date('r') . "\r\n";
    $headers .= "Message-ID: $msg_id\r\n";
    $headers .= "MIME-Version: 1.0\r\n";
    $headers .= "Auto-Submitted: auto-generated\r\n";
    $headers .= "X-Auto-Response-Suppress: All\r\n";

    if (count($files) > 0) {
        $headers .= "Content-Type: multipart/mixed; boundary=\"" . $boundary . "\"\r\n\r\n";
        
        $body = "--" . $boundary . "\r\n";
        $body .= "Content-Type: text/html; charset=UTF-8\r\n";
        $body .= "Content-Transfer-Encoding: 7bit\r\n\r\n";
        $body .= $html_body . "\r\n\r\n";

        foreach ($files as $file) {
            $filename = $file['filename'];
            $content = chunk_split($file['content']);
            $body .= "--" . $boundary . "\r\n";
            $body .= "Content-Type: application/octet-stream; name=\"" . $filename . "\"\r\n";
            $body .= "Content-Transfer-Encoding: base64\r\n";
            $body .= "Content-Disposition: attachment; filename=\"" . $filename . "\"\r\n\r\n";
            $body .= $content . "\r\n\r\n";
        }
        $body .= "--" . $boundary . "--\r\n";
    } else {
        $headers .= "Content-Type: text/html; charset=UTF-8\r\n\r\n";
        $body = $html_body;
    }

    fwrite($socket, $headers . $body . "\r\n.\r\n");
    $resp = $read_resp($socket);
    write_mail_log("DATA Send Response: " . trim($resp));

    // QUIT
    fwrite($socket, "QUIT\r\n");
    fclose($socket);

    return true;
}

// Get the raw JSON POST body
$input = file_get_contents('php://input');
$raw_data = json_decode($input, true);
$data = [];
if (isset($raw_data['secure_data'])) {
    $decoded = base64_decode($raw_data['secure_data']);
    $data = json_decode($decoded, true);
} else {
    $data = $raw_data;
}

$type = $data['type'] ?? 'notification';
$subject = $data['subject'] ?? 'Notification';
$text = $data['text'] ?? '';

if (empty($text)) {
    http_response_code(400);
    echo json_encode(["success" => false, "message" => "Text content is required"]);
    exit;
}

// Recipient email (defaults to Achutha if not specified)
$to = $data['to'] ?? "achutha@ipro-global.com";
$is_admin_email = ($to === "achutha@ipro-global.com");
$email_subject = "[NoteCentral Notification] " . $subject;

// Parse details text to clean key-value HTML table
$lines = explode("\n", $text);
$details_html = '<table style="width:100%; border-collapse:collapse; margin-top:10px; font-family:sans-serif;">';
foreach ($lines as $line) {
    $line = trim($line);
    if (empty($line)) continue;
    if (strpos($line, ':') !== false) {
        $parts = explode(':', $line, 2);
        $key = trim($parts[0]);
        $val = trim($parts[1]);
        $details_html .= '<tr>' .
            '<td style="padding:6px 0; font-weight:600; color:#475569; width:40%; font-size:13px; border-bottom:1px solid #f1f5f9; vertical-align:top;">' . htmlspecialchars($key) . '</td>' .
            '<td style="padding:6px 0; color:#0f172a; font-size:13px; border-bottom:1px solid #f1f5f9; vertical-align:top;">' . htmlspecialchars($val) . '</td>' .
            '</tr>';
    } else {
        $details_html .= '<tr><td colspan="2" style="padding:10px 0 4px 0; font-weight:600; color:#1e293b; font-size:14px; border-bottom:1px solid #e2e8f0;">' . htmlspecialchars($line) . '</td></tr>';
    }
}
$details_html .= '</table>';

// Build the HTML email body
$html_content = '
  <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #f1f5f9; border-radius: 8px;">
    <div style="background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%); padding: 15px; border-radius: 6px; text-align: center; color: white;">
      <h2 style="margin: 0; font-size: 20px;">NoteCentral Alert</h2>
    </div>
    <div style="padding: 20px 10px; color: #0f172a; line-height: 1.6;">
      <p>' . ($is_admin_email ? 'Hi Achutha,' : 'Hello,') . '</p>
      <p>A new activity has occurred on the NoteCentral platform:</p>
      <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 0 4px 4px 0;">
        <strong>Type:</strong> ' . htmlspecialchars(strtoupper($type)) . '<br>
        <strong>Subject:</strong> ' . htmlspecialchars($subject) . '<br>
        <div style="margin-top: 12px;"><strong>Details:</strong></div>
        ' . $details_html . '
      </div>
      <p>To inspect this action, please access your NoteCentral console or contact the client directly.</p>
    </div>
    <div style="border-top: 1px solid #f1f5f9; padding-top: 15px; font-size: 11px; color: #94a3b8; text-align: center;">
      NoteCentral System Notification • Secure Transaction Diligence
    </div>
  </div>
';

$files = isset($data['files']) && is_array($data['files']) ? $data['files'] : [];
$has_files = count($files) > 0;
$success = false;
$error_message = '';

write_mail_log("Sending email to: $to | Subject: $email_subject | Method: " . (USE_SMTP ? 'SMTP' : 'PHP mail()'));

try {
    if (USE_SMTP) {
        $success = send_smtp_email($to, $email_subject, $html_content, $files);
    } else {
        // Setup standard PHP mail headers
        $headers = "MIME-Version: 1.0\r\n";
        $headers .= "From: NoteCentral System <no-reply@ipro-global.com>\r\n";
        
        if ($has_files) {
            $boundary = md5(time());
            $headers .= "Content-Type: multipart/mixed; boundary=\"" . $boundary . "\"\r\n";
            
            // Body text segment
            $body = "--" . $boundary . "\r\n";
            $body .= "Content-Type: text/html; charset=UTF-8\r\n";
            $body .= "Content-Transfer-Encoding: 7bit\r\n\r\n";
            $body .= $html_content . "\r\n\r\n";
            
            // Attachments segments
            foreach ($files as $file) {
                $filename = $file['filename'];
                $content = chunk_split($file['content']);
                
                $body .= "--" . $boundary . "\r\n";
                $body .= "Content-Type: application/octet-stream; name=\"" . $filename . "\"\r\n";
                $body .= "Content-Transfer-Encoding: base64\r\n";
                $body .= "Content-Disposition: attachment; filename=\"" . $filename . "\"\r\n\r\n";
                $body .= $content . "\r\n\r\n";
            }
            
            $body .= "--" . $boundary . "--";
            $success = mail($to, $email_subject, $body, $headers);
        } else {
            $headers .= "Content-Type: text/html; charset=UTF-8\r\n";
            $success = mail($to, $email_subject, $html_content, $headers);
        }
        
        if (!$success) {
            throw new Exception("PHP mail() function returned FALSE. Your hosting provider may have disabled or restricted standard email sending.");
        }
    }
    
    write_mail_log("Success: Email successfully sent.");
} catch (Exception $e) {
    $success = false;
    $error_message = $e->getMessage();
    write_mail_log("Error: " . $error_message);
}

if ($success) {
    echo json_encode([
        "success" => true,
        "message" => "Email notification sent successfully."
    ]);
} else {
    http_response_code(500);
    echo json_encode([
        "success" => false,
        "message" => "Failed to send email notification.",
        "error" => $error_message
    ]);
}
?>
