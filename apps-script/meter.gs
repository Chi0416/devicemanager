// 自動抄表：機器每月寄來的張數信（服務模式 SP 5-866），每小時看一次信箱，寫進這份試算表的「待確認抄表」分頁，在 App 確認了才寫進「抄表」
//   裝在 App 建立的「設備管理」試算表上（擴充功能 → Apps Script），貼上後執行一次 install；App 同步時讀進來
//   急著看的時候：試算表上方選單「自動抄表」→「現在讀信」；部署成網頁應用程式的話，App 打開、按「同步」時也會先叫它讀信（見 doGet）
//   信要寄到登入 App 的那個帳號的 Gmail（SP 5-866-121）：這支程式只讀得到自己帳號的信
//   信的樣子（主旨「Page Counter : 序號」，用 SP 5-866-112 測試寄的主旨前面有 [TEST]）：
//     Serial No.: 313CM615862
//     Date: Tue Oct 20 09:50:53 2026
//     Total_Color:2862
//     Total_BW:122957
//   設備：用序號到「設備」分頁找設備編號；找不到的空白（App 照序號對，登記了這個序號就對得上）
//   照信裡的時間由舊到新寫（Gmail 搜尋是新的在前），一台只留最新一封；時間是信裡寫的機器寄出時間
//   App 確認時：結算月份帶抄表日期的上一個月（11/1 寄來的算 10 月的帳），測試寄的空白（起點，不算帳）；備註寫「張數信 09:50」
//   讀到哪一封為止記在指令碼屬性（mailAt：收信的時間），下次只找之後的信，試算表不多一欄；同一台每個月的信 Gmail 會串成一串，所以不用標籤
//   每次看完信箱（每小時那次、選單、App 叫的都算）把時間記在 _meta 分頁第 3 列，App 同步後在抄表頁寫「上次讀信」
//   客戶電腦上的抄表腳本（用 SNMP 問機器）每天把張數、碳粉 POST 到同一個網址，寫進「最新回報」，不算帳（見 doPost），要帶密語
//     客戶在視窗按「提交計數器」的（manual）也寫進「待確認抄表」，背景自己回報的不寫
//   業務員的 App 也 POST 到同一個網址拿資料（見 salesData_）、新增抄表和保養（見 salesAdd_）：帶 Google 登入的權杖，不用密語，只碰得到他負責的客戶
//   管理員（人員的「改全部」欄有勾）：讀寫整份試算表都請這裡代做（見 sheetFor_）；登入權限只有總部能改（見 guardEdit_）
//   誰改了什麼寫進「修改紀錄」分頁，只有總部看得到（見 addLog_）
//   每天備份：整份試算表複製一份到雲端硬碟「設備管理 備份」資料夾（見 backup）

const QUERY = 'subject:"Page Counter"';
const FIRST_DAYS = 7;      // 第一次讀信：找最近幾天的
const MAIL_PAGE = 100;     // 信箱一次找幾串
const MAIL_BUDGET = 150000; // 一次最多花這麼久看信（毫秒），看不完的下次接著看（Google 一次只讓程式跑 6 分鐘）
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NEED = ['設備', '抄表日期', '結算月份', '黑白張數', '彩色張數', '備註'];

// 第一次執行這個：授權、設定每小時跑一次 checkMail、每天備份一次，並馬上備份、看一次信箱（重複執行不會多出觸發條件）
//   Google 只問這次執行用到的權限：業務員拿資料要問 Google 是誰（連到外部服務），這裡先用一下，執行 install 時一起問
//   備份要用雲端硬碟（複製試算表、建資料夾），馬上備份一次，權限也一起問
function install() {
  UrlFetchApp.getRequest('https://www.google.com');
  ScriptApp.getProjectTriggers()
    .filter(t => ['checkMail', 'backup'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkMail').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('backup').timeBased().everyDays(1).atHour(3).create();
  backup();
  checkMail();
}

// 打開試算表時在上方加「自動抄表」選單：急著看的時候按「現在讀信」，不用等每小時那一次（只有電腦的瀏覽器看得到）
//   「密語」：抄表腳本要填的密語
//   另一個「備份」選單：要大改之前，先按「現在備份」
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('自動抄表')
    .addItem('現在讀信', 'readNow')
    .addItem('密語', 'showKey')
    .addToUi();
  ui.createMenu('備份')
    .addItem('現在備份', 'backupNow')
    .addToUi();
}

// 抄表腳本要用的密語：第一次看時產生一組，之後都是同一組；存在指令碼屬性，試算表裡看不到
function showKey() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('key');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 16).match(/.{4}/g).join('-');
    props.setProperty('key', key);
  }
  const html = HtmlService.createHtmlOutput(
    `<input value="${key}" readonly onclick="this.select()" style="font:18px monospace;width:100%;padding:8px;box-sizing:border-box">` +
    '<p style="font:13px sans-serif;color:#555">點一下全選，複製到抄表腳本</p>'
  ).setWidth(320).setHeight(110);
  SpreadsheetApp.getUi().showModalDialog(html, '密語');
}

function readNow() {
  SpreadsheetApp.getActive().toast(resultText_(checkMail()));
}

// 「2 封張數信待確認、補上 1 筆的設備」；還沒填寄件人時寫要去哪裡填
function resultText_({ count, fixed, noSender }) {
  if (noSender) return '沒有讀信：先到 App「設定 → 自動抄表 → 機器設定」填寄信用 Gmail';
  const parts = [count && `${count} 封張數信待確認`, fixed && `補上 ${fixed} 筆的設備`].filter(Boolean);
  return parts.length ? parts.join('、') : '沒有新的信';
}

// App 同步前的讀信：部署成網頁應用程式（執行身分：我，誰可以存取：任何人）後，App 打這個網址
//   只回 { count: 幾封張數信寫進待確認, fixed: 補了幾筆的設備, at: 讀完的時間, noSender: 還沒填寄件人 }，不回任何資料；改了程式要到「管理部署作業」換成新版本，網址不變
//   MAIL_GAP 秒內讀過就不再讀（網址不用登入就能打，一直打會把 Google 給的額度用完）：回上一次的時間，count、fixed 是 0
const MAIL_GAP = 60;
function doGet() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('mailRead');
  if (hit) return json_(JSON.parse(hit));
  const r = checkMail();
  cache.put('mailRead', JSON.stringify({ ...r, count: 0, fixed: 0 }), MAIL_GAP);
  return json_(r);
}

// 抄表腳本送來的回報：{ key: 密語, readings: [{ serial, bw, color, rnp, toner: { K, Y, M, C }, waste: 廢粉盒已裝幾 %, ip: '192.168.1.20', date: '2026-10-21', time: '08:30', test, ver: 抄表程式的版本號 }] }
//   舊版抄表程式沒有 waste、ver：最新回報的「廢粉」「版本」那格空白
//   客戶電腦上背景每天一次、客戶在視窗按「提交計數器」都送這個；密語對不上就不收
//   寫進「最新回報」分頁：一台一列，只留最新一次（再送的蓋過那一列），試算表不會越來越大；沒有這個分頁時自己建
//     App 同步時讀這個分頁（設備詳情的最新回報卡），要抄表時從那裡帶入張數
//   客戶按「提交計數器」的（manual: true）另外寫進「待確認抄表」，來源「客戶提交」，在 App 確認了才寫進「抄表」；背景回報的不寫
//   不寫「抄表」；不留每天的紀錄（以前的「回報」「碳粉」分頁不再寫，可以刪掉）
//   回 { results: [{ serial, device: 設備編號（對不到時空白） }] }，出錯回 { error }
//   測試（test: true）只寫「待確認抄表」，來源「抄表程式（測試）」（確認時結算月份空白，當起點），不寫最新回報
function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.action === 'data') return json_(salesData_(body.token));
    if (body.action === 'add') return json_(salesAdd_(body.token, body.items));
    if (body.action === 'sheet') return json_(sheetFor_(body.token, body.method, body.path, body.body));
    const key = PropertiesService.getScriptProperties().getProperty('key');
    if (!key) return json_({ error: '還沒有密語：試算表上方「自動抄表」→「密語」' });
    if (body.key !== key) return json_({ error: '密語不對' });
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      return json_({ results: writePosted_(Array.isArray(body.readings) ? body.readings : []) });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ error: String(err.message || err) });
  }
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

