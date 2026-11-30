const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_AUTH_KEY = (process.env.ADMIN_AUTH_KEY || 'ngrok').trim();
const SESSION_SECRET = crypto.createHash('sha256').update(ADMIN_AUTH_KEY + '_session_salt').digest('hex');

// Token signing & verification for HttpOnly cookies
function signToken(timestamp) {
  const hmac = crypto.createHmac('sha256', SESSION_SECRET).update(String(timestamp)).digest('hex');
  return `${timestamp}.${hmac}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return false;
  const [tsStr, hmac] = token.split('.');
  if (!tsStr || !hmac) return false;
  const ts = Number(tsStr);
  if (isNaN(ts) || Date.now() - ts > 7 * 24 * 60 * 60 * 1000) return false;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(String(ts)).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(expected));
}

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (rc) {
    rc.split(';').forEach((cookie) => {
      const parts = cookie.split('=');
      list[parts.shift().trim()] = decodeURI(parts.join('='));
    });
  }
  return list;
}

function isAuthenticatedAdmin(req) {
  const cookies = parseCookies(req);
  if (cookies.asba_admin_session && verifyToken(cookies.asba_admin_session)) {
    return true;
  }
  const authHeader = req.headers['x-admin-key'] || req.query.authKey;
  if (authHeader && authHeader.trim() === ADMIN_AUTH_KEY) {
    return true;
  }
  return false;
}

// Google Sheets Webhook URL strictly from .env (supports multiple common aliases)
function getGoogleSheetsUrl() {
  return (
    process.env.GOOGLE_SHEET_WEBHOOK_URL ||
    process.env.GOOGLE_SHEETS_URL ||
    process.env.GOOGLE_SHEET_URL ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    process.env.GOOGLE_SCRIPT_URL ||
    ''
  ).trim();
}

// In-Memory Storage for fast instant rendering (synced live with Google Sheets)
let inMemoryForms = [];
let inMemorySubmissions = [];

// Server-Sent Events (SSE) clients for real-time live dashboard
const sseClients = new Set();

function broadcastEvent(type, payload) {
  const data = JSON.stringify({ type, payload });
  sseClients.forEach((res) => {
    try {
      res.write(`data: ${data}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  });
}

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
// Intercept direct static access to admin.html
app.get('/admin.html', (req, res) => {
  res.redirect('/admin');
});

app.use(express.static(path.join(__dirname, 'public')));

// SSE endpoint for live real-time dashboard events
app.get('/api/events', requireAdminAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);
  res.write(`data: ${JSON.stringify({ type: 'connected', time: new Date() })}\n\n`);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Admin Auth check middleware (Cookie Session or Header Key)
function requireAdminAuth(req, res, next) {
  if (isAuthenticatedAdmin(req)) {
    return next();
  }
  return res.status(401).json({ success: false, error: 'Unauthorized: Admin authentication required' });
}

// ---------------- API ROUTES ----------------

// Admin Login (Sets Secure HttpOnly Cookie Session)
app.post('/api/admin/login', (req, res) => {
  const { passcode } = req.body;
  if (!passcode || passcode.trim() !== ADMIN_AUTH_KEY) {
    return res.status(401).json({ success: false, error: 'Invalid admin passcode' });
  }
  const token = signToken(Date.now());
  res.setHeader(
    'Set-Cookie',
    `asba_admin_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`
  );
  res.json({ success: true, message: 'Authenticated successfully' });
});

// Admin Logout
app.post('/api/admin/logout', (req, res) => {
  res.setHeader(
    'Set-Cookie',
    'asba_admin_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax'
  );
  res.json({ success: true, message: 'Logged out successfully' });
});

// Verify admin status
app.get('/api/admin/verify', (req, res) => {
  if (isAuthenticatedAdmin(req)) {
    return res.json({ success: true, authenticated: true });
  }
  return res.status(401).json({ success: false, authenticated: false });
});

