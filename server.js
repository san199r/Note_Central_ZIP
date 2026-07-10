const express = require('express');
const cors = require('cors');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3002;

// Enable CORS for frontend communication
app.use(cors());
app.use(express.json());

let transporter = null;

// Determine if we have custom SMTP credentials in environment variables
const SMTP_HOST = process.env.SMTP_HOST || 'mail.ipro-global.com';
const SMTP_PORT = process.env.SMTP_PORT || 465;
const SMTP_USER = process.env.SMTP_USER || 'no-reply@ipro-global.com';
const SMTP_PASS = process.env.SMTP_PASS || '3IKE#7*$&H;p';
const SMTP_TO = process.env.SMTP_TO || 'achutha@ipro-global.com';

if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
  console.log(`⏳ Initializing Production SMTP Server (${SMTP_HOST}:${SMTP_PORT})...`);
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: parseInt(SMTP_PORT),
    secure: SMTP_PORT == 465, // true for 465, false for other ports
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    }
  });
  console.log(`✅ Production SMTP Transporter initialized!`);
  console.log(`📩 Automated email alerts will route to: ${SMTP_TO}`);
} else {
  // Initialize Nodemailer with Ethereal Email test SMTP account
  console.log('⏳ Creating test email SMTP account...');
  nodemailer.createTestAccount((err, account) => {
    if (err) {
      console.error('❌ Failed to create a test SMTP account: ' + err.message);
      return;
    }

    console.log('✅ SMTP Test Account Generated!');
    console.log(`🔑 Username: ${account.user}`);
    
    transporter = nodemailer.createTransport({
      host: account.smtp.host,
      port: account.smtp.port,
      secure: account.smtp.secure,
      auth: {
        user: account.user,
        pass: account.pass
      }
    });
  });
}

// API endpoint to dispatch email notifications
app.post('/api/notify', async (req, res) => {
  const { type, subject, text, to } = req.body;

  if (!transporter) {
    return res.status(503).json({ 
      success: false, 
      message: 'SMTP service is initializing. Please try again in a moment.' 
    });
  }

  const recipient = to || SMTP_TO;
  const isAdminEmail = (recipient === SMTP_TO);

  const attachments = (req.body.files || []).map(f => ({
    filename: f.filename,
    content: Buffer.from(f.content, 'base64')
  }));

  // Setup email data
  const mailOptions = {
    from: `"NoteCentral System" <no-reply@notecentral.com>`,
    to: recipient,
    subject: `[NoteCentral Notification] ${subject}`,
    text: text,
    attachments: attachments,
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #f1f5f9; border-radius: 8px;">
        <div style="background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%); padding: 15px; border-radius: 6px; text-align: center; color: white;">
          <h2 style="margin: 0; font-size: 20px;">NoteCentral Alert</h2>
        </div>
        <div style="padding: 20px 10px; color: #0f172a; line-height: 1.6;">
          <p>${isAdminEmail ? 'Hi Achutha,' : 'Hello,'}</p>
          <p>A new activity has occurred on the NoteCentral platform:</p>
          <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 0 4px 4px 0;">
            <strong>Type:</strong> ${type.toUpperCase()}<br>
            <strong>Subject:</strong> ${subject}<br>
            <strong>Details:</strong><br>
            <pre style="white-space: pre-wrap; font-family: inherit; margin-top: 8px; color: #475569;">${text}</pre>
          </div>
          <p>To inspect this action, please access your NoteCentral console or contact the client directly.</p>
        </div>
        <div style="border-top: 1px solid #f1f5f9; padding-top: 15px; font-size: 11px; color: #94a3b8; text-align: center;">
          NoteCentral System Notification • Secure Transaction Diligence
        </div>
      </div>
    `
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    const previewUrl = SMTP_HOST ? null : nodemailer.getTestMessageUrl(info);

    console.log(`\n==================================================`);
    console.log(`✉ Email Dispatched: "${subject}"`);
    console.log(`📨 Recipient: ${SMTP_TO}`);
    if (previewUrl) {
      console.log(`🔗 Ethereal Live Mail Box Link: ${previewUrl}`);
    } else {
      console.log(`✅ Production email delivered successfully.`);
    }
    console.log(`==================================================\n`);

    res.json({
      success: true,
      messageId: info.messageId,
      previewUrl: previewUrl || 'production'
    });
  } catch (error) {
    console.error('❌ Failed to dispatch email: ', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to dispatch email notification.', 
      error: error.message 
    });
  }
});

// Start Express server
app.listen(PORT, () => {
  console.log(`🚀 NoteCentral Backend running on port ${PORT}`);
  console.log(`📩 Automated email alerts are configured to route to: ${SMTP_TO}`);
});