const LATEST = '最新回報';
const LATEST_HEAD = ['序號', '設備', '主機板號碼', '日期', '時間', '黑白張數', '彩色張數', '碳粉K', '碳粉Y', '碳粉M', '碳粉C', 'IP', '廢粉', '版本'];
const LATEST_FORMATS = { 序號: '@', 設備: '@', 主機板號碼: '@', 日期: 'yyyy/mm/dd', 時間: '@', IP: '@', 版本: '@' };

// 待確認抄表：張數信、客戶按「提交計數器」的張數先放這裡，行政人員在 App 確認了才寫進「抄表」（見 records.js 的 toConfirm）
//   和最新回報一樣一台一列，只留最新一次；App 只讀不寫，「抄表」有這台、同一天的那一筆就算確認過
//   來源：張數信、客戶提交；測試的後面加（測試）
const CONFIRM = '待確認抄表';
const CONFIRM_HEAD = ['序號', '設備', '日期', '時間', '黑白張數', '彩色張數', '來源'];
const CONFIRM_FORMATS = { 序號: '@', 設備: '@', 日期: 'yyyy/mm/dd', 時間: '@', 來源: '@' };

function writePosted_(list) {
  const { ss, codeOf } = sheets_();
  const tz = Session.getScriptTimeZone();
  const now = Utilities.formatDate(new Date(), tz, 'yyyy-M-d-HH:mm').split('-');
  const today = now.slice(0, 3).map(Number);
  let latest = null;
  let box = null;
  const confirm = (values, source) => writeLatest_(box = box || tab_(ss, CONFIRM, CONFIRM_HEAD, CONFIRM_FORMATS), [...values, source]);
  return list.map(r => {
    const serial = String(r.serial || '').trim();
    const bw = Number(r.bw);
    if (!serial || !Number.isInteger(bw) || bw < 0) return { serial, error: '沒有序號或黑白張數' };
    const color = count_(r.color);
    const d = String(r.date || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const [y, m, day] = d ? d.slice(1).map(Number) : today;
    const code = codeOf[serial.toUpperCase()] || '';
    const time = /^\d{1,2}:\d{2}$/.test(String(r.time || '')) ? String(r.time).padStart(5, '0') : now[3];
    const counts = [serial, code, serial_(y, m, day), time, bw, color];
    if (r.test === true) {
      confirm(counts, '抄表程式（測試）');
      return { serial, device: code };
    }
    latest = latest || tab_(ss, LATEST, LATEST_HEAD, LATEST_FORMATS);
    const t = 'KYMC'.split('').map(c => count_((r.toner || {})[c]));
    writeLatest_(latest, [serial, code, String(r.rnp || ''), serial_(y, m, day), time, bw, color, ...t, String(r.ip || '').trim(), count_(r.waste), ver_(r.ver)]);
    if (r.manual === true) confirm(counts, '客戶提交');
    return { serial, device: code };
  });
}

// 0 以上的整數，其他（沒有這一項、碳粉讀不到時的負數）空白
function count_(v) {
  return Number.isInteger(v) && v >= 0 ? v : '';
}

// 抄表程式的版本號：只收數字和點（2026.11.11.1），其他空白
function ver_(v) {
  return /^\d+(\.\d+){1,3}$/.test(String(v || '')) ? String(v) : '';
}

// 「最新回報」分頁和它的欄位；沒有時建一個，formats 是各欄的格式（{ 日期: 'yyyy/mm/dd' }）
//   以前建的分頁少了後來加的欄（IP、廢粉、版本）：加在最後面，格式跟著設
//   App 只讀不寫，同步不會動到
function tab_(ss, name, heads, formats) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.setFrozenRows(1);
  }
  const head = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String) : [];
  const add = heads.filter(h => !head.includes(h));
  if (add.length) {
    const more = head.length + add.length - sheet.getMaxColumns();
    if (more > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), more);
    sheet.getRange(1, head.length + 1, 1, add.length).setValues([add]).setFontWeight('bold');
    add.forEach((h, i) => {
      if (formats[h]) sheet.getRange(1, head.length + i + 1, sheet.getMaxRows(), 1).setNumberFormat(formats[h]);
    });
    head.push(...add);
  }
  return { sheet, col: heads.map(h => head.indexOf(h)), width: head.length };
}

// 寫一列最新回報：同一台（序號）已經有的蓋過去，沒有的加在最下面
//   哪一台在第幾列只讀一次、記在 box（tab_ 給的那個）：一次寫很多台時不用每台都重讀整欄
function writeLatest_(box, values) {
  const { sheet, col, width } = box;
  const row = new Array(width).fill('');
  values.forEach((v, i) => { row[col[i]] = v; });
  if (!box.rows) {
    box.rows = {};
    box.last = sheet.getLastRow();
    if (box.last >= 2) {
      sheet.getRange(2, col[0] + 1, box.last - 1, 1).getValues().forEach((r, i) => {
        const k = String(r[0]).trim().toUpperCase();
        if (k && !box.rows[k]) box.rows[k] = i + 2;
      });
    }
  }
  const key = String(values[0]).trim().toUpperCase();
  if (box.rows[key]) {
    sheet.getRange(box.rows[key], 1, 1, width).setValues([row]);
    return;
  }
  sheet.appendRow(row);
  box.rows[key] = ++box.last;
}

// 先補上「抄表」裡以前對不到的設備，再找上次讀到的那一封之後的張數信，寫進「待確認抄表」；回傳 { count, fixed, at }
function checkMail() {
  // 每小時那次和按鈕剛好同時跑時，等前一個跑完，同一封信不會寫兩次
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return readMail_();
  } finally {
    lock.releaseLock();
  }
}

// 「抄表」分頁、它的欄位、序號 → 設備編號
function sheets_() {
  const ss = SpreadsheetApp.getActive();
  const readings = ss.getSheetByName('抄表');
  const devices = ss.getSheetByName('設備');
  if (!readings || !devices) throw new Error('找不到「抄表」或「設備」分頁：這支程式要裝在 App 建立的「設備管理」試算表上');
  return { ss, readings, col: columns_(readings), codeOf: serialMap_(devices) };
}

function readMail_() {
  const start = Date.now();
  const { ss, readings, col, codeOf } = sheets_();
  const props = PropertiesService.getScriptProperties();
  const fixed = fillDevices_(readings, col, codeOf);
  const from = senders_(ss);
  if (!from.length) return { count: 0, fixed, at: stamp_(ss), noSender: true };

  // 上次讀到哪一封（收信的時間）之後的信，照收信的時間由舊到新；第一次讀最近 FIRST_DAYS 天的
  const last = mailAt_(props);
  const query = `${QUERY} ${last ? `after:${Math.floor(last / 1000)}` : `newer_than:${FIRST_DAYS}d`} from:(${from.join(' OR ')})`;
  const found = [];
  for (let at = 0; ; at += MAIL_PAGE) {
    const threads = GmailApp.search(query, at, MAIL_PAGE);
    GmailApp.getMessagesForThreads(threads).forEach(list => list.forEach(msg => {
      const got = msg.getDate().getTime();
      if (got > last) found.push({ msg, got });
    }));
    if (threads.length < MAIL_PAGE) break;
  }
  found.sort((a, b) => a.got - b.got);

  // 看信的內文：花太久就先停，剩下的下次接著看
  const mails = [];
  let seen = 0;
  for (; seen < found.length && Date.now() - start < MAIL_BUDGET; seen++) {
    const { msg } = found[seen];
    if (!from.includes(senderOf_(msg))) continue;
    const r = parse_(msg.getPlainBody());
    if (r) mails.push({ msg, r, when: r.when || received_(msg) });
  }

  // 照信裡的時間由舊到新（內文沒有時間的用收信的時間），一台只寫最新的那一封
  const at = t => Date.UTC(t[0], t[1] - 1, t[2], t[3], t[4], t[5]);
  mails.sort((a, b) => at(a.when) - at(b.when));
  const newest = {};
  mails.forEach(m => { newest[m.r.serial.toUpperCase()] = m; });
  let box = null;
  for (const m of mails) {
    const { msg, r, when } = m;
    if (newest[r.serial.toUpperCase()] !== m) continue;
    const [y, mo, d] = when;
    const test = msg.getSubject().includes('[TEST]');
    const hm = `${String(when[3]).padStart(2, '0')}:${String(when[4]).padStart(2, '0')}`; // 信裡的時間（機器寄出的時間）
    box = box || tab_(ss, CONFIRM, CONFIRM_HEAD, CONFIRM_FORMATS);
    writeLatest_(box, [r.serial, codeOf[r.serial.toUpperCase()] || '', serial_(y, mo, d), hm, r.bw, r.color, test ? '張數信（測試）' : '張數信']);
  }
  // 都寫好了才記讀到哪裡：中途出錯時下次重寫這一批（一台一列、新的蓋舊的，重寫結果一樣）
  //   還有沒看的：記到第一封沒看的前面
  if (seen) props.setProperty('mailAt', String(seen < found.length ? found[seen].got - 1 : found[seen - 1].got));
  return { count: mails.length, fixed, at: stamp_(ss) };
}