// Storage Config (Strictly Google Sheets via .env)
app.get('/api/config', (req, res) => {
  const url = getGoogleSheetsUrl();
  const preview = url ? url.substring(0, 40) + '...' + url.substring(url.length - 12) : '';
  res.json({
    success: true,
    config: {
      storage_mode: 'google_sheets',
      google_sheets_configured: Boolean(url),
      webhook_url_preview: preview
    },
    isSupabaseConfigured: false
  });
});

app.post('/api/config', requireAdminAuth, (req, res) => {
  res.json({
    success: true,
    message: 'Storage destination is permanently set to Google Sheets via .env'
  });
});

// Test Google Sheets Apps Script Webhook connection
app.post('/api/config/test-sheets', requireAdminAuth, async (req, res) => {
  const { url } = req.body;
  const targetUrl = (url || getGoogleSheetsUrl()).trim();

  if (!targetUrl || !targetUrl.startsWith('http')) {
    return res.status(400).json({ success: false, error: 'Valid Google Apps Script Web App URL is required.' });
  }

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'ping', time: new Date().toISOString() }),
      redirect: 'follow'
    });
    const text = await response.text();
    let result = {};
    try { result = JSON.parse(text); } catch {}

    const acknowledged = response.ok && (result.success === true || result.ok === true);
    if (!acknowledged) {
      return res.status(502).json({
        success: false,
        error: result.error || `Google Apps Script did not confirm the ping (HTTP ${response.status}). Deploy the current Apps Script code and try again.`,
        testedUrl: targetUrl,
        responseText: text.substring(0, 200)
      });
    }

    return res.json({
      success: true,
      message: 'Successfully reached Google Apps Script webhook!',
      testedUrl: targetUrl
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to connect to Google Sheets URL: ' + err.message });
  }
});

// System Status (Pure Google Sheets)
app.get('/api/status', async (req, res) => {
  res.json({
    isSupabaseConfigured: false,
    supabaseTablesExist: false,
    permissionDenied: false,
    storageMode: 'google_sheets',
    googleSheetsConfigured: Boolean(getGoogleSheetsUrl())
  });
});

// ---------------- GOOGLE SHEETS SYNC HELPERS ----------------

// Helper: Sync form to Google Sheets
async function syncFormToSheets(form, sheetsUrl) {
  const targetUrl = sheetsUrl || getGoogleSheetsUrl();
  if (!targetUrl || !targetUrl.startsWith('http')) {
    console.warn('[Google Sheets] Cannot sync form: Google Sheets URL is not configured.');
    return { success: false, error: 'Google Sheets URL not configured' };
  }
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'saveForm', data: form, ...form }),
      redirect: 'follow'
    });
    const text = await res.text();
    let result = {};
    try { result = JSON.parse(text); } catch {}
    const success = res.ok && (result.success === true || result.ok === true);
    console.log(`[Google Sheets] Form synced: ${form.slug} [${res.status}]:`, text.substring(0, 100));
    let cleanErr = '';
    if (!success) {
      if (text.includes('<title>') || text.includes('<!DOCTYPE')) {
        const titleMatch = text.match(/<title>([^<]+)<\/title>/i);
        const titleText = titleMatch ? titleMatch[1].trim() : 'Google Error';
        const stripped = text.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        cleanErr = `[${titleText}] ${stripped.substring(0, 160)}`;
      } else {
        cleanErr = result.error || text.substring(0, 120);
      }
    }
    return {
      success,
      error: success ? undefined : `Google Sheets error: ${cleanErr}`,
      text
    };
  } catch (err) {
    console.warn('[Google Sheets] Form sync warning:', err.message);
    return { success: false, error: err.message };
  }
}

