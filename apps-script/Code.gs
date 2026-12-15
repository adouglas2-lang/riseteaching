/**
 * RISE mail relay — sends email from the Google account that owns this script
 * (adouglas2@gmail.com). The website calls it whenever it needs to send
 * a sign-in code or a reviewer email.
 *
 * SETUP (once):
 *  1. Go to script.google.com, signed in as adouglas2@gmail.com. New project, paste this file.
 *  2. Project Settings (gear icon) > Script Properties > Add property:
 *       Name: SECRET     Value: a long random string (e.g. 40+ random letters/numbers)
 *     Keep a copy; the same string goes into Cloudflare as MAIL_SECRET.
 *  3. Deploy > New deployment > type "Web app".
 *       Execute as: Me      Who has access: Anyone
 *     Click Deploy, approve the permissions, and copy the Web app URL.
 *     That URL goes into Cloudflare as MAIL_RELAY_URL.
 *  4. If you ever change this code, use Deploy > Manage deployments > edit > New version.
 *
 * NOTE: a regular Gmail account can send only about 100 recipients per day through
 * Apps Script (a Google Workspace account allows far more). The response includes
 * the remaining quota so you can check it.
 */

function doPost(e) {
  try {
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    var d = JSON.parse(e.postData.contents);
    if (!secret || d.secret !== secret) return out_({ ok: false, error: 'unauthorized' });
    if (!d.to || !d.subject || !d.html) return out_({ ok: false, error: 'missing fields' });
    if (String(d.to).split(',').length > 3) return out_({ ok: false, error: 'too many recipients' });
    MailApp.sendEmail({
      to: d.to,
      subject: d.subject,
      htmlBody: d.html,
      name: 'RISE Teacher Certification'
    });
    return out_({ ok: true, quotaRemaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function doGet() {
  return out_({ ok: true, message: 'RISE mail relay is running', quotaRemaining: MailApp.getRemainingDailyQuota() });
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