// 上次讀到哪一封（收信的時間，毫秒）；還沒讀過是 0
//   以前每封信記一筆（done：信件編號 → 讀的時間，信一多就超過指令碼屬性的上限）：從最後讀的那次接著算，舊的刪掉
function mailAt_(props) {
  const saved = Number(props.getProperty('mailAt')) || 0;
  if (saved) return saved;
  let done = {};
  try { done = JSON.parse(props.getProperty('done') || '{}'); } catch (_) { /* 壞掉的當作沒有 */ }
  const at = Math.max(0, ...Object.keys(done).map(k => Number(done[k]) || 0));
  if (at) props.setProperty('mailAt', String(at));
  if (props.getProperty('done') !== null) props.deleteProperty('done');
  return at;
}

// 只讀這幾個寄件人寄來的張數信：App「機器設定」最上面的寄信用 Gmail（存在 _meta 分頁 senderMail 那一列，好幾個用逗號分開）
//   不寫在程式裡（repo 是公開的）；還沒填時不讀信（不然任何人寄一封假的張數信都會被寫進來），回 noSender
//   假冒寄件人的信 Gmail 會丟進垃圾郵件（SPF、DKIM、DMARC 對不上），搜尋不會讀到垃圾郵件
function senders_(ss) {
  const meta = ss.getSheetByName('_meta');
  const row = meta ? meta.getDataRange().getValues().find(r => String(r[0]).trim() === 'senderMail') : null;
  return String(row ? row[1] : '').split(/[,，、;；\s]+/).map(x => x.trim().toLowerCase()).filter(x => x.includes('@'));
}
// 信的寄件人（「名字 <a@gmail.com>」只取信箱），小寫
function senderOf_(msg) {
  const from = String(msg.getFrom());
  return (from.match(/<([^>]+)>/) || [null, from])[1].trim().toLowerCase();
}

// 看完信箱的時間記在 _meta 分頁第 3 列（第 1、2 列是 App 的格式版本、讀信網址）；存成文字，試算表不會改成日期
function stamp_(ss, row = 3, key = 'meterReadAt') {
  const at = new Date().toISOString();
  const meta = ss.getSheetByName('_meta');
  if (meta) meta.getRange(`A${row}:B${row}`).setNumberFormat('@').setValues([[key, at]]);
  return at;
}

// ---------- 每天備份 ----------
//   install 設每天一次（大約半夜 3 點），把整份試算表複製到雲端硬碟「設備管理 備份」資料夾，檔名「設備管理 備份 2026-11-07 0300」
//   留 BACKUP_DAYS 天，更舊的丟到垃圾桶；只動這個資料夾裡、名字是「試算表名稱 備份 」開頭的
//   資料夾的 id 記在指令碼屬性；資料夾被刪掉、丟到垃圾桶時再建一個
//   管理員碰不到備份（sheetFor_ 只代打這份試算表）
//   備份完的時間記在 _meta 分頁第 5 列（第 4 列是寄信用 Gmail），App 在「設定 → 資料備份」寫上次備份
//   要找回資料：打開那天的備份，把要的列複製貼回這份試算表，App 同步後就回來
const BACKUP_FOLDER = '設備管理 備份';
const BACKUP_DAYS = 30;

function backup() {
  const ss = SpreadsheetApp.getActive();
  const folder = backupFolder_();
  const prefix = `${ss.getName()} 備份 `;
  DriveApp.getFileById(ss.getId()).makeCopy(prefix + Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HHmm'), folder);
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  const old = expired_(files, prefix, Date.now());
  old.forEach(f => f.setTrashed(true));
  stamp_(ss, 5, 'backupAt');
  trimLog_(ss);
  return { removed: old.length };
}

function backupNow() {
  const { removed } = backup();
  SpreadsheetApp.getActive().toast(`已備份到雲端硬碟「${BACKUP_FOLDER}」${removed ? `，超過 ${BACKUP_DAYS} 天的 ${removed} 份丟到垃圾桶` : ''}`);
}

function backupFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('backupFolder');
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (!folder.isTrashed()) return folder;
    } catch (_) { /* 資料夾被刪掉了：下面再建一個 */ }
  }
  const folder = DriveApp.createFolder(BACKUP_FOLDER);
  props.setProperty('backupFolder', folder.getId());
  return folder;
}

// 超過 BACKUP_DAYS 天的備份：名字是 prefix 開頭的（資料夾裡別的檔案不動）
const expired_ = (files, prefix, now) => files.filter(f =>
  String(f.getName()).startsWith(prefix) && now - f.getDateCreated().getTime() > BACKUP_DAYS * 864e5);

// 之前對不到設備的列（設備空白、備註寫「序號 X 對不到設備」）：「設備」分頁現在有這個序號了，就補上設備、拿掉那句；回傳補了幾筆
function fillDevices_(sheet, col, codeOf) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  let n = 0;
  sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues().forEach((r, i) => {
    const note = String(r[col['備註']]);
    const m = note.match(/序號 (\S+) 對不到設備/);
    const code = m && !String(r[col['設備']]).trim() && codeOf[m[1].toUpperCase()];
    if (!code) return;
    sheet.getRange(i + 2, col['設備'] + 1).setValue(code);
    sheet.getRange(i + 2, col['備註'] + 1).setValue(note.split('；').filter(x => x !== m[0]).join('；'));
    n++;
  });
  return n;
}

// 收信的時間（這份試算表的時區）：[年, 月, 日, 時, 分, 秒]
function received_(msg) {
  return Utilities.formatDate(msg.getDate(), Session.getScriptTimeZone(), 'yyyy-M-d-H-m-s').split('-').map(Number);
}

// 信的內文 → { serial, when: [2026, 10, 20, 9, 50, 53], bw, color }；沒有序號或黑白張數時回傳 null
function parse_(body) {
  const get = re => (body.match(re) || [])[1] || '';
  const serial = get(/Serial No\.:\s*(\S+)/);
  const bw = get(/Total_BW:\s*(\d+)/);
  if (!serial || !bw) return null;
  const color = get(/Total_Color:\s*(\d+)/);
  const d = body.match(/Date:\s*\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})/);
  const m = d ? MONTHS.indexOf(d[1]) + 1 : 0;
  const when = m ? [Number(d[6]), m, Number(d[2]), Number(d[3]), Number(d[4]), Number(d[5])] : null;
  return { serial, when, bw: Number(bw), color: color === '' ? '' : Number(color) };
}

// 日期寫成試算表的日期序號（從 1899-12-30 起算的天數），和 App 寫的一樣，不帶時間、不受時區影響
function serial_(y, m, d) {
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5;
}

// 「抄表」第一列的標題 → 第幾欄（從 0 起算）；缺欄時停下來
function columns_(sheet) {
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const col = {};
  for (const name of NEED) {
    col[name] = head.indexOf(name);
    if (col[name] < 0) throw new Error(`「抄表」分頁找不到「${name}」這一欄`);
  }
  return col;
}

// 「設備」分頁：序號（大寫）→ 設備編號
function serialMap_(sheet) {
  const rows = sheet.getDataRange().getValues();
  const head = rows[0].map(String);
  const s = head.indexOf('序號');
  const c = head.indexOf('編號');
  if (s < 0 || c < 0) throw new Error('「設備」分頁找不到「序號」或「編號」這一欄');
  const map = {};
  for (const r of rows.slice(1)) {
    const serial = String(r[s]).trim().toUpperCase();
    if (serial && !map[serial]) map[serial] = String(r[c]);
  }
  return map;
}