// Helper: Sync submission to Google Sheets
async function syncSubmissionToSheets(sub, sheetsUrl) {
  const targetUrl = sheetsUrl || getGoogleSheetsUrl();
  if (!targetUrl || !targetUrl.startsWith('http')) {
    return { success: false, error: 'Valid Google Apps Script Webhook URL is not configured.' };
  }
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'submitFeedback',
        data: sub,
        ...sub
      }),
      redirect: 'follow'
    });
    const text = await res.text();
    let result = {};
    try { result = JSON.parse(text); } catch {}
    const success = res.ok && (result.success === true || result.ok === true);
    console.log(`[Google Sheets] Submission sync ${success ? 'succeeded' : 'failed'} [${res.status}]:`, text.substring(0, 100));
    return {
      success,
      error: success ? undefined : (result.error || `Google Apps Script did not confirm the save (HTTP ${res.status}): ${text.substring(0, 100)}`),
      responseText: text
    };
  } catch (err) {
    console.warn('[Google Sheets] Submission sync error:', err.message);
    return { success: false, error: err.message };
  }
}

// ---------------- NODEMAILER THANK YOU EMAIL SERVICE ----------------

// Helper to create Nodemailer transporter using GMAIL_USER and GMAIL_APP_PASS
function getMailTransporter() {
  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASS || '').replace(/\s+/g, '').trim(); // Remove any spaces from app password
  if (!user || !pass) return null;

  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: user,
      pass: pass
    }
  });
}

