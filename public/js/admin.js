// ==============================================================================
// ADMIN DASHBOARD JAVASCRIPT LOGIC
// ==============================================================================

const SAMPLE_QUESTIONS_TEMPLATE = [
  {
    "id": "q_overall_workshop_rating",
    "type": "rating",
    "question": "How would you rate the overall session experience?",
    "required": true
  },
  {
    "id": "q1",
    "type": "mcq",
    "question": "How clear and understandable was the session/course content?",
    "options": [
      "Exceptionally Clear",
      "Good & Easy to Follow",
      "Average / Needs Improvement",
      "Difficult to Follow"
    ],
    "required": true
  },
  {
    "id": "q2",
    "type": "msq",
    "question": "Which topics or segments did you find most valuable? (Select all that apply)",
    "options": [
      "Core Concepts & Framework",
      "Real-life Case Studies",
      "Q&A & Interactive Discussion",
      "Actionable Next Steps"
    ],
    "required": true
  },
  {
    "id": "q3",
    "type": "scale",
    "question": "How confident do you feel now about asking questions and making money decisions?",
    "minLabel": "1 = Not confident",
    "maxLabel": "5 = Very confident",
    "required": true
  },
  {
    "id": "q4",
    "type": "user_ans",
    "question": "What was the most impactful or valuable takeaway from the lectures?",
    "required": true
  },
  {
    "id": "q5",
    "type": "user_ans",
    "question": "Any constructive suggestions or improvements for future sessions?",
    "required": false
  }
];

const SQL_SCHEMA_STRING = `-- Feedback Database Schema for Supabase
CREATE TABLE IF NOT EXISTS public.feedback_forms (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_forms_slug ON public.feedback_forms (slug);

CREATE TABLE IF NOT EXISTS public.feedback_submissions (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    form_id TEXT,
    form_slug TEXT NOT NULL,
    user_name TEXT NOT NULL,
    user_age INTEGER NOT NULL,
    user_mobile TEXT NOT NULL,
    user_email TEXT NOT NULL,
    answers JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_submissions_form_slug ON public.feedback_submissions (form_slug);

-- Grant privileges to anon and authenticated roles
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.feedback_forms TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.feedback_submissions TO anon, authenticated, service_role;

ALTER TABLE public.feedback_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read active forms" ON public.feedback_forms;
CREATE POLICY "Allow public read active forms" ON public.feedback_forms FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert forms" ON public.feedback_forms;
CREATE POLICY "Allow public insert forms" ON public.feedback_forms FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update forms" ON public.feedback_forms;
CREATE POLICY "Allow public update forms" ON public.feedback_forms FOR UPDATE USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete forms" ON public.feedback_forms;
CREATE POLICY "Allow public delete forms" ON public.feedback_forms FOR DELETE USING (true);

DROP POLICY IF EXISTS "Allow public insert submissions" ON public.feedback_submissions;
CREATE POLICY "Allow public insert submissions" ON public.feedback_submissions FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read submissions" ON public.feedback_submissions;
CREATE POLICY "Allow public read submissions" ON public.feedback_submissions FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public delete submissions" ON public.feedback_submissions;
CREATE POLICY "Allow public delete submissions" ON public.feedback_submissions FOR DELETE USING (true);`;

let currentAdminKey = localStorage.getItem('asba_admin_key') || '';

function getAdminKey() {
  return currentAdminKey || localStorage.getItem('asba_admin_key') || '';
}
let formsData = [];
let submissionsData = [];
let expandedSubmissionIds = new Set();
let qrInstance = null;

// ================= TOAST NOTIFICATION HELPER =================

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  const bg = type === 'error' ? 'bg-red-600 text-white' : 'bg-zinc-900 text-white';
  toast.className = `${bg} px-4 py-2.5 rounded-2xl shadow-xl text-xs font-semibold flex items-center gap-2 pointer-events-auto transition-all duration-300 transform translate-y-2 opacity-0`;
  toast.innerHTML = `
    <i data-lucide="${type === 'error' ? 'alert-circle' : 'check-circle-2'}" class="w-4 h-4 shrink-0"></i>
    <span>${message}</span>
  `;
  container.appendChild(toast);
  lucide.createIcons();

  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-2', 'opacity-0');
  });

  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// Bulletproof copy helper (works in insecure context, iframe, and plain HTTP)
function copyToClipboard(text, successMessage = 'Copied to clipboard!') {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(successMessage);
    }).catch(() => {
      fallbackCopy(text, successMessage);
    });
  } else {
    fallbackCopy(text, successMessage);
  }
}

function fallbackCopy(text, successMessage) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    document.execCommand('copy');
    showToast(successMessage);
  } catch (err) {
    console.error('Copy fallback failed:', err);
    alert('Unable to copy automatically. Please select text and copy manually.');
  }
  document.body.removeChild(ta);
}

// ================= AUTH MANAGEMENT =================

async function verifyAuth(key) {
  try {
    const res = await fetch('/api/admin/verify');
    if (res.status === 401) return false;
    const data = await res.json();
    return !!data.authenticated;
  } catch (err) {
    console.error('Auth verification error:', err);
    return false;
  }
}

async function checkInitialAuth() {
  try {
    const res = await fetch('/api/admin/verify');
    if (!res.ok) {
      window.location.href = '/admin/login';
      return;
    }
    const data = await res.json();
    if (data.authenticated) {
      initDashboard();
      return;
    }
  } catch (err) {
    console.error('Auth verification error:', err);
  }
  window.location.href = '/admin/login';
}

async function handleAdminLogout() {
  try {
    await fetch('/api/admin/logout', { method: 'POST' });
  } catch (err) {
    console.error('Logout error:', err);
  }
  localStorage.removeItem('asba_admin_key');
  currentAdminKey = '';
  window.location.href = '/admin/login';
}

// ================= DASHBOARD INITIALIZATION =================

async function initDashboard() {
  document.getElementById('originPrefix').textContent = `${window.location.host}/`;
  document.getElementById('sampleJsonSnippet').textContent = JSON.stringify(SAMPLE_QUESTIONS_TEMPLATE, null, 2);
  document.getElementById('sqlSchemaCode').textContent = SQL_SCHEMA_STRING;
  const appsScriptEl = document.getElementById('appsScriptCodeBlock');
  if (appsScriptEl) {
    appsScriptEl.textContent = APPS_SCRIPT_CODE_STRING;
  }

  await loadStorageConfig();
  await checkStatus();
  await loadAllData();

  setupRealtimeEvents();

  // Auto-sync live with Google Sheets every 6 seconds so sheet edits/deletions reflect immediately
  setInterval(() => {
    loadAllDataSilently();
  }, 6000);

  // Slug input live preview
  document.getElementById('formSlugInput').addEventListener('input', (e) => {
    const clean = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    e.target.value = clean;
    document.getElementById('slugPreview').textContent = `${window.location.host}/${clean || 'your-slug'}`;
  });

  lucide.createIcons();
}