// ---------- 業務員：向總部拿資料（App 的業務員模式） ----------
//   { action: 'data', token: Google 登入給 App 的存取權杖 } → { name: 人員的姓名, perms: 權限, all: 看全部, email, admin: 總部的帳號, values: { 分頁名稱: [標題列, ...列] } }
//   權杖先問 Google 是不是設備管理這個 App 拿到的、是誰（雲端硬碟的 about，App 本來就有這個權限），再對「人員」：Email 一樣、勾了業務員、沒離職
//   只回他看得到的列（見 salesRows_）；日期換成試算表的序號，App 用讀試算表的同一套讀法（sheet.js 的 fromValues）
//   出錯回 { error }；登入過期的另外有 login: true（App 請他重新登入），不是業務員的有 denied: true（App 清掉手機上的資料）
//   第一次加這段要重新授權（會用到 UrlFetchApp）：上方選 install 按「執行」，照畫面允許，再到「管理部署作業」換新版本
//   不用 Session 拿總部的帳號：那要另外一個權限（userinfo.email），授權時不一定問得到，拿不到會讓整個失敗
const CLIENT_ID = '460486615404-n7j6akqvhec4at7dt0f4937posghfr4p.apps.googleusercontent.com'; // App 的 OAuth 用戶端 ID（js/config.js）
const SALES_TABS = ['位置', '客戶', '設備', '異動', '合約', '合約修改紀錄', '抄表', '保養', '維修', '翻新', '選配件', '狀態', '選項', '人員', '廠商', LATEST, CONFIRM];

//   回傳時另外寫 read：{ via: 怎麼讀的（service／api／sheets，見 readTabs_）, ms: { who, read, total } 各花幾毫秒 }，查慢的時候看
function salesData_(token) {
  const start = Date.now();
  const email = whoIs_(token);
  if (!email) return { error: '登入已過期，請重新登入', login: true };
  const who = Date.now() - start;
  const ss = SpreadsheetApp.getActive();
  const values = readTabs_(ss, SALES_TABS);
  const read = Date.now() - start - who;
  const person = salesPerson_(values['人員'], email, today_(ss));
  if (!person) return { error: `${email} 沒有登入權限，請找總部`, denied: true };
  // 管理員不用挑列：App 接著照總部那樣讀整份（見 sheetFor_）
  const out = { ...person, email, admin: owner_(ss), values: person.edit ? {} : salesRows_(values, person) };
  return { ...out, read: { via: readVia_, ms: { who, read, total: Date.now() - start } } };
}

// 業務員送來的抄表、保養：{ action: 'add', token, items: [{ tab: '抄表' 或 '保養', head: App 用的標題列, row: 照 head 排的那一列（日期是序號） }] }
//   試算表還沒有這個 id：新增（要有權限、這台現在放在他的位置，看全部的有這台就好），加在分頁最下面，「輸入的人」寫他的名字
//   已經有這個 id：只改那一筆的「業務員回報」（業務員不能改別的、不能刪），前面加他的名字；要是他看得到的那一筆
//   檢查見 salesPlan_；回 { results: [{ id, ok: true } 或 { id, error: 原因 }] }
const SALES_ADD = { 抄表: '記抄表', 保養: '記保養' };
const BY = '輸入的人';
const REPORT = '業務員回報';
function salesAdd_(token, items) {
  const email = whoIs_(token);
  if (!email) return { error: '登入已過期，請重新登入', login: true };
  const ss = SpreadsheetApp.getActive();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const values = readTabs_(ss, ['人員', '位置', '設備', '異動', '抄表', '保養']);
    const person = salesPerson_(values['人員'], email, today_(ss));
    if (!person) return { error: `${email} 沒有登入權限，請找總部`, denied: true };
    // 同一批裡同一個 id 送了兩次：只新增一次
    const added = new Set();
    const log = [];
    const results = (Array.isArray(items) ? items : []).map(item => {
      const plan = salesPlan_(values, person, item);
      if (plan.error) return plan;
      const entry = { tab: item.tab, desc: desc_(item.tab, item.head, item.row), id: plan.id };
      if (plan.kind !== 'add') {
        const old = cellOf_(values[item.tab], plan.id, REPORT);
        const done = reportSales_(ss, item.tab, plan);
        if (done.ok && !same_(old, plan.report)) log.push({ ...entry, what: '修改', field: REPORT, old: text_('', old), now: plan.report });
        return done;
      }
      const key = `${item.tab}:${plan.id}`;
      if (added.has(key)) return { id: plan.id, ok: true };
      added.add(key);
      const done = appendSales_(ss, item, plan);
      if (done.ok) log.push({ ...entry, what: '新增' });
      return done;
    });
    addLog_(ss, person.name, log);
    return { results };
  } finally {
    lock.releaseLock();
  }
}

// 這一筆要怎麼處理（只看資料，不碰試算表）：{ id, kind: 'add', by, report } 或 { id, kind: 'report', report } 或 { id, error }
//   values 是 { 分頁名稱: [標題列, ...列] }（要有位置、設備、異動、抄表、保養）
function salesPlan_(values, person, { tab, head, row } = {}) {
  const at = h => (Array.isArray(head) ? head.indexOf(h) : -1);
  const cells = Array.isArray(row) ? row : [];
  const id = String(cells[at('id')] ?? '').trim();
  const need = SALES_ADD[tab];
  if (!need) return { id, error: '業務員只能新增抄表、保養' };
  if (!id) return { id, error: '資料不完整' };
  const report = reportText_(person.name, cells[at(REPORT)]);
  const ids = rows => {
    const c = (rows[0] || []).indexOf('id');
    return new Set(rows.slice(1).map(r => String(r[c] ?? '').trim()));
  };
  if (ids(values[tab] || []).has(id)) {
    if (!ids(salesRows_(values, person)[tab] || []).has(id)) return { id, error: '這一筆不在你負責的位置' };
    return { id, kind: 'report', report };
  }
  if (!person.perms.includes(need)) return { id, error: `沒有「${need}」的權限，請找總部` };
  const device = codeKey_(cells[at('設備')]);
  if (!device) return { id, error: '資料不完整' };
  if (!salesScope_(values, person).now.has(device)) return { id, error: '這台不在你負責的位置' };
  return { id, kind: 'add', by: person.name, report };
}

// 業務員回報的字：前面加他的名字（「阿明：張數打錯」），本來就有的名字不重複加；空白就是清掉
function reportText_(name, v) {
  const head = `${name}：`;
  let t = String(v ?? '').trim();
  while (t.startsWith(head)) t = t.slice(head.length).trim();
  return t ? head + t : '';
}