// Send automated thank you email asynchronously
async function sendThankYouEmail(submission, formTitle) {
  const toEmail = (submission.user_email || '').trim();
  if (!toEmail || !toEmail.includes('@')) return { success: false, error: 'Invalid email' };

  const transporter = getMailTransporter();
  if (!transporter) {
    console.log('[Email] GMAIL_USER or GMAIL_APP_PASS not set in .env. Skipping confirmation email.');
    return { success: false, error: 'Gmail not configured' };
  }

  const senderUser = (process.env.GMAIL_USER || '').trim();
  const sessionName = formTitle || (submission.form_slug ? `Session /${submission.form_slug}` : 'Investing for Mummies Session');
  const userName = submission.user_name || 'Participant';

  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Thank You for Your Feedback</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f7f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1b3a5f;">
      <table border="0" cellpadding="0" cellspacing="0" width="100%" style="table-layout: fixed; background-color: #f4f7f6; padding: 30px 15px;">
        <tr>
          <td align="center">
            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 580px; background-color: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px rgba(15, 39, 68, 0.08); border: 1px solid #e2ebe9;">
              <!-- Header Brand Banner -->
              <tr>
                <td style="background-color: #0f2744; padding: 32px 30px; text-align: center;">
                  <h1 style="margin: 0; color: #f3c864; font-size: 26px; font-weight: 800; letter-spacing: -0.5px;">IFM's</h1>
                  <h2 style="margin: 4px 0 0 0; color: #ffffff; font-size: 19px; font-weight: 700; letter-spacing: 0.3px;">Investing for Mummies</h2>
                  <p style="margin: 8px 0 0 0; color: #9eb5cc; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 1.5px;">Session Feedback Received</p>
                </td>
              </tr>
              <!-- Body Content -->
              <tr>
                <td style="padding: 35px 30px 25px 30px;">
                  <h3 style="margin: 0 0 16px 0; color: #1b3a5f; font-size: 20px; font-weight: 700;">
                    Dear ${userName},
                  </h3>
                  <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #435467;">
                    Thank you so much for taking the time to share your feedback for <strong>${sessionName}</strong>!
                  </p>
                  <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #435467;">
                    Your inputs and candid thoughts help us continuously refine our content, elevate the learning pace, and deliver impactful sessions for every participant.
                  </p>
                  <!-- Explore & Connect Box -->
                  <div style="background-color: #f7faf9; border: 1px solid #dce8e5; border-radius: 14px; padding: 22px 20px; margin-bottom: 26px; text-align: center;">
                    <p style="margin: 0 0 14px 0; font-size: 15px; font-weight: 600; color: #1b3a5f; line-height: 1.5;">
                      Visit our website to explore more workshops and courses:
                    </p>
                    <div style="margin-bottom: 12px;">
                      <a href="https://www.investingformummies.com/" target="_blank" style="display: inline-block; background-color: #2a9d8f; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 700; padding: 10px 22px; border-radius: 10px; box-shadow: 0 2px 6px rgba(42, 157, 143, 0.25);">
                        Explore More Courses
                      </a>
                    </div>
                    <p style="margin: 0 0 14px 0; font-size: 13px;">
                      <a href="https://www.investingformummies.com/" target="_blank" style="color: #1b3a5f; text-decoration: none; font-weight: 600;">
                        www.investingformummies.com
                      </a>
                    </p>
                    <div style="border-top: 1px solid #e5eee9; margin-top: 14px; padding-top: 14px;">
                      <a href="https://www.instagram.com/investingformummies/" target="_blank" style="color: #c9a54a; text-decoration: none; font-size: 13px; font-weight: 700;">
                        Follow us on Instagram
                      </a>
                    </div>
                  </div>
                  <p style="margin: 0 0 8px 0; font-size: 15px; line-height: 1.6; color: #435467;">
                    Warm regards,
                  </p>
                  <p style="margin: 0; font-size: 16px; font-weight: 700; color: #1b3a5f;">
                    Team Investing for Mummies
                  </p>
                </td>
              </tr>
              <!-- Footer Note -->
              <tr>
                <td style="background-color: #f9fbfb; border-top: 1px solid #eef2f1; padding: 20px 30px; text-align: center; font-size: 12px; color: #8b9ba8; line-height: 1.5;">
                  This is an automated confirmation sent because you submitted feedback on our portal.<br>
                  © ${new Date().getFullYear()} Investing for Mummies. All rights reserved.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  try {
    const sendPromise = transporter.sendMail({
      from: `"Investing for Mummies" <${senderUser}>`,
      to: toEmail,
      subject: `Thank you for your feedback! — ${sessionName}`,
      text: `Dear ${userName},\n\nThank you for sharing your feedback for ${sessionName}!\n\nYour inputs help us continuously improve our sessions.\n\nVisit our website to explore more workshops and courses:\nExplore More Courses: https://www.investingformummies.com/\nwww.investingformummies.com\n\nFollow us on Instagram: https://www.instagram.com/investingformummies/\n\nWarm regards,\nTeam Investing for Mummies`,
      html: htmlContent
    });
    // Protect serverless execution with max 4s timeout
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Email dispatch timed out (4s limit)')), 4000)
    );
    const info = await Promise.race([sendPromise, timeoutPromise]);
    console.log(`[Email] Thank you confirmation email sent to ${toEmail} [ID: ${info.messageId}]`);
    return { success: true, messageId: info.messageId };
  } catch (mailErr) {
    console.warn(`[Email] Failed to send thank you email to ${toEmail}:`, mailErr.message);
    return { success: false, error: mailErr.message };
  }
}

// ---------------- FORMS CRUD (GOOGLE SHEETS AS SOURCE OF TRUTH) ----------------

// List all forms
app.get('/api/forms', async (req, res) => {
  const sheetsUrl = getGoogleSheetsUrl();

  // Fetch live from Google Sheets if configured
  if (sheetsUrl && sheetsUrl.startsWith('http')) {
    try {
      const fetchUrl = sheetsUrl + (sheetsUrl.includes('?') ? '&' : '?') + 'action=getForms&_t=' + Date.now();
      const r = await fetch(fetchUrl, { redirect: 'follow' });
      const data = await r.json();
      if (data && (data.success === true || data.ok === true) && Array.isArray(data.forms)) {
        // Direct synchronization: Google Sheets is the single source of truth!
        inMemoryForms = data.forms;
      }
    } catch (e) {
      console.warn('Google Sheets fetchForms notice:', e.message);
    }
  }

  res.json({ success: true, forms: inMemoryForms });
});

