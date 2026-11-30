/**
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
  "Email Sent",
  "Submission Date",
  "Status"
];

var ANSWERS_HEADERS = [
  "Submission ID",
  "Form Code",
  "Student Name",
  "Q1 Response",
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
      var questionList = Array.isArray(sub.questions) && sub.questions.length > 0 ? sub.questions : [];
      if (questionList.length === 0) {
        var questionsByForm = getQuestionsByForm(ss);
        questionList = questionsByForm[String(sub.form_id)] || questionsByForm[String(formSlug)] || [];
      }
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

      // Consents & Email Confirmation Status
      var consentTestimonial = (sub.consent_testimonial === true || sub.consent_testimonial === "true" || answers["consent_testimonial"] === "Yes") ? "Yes" : "No";
      var consentUpdates = (sub.consent_updates === true || sub.consent_updates === "true" || answers["consent_updates"] === "Yes") ? "Yes" : "No";
      var emailSentStatus = (sub.email_sent === "Yes" || sub.email_sent === true || String(sub.email_sent).toLowerCase() === "yes") ? "Yes" : "No";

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
        emailSentStatus,
        nowStr,
        "Recorded"
      ];

      subsSheet.appendRow(submissionRow);
      formatDataRow(subsSheet, subsSheet.getLastRow(), submissionRow.length);

      // Append Row to Answers Sheet (Pure Survey Questions Q1 to Q10 - Rating is NOT included here)
      var answerRow = [
        submissionId,
        formSlug,
        sub.user_name || ""
      ];

      // Filter out rating question so only survey questions (MCQ / Written) map to Q1-Q10
      var actualQuestions = questionList.filter(function(q) {
        if (!q) return false;
        var qType = String(q.type || "").toLowerCase();
        var qId = String(q.id || "").toLowerCase();
        return qType !== "rating" && qType !== "stars" && qId !== "q_overall_workshop_rating" && qId !== "q_overall_session_rating";
      });

      // Q1 to Q10 columns (Pure survey questions only)
      for (var qIndex = 1; qIndex <= 10; qIndex++) {
        var question = actualQuestions[qIndex - 1];
        var value = "";
        if (question) {
          value = answers[String(question.id)];
          if (value === undefined || value === null || value === "") {
            value = answers[String(question.question)];
          }
        }
        if (value === undefined || value === null || value === "") {
          value = answers["q" + qIndex];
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
      emailSent: findColIndex(headerRow, ["emailsent", "emailsended", "confirmationemailsent", "emailstatus"]),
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
        email_sent: colMap.emailSent >= 0 ? r[colMap.emailSent] : "",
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
    // If headers exist, force-update the header row to modern professional labels
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    var lastCol = sheet.getLastColumn();
    if (lastCol > headers.length) {
      sheet.getRange(1, headers.length + 1, 1, lastCol - headers.length).clearContent();
    }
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
