# 🌟 IFM Feedback Portal — Investing for Mummies

A fast, responsive, and secure workshop feedback collection system built with **Node.js, Express, and Google Sheets Apps Script** webhook synchronization.

---

## 🚀 Key Features

1. **Brand Homepage (`/`)**:
   - Modern Gradient Canvas with ambient glowing radial lighting and textured micro-dots.
   - Quick jump session code input (e.g., enter `ifm-ss101` and jump directly to the form).
   - Guidance box for workshop participants scanning QR codes.

2. **2-Step Feedback Form (`/:slug`)**:
   - Dynamic custom slug resolution (e.g., `/ifm-ss101`).
   - **Step 1 (Feedback Questions First)**:
     - Centered 5-star rating for overall session experience.
     - Multiple-choice questions (`mcq`) and open-ended text answers.
     - Required questions marked with `*`, optional questions with `(Optional)`.
   - **Step 2 (Participant Details & Consent)**:
     - Full Name, Age, Mobile Number, and Email Address.
     - Dual opt-in consent checkboxes:
       - *"OK to quote my feedback (with my name and company) as a testimonial"*
       - *"I’d like to receive updates about future sessions and investing tips"*
   - Instant submission with celebratory confetti animation.

3. **Secure Admin Dashboard (`/admin`)**:
   - **HMAC-SHA256 Signed Cookie Authentication**:
     - Direct visits redirect to `/admin/login`.
     - Validates against `ADMIN_AUTH_KEY` configured in `.env`.
     - Sets a 7-day secure HttpOnly cookie `asba_admin_session`.
   - **Form CRUD**: Create, view, and manage session feedback forms with auto-generated slugs (`/ifm-ss101`, `/ifm-ss102`, etc.).
   - **QR Code Generator**: 1-click high-res QR code generator and PNG download for workshop slides.
   - **Live Submissions & Export**: Filter by form, expand answers, and export responses to CSV.

4. **Enterprise Google Sheets Sync (`script.gs`)**:
   - Direct real-time webhook sync to your Google Spreadsheet via Google Apps Script.
   - Styled tables with Navy headers (`#1B3A5F`), white bold text, row banding, frozen headers, and auto-resized columns.
   - Dedicated columns for ⭐ Overall Rating, Testimonial Consent, and Marketing Updates.

---

## 🛠️ Tech Stack

- **Backend**: Node.js & Express.js
- **Frontend**: Pure Vanilla HTML5, Tailwind CSS CDN, Lucide Icons, Canvas Confetti
- **Storage & Database**: Google Sheets Webhook (via Apps Script `script.gs`)
- **Authentication**: HMAC-SHA256 Signed HttpOnly Session Cookie

---

## 📦 Local Setup & Run

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure Environment (`.env`)**:
   ```env
   PORT=3000
   ADMIN_AUTH_KEY=your_secret_passcode
   GOOGLE_SHEET_WEBHOOK_URL=https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec

   # (Optional) Automated Thank You Email via Gmail SMTP
   GMAIL_USER=your_email@gmail.com
   GMAIL_APP_PASS=abcd efgh ijkl mnop
   ```

   > **Note on Gmail App Passwords:**
   > 1. Go to your [Google Account Security](https://myaccount.google.com/security).
   > 2. Ensure **2-Step Verification** is turned ON.
   > 3. Search or visit [App Passwords](https://myaccount.google.com/apppasswords).
   > 4. Create a new App Password (e.g. named `Feedback Portal`) and paste the 16-character code into `GMAIL_APP_PASS`.

3. **Start the server**:
   ```bash
   npm start
   ```
   Open `http://localhost:3000` in your browser.

---

## ☁️ Deployment (Vercel & Render)

### Deploy to Vercel (Recommended ⚡)
This repository includes a pre-configured `vercel.json`.
1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com).
3. In Project Settings > Environment Variables, add:
   - `ADMIN_AUTH_KEY` = your secret admin password
   - `GOOGLE_SHEET_WEBHOOK_URL` = your Google Apps Script web app URL
4. Click **Deploy**!

### Deploy to Render
1. Create a new **Web Service** on [Render](https://render.com).
2. Set Build Command: `npm install`
3. Set Start Command: `npm start`
4. Add environment variables `ADMIN_AUTH_KEY` and `GOOGLE_SHEET_WEBHOOK_URL`.