async function loadAllData() {
  try {
    const [formsRes, subsRes] = await Promise.all([
      fetch('/api/forms?_t=' + Date.now()).then(r => {
        if (r.status === 401) { window.location.href = '/admin/login'; return { forms: [] }; }
        return r.json();
      }).catch(() => ({ forms: [] })),
      fetch('/api/submissions?_t=' + Date.now(), { headers: { 'x-admin-key': currentAdminKey } }).then(r => {
        if (r.status === 401) { window.location.href = '/admin/login'; return { submissions: [] }; }
        return r.json();
      }).catch(() => ({ submissions: [] }))
    ]);
    formsData = formsRes.forms || [];
    submissionsData = subsRes.submissions || [];
    renderForms();
    renderSubmissions();
    updateStats();
  } catch (err) {
    console.error('Error loading all data:', err);
  }
}

async function loadAllDataSilently() {
  try {
    const [formsRes, subsRes] = await Promise.all([
      fetch('/api/forms?_t=' + Date.now()).then(r => r.json()).catch(() => null),
      fetch('/api/submissions?_t=' + Date.now(), { headers: { 'x-admin-key': currentAdminKey } }).then(r => r.json()).catch(() => null)
    ]);
    if (formsRes && formsRes.success && Array.isArray(formsRes.forms)) {
      formsData = formsRes.forms;
      renderForms();
    }
    if (subsRes && subsRes.success && Array.isArray(subsRes.submissions)) {
      submissionsData = subsRes.submissions;
      renderSubmissions();
    }
    updateStats();
  } catch {}
}

async function refreshFromGoogleSheets(btnEl) {
  const icon = btnEl ? btnEl.querySelector('i, svg') : null;
  if (icon) icon.classList.add('animate-spin');
  try {
    await loadAllData();
    showToast('Synced live with Google Sheets');
  } catch (err) {
    showToast('Sync failed: ' + err.message);
  } finally {
    if (icon) {
      setTimeout(() => icon.classList.remove('animate-spin'), 600);
    }
  }
}

async function checkStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    const badge = document.getElementById('dbStatusBadge');
    if (badge) {
      if (data.googleSheetsConfigured) {
        badge.innerHTML = `<span class="text-emerald-700 font-semibold flex items-center gap-1.5"><i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600"></i> Google Sheets Active (Configured via .env)</span>`;
      } else {
        badge.innerHTML = `<span class="text-amber-700 font-medium flex items-center gap-1.5"><i data-lucide="alert-circle" class="w-4 h-4 text-amber-600"></i> GOOGLE_SHEET_WEBHOOK_URL not set in server .env</span>`;
      }
      lucide.createIcons();
    }
  } catch (err) {
    console.error('Status check error:', err);
  }
}

// ================= SSE REAL-TIME LISTENER =================

function setupRealtimeEvents() {
  if (typeof EventSource === 'undefined') return;

  const eventSource = new EventSource(`/api/events?authKey=${encodeURIComponent(currentAdminKey)}`);
  eventSource.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'new_submission') {
        loadSubmissions();
        playNotificationTone();
        showToast(`New response received from ${msg.payload?.user_name || 'user'}`);
      } else if (msg.type === 'form_created' || msg.type === 'form_updated' || msg.type === 'form_deleted') {
        loadForms();
      }
    } catch (e) {
      console.warn('SSE message parse error:', e);
    }
  };
}

function playNotificationTone() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {}
}

// ================= FORMS CRUD =================

async function loadForms() {
  try {
    const res = await fetch('/api/forms?_t=' + Date.now());
    const data = await res.json();
    if (data.success) {
      formsData = data.forms || [];
      renderForms();
      updateStats();
    }
  } catch (err) {
    console.error('Error loading forms:', err);
  }
}

function renderForms() {
  const container = document.getElementById('formsList');
  const emptyView = document.getElementById('formsEmptyView');
  container.innerHTML = '';

  document.getElementById('formsCountBadge').textContent = formsData.length;
  document.getElementById('statTotalForms').textContent = formsData.length;
  document.getElementById('statActiveForms').textContent = formsData.filter((f) => f.is_active).length;

  if (formsData.length === 0) {
    emptyView.classList.remove('hidden');
    return;
  }
  emptyView.classList.add('hidden');

  const counts = {};
  submissionsData.forEach((s) => {
    const slugKey = (s.form_slug || '').toLowerCase().trim();
    counts[slugKey] = (counts[slugKey] || 0) + 1;
  });

  formsData.forEach((form) => {
    const slugKey = (form.slug || '').toLowerCase().trim();
    const respCount = counts[slugKey] || 0;
    const mcqCount = (form.questions || []).filter((q) => String(q.type || '').trim().toLowerCase() === 'mcq').length;
    const msqCount = (form.questions || []).filter((q) => String(q.type || '').trim().toLowerCase() === 'msq').length;
    const textCount = (form.questions || []).filter((q) => String(q.type || '').trim().toLowerCase() === 'user_ans').length;

    const card = document.createElement('div');
    card.className = 'bg-white border border-zinc-200 rounded-3xl p-5 sm:p-6 shadow-sm hover:border-zinc-300 transition flex flex-col justify-between';

    card.innerHTML = `
      <div>
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="font-mono text-xs px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-700 font-bold border border-indigo-200">
              /${form.slug}
            </span>
            <span id="badge_status_${form.id}" class="text-[11px] font-semibold px-2 py-0.5 rounded-full ${
              form.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-zinc-200 text-zinc-600'
            }">
              ${form.is_active ? 'Active' : 'Paused'}
            </span>
          </div>

          <div class="flex items-center gap-1">
            <!-- PAUSE / PLAY TOGGLE BUTTON -->
            <button
              type="button"
              onclick="toggleFormActive('${form.id}', ${!form.is_active})"
              title="${form.is_active ? 'Click to Pause form submissions' : 'Click to Activate form submissions'}"
              class="p-2 text-zinc-400 hover:text-zinc-600 rounded-xl hover:bg-zinc-100 transition"
            >
              <i data-lucide="${form.is_active ? 'toggle-right' : 'toggle-left'}" class="w-6 h-6 ${form.is_active ? 'text-emerald-500' : 'text-zinc-400'}"></i>
            </button>
            <button
              type="button"
              onclick="openEditFormModal('${form.id}')"
              title="Edit questions JSON / details"
              class="p-2 text-zinc-400 hover:text-zinc-600 rounded-xl hover:bg-zinc-100 transition"
            >
              <i data-lucide="edit-3" class="w-4 h-4"></i>
            </button>
            <button
              type="button"
              onclick="deleteForm('${form.id}', '${form.slug}')"
              title="Delete form"
              class="p-2 text-zinc-400 hover:text-red-500 rounded-xl hover:bg-red-50 transition"
            >
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <h3 class="text-base font-bold text-zinc-900 mt-3">${form.title}</h3>
        ${form.description ? `<p class="text-xs text-zinc-500 mt-1 line-clamp-2">${form.description}</p>` : ''}

        <div class="flex flex-wrap items-center gap-2 mt-4 text-[11px] text-zinc-600">
          <span class="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg">
            <i data-lucide="help-circle" class="w-3.5 h-3.5 text-indigo-500"></i>
            ${(form.questions || []).length} Questions
          </span>
          <span class="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg">
            <i data-lucide="radio" class="w-3.5 h-3.5 text-emerald-500"></i>
            ${mcqCount} MCQ
          </span>
          ${msqCount > 0 ? `
          <span class="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg">
            <i data-lucide="check-square" class="w-3.5 h-3.5 text-teal-600"></i>
            ${msqCount} MSQ
          </span>` : ''}
          <span class="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg">
            <i data-lucide="file-text" class="w-3.5 h-3.5 text-blue-500"></i>
            ${textCount} Open Text
          </span>
        </div>
      </div>

      <div class="mt-5 pt-3 border-t border-zinc-100 flex items-center justify-between gap-2">
        <button
          type="button"
          onclick="filterSubmissionsBySlug('${form.slug}')"
          class="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1"
        >
          <i data-lucide="users" class="w-3.5 h-3.5"></i>
          <span>View Responses (${respCount})</span>
        </button>

        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick="openQrModal('${form.slug}', '${encodeURIComponent(form.title)}')"
            class="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-800 transition"
          >
            <i data-lucide="qr-code" class="w-3.5 h-3.5"></i>
            <span>QR Code</span>
          </button>
          <a
            href="/${form.slug}"
            target="_blank"
            class="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-600 transition"
          >
            <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
            <span>Open</span>
          </a>
        </div>
      </div>
    `;

    container.appendChild(card);
  });

  // Populate form dropdown in submissions tab
  const filterSelect = document.getElementById('submissionFormFilter');
  filterSelect.innerHTML = '<option value="all">All Feedback Forms</option>';
  formsData.forEach((f) => {
    filterSelect.innerHTML += `<option value="${f.slug}">/${f.slug} — ${f.title}</option>`;
  });

  lucide.createIcons();
}