// 加在分頁最下面：照試算表現在的標題排；文字欄設成純文字（2026/10 不會變成日期）、日期欄設成日期
function appendSales_(ss, { tab, head, row }, { id, by, report }) {
  const sheet = ss.getSheetByName(tab);
  if (!sheet) return { id, error: `總部的試算表找不到「${tab}」分頁` };
  const cols = ensureCols_(sheet, [BY, REPORT]);
  if (!cols.includes('id')) return { id, error: `「${tab}」分頁找不到 id 欄` };
  const out = cols.map(h => {
    if (h === BY) return by;
    if (h === REPORT) return report;
    const v = head.indexOf(h) < 0 ? undefined : row[head.indexOf(h)];
    return v === undefined || v === null ? '' : v;
  });
  const dateHead = tab === '抄表' ? '抄表日期' : '日期';
  const formats = out.map((v, i) => (cols[i] === dateHead ? 'yyyy/mm/dd' : typeof v === 'number' ? '#,##0' : '@'));
  const last = sheet.getLastRow();
  if (last + 1 > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  const range = sheet.getRange(last + 1, 1, 1, cols.length);
  range.setNumberFormats([formats]);
  range.setValues([out]);
  return { id, ok: true };
}

// 改那一筆的「業務員回報」：只動這一格
function reportSales_(ss, tab, { id, report }) {
  const sheet = ss.getSheetByName(tab);
  if (!sheet) return { id, error: `總部的試算表找不到「${tab}」分頁` };
  const cols = ensureCols_(sheet, [BY, REPORT]);
  const idCol = cols.indexOf('id');
  const last = sheet.getLastRow();
  const i = idCol < 0 || last < 2 ? -1 : sheet.getRange(2, idCol + 1, last - 1, 1).getValues().findIndex(r => String(r[0]).trim() === id);
  if (i < 0) return { id, error: '總部找不到這一筆' };
  const cell = sheet.getRange(i + 2, cols.indexOf(REPORT) + 1);
  cell.setNumberFormat('@');
  cell.setValue(report);
  return { id, ok: true };
}

// ---------- 管理員：代他讀寫總部的試算表 ----------
//   { action: 'sheet', token, method: 'GET' 或 'POST', path: 接在試算表網址後面的（'?fields=…'、'/values:batchGet?…'、':batchUpdate'…）, body }
//   App 只有 drive.file，打不開總部的試算表：這裡用總部的身分打試算表的 API，回 { json: Google 回的 }，App 照總部同步那樣用
//   每一次都先對人員：不能登入了回 denied: true，取消管理員回 noEdit: true（App 換回業務員模式）
//   只碰得到這份試算表：path 只收 App 同步用到的那幾種寫法；登入權限、修改紀錄碰不到（見 guardEdit_）
//   寫入時一次一個人：檢查完到寫好之間，人員的列不會被別人移動
const SHEET_PATH = /^(\?[^/]*|\/values:batch(Get|Update|Clear)(\?[^/]*)?|:batchUpdate|\/values\/[^/?]+:append\?[^/]*)$/;
function sheetFor_(token, method, path, body) {
  const email = whoIs_(token);
  if (!email) return { error: '登入已過期，請重新登入', login: true };
  const ss = SpreadsheetApp.getActive();
  const post = method === 'POST';
  const lock = post ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(30000);
  try {
    const people = readTabs_(ss, ['人員'])['人員'];
    const person = salesPerson_(people, email, today_(ss));
    if (!person) return { error: `${email} 沒有登入權限，請找總部`, denied: true };
    if (!person.edit) return { error: '沒有勾「管理員」', noEdit: true };
    const tab = ss.getSheetByName('人員');
    const ok = guardEdit_(method, path, body, people, tab ? tab.getSheetId() : null);
    if (ok.error) return { error: ok.error };
    if (ok.skip) return { json: { replies: [] } };
    // 改之前的樣子：記修改紀錄用，讀不到就不記，不擋寫入
    let log = [];
    if (post) {
      try {
        const need = logRanges_(ok.path, ok.body);
        const old = need.length ? sheetCall_(ss, 'GET', `/values:batchGet?${need.map(x => `ranges=${encodeURIComponent(x)}`).join('&')}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`) : null;
        if (old && old.json) log = editLog_(ok.path, ok.body, need, old.json.valueRanges || []);
      } catch (_) { /* 不記 */ }
    }
    const done = sheetCall_(ss, method, ok.path, ok.body);
    if (done.json) addLog_(ss, person.name, log);
    return done;
  } finally {
    if (lock) lock.releaseLock();
  }
}

function sheetCall_(ss, method, path, body) {
  const post = method === 'POST';
  const res = UrlFetchApp.fetch(`https://sheets.googleapis.com/v4/spreadsheets/${ss.getId()}${path}`, {
    method: post ? 'post' : 'get',
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    ...(post ? { contentType: 'application/json', payload: JSON.stringify(body || {}) } : {}),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch (_) { /* 照下面回錯誤 */ }
  if (code >= 200 && code < 300) return { json };
  return { error: `Google 回應錯誤（${code}）：${(json.error && json.error.message) || text.slice(0, 120)}`, status: code };
}

const sheetPathOk_ = path => typeof path === 'string' && SHEET_PATH.test(path) && !/\.\.|%2e|%2f|\\/i.test(path);

// 管理員送來的動作可不可以做：{ error } 或 { path, body }（要做的，拿掉不能改的）或 { skip: true }（沒有剩下要做的）
//   只看資料，不碰試算表；people 是人員分頁現在的 [標題列, ...列]，peopleId 是人員分頁的 sheetId
//   不能改的：人員的登入權限（ACCESS）、可以登入的人的 Email、離職日（換信箱等於換人登入）：寫進來的換回現在的值；可以登入的人不能刪
//     不整個退回：一次同步會帶很多筆，擋掉一格不能讓其他的都送不出去
//   修改紀錄不能讀、不能寫；_meta 只能寫格式版本；值一律照原樣存（RAW），不能寫公式（公式讀得到別的分頁）
//   body 重新組過：多帶的選項（例如要 Google 回傳整份試算表）不會送出去
const ACCESS = ['業務員', '權限', '看全部', '改全部'];
const LOGIN = ['Email', '離職日'];
const INFO_PATH = '?fields=spreadsheetUrl,sheets.properties(sheetId,title,gridProperties.rowCount)';
const NOT_OK = '總部的程式不接受這個動作';
const PEOPLE_MOVED = '人員剛改過，請再同步一次';
const REQUESTS = ['addSheet', 'repeatCell', 'setDataValidation', 'addProtectedRange', 'deleteDimension'];
function guardEdit_(method, path, body, people, peopleId) {
  const no = { error: NOT_OK };
  if (!sheetPathOk_(path)) return no;
  const hidden = t => t.normalize('NFKC').trim() === LOG;
  const list = v => (Array.isArray(v) ? v : []);
  if (method !== 'POST') {
    if (path === INFO_PATH) return { path };
    const m = path.match(/^\/values:batchGet\?(.*)$/);
    if (!m) return no;
    const ok = m[1].split('&').every(p => {
      const [k, v = ''] = p.split('=');
      if (k === 'valueRenderOption' || k === 'dateTimeRenderOption') return /^[A-Z_]+$/.test(v) && v !== 'FORMULA';
      const at = k === 'ranges' ? range_(decode_(v)) : null;
      return !!at && !hidden(at.tab);
    });
    return ok ? { path } : no;
  }
  const b = body || {};
  if (path === '/values:batchUpdate') {
    const data = list(b.data).map(d => ({ range: d.range, at: range_(d.range), values: list(d.values).map(list) }));
    if (b.valueInputOption !== 'RAW' || list(b.data).some(d => d.majorDimension && d.majorDimension !== 'ROWS')) return no;
    if (!data.length || data.some(d => !d.at || !d.at.row || hidden(d.at.tab))) return no;
    if (data.some(d => d.at.tab === '_meta' && !(d.at.row === 1 && d.at.col === 0 && d.values.length === 1 && d.values[0][0] === 'version'))) return no;
    const error = lockPeople_(people, data.filter(d => d.at.tab === '人員'));
    if (error) return { error };
    return { path, body: { valueInputOption: 'RAW', data: data.map(d => ({ range: d.range, values: d.values })) } };
  }
  if (path === '/values:batchClear') {
    const ranges = list(b.ranges);
    const at = ranges.map(range_);
    if (!ranges.length || at.some(x => !x || hidden(x.tab) || x.tab === '_meta')) return no;
    // 人員：只能清資料下面的空白格（補勾選欄時用）
    if (at.some(x => x.tab === '人員' && (people || []).slice(Math.max(x.row, 1) - 1).some(r => r.some(v => v !== false && String(v ?? '').trim())))) return no;
    return { path, body: { ranges } };
  }
  if (path === ':batchUpdate') {
    const rows = (people || []).slice();
    const requests = [];
    for (const q of list(b.requests)) {
      const kinds = Object.keys(q || {});
      if (kinds.length !== 1 || !REQUESTS.includes(kinds[0])) return no;
      const x = q[kinds[0]] || {};
      if (kinds[0] === 'addSheet' && hidden(String((x.properties || {}).title || ''))) return no;
      if (kinds[0] === 'repeatCell' && !/^userEnteredFormat(\.[A-Za-z.]+)?$/.test(String(x.fields || ''))) return no;
      if (kinds[0] === 'deleteDimension') {
        const { sheetId, dimension, startIndex, endIndex } = x.range || {};
        if (dimension !== 'ROWS' || !Number.isInteger(sheetId) || !Number.isInteger(startIndex) || startIndex < 1 || !Number.isInteger(endIndex) || endIndex <= startIndex) return no;
        if (sheetId === peopleId) {
          if (rows.slice(startIndex, endIndex).some(r => canLogin_((people || [])[0], r))) continue;
          rows.splice(startIndex, endIndex - startIndex);
        }
      }
      requests.push(q);
    }
    return requests.length ? { path, body: { requests } } : { skip: true };
  }
  const m = path.match(/^\/values\/([^/?]+):append\?valueInputOption=RAW&insertDataOption=INSERT_ROWS$/);
  const at = m && range_(decode_(m[1]));
  if (!at || at.row !== 1 || at.col !== 0 || hidden(at.tab) || at.tab === '_meta') return no;
  const values = list(b.values).map(list);
  // 新增的人：登入權限空白，等總部開
  if (at.tab === '人員') values.forEach(r => (people[0] || []).forEach((h, c) => { if (ACCESS.includes(label_(h)) && c < r.length) r[c] = lockedValue_('', r[c]); }));
  return { path, body: { values } };
}

const label_ = h => String(h ?? '').trim();
const decode_ = v => { try { return decodeURIComponent(v); } catch (_) { return ''; } };
const canLogin_ = (head, row) => ['業務員', '改全部'].some(h => yes_((row || [])[(head || []).map(label_).indexOf(h)]));
// 換回現在的值；勾選欄本來空白、送來沒勾的照送來的
const lockedValue_ = (now, sent) => (same_(now, sent) ? sent : now ?? '');

// 'title'!A5、'title'!K5:K、'title' → { tab, row（從 1）, col（從 0） }；沒寫格子的從 A1；看不懂的是 null
function range_(r) {
  const m = String(r ?? '').match(/^'((?:[^']|'')+)'(?:!([A-Z]{1,3})([1-9]\d*)(?::[A-Z]{1,3}\d*)?)?$/);
  if (!m) return null;
  const col = m[2] ? m[2].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : 0;
  return { tab: m[1].replace(/''/g, "'"), row: m[3] ? Number(m[3]) : 1, col };
}

// 寫進人員的格子（data：[{ at, values }]，直接改 values）：不能改的換回現在的值；整批都不能寫時回原因
//   標題：不能把別欄改成登入權限的標題，登入權限的標題不能改；整列的 id 和現在那一列不一樣（列移動過）就請他再同步
function lockPeople_(people, data) {
  const head = ((people || [])[0] || []).map(label_);
  const guarded = [...ACCESS, ...LOGIN];
  for (const { at, values } of data) {
    for (let i = 0; i < values.length; i++) {
      const row = at.row + i;
      const cells = values[i];
      const now = (people || [])[row - 1] || [];
      const idAt = head.indexOf('id') - at.col;
      // 只寫 id 那一格的是 App 補 id
      if (row > 1 && idAt >= 0 && idAt < cells.length && (cells.length > 1 || canLogin_(head, now)) && label_(cells[idAt]) !== label_(now[idAt + at.col]) && now.some(v => v !== false && label_(v)) && label_(now[idAt + at.col])) return PEOPLE_MOVED;
      const login = canLogin_(head, now);
      for (let j = 0; j < cells.length; j++) {
        const c = at.col + j;
        if (cells[j] === null || cells[j] === undefined) continue;
        if (row === 1) {
          if (label_(cells[j]) === (head[c] || '')) continue;
          if (guarded.includes(label_(cells[j]))) return '人員分頁少了欄位，請總部先同步一次';
          if (guarded.includes(head[c]) || head[c] === 'id') cells[j] = head[c];
        } else if (ACCESS.includes(head[c]) || (login && LOGIN.includes(head[c]))) cells[j] = lockedValue_(now[c], cells[j]);
      }
    }
  }
  return '';
}

// ---------- 修改紀錄 ----------
//   「修改紀錄」分頁：誰、什麼時候、改了哪一筆的哪一欄，改之前、改之後；App 的「設定 → 修改紀錄」讀它，只有總部打得開
//   管理員、業務員送來的在這裡記（自己的 App 碰不到這個分頁）；總部在 App 改的由 App 記（見 sync.js）；直接在試算表改的由 onEdit 記，寫「試算表」
//   值照試算表上的寫（位置、設備是編號，App 顯示時換成名稱）；刪除的看回收桶；一次很多筆時合成一列
//   每天備份時清掉超過 LOG_DAYS 天的
const LOG = '修改紀錄';
const LOG_HEAD = ['時間', '誰', '動作', '表', '哪一筆', '欄位', '改之前', '改之後', '資料id'];
const LOG_FORMATS = LOG_HEAD.reduce((o, h) => ({ ...o, [h]: '@' }), {});
const LOG_DAYS = 365;
const LOG_MANY = 300; // 一次超過這麼多列就合起來寫
const NO_LOG = [LOG, '_meta', '回收桶', '合約修改紀錄', LATEST, CONFIRM];

// 兩格的值一樣：空白、沒勾算一樣；勾選照 yes_ 看
const same_ = (a, b) => (typeof a === 'boolean' || typeof b === 'boolean' ? yes_(a) === yes_(b) : label_(a) === label_(b));

// 寫進修改紀錄的字：勾選寫「是」，日期（標題有「日」、數字像日期序號）寫 2026/12/30
function text_(head, v) {
  if (typeof v === 'boolean') return v ? '是' : '';
  if (typeof v === 'number' && /日/.test(head) && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5);
    return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  return label_(v);
}

// 哪一筆：App 找得到那一筆時會自己寫名稱，這裡寫的是找不到（刪掉了）時看的
const DESC = { 設備: ['機型', '名稱'], 異動: ['設備', '日期', '類型'], 抄表: ['設備', '抄表日期'], 保養: ['設備', '日期', '項目'], 翻新: ['設備', '翻新日期'], 選配件: ['設備', '名稱'] };
function desc_(tab, head, row) {
  const at = h => text_(h, (row || [])[(head || []).map(label_).indexOf(h)]);
  const own = (DESC[tab] || ['名稱', '姓名']).map(at).filter(Boolean);
  if (own.length) return own.join(' ');
  return (head || []).map(label_).filter(h => h && h !== 'id' && typeof (row || [])[(head || []).map(label_).indexOf(h)] !== 'boolean').map(at).filter(Boolean).slice(0, 3).join(' ');
}

function cellOf_(values, id, head) {
  const h = ((values || [])[0] || []).map(label_);
  const row = (values || []).slice(1).find(r => label_(r[h.indexOf('id')]) === id);
  return row ? row[h.indexOf(head)] : '';
}

// 這次會寫到哪幾列：每個分頁讀標題列、最上到最下那一列（兩個範圍一組）
function writes_(path, body) {
  if (path !== '/values:batchUpdate') return [];
  // 從標題列開始一次寫好幾列的是補建的分頁，不是誰改的
  return body.data.map(d => ({ ...range_(d.range), values: d.values })).filter(w => !NO_LOG.includes(w.tab) && !(w.row === 1 && w.values.length > 1));
}
const appendTab_ = path => { const m = path.match(/^\/values\/([^/?]+):append/); return m ? range_(decode_(m[1])).tab : ''; };
function logRanges_(path, body) {
  const q = t => `'${t.replace(/'/g, "''")}'`;
  const added = appendTab_(path);
  if (added) return NO_LOG.includes(added) ? [] : [`${q(added)}!1:1`, `${q(added)}!1:1`];
  const span = {};
  writes_(path, body).filter(w => w.row > 1).forEach(w => {
    const s = span[w.tab] = span[w.tab] || [w.row, w.row];
    s[0] = Math.min(s[0], w.row);
    s[1] = Math.max(s[1], w.row + w.values.length - 1);
  });
  return Object.keys(span).flatMap(t => [`${q(t)}!1:1`, `${q(t)}!${span[t][0]}:${span[t][1]}`]);
}

// 和改之前的比：[{ what: '新增' 或 '修改', tab, desc, field, old, now, id }]；need、got 是 logRanges_ 的範圍和讀回來的
//   id 欄、這次才補上的欄（標題還不在試算表上）不算
function editLog_(path, body, need, got) {
  const before = {};
  for (let i = 0; i < need.length; i += 2) {
    const m = need[i + 1].match(/^'((?:[^']|'')+)'!(\d+):/);
    before[m[1].replace(/''/g, "'")] = { head: (((got[i] || {}).values || [])[0] || []).map(label_), from: Number(m[2]), rows: (got[i + 1] || {}).values || [] };
  }
  const added = appendTab_(path);
  if (added) {
    const { head } = before[added] || { head: [] };
    return head.length ? body.values.map(r => ({ what: '新增', tab: added, desc: desc_(added, head, r), id: label_(r[head.indexOf('id')]) })) : [];
  }
  return writes_(path, body).filter(w => w.row > 1 && before[w.tab]).flatMap(w => {
    const { head, from, rows } = before[w.tab];
    return w.values.flatMap((cells, i) => {
      const old = rows[w.row + i - from] || [];
      const all = head.map((h, c) => { const v = cells[c - w.col]; return v === undefined || v === null ? old[c] : v; });
      const base = { tab: w.tab, desc: desc_(w.tab, head, all), id: label_(all[head.indexOf('id')]) };
      if (!old.some(v => v !== false && label_(v))) return cells.some(v => v !== false && label_(v)) ? [{ ...base, what: '新增' }] : [];
      return cells.flatMap((v, j) => {
        const h = head[w.col + j];
        if (v === null || v === undefined || !h || h === 'id' || same_(old[w.col + j], v)) return [];
        return [{ ...base, what: '修改', field: h, old: text_(h, old[w.col + j]), now: text_(h, v) }];
      });
    });
  });
}