// Get single form by slug
app.get('/api/forms/:slug', async (req, res) => {
  const cleanSlug = req.params.slug.toLowerCase().trim();
  let form = inMemoryForms.find((f) => f.slug.toLowerCase() === cleanSlug);

  if (!form) {
    const sheetsUrl = getGoogleSheetsUrl();
    if (sheetsUrl && sheetsUrl.startsWith('http')) {
      try {
        const fetchUrl = sheetsUrl + (sheetsUrl.includes('?') ? '&' : '?') + 'action=getForms';
        const r = await fetch(fetchUrl, { redirect: 'follow' });
        const data = await r.json();
        if (data.success && Array.isArray(data.forms)) {
          const found = data.forms.find((f) => f.slug.toLowerCase() === cleanSlug);
          if (found) {
            form = found;
            inMemoryForms.push(found);
          }
        }
      } catch (e) {
        console.warn('Google Sheets get single form error:', e.message);
      }
    }
  }

  if (!form) {
    return res.status(404).json({ success: false, error: 'Feedback form not found' });
  }
  res.json({ success: true, form });
});

// Create new feedback form (Admin protected) -> Saves to Google Sheets
app.post('/api/forms', requireAdminAuth, async (req, res) => {
  const { title, slug, description, questions } = req.body;

  if (!title || !title.trim()) {
    return res.status(400).json({ success: false, error: 'Form title is required.' });
  }

  let cleanSlug = (slug || '').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
  if (!cleanSlug) {
    let maxNum = 100;
    inMemoryForms.forEach((f) => {
      const match = (f.slug || '').match(/^ifm-ss(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    });
    cleanSlug = `ifm-ss${maxNum + 1}`;
  }

  // Validate Questions
  if (!Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ success: false, error: 'Questions array is required with at least 1 question.' });
  }

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.question || typeof q.question !== 'string' || !q.question.trim()) {
      return res.status(400).json({ success: false, error: `Question #${i + 1} must have a valid question text.` });
    }
    if (q.type !== 'mcq' && q.type !== 'user_ans' && q.type !== 'rating' && q.type !== 'stars') {
      return res.status(400).json({ success: false, error: `Question #${i + 1} type must be "mcq", "user_ans", or "rating".` });
    }
    if (q.type === 'mcq') {
      if (!Array.isArray(q.options) || q.options.length < 2) {
        return res.status(400).json({ success: false, error: `Question #${i + 1} (mcq) requires an "options" array with at least 2 choices.` });
      }
    }
  }

  if (inMemoryForms.some((f) => f.slug === cleanSlug)) {
    return res.status(400).json({ success: false, error: `Form code "/${cleanSlug}" already exists.` });
  }

  const newForm = {
    id: crypto.randomUUID(),
    slug: cleanSlug,
    title: title.trim(),
    description: description ? description.trim() : '',
    questions,
    is_active: true,
    created_at: new Date().toISOString()
  };

  // Sync to Google Sheets
  const syncRes = await syncFormToSheets(newForm, getGoogleSheetsUrl());
  if (!syncRes?.success) {
    return res.status(502).json({
      success: false,
      error: `Failed to save form to Google Sheets: ${syncRes?.error || 'Unknown response'}`
    });
  }

  inMemoryForms.unshift(newForm);
  broadcastEvent('form_created', newForm);
  res.json({ success: true, form: newForm });
});

// Update feedback form (Admin protected)
app.put('/api/forms/:id', requireAdminAuth, async (req, res) => {
  const { id } = req.params;
  const updates = req.body;

  const index = inMemoryForms.findIndex((f) => f.id === id || f.slug === id);
  if (index !== -1) {
    inMemoryForms[index] = { ...inMemoryForms[index], ...updates, updated_at: new Date().toISOString() };
    await syncFormToSheets(inMemoryForms[index], getGoogleSheetsUrl());
    broadcastEvent('form_updated', inMemoryForms[index]);
    return res.json({ success: true, form: inMemoryForms[index] });
  }

  res.status(404).json({ success: false, error: 'Form not found' });
});