// PAUSE / PLAY TOGGLE HANDLER
async function toggleFormActive(id, newStatus) {
  try {
    const res = await fetch(`/api/forms/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': currentAdminKey
      },
      body: JSON.stringify({ is_active: newStatus })
    });
    const data = await res.json();
    if (data.success) {
      showToast(newStatus ? 'Form submissions activated (Live)' : 'Form submissions paused');
      loadForms();
    } else {
      showToast(data.error || 'Failed to update status', 'error');
    }
  } catch (err) {
    console.error('Update error:', err);
    showToast('Network error while toggling status', 'error');
  }
}

async function deleteForm(id, slug) {
  if (!confirm(`Are you sure you want to delete form "/${slug}"? All associated feedback submissions will also be deleted.`)) {
    return;
  }
  try {
    const res = await fetch(`/api/forms/${id}`, {
      method: 'DELETE',
      headers: { 'x-admin-key': currentAdminKey }
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Form /${slug} deleted`);
      loadForms();
      loadSubmissions();
    } else {
      showToast(data.error || 'Failed to delete form', 'error');
    }
  } catch (err) {
    console.error('Delete error:', err);
    showToast('Network error while deleting form', 'error');
  }
}

// ================= MODAL: CREATE / EDIT FORM =================

let slugCounterOffset = 0;

