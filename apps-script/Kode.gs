/**
 * Dagens Fugl – tilmelding og morgenmail.
 * Kører som Google Apps Script på kontoen dagensfugl1@gmail.com.
 * Tilmeldte gemmes i et Google-ark ("Dagens Fugl – tilmeldte") i samme konto.
 * Dobbelt bekræftelse: man er først tilmeldt, når man har klikket på linket i bekræftelsesmailen.
 */
var SITE = 'https://dagensfugl.dk';
var NAME = 'Dagens Fugl';
var GH_REPO = 'danmedicashowroom-cell/dagens-fugl';

function sheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : null;
  if (!ss) {
    ss = SpreadsheetApp.create('Dagens Fugl – tilmeldte');
    ss.getSheets()[0].appendRow(['email', 'status', 'token', 'tilmeldt', 'bekræftet', 'afmeldt']);
    props.setProperty('SHEET_ID', ss.getId());
  }
  return ss.getSheets()[0];
}

function rows_() {
  var sh = sheet_();
  var v = sh.getDataRange().getValues();
  return { sh: sh, v: v };
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function page_(title, text) {
  var html = '<!doctype html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title></head>' +
    '<body style="margin:0;background:#f6f5f1;font-family:Arial,sans-serif;color:#1d211f"><div style="max-width:480px;margin:60px auto;padding:0 20px">' +
    '<p style="color:#2e6a4f;font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:12px">' + NAME + '</p>' +
    '<h1 style="font-family:Georgia,serif">' + title + '</h1><p style="font-size:17px;line-height:1.5">' + text + '</p>' +
    '<p><a href="' + SITE + '" target="_top" style="display:inline-block;background:#2e6a4f;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:99px">Gå til Dagens Fugl</a></p></div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(title);
}

function url_() { return ScriptApp.getService().getUrl(); }

function doPost(e) {
  var p = (e && e.parameter) || {};
  if (p.website) return json_({ ok: true }); // honningkrukke mod robotter
  if (p.a === 'feedback') return feedback_(p);
  // Tidsfælde: formularen på siden sender hvor længe den har været åben (ms). Robotter, der poster direkte, mangler den eller er for hurtige.
  var ms = Number(p.t || 0);
  if (!ms || ms < 2500) return json_({ ok: true });
  var email = String(p.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return json_({ ok: false, error: 'Ugyldig mailadresse' });
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var r = rows_();
    for (var i = 1; i < r.v.length; i++) {
      if (r.v[i][0] === email) {
        if (r.v[i][1] === 'bekræftet') return json_({ ok: true, already: true });
        var t = r.v[i][2];
        // Send højst én bekræftelsesmail pr. adresse pr. døgn (så ingen kan bruge formularen til at oversvømme andres indbakke)
        var last = r.v[i][6] ? new Date(r.v[i][6]).getTime() : 0;
        if (Date.now() - last < 24 * 3600 * 1000) return json_({ ok: true });
        r.sh.getRange(i + 1, 2).setValue('afventer');
        if (!underCap_()) return json_({ ok: true });
        sendConfirm_(email, t);
        r.sh.getRange(i + 1, 7).setValue(new Date());
        return json_({ ok: true });
      }
    }
    if (!underCap_()) return json_({ ok: true });
    var token = Utilities.getUuid();
    r.sh.appendRow([email, 'afventer', token, new Date(), '', '', new Date()]);
    sendConfirm_(email, token);
    return json_({ ok: true });
  } finally { lock.releaseLock(); }
}

// Feedback fra fuglequizzen: gemmes i fanen »Feedback« og sendes til Dagens Fugl-mailboksen.
// Højst 30 pr. døgn i alt, så formularen ikke kan bruges til spam.
function feedback_(p) {
  var ms = Number(p.t || 0);
  if (!ms || ms < 1500) return json_({ ok: true });
  var props = PropertiesService.getScriptProperties();
  var day = Utilities.formatDate(new Date(), 'Europe/Copenhagen', 'yyyy-MM-dd');
  var n = props.getProperty('FB_DAY') === day ? Number(props.getProperty('FB_N') || 0) : 0;
  if (n >= 30) return json_({ ok: true });
  props.setProperty('FB_DAY', day); props.setProperty('FB_N', String(n + 1));
  var cut = function (v, max) { return String(v || '').replace(/[\u0000-\u001f]+/g, ' ').slice(0, max); };
  var row = [new Date(), cut(p.kind, 40), cut(p.art, 80), cut(p.medie, 200), cut(p.besked, 1000), cut(p.side, 200)];
  var ss = sheet_().getParent();
  var sh = ss.getSheetByName('Feedback') || ss.insertSheet('Feedback');
  if (sh.getLastRow() === 0) sh.appendRow(['tidspunkt', 'type', 'art', 'foto/lyd', 'besked', 'side']);
  sh.appendRow(row);
  MailApp.sendEmail({
    to: 'dagensfugl1@gmail.com', name: NAME,
    subject: 'Quiz-feedback: ' + row[1] + (row[2] ? ' – ' + row[2] : ''),
    body: 'Type: ' + row[1] + '\nArt: ' + row[2] + '\nFoto/lyd: ' + row[3] + '\nBesked: ' + (row[4] || '(ingen)') + '\nSide: ' + row[5]
  });
  return json_({ ok: true });
}

// Højst 40 bekræftelsesmails pr. døgn i alt – beskytter Gmail-kvoten, hvis nogen spammer formularen
function underCap_() {
  var props = PropertiesService.getScriptProperties();
  var day = Utilities.formatDate(new Date(), 'Europe/Copenhagen', 'yyyy-MM-dd');
  var n = props.getProperty('CAP_DAY') === day ? Number(props.getProperty('CAP_N') || 0) : 0;
  if (n >= 40) return false;
  props.setProperty('CAP_DAY', day); props.setProperty('CAP_N', String(n + 1));
  return true;
}

function sendConfirm_(email, token) {
  var link = url_() + '?a=bekraeft&t=' + token;
  MailApp.sendEmail({
    to: email, name: NAME,
    subject: 'Bekræft din tilmelding til Dagens Fugl',
    htmlBody: '<div style="font-family:Arial,sans-serif;max-width:480px;font-size:16px;line-height:1.5;color:#1d211f">' +
      '<p>Hej!</p><p>Tryk på knappen for at få dagens fugl på mail hver morgen:</p>' +
      '<p><a href="' + link + '" style="display:inline-block;background:#2e6a4f;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:99px">Ja tak, tilmeld mig</a></p>' +
      '<p style="color:#69706b;font-size:13px">Har du ikke bedt om det, kan du bare se bort fra denne mail – så sker der ingenting.</p></div>'
  });
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var t = String(p.t || '');
  if (!t) return page_('Dagens Fugl', 'Her er ikke noget at se.');
  var r = rows_();
  for (var i = 1; i < r.v.length; i++) {
    if (r.v[i][2] === t) {
      if (p.a === 'bekraeft') {
        r.sh.getRange(i + 1, 2).setValue('bekræftet'); r.sh.getRange(i + 1, 5).setValue(new Date());
        return page_('Du er tilmeldt 🎉', 'Fra i morgen tidlig får du dagens fugl på mail. Du kan altid afmelde dig med linket nederst i mailen.');
      }
      if (p.a === 'afmeld') {
        r.sh.getRange(i + 1, 2).setValue('afmeldt'); r.sh.getRange(i + 1, 6).setValue(new Date());
        return page_('Du er afmeldt', 'Du får ikke flere mails fra Dagens Fugl. Du er altid velkommen tilbage på siden.');
      }
    }
  }
  return page_('Linket virker ikke', 'Linket er for gammelt eller forkert. Prøv at tilmelde dig igen på dagensfugl.dk.');
}

function iDag_() { return Utilities.formatDate(new Date(), 'Europe/Copenhagen', 'yyyy-MM-dd'); }

function mailData_() {
  return JSON.parse(UrlFetchApp.fetch(SITE + '/mail.json?t=' + Date.now(), { muteHttpExceptions: false }).getContentText());
}

/**
 * Starter natbygningen på GitHub. GitHubs egne planlagte kørsler kan komme mange timer for sent,
 * så Google-udløseren sørger for, at siden skifter fugl kort efter midnat.
 * Kræver scriptegenskaben GH_TOKEN (fine-grained token med kun »Actions: Read and write« på repoet dagens-fugl).
 * Starter kun en bygning, hvis siden ikke allerede viser dagens fugl.
 */
function startByg() {
  var today = iDag_();
  try { if (mailData_().date === today) { console.log('Siden er allerede bygget for ' + today + '.'); return; } } catch (err) { console.warn('Kunne ikke læse mail.json: ' + err); }
  var token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) { console.error('Mangler scriptegenskaben GH_TOKEN – kan ikke starte bygningen.'); return; }
  // Start højst én bygning pr. halve time, så udløserne ikke stabler kørsler op.
  var props = PropertiesService.getScriptProperties();
  var last = Number(props.getProperty('BYG_START') || 0);
  if (Date.now() - last < 30 * 60 * 1000) { console.log('En bygning er startet for nylig – venter.'); return; }
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + GH_REPO + '/actions/workflows/build.yml/dispatches', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ ref: 'main', inputs: { max_fetch: '60' } })
  });
  if (res.getResponseCode() === 204) { props.setProperty('BYG_START', String(Date.now())); console.log('Bygning startet.'); }
  else console.error('GitHub svarede ' + res.getResponseCode() + ': ' + res.getContentText());
}