// Delete feedback form (Admin protected) -> Deletes in memory and syncs delete to Google Sheets
app.delete('/api/forms/:id', requireAdminAuth, async (req, res) => {
  const { id } = req.params;
  inMemoryForms = inMemoryForms.filter((f) => f.id !== id && f.slug !== id);
  inMemorySubmissions = inMemorySubmissions.filter((s) => s.form_slug !== id && s.form_id !== id);

  const sheetsUrl = getGoogleSheetsUrl();
  if (sheetsUrl && sheetsUrl.startsWith('http')) {
    try {
      await fetch(sheetsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'deleteForm', id }),
        redirect: 'follow'
      });
    } catch (e) {
      console.warn('Google Sheets deleteForm notice:', e.message);
    }
  }

  broadcastEvent('form_deleted', { id });
  res.json({ success: true });
});

// ---------------- SUBMISSIONS (GOOGLE SHEETS ONLY) ----------------

// Submit Feedback (Public) -> Saves directly to Google Sheets
app.post('/api/submissions', async (req, res) => {
  const { form_id, form_slug, user_name, user_age, user_mobile, user_email, consent_testimonial, consent_updates, answers } = req.body;

  // Validation
  if (!user_name || !user_name.trim()) {
    return res.status(400).json({ success: false, error: 'Full name is required.' });
  }
  if (!user_age || isNaN(Number(user_age))) {
    return res.status(400).json({ success: false, error: 'Valid age is required.' });
  }
  if (!user_mobile || !user_mobile.trim()) {
    return res.status(400).json({ success: false, error: 'Mobile number is required.' });
  }
  if (!user_email || !user_email.trim() || !user_email.includes('@')) {
    return res.status(400).json({ success: false, error: 'Valid email address is required.' });
  }

  // Lookup form
  let actualFormId = form_id;
  const matchedForm = inMemoryForms.find((f) => f.slug.toLowerCase() === (form_slug || '').toLowerCase());
  if (matchedForm) {
    if (matchedForm.is_active === false) {
      return res.status(403).json({ success: false, error: 'This feedback form is currently paused by the organizer.' });
    }
    actualFormId = matchedForm.id;
  }

  if (!actualFormId || actualFormId.length < 10) {
    actualFormId = crypto.randomUUID();
  }

  const starRating = answers?.['q_overall_session_rating'] || answers?.['q_overall_workshop_rating'] || answers?.['q0_rating'] || answers?.['rating'] || '';

  const submission = {
    id: crypto.randomUUID(),
    form_id: actualFormId,
    form_slug: form_slug || '',
    user_name: user_name.trim(),
    user_age: Number(user_age),
    user_mobile: user_mobile.trim(),
    user_email: user_email.trim(),
    rating: starRating ? `${starRating} ⭐` : '',
    consent_testimonial: Boolean(consent_testimonial),
    consent_updates: Boolean(consent_updates),
    answers: answers || {},
    questions: matchedForm?.questions || [],
    created_at: new Date().toISOString()
  };

  // 1. Send automated confirmation email (records status for Google Sheets)
  let emailSent = 'No';
  try {
    const mailResult = await sendThankYouEmail(submission, matchedForm?.title);
    if (mailResult && mailResult.success) {
      emailSent = 'Yes';
    }
  } catch (mailErr) {
    console.warn('[Email] Send error:', mailErr.message);
  }

  submission.email_sent = emailSent;

  // 2. Do not report success until Google Sheets confirms that it stored the row.
  const sheetsUrl = getGoogleSheetsUrl();
  if (!sheetsUrl) {
    return res.status(503).json({ success: false, error: 'Google Sheets is not configured. Your response was not saved; please try again later.' });
  }

  const syncResult = await syncSubmissionToSheets(submission, sheetsUrl);
  if (!syncResult?.success) {
    return res.status(502).json({
      success: false,
      error: syncResult?.error || 'Your response could not be confirmed as saved. Please try again later.'
    });
  }

  inMemorySubmissions.unshift(submission);
  broadcastEvent('new_submission', submission);

  res.json({ success: true, submission });
});