// 記不進去不擋（資料已經寫好了）
function addLog_(ss, who, entries) {
  if (!entries.length) return;
  try {
    const at = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy/MM/dd HH:mm');
    const { sheet, col, width } = tab_(ss, LOG, LOG_HEAD, LOG_FORMATS);
    const rows = logRows_(at, who, entries).map(r => {
      const out = new Array(width).fill('');
      r.forEach((v, i) => { out[col[i]] = v; });
      return out;
    });
    const last = sheet.getLastRow();
    const more = last + rows.length - sheet.getMaxRows();
    if (more > 0) sheet.insertRowsAfter(sheet.getMaxRows(), more);
    const range = sheet.getRange(last + 1, 1, rows.length, width);
    range.setNumberFormat('@');
    range.setValues(rows);
  } catch (err) {
    console.warn(`修改紀錄沒有記到：${err.message || err}`);
  }
}

// 一列一欄；太多時一張表、一種動作一列，寫幾筆
function logRows_(at, who, entries) {
  if (entries.length <= LOG_MANY) return entries.map(e => [at, who, e.what, e.tab, e.desc || '', e.field || '', e.old || '', e.now || '', e.id || '']);
  const sum = {};
  entries.forEach(e => {
    const k = `${e.what}\n${e.tab}`;
    (sum[k] = sum[k] || new Set()).add(e.id || e.desc);
  });
  return Object.keys(sum).map(k => [at, who, ...k.split('\n'), `共 ${sum[k].size} 筆`, '', '', '', '']);
}

