<?php
ini_set('display_errors', 0);
error_reporting(0);
// Enable CORS and HTML rendering
header("Access-Control-Allow-Origin: *");
header("Content-Type: text/html; charset=UTF-8");

echo "<h1>NoteCentral SMTP Diagnostics</h1>";

// Parse SMTP settings from notify.php to show the user
$notify_file = __DIR__ . '/notify.php';
$host = '';
$port = 0;
$user = '';
$secure = '';
$from = '';

if (file_exists($notify_file)) {
    $notify_content = file_get_contents($notify_file);
    preg_match("/define\('SMTP_HOST',\s*'(.*?)'\)/", $notify_content, $host_match);
    preg_match("/define\('SMTP_PORT',\s*(\d+)\)/", $notify_content, $port_match);
    preg_match("/define\('SMTP_USER',\s*'(.*?)'\)/", $notify_content, $user_match);
    preg_match("/define\('SMTP_SECURE',\s*'(.*?)'\)/", $notify_content, $secure_match);
    preg_match("/define\('SMTP_FROM',\s*'(.*?)'\)/", $notify_content, $from_match);

    $host = $host_match[1] ?? '';
    $port = intval($port_match[1] ?? 0);
    $user = $user_match[1] ?? '';
    $secure = $secure_match[1] ?? '';
    $from = $from_match[1] ?? '';
}

// Display Form
echo '
<div style="font-family: sans-serif; max-width: 600px; margin: 20px 0; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc;">
    <h3 style="margin-top: 0;">Send a Test Email</h3>
    <p style="font-size: 0.9rem; color: #4a5568;">Enter a personal email address (like a Gmail address) to test if your hosting server is successfully sending mail using SMTP.</p>
    <form method="POST" action="">
        <div style="margin-bottom: 12px;">
            <label style="display: block; margin-bottom: 4px; font-weight: bold; font-size: 0.85rem;">Recipient Email Address:</label>
            <input type="email" name="test_email" required placeholder="example@gmail.com" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
        </div>
        <button type="submit" style="background: #2563eb; color: white; padding: 10px 16px; border: none; border-radius: 4px; cursor: pointer; font-weight: bold;">Send Test Email</button>
    </form>
</div>
';

if ($_SERVER['REQUEST_METHOD'] === 'POST' && !empty($_POST['test_email'])) {
    $to = strtolower(trim($_POST['test_email']));
    
    echo "<p>Starting mail transmission test to <strong>$to</strong>...</p>";
    echo "<pre style='background: #0f172a; color: #38bdf8; padding: 15px; border-radius: 6px; font-family: monospace; overflow-x: auto;'>";

    if (!file_exists($notify_file)) {
        echo "ERROR: notify.php not found in " . __DIR__ . "\n";
        echo "</pre>";
        exit;
    }

    // Read pass again
    preg_match("/define\('SMTP_PASS',\s*'(.*?)'\)/", $notify_content, $pass_match);
    $pass = $pass_match[1] ?? '';

    echo "SMTP Settings parsed from notify.php:\n";
    echo "- Host: $host\n";
    echo "- Port: $port\n";
    echo "- User: $user\n";
    echo "- Encryption: $secure\n";
    echo "- From: $from\n";
    echo "- Target Recipient: $to\n\n";

    echo "Connecting to mail server socket...\n";

    $connection_host = $host;
    if (strtolower($secure) === 'ssl') {
        $connection_host = "ssl://" . $host;
    }

    $errno = 0;
    $errstr = '';
    $socket = @fsockopen($connection_host, $port, $errno, $errstr, 15);

    if (!$socket) {
        echo "CONNECTION FAILURE:\n";
        echo "Error Number: $errno\n";
        echo "Error String: $errstr\n";
        echo "Check if your hosting provider allows outgoing socket connections on port $port.\n";
        echo "</pre>";
        exit;
    }

    echo "Socket connected successfully!\n";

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

    try {
        $resp = $read_resp($socket);
        echo "Server greeting: " . trim($resp) . "\n";

        fwrite($socket, "EHLO localhost\r\n");
        $resp = $read_resp($socket);
        echo "EHLO Response:\n" . trim($resp) . "\n";

        if (strtolower($secure) === 'tls') {
            echo "Sending STARTTLS...\n";
            fwrite($socket, "STARTTLS\r\n");
            $resp = $read_resp($socket);
            echo "STARTTLS Response: " . trim($resp) . "\n";
            
            if (strpos($resp, '220') === false) {
                throw new Exception("STARTTLS negotiation failed.");
            }
            
            if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
                throw new Exception("Crypto handshaking failed.");
            }
            
            fwrite($socket, "EHLO localhost\r\n");
            $resp = $read_resp($socket);
            echo "EHLO Post-TLS Response:\n" . trim($resp) . "\n";
        }

        if (!empty($user) && !empty($pass)) {
            echo "Authenticating credentials...\n";
            fwrite($socket, "AUTH LOGIN\r\n");
            $resp = $read_resp($socket);
            echo "AUTH LOGIN request: " . trim($resp) . "\n";

            fwrite($socket, base64_encode($user) . "\r\n");
            $resp = $read_resp($socket);
            echo "Username input response: " . trim($resp) . "\n";

            fwrite($socket, base64_encode($pass) . "\r\n");
            $resp = $read_resp($socket);
            echo "Password verification response: " . trim($resp) . "\n";
            
            if (strpos($resp, '235') === false) {
                throw new Exception("Authentication rejected.");
            }
        }

        echo "Setting transaction envelope sender...\n";
        fwrite($socket, "MAIL FROM:<" . $from . ">\r\n");
        $resp = $read_resp($socket);
        echo "Sender response: " . trim($resp) . "\n";

        echo "Setting transaction envelope recipient...\n";
        fwrite($socket, "RCPT TO:<" . $to . ">\r\n");
        $resp = $read_resp($socket);
        echo "Recipient response: " . trim($resp) . "\n";

        echo "Sending email headers and body payload...\n";
        fwrite($socket, "DATA\r\n");
        $resp = $read_resp($socket);
        echo "DATA init response: " . trim($resp) . "\n";

        $msg_id = "<" . md5(uniqid(microtime(), true)) . "@ipro-global.com>";
        $headers = "From: NoteCentral Diagnostics <" . $from . ">\r\n";
        $headers .= "To: <" . $to . ">\r\n";
        $headers .= "Subject: NoteCentral Test Email\r\n";
        $headers .= "Date: " . date('r') . "\r\n";
        $headers .= "Message-ID: $msg_id\r\n";
        $headers .= "MIME-Version: 1.0\r\n";
        $headers .= "Content-Type: text/html; charset=UTF-8\r\n\r\n";
        
        $body = "<!DOCTYPE html><html><head><meta charset='utf-8'><title>NoteCentral Test Email</title></head><body><h2>NoteCentral Test Mail</h2><p>This test email was generated to verify SMTP socket functionality.</p></body></html>";

        fwrite($socket, $headers . $body . "\r\n.\r\n");
        $resp = $read_resp($socket);
        echo "Email delivery response: " . trim($resp) . "\n";

        fwrite($socket, "QUIT\r\n");
        fclose($socket);
        
        echo "\nTEST COMPLETED: If the last delivery response is '250 OK' or similar, your email has been accepted by the mail server!";
    } catch (Exception $e) {
        echo "\nTEST ERROR: " . $e->getMessage() . "\n";
        fclose($socket);
    }

    echo "</pre>";
}
?>