// List Submissions (Admin or by form)
app.get('/api/submissions', requireAdminAuth, async (req, res) => {
  const { slug } = req.query;
  const sheetsUrl = getGoogleSheetsUrl();

  // Fetch live latest submissions from Google Sheets
  if (sheetsUrl && sheetsUrl.startsWith('http')) {
    try {
      const fetchUrl = sheetsUrl + (sheetsUrl.includes('?') ? '&' : '?') + 'action=getSubmissions&_t=' + Date.now();
      const r = await fetch(fetchUrl, { redirect: 'follow' });
      const data = await r.json();
      if (data && (data.success === true || data.ok === true) && Array.isArray(data.submissions)) {
        // Direct synchronization: Google Sheets is the single source of truth!
        inMemorySubmissions = data.submissions;
      }
    } catch (e) {
      console.warn('Google Sheets fetchSubmissions notice:', e.message);
    }
  }

  let subs = inMemorySubmissions;
  if (slug) {
    subs = subs.filter((s) => (s.form_slug || '').toLowerCase() === slug.toLowerCase());
  }

  res.json({ success: true, submissions: subs });
});

// Delete Submission (Admin protected) -> Deletes in memory and syncs delete to Google Sheets
app.delete('/api/submissions/:id', requireAdminAuth, async (req, res) => {
  const { id } = req.params;
  inMemorySubmissions = inMemorySubmissions.filter((s) => s.id !== id);

  const sheetsUrl = getGoogleSheetsUrl();
  if (sheetsUrl && sheetsUrl.startsWith('http')) {
    try {
      await fetch(sheetsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'deleteSubmission', id }),
        redirect: 'follow'
      });
    } catch (e) {
      console.warn('Google Sheets deleteSubmission notice:', e.message);
    }
  }

  broadcastEvent('submission_deleted', { id });
  res.json({ success: true });
});

// ---------------- FRONTEND HTML SERVING ----------------

// 1. Homepage
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 2. Admin Login Page
app.get('/admin/login', (req, res) => {
  if (isAuthenticatedAdmin(req)) {
    return res.redirect('/admin');
  }
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// 3. Admin Logout Route
app.get('/admin/logout', (req, res) => {
  res.setHeader(
    'Set-Cookie',
    'asba_admin_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax'
  );
  res.redirect('/admin/login');
});

// 4. Admin Dashboard (Server-Side Protected: Redirects to /admin/login if not authenticated)
app.get('/admin', (req, res) => {
  if (!isAuthenticatedAdmin(req)) {
    return res.redirect('/admin/login');
  }
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// 3. Dynamic Form Route (e.g. /ifm-ss101)
app.get('/:slug', (req, res, next) => {
  const slug = req.params.slug;
  if (slug.includes('.')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'public', 'form.html'));
});

// Start Server
app.listen(PORT, () => {
  const emailConfigured = Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASS);
  console.log(`\n🚀 Pure Google Sheets Feedback Server running at http://localhost:${PORT}`);
  console.log(`📌 Homepage: http://localhost:${PORT}`);
  console.log(`🔐 Admin:    http://localhost:${PORT}/admin (Passcode: ${ADMIN_AUTH_KEY})`);
  console.log(`📊 Storage:  Google Sheets Only`);
  console.log(`✉️  Mailer:   ${emailConfigured ? `Active (${process.env.GMAIL_USER})` : 'Disabled (Set GMAIL_USER & GMAIL_APP_PASS in .env)'}\n`);
});