function getNextIfmSlug() {
  let maxNum = 100;
  if (Array.isArray(formsData)) {
    formsData.forEach((f) => {
      const match = (f.slug || '').match(/^ifm-ss(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    });
  }
  const target = maxNum + 1 + slugCounterOffset;
  slugCounterOffset++;
  const numStr = target < 100 ? String(target).padStart(3, '0') : String(target);
  return `ifm-ss${numStr}`;
}

function generateRandomSlug() {
  const val = getNextIfmSlug();
  const slugInput = document.getElementById('formSlugInput');
  if (slugInput) {
    slugInput.value = val;
    document.getElementById('slugPreview').textContent = `${window.location.host}/${val}`;
  }
  return val;
}

function openCreateFormModal() {
  slugCounterOffset = 0;
  document.getElementById('modalFormHeading').textContent = 'Create New Feedback Form';
  document.getElementById('saveFormBtnText').textContent = 'Create Feedback Form';
  document.getElementById('editingFormId').value = '';
  document.getElementById('formTitleInput').value = '';

  // Auto-generate default slug: ifm-ssXXX
  generateRandomSlug();

  document.getElementById('formSlugInput').disabled = false;
  document.getElementById('formDescInput').value = '';
  document.getElementById('formQuestionsJson').value = JSON.stringify(SAMPLE_QUESTIONS_TEMPLATE, null, 2);
  document.getElementById('editorErrorBox').classList.add('hidden');

  validateQuestionsInput();
  document.getElementById('formEditorModal').classList.remove('hidden');
  lucide.createIcons();
}

function openEditFormModal(id) {
  const form = formsData.find((f) => f.id === id);
  if (!form) return;

  document.getElementById('modalFormHeading').textContent = `Edit Feedback Form (/${form.slug})`;
  document.getElementById('saveFormBtnText').textContent = 'Save Changes';
  document.getElementById('editingFormId').value = form.id;
  document.getElementById('formTitleInput').value = form.title;
  document.getElementById('formSlugInput').value = form.slug;
  document.getElementById('formSlugInput').disabled = true;
  document.getElementById('formDescInput').value = form.description || '';
  document.getElementById('formQuestionsJson').value = JSON.stringify(form.questions, null, 2);
  document.getElementById('editorErrorBox').classList.add('hidden');
  document.getElementById('slugPreview').textContent = `${window.location.host}/${form.slug}`;

  validateQuestionsInput();
  document.getElementById('formEditorModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeFormEditorModal() {
  document.getElementById('formEditorModal').classList.add('hidden');
}

function insertSampleTemplate() {
  document.getElementById('formQuestionsJson').value = JSON.stringify(SAMPLE_QUESTIONS_TEMPLATE, null, 2);
  validateQuestionsInput();
  showToast('Sample questions template inserted');
}

function validateQuestionsInput() {
  const raw = document.getElementById('formQuestionsJson').value.trim();
  const badge = document.getElementById('jsonValidBadge');
  const errorText = document.getElementById('jsonErrorText');
  const saveBtn = document.getElementById('saveFormBtn');

  if (!raw) {
    badge.className = 'text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-medium';
    badge.textContent = 'Empty JSON';
    errorText.textContent = 'Questions JSON cannot be empty.';
    errorText.classList.remove('hidden');
    saveBtn.disabled = true;
    return false;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('Root must be an array of questions: [ { "id": "q1", ... } ]');
    }

    for (let i = 0; i < parsed.length; i++) {
      const q = parsed[i];
      if (!q.question || typeof q.question !== 'string' || !q.question.trim()) {
        throw new Error(`Question #${i + 1} must include a non-empty "question" text.`);
      }
      const qType = String(q.type || '').trim().toLowerCase();
      if (qType !== 'mcq' && qType !== 'msq' && qType !== 'scale' && qType !== 'user_ans' && qType !== 'rating' && qType !== 'stars') {
        throw new Error(`Question #${i + 1} type must be "mcq", "msq", "scale", "user_ans", or "rating". Found "${q.type}".`);
      }
      q.type = qType;
      if (qType === 'mcq' || qType === 'msq') {
        if (!Array.isArray(q.options) || q.options.length < 2) {
          throw new Error(`Question #${i + 1} (${qType}) must have an "options" array with at least 2 choices.`);
        }
      }
    }

    badge.className = 'text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium';
    badge.textContent = `Valid (${parsed.length} Questions)`;
    errorText.classList.add('hidden');
    saveBtn.disabled = false;
    return true;
  } catch (err) {
    badge.className = 'text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-medium';
    badge.textContent = 'Invalid Schema';
    errorText.textContent = err.message;
    errorText.classList.remove('hidden');
    saveBtn.disabled = true;
    return false;
  }
}

// SAVE FORM HANDLER (Directly called by Save Button)
async function handleSaveForm(e) {
  if (e) e.preventDefault();

  const id = document.getElementById('editingFormId').value;
  const title = document.getElementById('formTitleInput').value.trim();
  const slug = document.getElementById('formSlugInput').value.trim();
  const description = document.getElementById('formDescInput').value.trim();
  const rawQuestions = document.getElementById('formQuestionsJson').value.trim();

  const errBox = document.getElementById('editorErrorBox');
  const errText = document.getElementById('editorErrorText');

  if (!title) {
    errText.textContent = 'Please provide a form title.';
    errBox.classList.remove('hidden');
    document.getElementById('formTitleInput').focus();
    return;
  }

  if (!slug) {
    errText.textContent = 'Please specify a URL slug.';
    errBox.classList.remove('hidden');
    document.getElementById('formSlugInput').focus();
    return;
  }

  if (!validateQuestionsInput()) {
    errText.textContent = 'Please fix the JSON schema errors before saving.';
    errBox.classList.remove('hidden');
    return;
  }

  const questions = JSON.parse(rawQuestions);
  const saveBtn = document.getElementById('saveFormBtn');
  saveBtn.disabled = true;
  saveBtn.innerHTML = '<span>Saving...</span>';

  try {
    let res;
    if (id) {
      // Update
      res = await fetch(`/api/forms/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': currentAdminKey
        },
        body: JSON.stringify({ title, description, questions })
      });
    } else {
      // Create
      res = await fetch('/api/forms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': currentAdminKey
        },
        body: JSON.stringify({ title, slug, description, questions })
      });
    }

    const data = await res.json();
    if (!data.success) {
      errText.textContent = data.error || 'Failed to save form.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4"></i><span>Save Form</span>';
      lucide.createIcons();
      return;
    }

    showToast(id ? 'Form updated successfully' : 'New feedback form created!');
    closeFormEditorModal();
    loadForms();
  } catch (err) {
    console.error('Save error:', err);
    errText.textContent = 'A network error occurred while saving.';
    errBox.classList.remove('hidden');
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4"></i><span>Save Form</span>';
    lucide.createIcons();
  }
}

// ================= MODAL: JSON FORMAT GUIDE =================

function openJsonGuideModal() {
  document.getElementById('jsonGuideModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeJsonGuideModal() {
  document.getElementById('jsonGuideModal').classList.add('hidden');
}

// COPY TEMPLATE JSON
function copySampleJson() {
  const jsonStr = JSON.stringify(SAMPLE_QUESTIONS_TEMPLATE, null, 2);
  copyToClipboard(jsonStr, 'Sample JSON Template copied to clipboard!');

  const btn = document.getElementById('copyJsonBtnText');
  if (btn) {
    btn.textContent = 'Copied!';
    setTimeout(() => {
      btn.textContent = 'Copy Template';
    }, 2000);
  }
}

// ================= MODAL: QR CODE =================

function openQrModal(slug, encodedTitle) {
  const title = decodeURIComponent(encodedTitle);
  const fullUrl = `${window.location.protocol}//${window.location.host}/${slug}`;

  document.getElementById('qrSlugLabel').textContent = `/${slug}`;
  document.getElementById('qrFormTitle').textContent = title;
  document.getElementById('qrUrlText').textContent = fullUrl;
  document.getElementById('qrOpenLink').href = `/${slug}`;

  const container = document.getElementById('qrCodeContainer');
  container.innerHTML = '';
  qrInstance = new QRCode(container, {
    text: fullUrl,
    width: 220,
    height: 220,
    colorDark: '#09090b',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.H
  });

  document.getElementById('qrModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeQrModal() {
  document.getElementById('qrModal').classList.add('hidden');
}

function copyQrLink() {
  const text = document.getElementById('qrUrlText').textContent;
  copyToClipboard(text, 'Feedback URL copied to clipboard!');
}

function downloadQrImage() {
  const container = document.getElementById('qrCodeContainer');
  const img = container.querySelector('img') || container.querySelector('canvas');
  if (!img) return;

  const slug = document.getElementById('qrSlugLabel').textContent.replace(/^\/+/, '');
  let link = document.createElement('a');
  link.download = `QR-${slug}.png`;

  if (img.tagName.toLowerCase() === 'img') {
    link.href = img.src;
  } else {
    link.href = img.toDataURL('image/png');
  }
  link.click();
  showToast('QR Code downloaded (.png)');
}

// ================= MODAL: SQL SCHEMA =================

function openSqlSchemaModal() {
  document.getElementById('sqlModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeSqlSchemaModal() {
  document.getElementById('sqlModal').classList.add('hidden');
}

function copySqlSchema() {
  copyToClipboard(SQL_SCHEMA_STRING, 'Supabase SQL Schema copied!');
}

// ================= SUBMISSIONS MANAGEMENT (ROW LEVEL + CLICK TO EXPAND) =================

async function loadSubmissions() {
  try {
    const res = await fetch('/api/submissions?_t=' + Date.now(), { headers: { 'x-admin-key': currentAdminKey } });
    const data = await res.json();
    if (data.success) {
      submissionsData = data.submissions || [];
      renderForms(); // Re-render forms cards to update View Responses (N)
      renderSubmissions();
      updateStats();
    }
  } catch (err) {
    console.error('Error loading submissions:', err);
  }
}

// Toggle expansion of individual submission card
function toggleSubmissionDetails(subId) {
  if (expandedSubmissionIds.has(subId)) {
    expandedSubmissionIds.delete(subId);
  } else {
    expandedSubmissionIds.add(subId);
  }
  renderSubmissions();
}

function renderSubmissions() {
  const container = document.getElementById('submissionsList');
  const emptyView = document.getElementById('submissionsEmptyView');
  const selectedSlug = document.getElementById('submissionFormFilter').value;
  const search = document.getElementById('submissionSearchInput').value.toLowerCase().trim();

  document.getElementById('subsCountBadge').textContent = submissionsData.length;
  document.getElementById('statTotalSubmissions').textContent = submissionsData.length;

  const filtered = submissionsData.filter((s) => {
    if (selectedSlug !== 'all' && s.form_slug.toLowerCase() !== selectedSlug.toLowerCase()) {
      return false;
    }
    if (search) {
      return (
        s.user_name.toLowerCase().includes(search) ||
        s.user_email.toLowerCase().includes(search) ||
        s.user_mobile.includes(search) ||
        s.form_slug.toLowerCase().includes(search)
      );
    }
    return true;
  });

  container.innerHTML = '';
  if (filtered.length === 0) {
    emptyView.classList.remove('hidden');
    return;
  }
  emptyView.classList.add('hidden');

  const formsMap = new Map(formsData.map((f) => [f.slug, f]));

  filtered.forEach((sub) => {
    const form = formsMap.get(sub.form_slug);
    const isExpanded = expandedSubmissionIds.has(sub.id);
    const answerKeysCount = Object.keys(sub.answers || {}).length;

    const rowWrapper = document.createElement('div');
    rowWrapper.className = 'bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden transition hover:border-zinc-300';

    // Build the Question answers if expanded
    let answersHtml = '';
    if (isExpanded) {
      if (form && Array.isArray(form.questions)) {
        answersHtml = form.questions.map((q, idx) => {
          const val = sub.answers?.[q.id] || sub.answers?.[q.question] || 'No answer provided';
          const qType = String(q.type || '').trim().toLowerCase();
          const isMcq = qType === 'mcq';
          const isMsq = qType === 'msq';
          const isScale = qType === 'scale';
          const isRating = qType === 'rating' || qType === 'stars';
          const msqItems = isMsq && val !== 'No answer provided'
            ? String(val).split(',').map((s) => s.trim()).filter(Boolean)
            : [];
          return `
            <div class="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80 text-xs">
              <div class="flex items-center gap-1.5 font-semibold text-zinc-700 mb-1">
                <i data-lucide="${isRating ? 'star' : isScale ? 'sliders-horizontal' : isMsq ? 'check-square' : isMcq ? 'radio' : 'file-text'}" class="w-3.5 h-3.5 ${isRating ? 'text-amber-500 fill-amber-500' : isScale ? 'text-indigo-500' : isMsq ? 'text-teal-600' : isMcq ? 'text-emerald-500' : 'text-blue-500'} shrink-0"></i>
                <span class="text-zinc-500">Q${idx + 1}:</span>
                <span class="text-zinc-900">${q.question}</span>
              </div>
              <div class="mt-1.5 pl-5">
                ${
                  isRating
                    ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold border border-amber-200 text-xs"><i data-lucide="star" class="w-3.5 h-3.5 fill-amber-500 text-amber-500"></i> ${val} Star${val == '1' ? '' : 's'}</span>`
                    : isScale
                    ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 font-bold border border-indigo-200 text-xs">${val} / 5</span>`
                    : isMsq && msqItems.length > 0
                    ? `<div class="flex flex-wrap gap-1.5">${msqItems.map((item) => `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 text-teal-800 font-bold border border-teal-200 text-xs"><i data-lucide="check" class="w-3 h-3"></i> ${item}</span>`).join('')}</div>`
                    : isMcq
                    ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 text-xs"><i data-lucide="check" class="w-3 h-3"></i> ${val}</span>`
                    : `<span class="font-semibold text-zinc-900 block leading-relaxed">${val}</span>`
                }
              </div>
            </div>
          `;
        }).join('');
      } else {
        answersHtml = Object.entries(sub.answers || {}).map(([k, v]) => `
          <div class="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80 text-xs">
            <div class="text-zinc-500 font-mono text-[11px] font-semibold">${k}</div>
            <div class="font-bold text-zinc-900 mt-1">${v}</div>
          </div>
        `).join('');
      }
    }

    const ratingVal = sub.rating || sub.answers?.['q_overall_session_rating'] || sub.answers?.['q_overall_workshop_rating'] || sub.answers?.['rating'] || '';
    const ratingBadge = ratingVal
      ? `<span class="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold border border-amber-200/80 flex items-center gap-1">⭐ ${ratingVal.includes('⭐') ? ratingVal : ratingVal + ' ⭐'}</span>`
      : '';
    const testimonialBadge = sub.consent_testimonial
      ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">Testimonial: Yes</span>`
      : '';
    const emailBadge = sub.email_sent === 'Yes'
      ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200">Email: Sent</span>`
      : sub.email_sent === 'No'
      ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 font-semibold border border-zinc-200">Email: No</span>`
      : '';

    // COMPACT ROW LEVEL (Matches the user's uploaded image exactly)
    rowWrapper.innerHTML = `
      <div
        onclick="toggleSubmissionDetails('${sub.id}')"
        class="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5 cursor-pointer transition select-none ${
          isExpanded ? 'bg-indigo-50/40 border-b border-zinc-200' : 'hover:bg-zinc-50/70'
        }"
      >
        <div class="flex items-center gap-3.5">
          <!-- User Avatar Initial -->
          <div class="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold text-sm shadow-sm shrink-0">
            ${sub.user_name.charAt(0).toUpperCase()}
          </div>

          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h4 class="text-sm font-bold text-zinc-900">${sub.user_name}</h4>
              <span class="text-xs px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 font-medium">Age: ${sub.user_age}</span>
              <span class="text-xs px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-mono font-semibold">/${sub.form_slug}</span>
              ${ratingBadge}
              ${testimonialBadge}
              ${emailBadge}
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 mt-1">
              <span class="flex items-center gap-1 min-w-0"><i data-lucide="mail" class="w-3.5 h-3.5 shrink-0"></i> <span class="truncate max-w-[160px] sm:max-w-xs">${sub.user_email}</span></span>
              <span class="flex items-center gap-1 shrink-0"><i data-lucide="phone" class="w-3.5 h-3.5"></i> ${sub.user_mobile}</span>
              <span class="flex items-center gap-1 shrink-0"><i data-lucide="calendar" class="w-3.5 h-3.5"></i> ${new Date(sub.created_at).toLocaleString()}</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2.5">
          <!-- Click to view details button / chevron -->
          <div class="flex items-center gap-1 text-xs font-semibold ${isExpanded ? 'text-indigo-600' : 'text-zinc-500'}">
            <span>${isExpanded ? 'Hide Details' : 'View Answers'}</span>
            <i data-lucide="${isExpanded ? 'chevron-up' : 'chevron-down'}" class="w-4 h-4"></i>
          </div>

          <!-- Delete submission button (stop propagation so row doesn't toggle) -->
          <button
            type="button"
            onclick="event.stopPropagation(); deleteSubmission('${sub.id}');"
            title="Delete this submission"
            class="p-1.5 text-zinc-400 hover:text-red-500 rounded-lg hover:bg-red-50 transition"
          >
            <i data-lucide="trash-2" class="w-4 h-4"></i>
          </button>
        </div>
      </div>

      <!-- EXPANDED DETAILED ANSWERS -->
      ${
        isExpanded
          ? `
          <div class="p-5 bg-white space-y-3 animate-in fade-in duration-150">
            <div class="flex items-center justify-between pb-2 border-b border-zinc-100">
              <p class="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Detailed Feedback Responses (${answerKeysCount} questions answered):
              </p>
              <span class="text-[11px] text-zinc-500 font-mono">Form: /${sub.form_slug}</span>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              ${answersHtml}
            </div>
          </div>
        `
          : ''
      }
    `;

    container.appendChild(rowWrapper);
  });

  lucide.createIcons();
}

function filterSubmissions() {
  renderSubmissions();
}

function filterSubmissionsBySlug(slug) {
  document.getElementById('submissionFormFilter').value = slug;
  switchTab('submissions');
  renderSubmissions();
}

async function deleteSubmission(id) {
  if (!confirm('Are you sure you want to delete this submission?')) return;
  try {
    const res = await fetch(`/api/submissions/${id}`, {
      method: 'DELETE',
      headers: { 'x-admin-key': currentAdminKey }
    });
    const data = await res.json();
    if (data.success) {
      showToast('Submission deleted');
      expandedSubmissionIds.delete(id);
      loadSubmissions();
    } else {
      showToast(data.error || 'Failed to delete submission', 'error');
    }
  } catch (err) {
    console.error('Delete error:', err);
    showToast('Network error while deleting submission', 'error');
  }
}

function exportSubmissionsCSV() {
  if (submissionsData.length === 0) {
    alert('No submissions to export.');
    return;
  }

  const selectedSlug = document.getElementById('submissionFormFilter').value;
  const filtered = selectedSlug === 'all'
    ? submissionsData
    : submissionsData.filter((s) => s.form_slug.toLowerCase() === selectedSlug.toLowerCase());

  const qKeys = new Set();
  filtered.forEach((s) => {
    Object.keys(s.answers || {}).forEach((k) => qKeys.add(k));
  });

  const headers = ['Submission ID', 'Form Slug', 'Name', 'Age', 'Mobile', 'Email', 'Submitted At', ...Array.from(qKeys)];
  const rows = filtered.map((s) => [
    `"${s.id}"`,
    `"${s.form_slug}"`,
    `"${s.user_name.replace(/"/g, '""')}"`,
    s.user_age,
    `"${s.user_mobile}"`,
    `"${s.user_email}"`,
    `"${new Date(s.created_at).toLocaleString()}"`,
    ...Array.from(qKeys).map((k) => `"${(s.answers?.[k] || '').replace(/"/g, '""')}"`)
  ]);

  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `feedback-submissions-${selectedSlug}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Submissions CSV downloaded');
}

// ================= TABS SWITCH =================

function switchTab(tab) {
  const formsContent = document.getElementById('formsTabContent');
  const subsContent = document.getElementById('submissionsTabContent');
  const tabFormsBtn = document.getElementById('tabFormsBtn');
  const tabSubsBtn = document.getElementById('tabSubmissionsBtn');

  if (tab === 'forms') {
    formsContent.classList.remove('hidden');
    subsContent.classList.add('hidden');
    tabFormsBtn.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white shadow-sm transition';
    tabSubsBtn.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-white text-zinc-600 hover:text-zinc-900 border border-zinc-200 transition flex items-center gap-1.5';
  } else {
    formsContent.classList.add('hidden');
    subsContent.classList.remove('hidden');
    tabFormsBtn.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-white text-zinc-600 hover:text-zinc-900 border border-zinc-200 transition';
    tabSubsBtn.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white shadow-sm transition flex items-center gap-1.5';
    renderSubmissions();
  }
}

function updateStats() {
  document.getElementById('statTotalForms').textContent = formsData.length;
  document.getElementById('statActiveForms').textContent = formsData.filter((f) => f.is_active).length;
  document.getElementById('statTotalSubmissions').textContent = submissionsData.length;
}

// ================= STORAGE DESTINATION SWITCHER & GOOGLE SHEETS =================

const APPS_SCRIPT_CODE_STRING = `/**
 * ==============================================================================
 * FEEDBACK APP - GOOGLE APPS SCRIPT (script.gs)
 * ==============================================================================
 * Multi-Sheet Database in Google Sheets with Professional Table Styling:
 * 1. "Submissions" Tab:
 *    - Submission ID, Form Code, ⭐ Overall Rating, Full Name, Age, Mobile Number,
 *      Email Address, Testimonial Consent, Marketing Updates, Submission Date, Status
 * 2. "Answers" Tab:
 *    - Submission ID, Form Code, Student Name, ⭐ Q1 Rating, Q2..Q10, Recorded Date
 * 3. "Forms" Tab:
 *    - Form ID, Form Slug, Course / Form Title, Status (Active), Total Questions, Last Updated
 * 4. "Questions" Tab:
 *    - Form ID, Form Slug, Questions JSON, Last Updated
 *
 * HOW TO DEPLOY:
 * 1. Open your Google Sheet -> Click Extensions -> Apps Script
 * 2. Delete ALL existing code in the editor and PASTE this ENTIRE file.
 * 3. Click "Deploy" (top right) -> "New deployment"
 * 4. Click the Gear icon -> Select "Web app"
 * 5. Set "Execute as": "Me"
 * 6. Set "Who has access": "Anyone" (MUST be Anyone)
 * 7. Click "Deploy", authorize permissions, and COPY the Web App URL!
 * 8. Put that URL in your .env as GOOGLE_SHEET_WEBHOOK_URL
 * ==============================================================================
 */

// Global Sheet Headers (Clean, Professional Title Case)
var SUBMISSIONS_HEADERS = [
  "Submission ID",
  "Form Code",
  "⭐ Overall Rating",
  "Full Name",
  "Age",
  "Mobile Number",
  "Email Address",
  "Testimonial Consent",
  "Marketing Updates",
  "Submission Date",
  "Status"
];

var ANSWERS_HEADERS = [
  "Submission ID",
  "Form Code",
  "Student Name",
  "⭐ Q1 (Rating)",
  "Q2 Response",
  "Q3 Response",
  "Q4 Response",
  "Q5 Response",
  "Q6 Response",
  "Q7 Response",
  "Q8 Response",
  "Q9 Response",
  "Q10 Response",
  "Recorded Date"
];

var FORMS_HEADERS = [
  "Form ID",
  "Form Slug",
  "Course / Form Title",
  "Status (Active)",
  "Total Questions",
  "Last Updated"
];

var QUESTIONS_HEADERS = [
  "Form ID",
  "Form Slug",
  "Questions JSON",
  "Last Updated"
];

function doPost(e) {
  var lock = LockService.getScriptLock();
  
  // Wait up to 30 seconds to acquire exclusive write lock (zero collision / zero overwrite)
  try {
    lock.waitLock(30000);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      ok: false,
      error: "Server busy. Could not acquire script lock: " + err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var payload = {};
    try {
      payload = JSON.parse(raw);
    } catch (parseErr) {
      payload = {};
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = payload.action || "";

    // 1. Connection Ping Test
    if (action === "ping") {
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        message: "Google Apps Script Webhook is active, connected, and styled!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. Save Feedback Form (action: "saveForm")
    if (action === "saveForm") {
      var formData = payload.data || payload;
      var formsSheet = getOrCreateStyledSheet(ss, "Forms", FORMS_HEADERS, "#0F2744");
      var questionsSheet = getOrCreateStyledSheet(ss, "Questions", QUESTIONS_HEADERS, "#0F2744");

      var slug = (formData.slug || "").toString().toLowerCase().trim();
      var formId = formData.id || Utilities.getUuid();
      var questionsList = Array.isArray(formData.questions) ? formData.questions : [];
      var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "GMT+5:30", "yyyy-MM-dd HH:mm:ss");

      upsertByFirstColumn(formsSheet, formId, [
        formId,
        slug,
        formData.title || "Untitled Form",
        formData.is_active !== false ? "Active" : "Paused",
        questionsList.length,
        nowStr
      ]);

      var questionsJson = typeof formData.questions === "object" ? JSON.stringify(formData.questions) : (formData.questions || "[]");
      upsertByFirstColumn(questionsSheet, formId, [
        formId,
        slug,
        questionsJson,
        nowStr
      ]);

      SpreadsheetApp.flush();

      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        message: "Form saved and styled in Google Sheets successfully!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3. Save Feedback Submission (action: "submitFeedback")
    var sub = payload.data || payload;
    if (sub && (sub.user_name || sub.form_slug || action === "submitFeedback")) {
      var subsSheet = getOrCreateStyledSheet(ss, "Submissions", SUBMISSIONS_HEADERS, "#1B3A5F");
      var answersSheet = getOrCreateStyledSheet(ss, "Answers", ANSWERS_HEADERS, "#1B3A5F");

      var submissionId = sub.id || Utilities.getUuid();

      // Avoid duplicate rows if retry happened
      var existingIds = subsSheet.getLastRow() > 1
        ? subsSheet.getRange(2, 1, subsSheet.getLastRow() - 1, 1).getValues().map(function(row) { return String(row[0]); })
        : [];
      if (existingIds.indexOf(String(submissionId)) >= 0) {
        return ContentService.createTextOutput(JSON.stringify({
          success: true,
          ok: true,
          message: "Submission already recorded in Google Sheets."
        })).setMimeType(ContentService.MimeType.JSON);
      }

      var formSlug = (sub.form_slug || "").toString().trim();
      var answers = sub.answers && typeof sub.answers === "object" ? sub.answers : {};
      var questionList = Array.isArray(sub.questions) ? sub.questions : [];
      var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "GMT+5:30", "yyyy-MM-dd HH:mm:ss");

      // Extract star rating cleanly
      var rawRating = sub.rating || answers["q_overall_session_rating"] || answers["q_overall_workshop_rating"] || answers["q0_rating"] || answers["rating"] || "";
      var formattedRating = "";
      if (rawRating) {
        var ratingNum = parseInt(rawRating, 10);
        if (!isNaN(ratingNum) && ratingNum >= 1 && ratingNum <= 5) {
          formattedRating = ratingNum + " ⭐ (" + getRatingLabel(ratingNum) + ")";
        } else {
          formattedRating = String(rawRating);
        }
      }

      // Consents
      var consentTestimonial = (sub.consent_testimonial === true || sub.consent_testimonial === "true" || answers["consent_testimonial"] === "Yes") ? "Yes" : "No";
      var consentUpdates = (sub.consent_updates === true || sub.consent_updates === "true" || answers["consent_updates"] === "Yes") ? "Yes" : "No";

      // Append Row to Submissions Sheet
      var submissionRow = [
        submissionId,
        formSlug,
        formattedRating,
        sub.user_name || "",
        sub.user_age || "",
        sub.user_mobile || "",
        sub.user_email || "",
        consentTestimonial,
        consentUpdates,
        nowStr,
        "Recorded"
      ];

      subsSheet.appendRow(submissionRow);
      formatDataRow(subsSheet, subsSheet.getLastRow(), submissionRow.length);

      // Append Row to Answers Sheet
      var answerRow = [
        submissionId,
        formSlug,
        sub.user_name || ""
      ];

      // Q1 to Q10 columns
      for (var qIndex = 1; qIndex <= 10; qIndex++) {
        var question = questionList[qIndex - 1];
        var value = "";
        if (question) {
          value = answers[String(question.id)];
        }
        if (value === undefined || value === null || value === "") {
          value = answers["q" + qIndex];
        }
        // If this was the rating question, format with star
        if (qIndex === 1 && !value && rawRating) {
          value = formattedRating;
        }
        answerRow.push(value === undefined || value === null ? "" : String(value));
      }
      answerRow.push(nowStr);

      answersSheet.appendRow(answerRow);
      formatDataRow(answersSheet, answersSheet.getLastRow(), answerRow.length);

      SpreadsheetApp.flush();

      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        message: "Feedback response recorded and styled in Google Sheets successfully!"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 4. Delete Feedback Form (action: "deleteForm")
    if (action === "deleteForm") {
      var targetId = (payload.id || payload.slug || "").toString().toLowerCase().trim();
      var formsSheet = ss.getSheetByName("Forms");
      if (formsSheet) {
        var fData = formsSheet.getDataRange().getValues();
        for (var fi = fData.length - 1; fi >= 1; fi--) {
          var fId = String(fData[fi][0] || "").toLowerCase().trim();
          var fSlug = String(fData[fi][1] || "").toLowerCase().trim();
          if (fId === targetId || fSlug === targetId) {
            formsSheet.deleteRow(fi + 1);
          }
        }
      }
      var questionsSheet = ss.getSheetByName("Questions");
      if (questionsSheet) {
        var qData = questionsSheet.getDataRange().getValues();
        for (var qi = qData.length - 1; qi >= 1; qi--) {
          var qId = String(qData[qi][0] || "").toLowerCase().trim();
          var qSlug = String(qData[qi][1] || "").toLowerCase().trim();
          if (qId === targetId || qSlug === targetId) {
            questionsSheet.deleteRow(qi + 1);
          }
        }
      }
      SpreadsheetApp.flush();
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        message: "Form deleted from Google Sheets."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 5. Delete Submission (action: "deleteSubmission")
    if (action === "deleteSubmission") {
      var targetSubId = (payload.id || "").toString().trim();
      var subsSheet = ss.getSheetByName("Submissions") || ss.getActiveSheet();
      if (subsSheet) {
        var sData = subsSheet.getDataRange().getValues();
        for (var si = sData.length - 1; si >= 1; si--) {
          if (String(sData[si][0] || "").trim() === targetSubId) {
            subsSheet.deleteRow(si + 1);
          }
        }
      }
      var answersSheet = ss.getSheetByName("Answers");
      if (answersSheet) {
        var aData = answersSheet.getDataRange().getValues();
        for (var ai = aData.length - 1; ai >= 1; ai--) {
          if (String(aData[ai][0] || "").trim() === targetSubId) {
            answersSheet.deleteRow(ai + 1);
          }
        }
      }
      SpreadsheetApp.flush();
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        message: "Submission deleted from Google Sheets."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      success: true,
      ok: true,
      message: "Action processed successfully."
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      ok: false,
      error: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "";
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. Fetch Submissions for Admin Dashboard
  if (action === "getSubmissions") {
    var subsSheet = ss.getSheetByName("Submissions") || ss.getActiveSheet();
    var data = subsSheet.getDataRange().getValues();
    if (data.length <= 1) {
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        submissions: []
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var headerRow = data[0].map(function(h) { return String(h).toLowerCase().replace(/[^a-z0-9]/g, ''); });
    var colMap = {
      id: findColIndex(headerRow, ["submissionid", "subid", "id"]),
      slug: findColIndex(headerRow, ["formcode", "formslug", "slug"]),
      rating: findColIndex(headerRow, ["overallrating", "rating", "stars"]),
      name: findColIndex(headerRow, ["fullname", "name", "studentname"]),
      age: findColIndex(headerRow, ["age"]),
      mobile: findColIndex(headerRow, ["mobilenumber", "mobile", "phone"]),
      email: findColIndex(headerRow, ["emailaddress", "email"]),
      testimonial: findColIndex(headerRow, ["testimonialconsent", "testimonial"]),
      updates: findColIndex(headerRow, ["marketingupdates", "updates"]),
      date: findColIndex(headerRow, ["submissiondate", "submitteddate", "date", "createdat"])
    };

    var rows = [];
    var answersBySubmission = getAnswersBySubmission(ss);

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      var subId = colMap.id >= 0 ? r[colMap.id] : r[0];
      var slug = colMap.slug >= 0 ? r[colMap.slug] : r[1];
      var rating = colMap.rating >= 0 ? r[colMap.rating] : "";

      rows.unshift({
        id: subId,
        form_id: slug,
        form_slug: slug,
        rating: rating,
        user_name: colMap.name >= 0 ? r[colMap.name] : r[3] || "",
        user_age: colMap.age >= 0 ? r[colMap.age] : r[4] || "",
        user_mobile: colMap.mobile >= 0 ? r[colMap.mobile] : r[5] || "",
        user_email: colMap.email >= 0 ? r[colMap.email] : r[6] || "",
        consent_testimonial: colMap.testimonial >= 0 ? (r[colMap.testimonial] === "Yes") : false,
        consent_updates: colMap.updates >= 0 ? (r[colMap.updates] === "Yes") : false,
        created_at: colMap.date >= 0 ? r[colMap.date] : "",
        answers: answersBySubmission[String(subId)] || {}
      });
    }

    return ContentService.createTextOutput(JSON.stringify({
      success: true,
      ok: true,
      submissions: rows
    })).setMimeType(ContentService.MimeType.JSON);
  }

  // 2. Fetch Forms
  if (action === "getForms") {
    var formsSheet = ss.getSheetByName("Forms");
    if (!formsSheet) {
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        ok: true,
        forms: []
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var fData = formsSheet.getDataRange().getValues();
    var questionsByForm = getQuestionsByForm(ss);
    var formsList = [];
    for (var j = 1; j < fData.length; j++) {
      var fr = fData[j];
      var formId = fr[0];
      var slug = fr[1];
      var q = questionsByForm[String(formId)] || questionsByForm[String(slug)] || [];
      formsList.unshift({
        id: formId,
        slug: slug,
        title: fr[2],
        questions: q,
        description: "",
        is_active: String(fr[3]).toLowerCase() !== "paused" && fr[3] !== false,
        created_at: fr[5] || ""
      });
    }

    return ContentService.createTextOutput(JSON.stringify({
      success: true,
      ok: true,
      forms: formsList
    })).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(JSON.stringify({
    success: true,
    ok: true,
    message: "Google Apps Script Webhook is live and healthy!"
  })).setMimeType(ContentService.MimeType.JSON);
}

// ================= STYLING & HELPER UTILITIES =================

/**
 * Creates or formats a sheet tab with professional header styles, freeze pane, and auto widths.
 */
function getOrCreateStyledSheet(ss, sheetName, headers, headerBgColor) {
  var sheet = ss.getSheetByName(sheetName);
  var isNew = false;
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    isNew = true;
  }

  var lastRow = sheet.getLastRow();
  if (lastRow === 0 || isNew) {
    sheet.appendRow(headers);
  } else {
    // If headers exist, update the header row to modern professional labels
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // Header row visual styling
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange
    .setBackground(headerBgColor || "#1B3A5F")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setFontSize(11)
    .setFontFamily("Arial")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);

  sheet.setRowHeight(1, 38);
  sheet.setFrozenRows(1);

  // Set appropriate column widths
  for (var col = 1; col <= headers.length; col++) {
    sheet.autoResizeColumn(col);
    var width = sheet.getColumnWidth(col);
    if (width < 130) {
      sheet.setColumnWidth(col, 140);
    }
  }

  // Enable alternating colors if available
  try {
    var range = sheet.getDataRange();
    if (range.getNumRows() > 1 && sheet.getBandings().length === 0) {
      range.applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY);
    }
  } catch (bandErr) {}

  return sheet;
}

/**
 * Formats a newly appended data row with clean font, row height, and alignment.
 */
function formatDataRow(sheet, rowIndex, numCols) {
  try {
    sheet.setRowHeight(rowIndex, 28);
    var rowRange = sheet.getRange(rowIndex, 1, 1, numCols);
    rowRange
      .setFontSize(10)
      .setFontFamily("Arial")
      .setVerticalAlignment("middle");
  } catch (e) {}
}

function getRatingLabel(val) {
  var map = { 1: "Poor", 2: "Fair", 3: "Good", 4: "Very Good", 5: "Outstanding" };
  return map[val] || (val + " Stars");
}

function findColIndex(headerRow, candidates) {
  for (var c = 0; c < candidates.length; c++) {
    var idx = headerRow.indexOf(candidates[c]);
    if (idx >= 0) return idx;
  }
  return -1;
}

function getAnswersBySubmission(ss) {
  var sheet = ss.getSheetByName("Answers");
  if (!sheet || sheet.getLastRow() < 2) return {};
  var numCols = Math.min(sheet.getLastColumn(), 14);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, numCols).getValues();
  var answersBySubmission = {};
  values.forEach(function(row) {
    var id = String(row[0]);
    var answers = {};
    for (var i = 3; i < numCols - 1; i++) {
      if (row[i] !== "") answers["q" + (i - 2)] = row[i];
    }
    answersBySubmission[id] = answers;
  });
  return answersBySubmission;
}

function getQuestionsByForm(ss) {
  var sheet = ss.getSheetByName("Questions");
  if (!sheet || sheet.getLastRow() < 2) return {};
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues();
  var result = {};
  rows.forEach(function(row) {
    var key = String(row[0]);
    var jsonStr = row[2] || row[1];
    try {
      result[key] = JSON.parse(jsonStr);
    } catch (e) {
      result[key] = [];
    }
  });
  return result;
}

function findRowByFirstColumn(sheet, value) {
  if (!sheet || sheet.getLastRow() < 2) return -1;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(value)) return i + 2;
  }
  return -1;
}

function upsertByFirstColumn(sheet, key, row) {
  var rowIndex = findRowByFirstColumn(sheet, key);
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 1, 1, row.length).setValues([row]);
    formatDataRow(sheet, rowIndex, row.length);
  } else {
    sheet.appendRow(row);
    formatDataRow(sheet, sheet.getLastRow(), row.length);
  }
}
`;

async function loadStorageConfig() {
  await checkStatus();
}

// Initial start
checkInitialAuth();