// 超過 LOG_DAYS 天的清掉（舊的在上面）
function trimLog_(ss) {
  const sheet = ss.getSheetByName(LOG);
  if (!sheet || sheet.getLastRow() < 2) return;
  const cut = Utilities.formatDate(new Date(Date.now() - LOG_DAYS * 864e5), ss.getSpreadsheetTimeZone(), 'yyyy/MM/dd HH:mm');
  const n = oldRows_(sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues(), cut);
  if (!n) return;
  if (n >= sheet.getMaxRows() - 1) sheet.insertRowsAfter(sheet.getMaxRows(), 1); // 不能把標題下面的列全部刪光
  sheet.deleteRows(2, n);
}
function oldRows_(rows, cut) {
  const i = rows.findIndex(r => !(label_(r[0]) < cut));
  return i < 0 ? rows.length : i;
}

// 有人直接在試算表裡改（Google 自動叫的，不用設定；App、程式寫入的不會叫）：Google 不一定說是誰，寫「試算表」
//   一次改一格的有改之前；貼上、清掉好幾格的 Google 只給改之後的，一列記一筆
function onEdit(e) {
  try {
    const range = e.range;
    const sheet = range.getSheet();
    const tab = sheet.getName();
    if (NO_LOG.includes(tab) || range.getLastRow() < 2) return;
    const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(label_);
    const from = Math.max(2, range.getRow());
    const n = Math.min(range.getLastRow(), Math.max(sheet.getLastRow(), from)) - from + 1;
    if (n < 1) return;
    const tz = sheet.getParent().getSpreadsheetTimeZone();
    const rows = sheet.getRange(from, 1, n, head.length).getValues().map(r => r.map(v => cell_(v, tz)));
    const one = range.getNumRows() === 1 && range.getNumColumns() === 1;
    const num = (h, v) => (/日/.test(h) && v && !isNaN(v) ? Number(v) : v); // 日期的舊值給的是文字的序號
    const cols = head.map((h, c) => ({ h, c })).filter(x => x.h && x.h !== 'id' && x.c >= range.getColumn() - 1 && x.c < range.getLastColumn());
    if (!cols.length) return;
    addLog_(sheet.getParent(), '試算表', rows.map(r => ({
      what: '修改', tab, desc: desc_(tab, head, r), id: label_(r[head.indexOf('id')]),
      field: cols.map(x => x.h).join('、'),
      old: one ? text_(cols[0].h, /^(true|false)$/i.test(e.oldValue) ? yes_(e.oldValue) : num(cols[0].h, e.oldValue)) : '（一次改好幾格，看不到）',
      now: cols.map(x => text_(x.h, r[x.c])).join('、'),
    })));
  } catch (_) { /* 記不到就算了，不影響他改 */ }
}

// 分頁的標題列；缺了這幾欄就補在最後面（總部的 App 同步時也會補，誰先補都一樣）
function ensureCols_(sheet, names) {
  const cols = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
  names.filter(n => !cols.includes(n)).forEach(n => {
    cols.push(n);
    sheet.getRange(1, cols.length).setValue(n);
  });
  return cols;
}