/**
 * Sendes hver morgen af tidsudløsere (se opsaetning) – første forsøg ved 7-tiden, derefter hver time til kl. 10.
 * Send aldrig gårsdagens fugl: er bygningen forsinket, startes den, og der prøves igen ved næste udløser.
 * Hver adresse får højst én mail pr. dag, også hvis en kørsel stopper halvvejs.
 */
function sendMorgenmail() {
  var today = iDag_();
  var hour = Number(Utilities.formatDate(new Date(), 'Europe/Copenhagen', 'H'));
  if (hour < 7) return;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('MAIL_DAG') === today) return; // allerede sendt i dag
  var data = mailData_();
  if (data.date !== today) {
    console.warn('Venter: mail.json har dato ' + data.date + ', men i dag er ' + today + '. Prøver igen ved næste udløser.');
    startByg();
    return;
  }
  var lock = LockService.getScriptLock(); if (!lock.tryLock(1000)) return;
  try {
    var r = rows_();
    var sent = 0;
    for (var i = 1; i < r.v.length; i++) {
      if (r.v[i][1] !== 'bekræftet') continue;
      if (r.v[i][7] === today) continue; // fik allerede dagens mail
      if (MailApp.getRemainingDailyQuota() < 1) break;
      var unsub = url_() + '?a=afmeld&t=' + r.v[i][2];
      MailApp.sendEmail({ to: r.v[i][0], name: NAME, subject: data.subject, htmlBody: data.html.replace('{{AFMELD}}', unsub), body: data.text.replace('{{AFMELD}}', unsub) });
      r.sh.getRange(i + 1, 8).setValue(today);
      sent++;
    }
    props.setProperty('MAIL_DAG', today);
    console.log('Sendt: ' + sent);
  } finally { lock.releaseLock(); }
}

/** Kør én gang (og igen efter hver kodeopdatering): opretter arket og udløserne. */
function opsaetning() {
  sheet_();
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    var f = tr.getHandlerFunction();
    if (f === 'sendMorgenmail' || f === 'startByg') ScriptApp.deleteTrigger(tr);
  });
  // Bygning lige efter midnat, med et ekstra forsøg ved 3-tiden, hvis den første ikke kom igennem
  [0, 3].forEach(function (h) { ScriptApp.newTrigger('startByg').timeBased().everyDays(1).atHour(h).nearMinute(10).inTimezone('Europe/Copenhagen').create(); });
  // Morgenmail ved 7-tiden – og nye forsøg ved 8, 9 og 10, hvis bygningen ikke var klar
  [7, 8, 9, 10].forEach(function (h) { ScriptApp.newTrigger('sendMorgenmail').timeBased().everyDays(1).atHour(h).inTimezone('Europe/Copenhagen').create(); });
  console.log('Klar. Ark: ' + sheet_().getParent().getUrl());
}
