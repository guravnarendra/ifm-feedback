const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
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

// Google Sheets Webhook URL strictly from .env
function getGoogleSheetsUrl() {
  return (process.env.GOOGLE_SHEET_WEBHOOK_URL || '').trim();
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
  res.json({
    success: true,
    config: {
      storage_mode: 'google_sheets',
      google_sheets_configured: Boolean(getGoogleSheetsUrl())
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
      headers: { 'Content-Type': 'application/json' },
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
        error: result.error || `Google Apps Script did not confirm the ping (HTTP ${response.status}). Deploy the current Apps Script code and try again.`
      });
    }

    return res.json({ success: true, message: 'Successfully reached Google Apps Script webhook!' });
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
  if (!targetUrl || !targetUrl.startsWith('http')) return;
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveForm', data: form, ...form }),
      redirect: 'follow'
    });
    const text = await res.text();
    console.log(`[Google Sheets] Form synced: ${form.slug} [${res.status}]:`, text);
  } catch (err) {
    console.warn('[Google Sheets] Form sync warning:', err.message);
  }
}

// Helper: Sync submission to Google Sheets
async function syncSubmissionToSheets(sub, sheetsUrl) {
  const targetUrl = sheetsUrl || getGoogleSheetsUrl();
  if (!targetUrl || !targetUrl.startsWith('http')) return;
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    console.log(`[Google Sheets] Submission sync ${success ? 'succeeded' : 'failed'} [${res.status}]`);
    return {
      success,
      error: success ? undefined : (result.error || `Google Apps Script did not confirm the save (HTTP ${res.status}).`),
      responseText: text
    };
  } catch (err) {
    console.warn('[Google Sheets] Submission sync error:', err.message);
    return { success: false, error: err.message };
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

  inMemoryForms.unshift(newForm);

  // Sync to Google Sheets
  await syncFormToSheets(newForm, getGoogleSheetsUrl());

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
        headers: { 'Content-Type': 'application/json' },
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

  // Do not report success until Google Sheets confirms that it stored the row.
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
        headers: { 'Content-Type': 'application/json' },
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
  console.log(`\n🚀 Pure Google Sheets Feedback Server running at http://localhost:${PORT}`);
  console.log(`📌 Homepage: http://localhost:${PORT}`);
  console.log(`🔐 Admin:    http://localhost:${PORT}/admin (Passcode: ${ADMIN_AUTH_KEY})`);
  console.log(`📊 Storage:  Google Sheets Only\n`);
});