// 讀幾個分頁：{ 分頁名稱: [標題列, ...列] }，日期換成序號；沒有的分頁不列
//   用試算表的 API 一次讀完（和 App 讀試算表一樣，日期本來就是序號），一個一個分頁讀很慢（十幾個分頁要十秒）：
//     service：Apps Script 左邊「服務」加了 Google Sheets API（Sheets）時用它，最快
//     api：沒加的話直接打試算表 API（Google 給的預設專案常常沒開這個 API，會被擋）
//     sheets：都不行時一個一個讀
//   用了哪一種記在 readVia_（業務員拿資料時回傳，查慢的時候看）
let readVia_ = '';
function readTabs_(ss, names) {
  const have = new Set(ss.getSheets().map(s => s.getName()));
  const list = names.filter(n => have.has(n));
  if (!list.length) return {};
  const quoted = list.map(n => `'${n.replace(/'/g, "''")}'`);
  const opts = { valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' };
  if (typeof Sheets !== 'undefined') {
    try {
      const r = Sheets.Spreadsheets.Values.batchGet(ss.getId(), { ...opts, ranges: quoted });
      readVia_ = 'service';
      return valuesOf_(list, r);
    } catch (_) { /* 改用下面的 */ }
  }
  const ranges = quoted.map(q => `ranges=${encodeURIComponent(q)}`).join('&');
  const res = UrlFetchApp.fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${ss.getId()}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
    { headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` }, muteHttpExceptions: true },
  );
  if (res.getResponseCode() === 200) {
    readVia_ = 'api';
    return valuesOf_(list, JSON.parse(res.getContentText()));
  }
  readVia_ = 'sheets';
  const tz = ss.getSpreadsheetTimeZone();
  const values = {};
  list.forEach(n => { values[n] = ss.getSheetByName(n).getDataRange().getValues().map(row => row.map(v => cell_(v, tz))); });
  return values;
}

// batchGet 回的 valueRanges（順序和 ranges 一樣）→ { 分頁名稱: [標題列, ...列] }；空的分頁是 []
function valuesOf_(list, json) {
  const values = {};
  (json.valueRanges || []).forEach((r, i) => { if (list[i]) values[list[i]] = r.values || []; });
  return values;
}

const today_ = ss => cell_(new Date(), ss.getSpreadsheetTimeZone());

// 總部的帳號（試算表的擁有者），業務員的設定裡寫；拿不到時空白，不影響拿資料
//   第一次拿到後記在指令碼屬性，之後不再問（每次問要多等）
function owner_(ss) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('owner');
  if (saved) return saved;
  try {
    const email = ss.getOwner().getEmail();
    if (email) props.setProperty('owner', email);
    return email;
  } catch (_) {
    return '';
  }
}

// 權杖是誰的；不是這個 App 拿到的、過期的回空字串
//   問到的記在快取（權杖剩多久就記多久），同一個登入下次不用再問 Google 兩次
function whoIs_(token) {
  if (!token) return '';
  const cache = CacheService.getScriptCache();
  const key = `who:${Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token))}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const get = (url, headers) => UrlFetchApp.fetch(url, { headers: headers || {}, muteHttpExceptions: true });
  const info = get(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (info.getResponseCode() !== 200) return '';
  const t = JSON.parse(info.getContentText());
  if (t.aud !== CLIENT_ID && t.azp !== CLIENT_ID) return '';
  const about = get('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { Authorization: `Bearer ${token}` });
  if (about.getResponseCode() !== 200) return '';
  const email = String(JSON.parse(about.getContentText()).user.emailAddress || '');
  const left = Math.min(3000, Number(t.expires_in) || 0) - 60;
  if (email && left > 0) cache.put(key, email, left);
  return email;
}

// 日期換成試算表的序號（1899/12/30 是 0，和 App 讀試算表時一樣）；其他照原本的
function cell_(v, tz) {
  if (!(v instanceof Date)) return v;
  const [y, m, d, h, mi, s] = Utilities.formatDate(v, tz, 'yyyy,M,d,H,m,s').split(',').map(Number);
  return (Date.UTC(y, m - 1, d, h, mi, s) - Date.UTC(1899, 11, 30)) / 864e5;
}

// 勾選：核取方塊是 true／false；手打的「是」「v」「1」也算有勾（和 App 一樣）
const yes_ = v => v === true || /^(是|true|v|✓|✔|y|yes|1)$/i.test(String(v ?? '').trim());
const codeKey_ = v => String(v ?? '').trim().toUpperCase();

// 人員：Email 一樣（不分大小寫）、勾了業務員或管理員（「改全部」欄）、沒填離職日或還沒到那天
//   回傳 { name: 姓名, perms: 權限（['記抄表', '記保養']）, all: 勾了看全部, edit: 勾了改全部 }；不能登入時回傳 null；today 是今天的序號
function salesPerson_(rows, email, today) {
  if (!rows || !rows.length) return null;
  const col = h => rows[0].indexOf(h);
  const mail = String(email).trim().toLowerCase();
  const left = v => typeof v === 'number' && Math.floor(v) <= Math.floor(today);
  const hit = rows.slice(1).find(r => String(r[col('Email')] ?? '').trim().toLowerCase() === mail
    && (yes_(r[col('業務員')]) || yes_(r[col('改全部')])) && !left(r[col('離職日')]) && String(r[col('姓名')] ?? '').trim());
  if (!hit) return null;
  const perms = String(hit[col('權限')] ?? '').split(/[、,，;；\n]+/).map(x => x.trim()).filter(Boolean);
  return { name: String(hit[col('姓名')]).trim(), perms, all: yes_(hit[col('看全部')]), edit: yes_(hit[col('改全部')]) };
}

// 業務員看得到的列：values 是 { 分頁名稱: [標題列, ...列] }（日期是序號），回傳同樣的樣子
//   他的位置：位置的「業務員」是他、不是倉庫（停用的也算）
//   現在放在他位置的機器：這幾台的全部紀錄（包括搬來之前的）
//   以前放過、已經搬走的機器：只給放在他位置那段時間的紀錄（搬進來那天到搬走那天，看異動），設備那一列也給（App 才寫得出是哪一台）
//   合約：綁了他的位置的；合約修改紀錄跟著合約；最新回報、待確認抄表：現在放在他位置的機器
//   客戶：他的位置的客戶（位置的「客戶」寫客戶名稱，不分大小寫）
//   狀態、選項、廠商：全部；人員：只給姓名
//   別的位置、倉庫都不給（App 寫「其他位置」）
//   勾了看全部的：全部都給（人員一樣只給姓名）
function salesRows_(values, person) {
  const tab = n => values[n] || [];
  const head = n => tab(n)[0] || [];
  const rows = n => tab(n).slice(1);
  const col = (n, h) => head(n).indexOf(h);
  const pick = (n, keep) => (tab(n).length ? [head(n), ...rows(n).filter(keep)] : []);
  const nameCol = col('人員', '姓名');
  const idCol = col('人員', 'id');
  const people = tab('人員').length ? [['姓名', 'id'], ...rows('人員').map(r => [r[nameCol], r[idCol]])] : [];
  if (person.all) {
    const out = {};
    Object.keys(values).forEach(n => { out[n] = tab(n); });
    return { ...out, 人員: people };
  }

  const { mine, now } = salesScope_(values, person);

  // 異動依日期排（同一天照列的順序）：搬進他的位置那天開始，到這台下一筆異動那天為止
  const stays = {};
  const moves = rows('異動').map((r, i) => ({ device: codeKey_(r[col('異動', '設備')]), date: Number(r[col('異動', '日期')]) || 0, to: codeKey_(r[col('異動', '新位置')]), i }))
    .filter(m => m.device).sort((a, b) => a.date - b.date || a.i - b.i);
  const open = {};
  moves.forEach(m => {
    if (open[m.device]) {
      open[m.device][1] = m.date;
      delete open[m.device];
    }
    if (mine.has(m.to)) {
      const stay = [m.date, Infinity];
      (stays[m.device] = stays[m.device] || []).push(stay);
      open[m.device] = stay;
    }
  });
  const DATE = { 異動: '日期', 抄表: '抄表日期', 保養: '日期', 翻新: '翻新日期', 選配件: '安裝日期' };
  const seen = (n, r) => {
    const device = codeKey_(r[col(n, '設備')]);
    if (now.has(device)) return true;
    const date = Number(r[col(n, DATE[n])]);
    return (stays[device] || []).some(([from, to]) => date >= Math.floor(from) && date < Math.floor(to) + 1);
  };
  const devices = new Set([...now, ...Object.keys(stays)]);

  const places = r => String(r[col('合約', '位置')] ?? '').split(/[、,，;；\n]+/).map(codeKey_).filter(Boolean);
  const contracts = pick('合約', r => places(r).some(p => mine.has(p)));
  const contractIds = new Set(contracts.slice(1).map(r => String(r[col('合約', 'id')] ?? '').trim()));

  const name = v => String(v ?? '').trim().toLowerCase();
  const customers = new Set(rows('位置').filter(r => mine.has(codeKey_(r[col('位置', '編號')]))).map(r => name(r[col('位置', '客戶')])).filter(Boolean));

  const out = {
    位置: pick('位置', r => mine.has(codeKey_(r[col('位置', '編號')]))),
    客戶: pick('客戶', r => customers.has(name(r[col('客戶', '名稱')]))),
    設備: pick('設備', r => devices.has(codeKey_(r[col('設備', '編號')]))),
    合約: contracts,
    合約修改紀錄: pick('合約修改紀錄', r => contractIds.has(String(r[col('合約修改紀錄', '合約')] ?? '').trim())),
    狀態: tab('狀態'),
    選項: tab('選項'),
    廠商: tab('廠商'),
    維修: tab('維修'), // 修理筆記不綁機器，整本都給
    人員: people,
  };
  Object.keys(DATE).forEach(n => { out[n] = pick(n, r => seen(n, r)); });
  [LATEST, CONFIRM].filter(n => tab(n).length).forEach(n => { out[n] = pick(n, r => now.has(codeKey_(r[col(n, '設備')]))); });
  return out;
}

// 他的位置（mine：位置的「業務員」是他、不是倉庫）、現在放在那裡的機器（now）：位置編號、設備編號都是大寫
//   勾了看全部的：mine 是空的，now 是設備分頁的每一台
function salesScope_(values, person) {
  const tab = n => values[n] || [];
  const col = (n, h) => (tab(n)[0] || []).indexOf(h);
  const rows = n => tab(n).slice(1);
  if (person.all) return { mine: new Set(), now: new Set(rows('設備').map(r => codeKey_(r[col('設備', '編號')])).filter(Boolean)) };
  const mine = new Set(rows('位置')
    .filter(r => String(r[col('位置', '業務員')] ?? '').trim() === person.name && !yes_(r[col('位置', '倉庫')]))
    .map(r => codeKey_(r[col('位置', '編號')])).filter(Boolean));
  const now = new Set(rows('設備').filter(r => mine.has(codeKey_(r[col('設備', '位置')])))
    .map(r => codeKey_(r[col('設備', '編號')])).filter(Boolean));
  return { mine, now };
}
