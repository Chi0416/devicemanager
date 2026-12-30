// 和 Google 試算表同步：試算表是正本，這台裝置上存的是副本
//   連結：第一次登入時找這個 App 之前建立的試算表；沒有就建立一份，寫入這台裝置的資料
//         兩邊都有資料時選以哪邊為主（以 Google 為主：這台換成試算表的；以這台為主：試算表整份換成這台的）
//   同步：確認試算表還在（不見了就用這台裝置的資料重建）→ 讀回全部分頁 →
//         以試算表的資料為主、疊上這台裝置還沒送出的修改 → 把修改寫回試算表
//         寫回時用 id 找到那一列再改，不靠列號；在試算表裡手動輸入、沒有 id 的列會補上 id
//         試算表缺了選填的欄（新版加的欄位）：補在最後面，用這台裝置的資料填上
//         在試算表裡改了清單的名字（狀態、選項、人員、廠商）：用到舊名字的資料一起改，同一次寫回去
//         設備、位置沒有編號的補上、系統給的編號重複的換下一號（見 schema.js 的 fixCodes），用到它的資料跟著換，同一次寫回去
//         在試算表裡改了設備、位置編號：用到它的資料一起改；在試算表裡加了異動：設備的位置跟著算（見 records.js），同一次寫回去
//         在試算表裡打了位置的名字（不是編號）：換成編號，沒有這個位置就建一個（見 records.js 的 fixPlaceRefs）
//         在試算表裡改了位置的名字：舊名字記在「以前的名字」；改了合約：記在合約修改紀錄（和在 App 裡改的一樣）
//           其他裝置在 App 裡改的已經記好了，不再記一次
//   時機：打開 App、從背景切回來、修改資料後（等幾秒一起送），登入還有效就自動同步
//         登入過期時，修改資料的那一下順便跳出 Google 視窗（沒有網路時不跳）；沒成功就顯示「同步」按鈕讓使用者按
//   登出：先同步一次，確定試算表已經有這台裝置的全部資料，才清掉這台裝置上的資料（換帳號時不會混在一起）
//   業務員（打開邀請連結登入的）：不碰試算表，向總部試算表上的程式拿他負責的客戶（見 apps-script/meter.gs 的 salesData_），
//         時機和同步一樣（打開 App、切回來、按「更新」，打開和按「更新」時先叫總部讀信）；
//         只能新增抄表、保養（照權限）：先送新增的（見 salesAdd_），再拿資料，以總部的為主、疊上還沒送出的
const Sync = (() => {
  const CLOUD_KEY = `${Store.PREFIX}cloud`;
  const MARK = 'devicemanager'; // 試算表上的標記（雲端硬碟的 appProperties），用來找回這份試算表
  const NAME = '設備管理';      // 試算表的檔名，也是訊息裡的稱呼
  const MASS_DELETE = 5; // 試算表裡一次少了這麼多筆時，先問使用者再跟著刪除
  const MASS_BLANK = 5;  // 試算表裡一次這麼多筆被清空了欄位時，先問使用者再跟著清空
  const LIST_MAX = 10;   // 跟著刪除時，提醒裡最多列出幾筆
  const TABLES = Object.keys(SCHEMAS);
  const api = Google.api;
  const enc = encodeURIComponent;

  // 'title'!A1 的寫法（分頁名稱用單引號包起來，中文名稱也沒問題）；沒有 ref 時是整個分頁
  const a1 = (title, ref = '') => `'${title.replace(/'/g, "''")}'${ref ? `!${ref}` : ''}`;
  const titleOf = t => Sheet.TAB[t].title;
  // 試算表上有幾筆資料（預先放的類別不算：只有那幾筆時，當作雲端還沒有資料）
  const countRecords = d => TABLES.reduce((n, t) => n + (d[t] || []).filter(r => !String(r.id).startsWith('seed-')).length, 0);

  // ---------- 連結狀態：{ email, spreadsheetId, url, lastSyncAt, meterUrl, meterReadAt, senderMail, backupAt, toner, toConfirm, logs: 還沒寫進試算表的修改紀錄 } ----------
  //   業務員：{ sales: true, hq: 總部試算表上的程式的網址, email, name: 人員表上的姓名, perms: 權限, all: 看全部, admin: 總部的帳號,
  //           denied: 不能登入了, heads: { 抄表, 保養 } 總部試算表的標題列（新增時照它排）, lastSyncAt, toner }
  //   meterUrl：自動抄表的讀信網址，存在試算表的 _meta 分頁，同步時讀回來（其他裝置貼的也看得到）
  //   senderMail：機器寄信用的 Gmail（機器設定那頁填的），和讀信網址一樣存在 _meta
  //   meterReadAt：試算表上的程式上次看完信箱的時間（程式寫在 _meta，同步時讀回來；同步前叫它讀信時也直接回傳）
  //   backupAt：試算表上的程式上次每天備份的時間（程式寫在 _meta，同步時讀回來）
  //   toner：「最新回報」分頁（抄表程式每台最新一次的張數、碳粉，試算表上的程式寫的），同步時讀回來；沒有這個分頁時是 null
  //   toConfirm：「待確認抄表」分頁（張數信、客戶提交的張數，一台最新一次），和 toner 一樣讀回來
  let cloud = null;
  try { cloud = JSON.parse(localStorage.getItem(CLOUD_KEY)); } catch (_) {}

  function saveCloud() {
    try {
      if (cloud) localStorage.setItem(CLOUD_KEY, JSON.stringify(cloud));
      else localStorage.removeItem(CLOUD_KEY);
    } catch (_) {}
  }

  // ---------- 狀態與通知畫面 ----------
  let running = false;
  let again = false;
  let againMail = false; // 排在後面的那一次要不要先讀信
  let error = '';
  let offline = false; // 上次同步時沒有網路（連上後自動再同步）
  let problems = [];
  let problemsAt = 0; // 這次打開 App 後，最近一次檢查試算表內容的時間（提醒用來判斷問題解決了沒）
  let okAt = 0;       // 這次打開 App 後，最近一次同步成功的時間
  let incomplete = []; // 上次同步時試算表缺欄位、沒辦法寫回去的表：這幾張表 App 裡的資料比試算表完整
  let lastRunAt = 0;
  let timer = null;
  let autoLoginTried = false;
  let loggingOut = false;
  let idleWaiters = []; // 等同步跑完的人（登出用）
  // notify：重要的事留在提醒（{ title, body }）；onLogout：登出、清掉資料之後（app.js 重新載入頁面）
  // choose：連結時選以哪邊為主（app.js 的小視窗），回傳選的 key 或 null（不連結）
  let hooks = { onData() {}, onStatus() {}, toast() {}, notify() {}, onLogout() {}, choose: o => Promise.resolve(confirm(o.text) ? o.options[0].key : null) };

  function state() {
    return {
      configured: Google.configured(),
      linked: !!cloud,
      email: cloud?.email || '',
      url: cloud?.url || '',
      meterUrl: cloud?.meterUrl || '',
      meterReadAt: cloud?.meterReadAt || '',
      backupAt: cloud?.backupAt || '',
      senderMail: cloud?.senderMail || '',
      meterNoSender: !!cloud?.meterNoSender,
      toner: cloud?.toner || null,
      toConfirm: cloud?.toConfirm || null,
      lastSyncAt: cloud?.lastSyncAt || null,
      sales: !!cloud?.sales,
      edit: isEditor(),
      hq: cloud?.sales ? cloud.hq || '' : '',
      salesName: cloud?.name || '',
      salesAll: !!cloud?.all,
      salesPerms: cloud?.perms || [],
      admin: cloud?.admin || '',
      denied: !!cloud?.denied,
      running,
      error,
      // 登入過期就不會自動同步、也不會再試網路：瀏覽器說連上網路了，就不再顯示「沒有網路」，改請使用者按「同步」
      offline: offline && (Google.hasToken() || !navigator.onLine),
      problems,
      problemsAt,
      okAt,
      loggingOut,
      needLogin: !!cloud && !Google.hasToken(),
      pending: isSales() ? salesItems(Store.pendingSnapshot()).length : Store.pendingCount(), // 業務員只算要送的抄表、保養
    };
  }

  const emit = () => hooks.onStatus(state());
  // 管理員（人員勾了管理員，試算表的「改全部」欄）：和總部一樣看全部、改全部，讀寫總部的試算表都請總部的程式代做（見 sheetApi）
  const isEditor = () => !!cloud?.sales && !!cloud.edit;
  const isSales = () => !!cloud?.sales && !cloud.edit;
  const salesAll = () => isSales() && !!cloud.all;
  // 業務員可以新增的表：抄表要「記抄表」、保養要「記保養」（只能新增，不能改、不能刪）
  const SALES_ADD = { readings: '記抄表', maintenance: '記保養' };
  const salesCan = t => !!cloud?.sales && !cloud.denied && (cloud.perms || []).includes(SALES_ADD[t]);
  // 業務員打開一筆抄表、保養：只能寫「業務員回報」（不用新增的權限）
  const salesSee = t => !!cloud?.sales && !cloud.denied && !!SALES_ADD[t];
  const salesItems = snap => snap.items.filter(i => SALES_ADD[i.table] && !i.del && Store.get(i.table, i.id));
  const OLD_SCRIPT = '總部試算表上的程式是舊版，請找總部更新';
  const SALES_MAIL_GAP = 10 * 60000; // 業務員自動更新時，這麼久內讀過信就不再叫總部讀
  const salesMailDue = () => !cloud?.meterReadAt || Date.now() - Date.parse(cloud.meterReadAt) > SALES_MAIL_GAP;

  // 試算表的 API：path 接在試算表網址後面（'?fields=…'、'/values:batchGet?…'、':batchUpdate'…）
  //   管理員打不開總部的試算表（drive.file 只認自己建的）：請總部的程式用總部的身分代做（見 apps-script/meter.gs 的 sheetFor_），id 不用
  //   不能登入了、取消管理員：丟出 not_editor，run 換回業務員模式
  async function sheetApi(id, path, { method = 'GET', body } = {}) {
    if (!isEditor()) return api(`${Google.SHEETS}/${id}${path}`, { method, body });
    const r = await Google.script(cloud.hq, { action: 'sheet', method, path, body });
    if (r.denied || r.noEdit) throw Object.assign(new Error(r.error), { code: 'not_editor' });
    if (r.error) throw Object.assign(new Error(/密語/.test(r.error) ? OLD_SCRIPT : r.error), { code: r.status === 404 ? 'not_found' : 'api' });
    return r.json || {};
  }

  // ---------- 找到、建立試算表 ----------
  async function findSpreadsheet() {
    const q = `appProperties has { key='${MARK}' and value='1' } and trashed=false`
      + " and mimeType='application/vnd.google-apps.spreadsheet'";
    const r = await api(`${Google.DRIVE}/files?q=${enc(q)}&orderBy=createdTime&fields=files(id)`);
    return r.files?.[0]?.id || null;
  }

  // 試算表的網址和各分頁的 id；在垃圾桶裡或找不到時回傳 null（管理員看不到雲端硬碟，不看垃圾桶）
  async function info(id) {
    try {
      const f = isEditor() ? {} : await api(`${Google.DRIVE}/files/${id}?fields=trashed`);
      if (f.trashed) return null;
      const s = await sheetApi(id, '?fields=spreadsheetUrl,sheets.properties(sheetId,title,gridProperties.rowCount)');
      const sheetIds = Object.fromEntries(s.sheets.map(x => [x.properties.title, x.properties.sheetId]));
      const rowCount = Object.fromEntries(s.sheets.map(x => [x.properties.title, x.properties.gridProperties?.rowCount]));
      return { id, url: s.spreadsheetUrl, sheetIds, rowCount };
    } catch (e) {
      if (e.code === 'not_found') return null;
      throw e;
    }
  }

  // ---------- 修改紀錄（「修改紀錄」分頁，見 log.js、apps-script/meter.gs 的 addLog_） ----------
  //   這裡只記總部在 App 改的；管理員、業務員送來的由總部的程式記，直接在試算表改的由程式的 onEdit 記
  //   資料寫好了才記；沒記成功的（斷線）留在 cloud.logs，下次同步再補
  //   值寫試算表上的樣子（位置、設備是編號，顯示時才換成名稱），和程式記的一樣
  const LOG = '修改紀錄';
  const LOG_HEAD = ['時間', '誰', '動作', '表', '哪一筆', '欄位', '改之前', '改之後', '資料id'];
  const LOG_MANY = 300; // 一次超過這麼多列就合起來寫
  const NO_LOG = ['trash', 'contractLog'];
  const logText = (f, v) => (f.type === 'flag' ? (v ? '是' : '') : f.type === 'date' ? U.fmtDate(v) || '' : f.type === 'month' ? U.fmtMonth(v) || '' : String(v ?? '').trim());

  // 一筆改之前、改之後（before 沒有時是新增）→ 紀錄的列；試算表上還沒有的欄（before 沒有這個欄位）不算
  function logRows(t, before, after) {
    const row = (what, field = '', old = '', now = '') =>
      [U.fmtDateTime(new Date().toISOString()), '總部', what, titleOf(t), describe(t, after).slice(titleOf(t).length + 1), field, old, now, after.id];
    if (!before) return [row('新增')];
    return SCHEMAS[t].fields.filter(f => f.key in before && logText(f, before[f.key]) !== logText(f, after[f.key]))
      .map(f => row('修改', f.label, logText(f, before[f.key]), logText(f, after[f.key])));
  }

  // 太多時一張表、一種動作一列，寫幾筆
  function foldLog(rows) {
    if (rows.length <= LOG_MANY) return rows;
    const sum = new Map();
    rows.forEach(r => {
      const k = `${r[2]}\n${r[3]}`;
      if (!sum.has(k)) sum.set(k, { r, ids: new Set() });
      sum.get(k).ids.add(r[8]);
    });
    return [...sum.values()].map(({ r, ids }) => [...r.slice(0, 4), `共 ${ids.size} 筆`, '', '', '', '']);
  }

  async function writeLog(meta, rows) {
    const all = [...(cloud.logs || []), ...foldLog(rows)];
    if (!all.length) return;
    cloud.logs = all.slice(-1000);
    saveCloud();
    try {
      if (meta.sheetIds[LOG] === undefined) {
        const r = await api(`${Google.SHEETS}/${meta.id}:batchUpdate`, {
          method: 'POST',
          body: { requests: [{ addSheet: { properties: { title: LOG, gridProperties: { frozenRowCount: 1 } } } }] },
        });
        meta.sheetIds[LOG] = r.replies[0].addSheet.properties.sheetId;
        await api(`${Google.SHEETS}/${meta.id}/values:batchUpdate`, {
          method: 'POST',
          body: { valueInputOption: 'RAW', data: [{ range: a1(LOG, 'A1'), values: [LOG_HEAD] }] },
        });
      }
      await api(`${Google.SHEETS}/${meta.id}/values/${enc(a1(LOG, 'A1'))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: 'POST',
        body: { values: all },
      });
      delete cloud.logs;
    } catch (_) { /* 資料已經寫好了，不算同步失敗；下次再補 */ }
  }

  // 整個分頁讀回來（舊到新）：[{ at, who, what, table, desc, field, old, now, id }]；還沒有這個分頁時是空的
  async function readLog() {
    if (!cloud || cloud.sales) return [];
    const meta = cloud.spreadsheetId ? await info(cloud.spreadsheetId) : null;
    if (!meta || meta.sheetIds[LOG] === undefined) return [];
    const r = await api(`${Google.SHEETS}/${meta.id}/values:batchGet?ranges=${enc(a1(LOG))}`);
    const [head = [], ...rows] = r.valueRanges[0].values || [];
    const at = LOG_HEAD.map(h => head.indexOf(h));
    const keys = ['at', 'who', 'what', 'table', 'desc', 'field', 'old', 'now', 'id'];
    return rows.map(x => Object.fromEntries(keys.map((k, i) => [k, String(x[at[i]] ?? '')]))).filter(x => x.at);
  }

  // 清空每個分頁後寫入全部資料（建立試算表、匯入資料後用）
  async function writeAll(id, data) {
    const values = Sheet.toValues(data);
    const titles = Object.keys(values);
    await sheetApi(id, '/values:batchClear', {
      method: 'POST',
      body: { ranges: titles.map(t => a1(t)) },
    });
    await sheetApi(id, '/values:batchUpdate', {
      method: 'POST',
      body: {
        valueInputOption: 'RAW',
        data: [
          ...titles.map(t => ({ range: a1(t, 'A1'), values: values[t] })),
          { range: a1(Sheet.META.title, 'A1'), values: Sheet.metaValues() },
        ],
      },
    });
  }

  async function createSpreadsheet(data) {
    const s = await api(Google.SHEETS, { method: 'POST', body: Sheet.createBody(NAME) });
    // 先標記再寫資料：中途失敗時，下次還找得到這份試算表
    await api(`${Google.DRIVE}/files/${s.spreadsheetId}?fields=id`, {
      method: 'PATCH',
      body: { appProperties: { [MARK]: '1' } },
    });
    await sheetApi(s.spreadsheetId, ':batchUpdate', {
      method: 'POST',
      body: { requests: Sheet.setupRequests() },
    });
    await writeAll(s.spreadsheetId, data);
    return info(s.spreadsheetId);
  }

  // 被刪掉或改名的分頁補建回來（含格式），之後當作空分頁寫入這台裝置的資料
  //   隱藏的 _meta（格式版本）不見時也補建，讀不到版本時當作版本 1（見 sheet.js）
  async function ensureTabs(meta) {
    const need = Sheet.readRanges().filter(t => meta.sheetIds[t] === undefined);
    const noMeta = meta.sheetIds[Sheet.META.title] === undefined;
    if (!need.length && !noMeta) return;
    const r = await sheetApi(meta.id, ':batchUpdate', {
      method: 'POST',
      body: {
        requests: [
          ...need.map(title => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })),
          ...(noMeta ? [{ addSheet: { properties: { title: Sheet.META.title, hidden: true } } }] : []),
        ],
      },
    });
    r.replies.forEach(x => { meta.sheetIds[x.addSheet.properties.title] = x.addSheet.properties.sheetId; });
    if (!need.length) return;
    await sheetApi(meta.id, ':batchUpdate', {
      method: 'POST',
      body: { requests: Sheet.setupRequests(Object.fromEntries(need.map(t => [t, meta.sheetIds[t]]))) },
    });
    // 核取方塊的欄 Google 會填 FALSE：清掉，補建的分頁才是空的（同步時整張寫回這台的資料）
    await sheetApi(meta.id, '/values:batchClear', {
      method: 'POST',
      body: { ranges: need.map(t => a1(t)) },
    });
  }

  // 找到這次要同步的試算表（每次都重新確認：分頁可能被刪、試算表可能被丟到垃圾桶）
  //   管理員：總部的程式只碰總部那份，不用找
  async function locate() {
    let meta = cloud.spreadsheetId || isEditor() ? await info(cloud.spreadsheetId || '') : null;
    if (!meta && !isEditor()) {
      const id = await findSpreadsheet();
      if (id) meta = await info(id);
    }
    if (!meta) return null;
    await ensureTabs(meta);
    cloud.spreadsheetId = meta.id;
    cloud.url = meta.url;
    saveCloud();
    return meta;
  }

  // 「最新回報」「待確認抄表」分頁是試算表上的程式建的：有這個分頁才讀（讀不存在的分頁整次會失敗）
  async function pull(meta) {
    const titles = [...Sheet.readRanges(), Sheet.META.title, ...[Sheet.TONER, Sheet.CONFIRM].filter(t => meta.sheetIds[t] !== undefined)];
    const ranges = titles.map(t => `ranges=${enc(a1(t))}`).join('&');
    const r = await sheetApi(meta.id, `/values:batchGet?${ranges}`
      + '&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
    return Object.fromEntries(titles.map((t, i) => [t, r.valueRanges[i].values || []]));
  }

  // ---------- 讀回、合併、寫回 ----------
  // 每一欄都空白、沒勾的資料（以前從只有 id、沒勾的核取方塊的列讀進來的，見 sheet.js 的 junk）：試算表沒有了就直接拿掉，不用問、不用提醒
  const blankRec = (t, r) => SCHEMAS[t].fields.every(f => [undefined, null, '', false].includes(r[f.key]));

  // 一筆資料的簡短說明（提醒用），例如「設備：NB-001 會議室筆電 使用中」「選項：位置 3F 會議室」「異動：24-0001 2026/10/11 移機」
  function describe(t, r) {
    if (SCHEMAS[t].describe) return `${SCHEMAS[t].title}：${SCHEMAS[t].describe(r)}`;
    const { code, title, badge } = SCHEMAS[t].card || {};
    const date = SCHEMAS[t].period && SCHEMAS[t].fields.find(f => f.key === SCHEMAS[t].period.key);
    const tg = Refs.targetOf(t);
    const parts = SCHEMAS[t].card
      ? [date && U.fmtDate(r[date.key]), code && r[code], title && r[title], badge && r[badge]]
      : [tg?.group && r[tg.group], tg ? Refs.nameOf(t, r) : r.id];
    return `${SCHEMAS[t].title}：${parts.filter(Boolean).join(' ')}`;
  }

  // 試算表裡少了的資料（在試算表或其他裝置上刪掉了）：這台也跟著刪除，在提醒留一則，列出是哪幾筆，點了打開回收桶
  //   別台在 App 裡刪的已經在試算表的回收桶裡（見 trash.js）：跟著刪，不再放一份、不問
  //   在試算表裡刪的：放進回收桶（一次同步的同一組）；一次少了很多筆（可能是不小心選取一大片刪掉）時先問要跟著刪除，還是保留並寫回試算表
  //   選保留時，這幾筆標成待同步並加進這次的快照，接下來和其他修改一起寫回去
  //   管理員看不到回收桶：提醒不寫「可以到回收桶還原」，點了也不打開
  //   回收桶本身少了的（別台還原、清掉的）直接跟著拿掉，不問、不提醒
  function keepOrDelete(parsed, skip, snap) {
    const pending = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    const gone = TABLES.filter(t => !skip.includes(t) && t !== 'trash').flatMap(t => {
      const remote = new Set(parsed.data[t].map(r => r.id));
      return Store.list(t)
        .filter(r => !remote.has(r.id) && !pending.has(`${t}:${r.id}`) && !blankRec(t, r))
        .map(r => ({ table: t, id: r.id, rec: r, text: describe(t, r) }));
    });
    if (!gone.length) return;
    const binned = new Set((skip.includes('trash') ? [] : parsed.data.trash).map(e => `${e.table}:${e.rid}`));
    const loose = gone.filter(g => !binned.has(`${g.table}:${g.id}`));
    const toTrash = () => addToSnap(Trash.fromSheet(loose), snap);
    const bin = !isEditor();
    const undo = bin ? '\n不小心刪的話，可以到「設定 → 回收桶」還原。' : '';
    if (loose.length < MASS_DELETE) {
      toTrash();
      hooks.notify({
        title: `試算表刪了 ${gone.length} 筆，這台也跟著刪了`,
        body: `在試算表或其他裝置上刪掉的：\n${listed(gone).join('\n')}${undo}`,
        action: bin ? { type: 'trash' } : null,
      });
      return;
    }
    const lines = countText(loose);
    const del = confirm(`試算表裡少了 ${loose.length} 筆資料（${lines}），可能是在試算表或其他裝置上刪除了。\n\n`
      + '按「確定」：這台裝置也跟著刪除，放進回收桶。\n按「取消」：保留這些資料，並寫回試算表。');
    hooks.notify({
      title: `試算表裡少了 ${loose.length} 筆資料`,
      body: `${lines}。你選擇：${del ? '這台裝置也跟著刪除' : '保留，並寫回試算表'}。\n${listed(loose).join('\n')}${del ? undo : ''}`,
      action: del && bin ? { type: 'trash' } : null,
    });
    if (del) toTrash();
    else keepLocal(loose, snap);
  }

  // 試算表裡被清空的欄（這台有值、試算表變空白）：一次很多筆（可能有人把一大片清掉）時先問要跟著清空，還是保留這台的並寫回試算表
  //   少於 MASS_BLANK 筆照收，不問；勾選欄、業務員回報（處理好就清空）不算；試算表上沒有的欄不算（見 sheet.js 的 missing）
  //   這台自己也改了的（還沒同步）以這台的為準，不算
  const isBlank = v => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
  function keepBlanks(parsed, skip, snap) {
    const pending = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    const cleared = TABLES.filter(t => !skip.includes(t) && t !== 'trash').flatMap(t => {
      const fields = SCHEMAS[t].fields.filter(f => f.type !== 'flag' && f.key !== 'report');
      return parsed.data[t].flatMap(r => {
        const local = Store.get(t, r.id);
        if (!local || pending.has(`${t}:${r.id}`)) return [];
        const keys = fields.filter(f => f.key in r && isBlank(r[f.key]) && !isBlank(local[f.key]));
        return keys.length ? [{ table: t, id: r.id, text: `${describe(t, local)}（${keys.map(f => f.label).join('、')}）` }] : [];
      });
    });
    if (cleared.length < MASS_BLANK) return;
    const lines = countText(cleared);
    const blank = confirm(`試算表裡有 ${cleared.length} 筆資料的欄位被清空了（${lines}），可能是在試算表或其他裝置上清掉的。\n\n`
      + '按「確定」：這台裝置也跟著清空。\n按「取消」：保留這台的資料，並寫回試算表。');
    hooks.notify({
      title: `試算表裡有 ${cleared.length} 筆資料被清空`,
      body: `${lines}。你選擇：${blank ? '這台裝置也跟著清空' : '保留，並寫回試算表'}。\n${listed(cleared).join('\n')}${blank ? `\n${undoText('清掉')}` : ''}`,
      action: blank ? { type: 'sheet' } : null,
    });
    if (!blank) keepLocal(cleared, snap);
  }

  // 提醒裡列出的幾筆：最多 LIST_MAX 筆，其餘寫「等幾筆」
  function listed(items) {
    const shown = items.slice(0, LIST_MAX).map(g => g.text);
    if (items.length > LIST_MAX) shown.push(`…等 ${items.length} 筆`);
    return shown;
  }
  // 「設備 3 筆、位置 2 筆」
  const countText = items => TABLES.map(t => [t, items.filter(g => g.table === t).length])
    .filter(([, n]) => n).map(([t, n]) => `${SCHEMAS[t].title} ${n} 筆`).join('、');
  // 總部程式有在每天備份（見 apps-script/meter.gs 的 backup）才寫備份資料夾
  const undoText = verb => `不小心${verb}的話，可以在試算表的「檔案 → 版本記錄」${cloud?.backupAt ? '或雲端硬碟「設備管理 備份」' : ''}找回來，下次同步就會回來。`;

  // 保留這台的：標成待同步並加進這次的快照，接下來和其他修改一起寫回去（合併時也以這台的為準）
  function keepLocal(items, snap) {
    Store.markPending(items);
    const map = new Map(Store.pendingSnapshot().items.map(i => [`${i.table}:${i.id}`, i]));
    items.forEach(g => snap.items.push(map.get(`${g.table}:${g.id}`)));
  }

  // 在試算表或其他裝置上改了名字的清單（選項、人員、廠商）、設備編號：同一個 id，名字不一樣
  //   這台裝置自己也改了的（還沒同步）以這台的為準，不算
  function remoteRenames(parsed, skip, snap) {
    const pending = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    return TABLES.filter(t => Refs.isTarget(t) && !skip.includes(t)).flatMap(t => parsed.data[t]
      .map(after => ({ t, before: Store.get(t, after.id), after }))
      .filter(({ t: table, before, after }) => before && !pending.has(`${table}:${after.id}`)
        && Refs.nameOf(table, before) !== Refs.nameOf(table, after)));
  }

  // 在試算表或其他裝置上改了的位置、合約（同一個 id）：記下改之前的，合併之後記舊名字、修改紀錄
  //   這台裝置自己也改了的（還沒同步）以這台的為準，不算
  //   logs：合併前已經有的合約修改紀錄，合併後多出來的是其他裝置記的
  function remoteEdits(parsed, skip, snap) {
    const pending = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    const list = ['locations', 'contracts'].filter(t => !skip.includes(t)).flatMap(t => parsed.data[t]
      .filter(after => Store.get(t, after.id) && !pending.has(`${t}:${after.id}`))
      .map(after => ({ t, id: after.id, before: { ...Store.get(t, after.id) } })));
    return { list, logs: new Set(Store.list('contractLog').map(r => r.id)) };
  }

  // 改名的位置：舊名字加到「以前的名字」；改過的合約：記修改紀錄；改到的加進這次的快照
  //   在其他裝置的 App 裡改的已經記好了，不再記一次：位置的「以前的名字」跟著變了、合約多了新的修改紀錄
  function keepEdits({ list, logs }, snap) {
    const logged = new Set(Store.list('contractLog').filter(r => !logs.has(r.id)).map(r => r.contract));
    const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
    addToSnap(list.flatMap(({ t, id, before }) => {
      const now = Store.get(t, id);
      if (t === 'locations') return same(before.oldNames, now?.oldNames) ? Records.keepOldName(before, now) : [];
      return logged.has(id) ? [] : Records.logContract(before, now);
    }), snap);
  }

  // 用到舊名字的資料一起改；改到的加進這次的快照，和其他修改一起寫回去
  function cascade(renames, snap) {
    addToSnap(renames.flatMap(({ t, before, after }) => Refs.renameRefs(t, before, after)), snap);
  }

  // 合併之後才改的資料（[{ table, id }]）加進這次的快照：同一次寫回試算表
  function addToSnap(changed, snap) {
    if (!changed.length) return;
    const items = new Map(Store.pendingSnapshot().items.map(i => [`${i.table}:${i.id}`, i]));
    const inSnap = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    changed.forEach(c => {
      const k = `${c.table}:${c.id}`;
      if (inSnap.has(k)) snap.items = snap.items.map(i => (`${i.table}:${i.id}` === k ? items.get(k) : i));
      else {
        snap.items.push(items.get(k));
        inSnap.add(k);
      }
    });
  }

  // 設備、位置的編號：沒有的補上、重複的換下一號，這台裝置上新增的資料跟著換（見 records.js 的 followCodes）
  //   編號只在系統裡用、畫面上看不到（認機器看機型＋名稱，位置看名稱），所以換號不用提醒
  function fixCodes(snap, skip) {
    const local = new Set(snap.items.map(i => `${i.table}:${i.id}`));
    const isLocal = (t, id) => local.has(`${t}:${id}`);
    [['devices', fixDeviceCodes], ['locations', fixLocationCodes]].filter(([t]) => !skip.includes(t)).forEach(([t, fix]) => {
      const fixed = fix();
      addToSnap([...fixed.map(f => ({ table: t, id: f.id })), ...Records.followCodes(fixed, isLocal, t)], snap);
    });
  }

  // 回傳這次處理到的表；缺欄位的表不處理，修改留在待同步清單
  async function exchange(meta, snap) {
    const byTitle = await pull(meta);
    const parsed = Sheet.fromValues(byTitle);
    cloud.meterUrl = parsed.meterUrl;
    cloud.meterReadAt = parsed.meterReadAt;
    cloud.senderMail = parsed.senderMail;
    cloud.backupAt = parsed.backupAt;
    cloud.toner = parsed.toner;
    cloud.toConfirm = parsed.toConfirm;
    // 手動輸入、沒有 id 的列：剛給的 id 先寫回試算表，寫好了才放進這台裝置
    //   寫的時候斷線就整次停下來：這台裝置不會留著試算表上沒有的 id（下次讀回來會是另一個 id，改過的話同一筆會變兩筆）
    const ids = [
      ...parsed.addIdHeader.map(({ tab, col }) => ({ range: a1(tab, `${Sheet.colLetter(col)}1`), values: [[Sheet.ID]] })),
      ...parsed.idFixes.map(({ tab, row, col, id }) => ({ range: a1(tab, `${Sheet.colLetter(col)}${row}`), values: [[id]] })),
    ];
    if (ids.length) {
      await sheetApi(meta.id, '/values:batchUpdate', {
        method: 'POST',
        body: { valueInputOption: 'RAW', data: ids },
      });
    }
    problems = parsed.problems;
    problemsAt = Date.now();

    // 整個分頁是空的（剛補建或被清空）：用這台裝置的資料整張寫回去；缺欄位的表先不動
    //   這次就會寫好，「分頁是空的」不算看不懂的地方
    const empty = TABLES.filter(t => !byTitle[titleOf(t)].length);
    problems = problems.filter(p => !empty.some(t => titleOf(t) === p.tab));
    const skip = [...new Set([...parsed.broken, ...empty])];
    keepOrDelete(parsed, skip, snap);
    keepBlanks(parsed, skip, snap);
    const renames = remoteRenames(parsed, skip, snap);
    const edits = remoteEdits(parsed, skip, snap);
    Store.mergeRemote(parsed.data, skip, parsed.missing);
    cascade(renames, snap);
    keepEdits(edits, snap);
    fixCodes(snap, skip);
    // 試算表裡打的位置名字換成編號（異動改了的話，下面設備的位置跟著算）
    if (!skip.includes('locations')) addToSnap(Records.fixPlaceRefs(), snap);
    // 設備的位置＝最新一筆異動的新位置、異動的原位置接上前一筆（在試算表或其他裝置上改了異動）
    if (!skip.includes('devices') && !skip.includes('moves')) addToSnap(Records.syncLocations(), snap);
    hooks.onData();

    const local = Store.exportPayload();
    const all = Sheet.toValues(local);
    const writes = [];
    const appends = {};
    const deletes = [];
    const done = TABLES.filter(t => !parsed.broken.includes(t) || empty.includes(t));
    incomplete = TABLES.filter(t => !done.includes(t));

    empty.forEach(t => writes.push({ range: a1(titleOf(t), 'A1'), values: all[titleOf(t)] }));
    const handled = t => done.includes(t) && !empty.includes(t);

    // 試算表上原本的樣子（parsed.data 合併時沒有動到）；分頁是空的時整張寫回去，不算誰改的
    const was = Object.fromEntries(TABLES.map(t => [t, new Map(parsed.data[t].map(r => [r.id, r]))]));
    const logs = [];
    const overwritten = new Set(); // 這次用這台裝置的版本整列寫回的列
    const put = (t, rec) => {
      const title = titleOf(t);
      const row = parsed.rowOf[title]?.[rec.id];
      const values = Sheet.encodeRow(t, rec, parsed.headers[title]);
      if (!isEditor() && !NO_LOG.includes(t)) logs.push(...logRows(t, was[t].get(rec.id), rec));
      if (row) {
        writes.push({ range: a1(title, `A${row}`), values: [values] });
        overwritten.add(`${title}:${row}`);
      } else {
        (appends[title] ||= []).push(values);
      }
    };

    snap.items.forEach(({ table: t, id, del }) => {
      if (!handled(t)) return;
      const title = titleOf(t);
      if (del) {
        const row = parsed.rowOf[title]?.[id];
        if (row) deletes.push({ sheetId: meta.sheetIds[title], row });
        return;
      }
      const rec = Store.get(t, id);
      if (rec) put(t, rec);
    });
    // 只有 id、沒勾的核取方塊的列：刪掉
    parsed.junk.filter(j => handled(j.table)).forEach(j => deletes.push({ sheetId: meta.sheetIds[j.tab], row: j.row }));
    // 在 App 裡改好、這次整列寫回的資料，試算表上原本看不懂的地方已經不算問題了
    problems = problems.filter(p => !(p.row && overwritten.has(`${p.tab}:${p.row}`)));

    // 改名的標題寫回那一格，和其他修改同一次寫入
    parsed.rewrites
      .filter(c => handled(c.table) && !overwritten.has(`${c.tab}:${c.row}`))
      .forEach(c => writes.push({ range: a1(c.tab, `${Sheet.colLetter(c.col)}${c.row}`), values: [[c.value]] }));

    // 補上的欄：標題和每一列的值（這次整列寫回的不用另外寫），格式之後再設
    const added = parsed.addColumns.filter(c => handled(c.table));
    added.forEach(({ table: t, tab, key, col }) => {
      const letter = Sheet.colLetter(col);
      writes.push({ range: a1(tab, `${letter}1`), values: [[Sheet.TAB[t].fields.find(f => f.key === key).label]] });
      Object.entries(parsed.rowOf[tab] || {}).forEach(([id, row]) => {
        const rec = Store.get(t, id);
        if (rec && !overwritten.has(`${tab}:${row}`)) writes.push({ range: a1(tab, `${letter}${row}`), values: [[Sheet.encodeCell(t, key, rec)]] });
      });
    });

    // 順序：先改既有的列（不影響列號）→ 由下往上刪（前面的列號才不會跑掉）→ 最後才新增
    if (writes.length) {
      await sheetApi(meta.id, '/values:batchUpdate', {
        method: 'POST',
        body: { valueInputOption: 'RAW', data: writes },
      });
    }
    if (deletes.length) {
      deletes.sort((a, b) => b.row - a.row);
      await sheetApi(meta.id, ':batchUpdate', {
        method: 'POST',
        body: {
          requests: deletes.map(d => ({
            deleteDimension: { range: { sheetId: d.sheetId, dimension: 'ROWS', startIndex: d.row - 1, endIndex: d.row } },
          })),
        },
      });
    }
    if (added.length) {
      await sheetApi(meta.id, ':batchUpdate', {
        method: 'POST',
        body: { requests: added.flatMap(c => Sheet.addColumnRequests(meta.sheetIds[c.tab], c.table, c.key, c.col)) },
      });
      // 勾選的欄設成核取方塊時，Google 會把整欄的空白格填成 FALSE：資料下面的清掉，新增的列才會接在資料下面
      //   資料下面沒有空白列（分頁的列數剛好到資料最後一列）時沒東西要清，清了 Google 會回錯誤
      const last = tab => byTitle[tab].length - deletes.filter(d => d.sheetId === meta.sheetIds[tab]).length;
      const below = tab => !(meta.rowCount?.[tab] <= byTitle[tab].length);
      const flags = added.filter(c => Sheet.TAB[c.table].fields.find(f => f.key === c.key).type === 'flag' && below(c.tab));
      if (flags.length) {
        await sheetApi(meta.id, '/values:batchClear', {
          method: 'POST',
          body: { ranges: flags.map(c => a1(c.tab, `${Sheet.colLetter(c.col)}${last(c.tab) + 1}:${Sheet.colLetter(c.col)}`)) },
        });
      }
    }
    // 新增的列最後才加：可能插在中間（試算表裡有空白列時），之後就不能再依列號操作
    for (const [title, rows] of Object.entries(appends)) {
      await sheetApi(meta.id, `/values/${enc(a1(title, 'A1'))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: 'POST',
        body: { values: rows },
      });
    }
    // 新增的列沒有整欄的日期、數字格式（日期顯示成 46328）：加了列的分頁，每一欄的格式再設一次
    const formats = TABLES.filter(t => appends[titleOf(t)])
      .flatMap(t => Sheet.formatRequests(meta.sheetIds[titleOf(t)], t, parsed.headers[titleOf(t)]));
    if (formats.length) {
      await sheetApi(meta.id, ':batchUpdate', { method: 'POST', body: { requests: formats } });
    }
    if (!isEditor()) await writeLog(meta, logs);
    // 每張表都讀得到、改好了，才記成新的格式版本
    if (parsed.version < Sheet.VERSION && TABLES.every(t => done.includes(t))) {
      await sheetApi(meta.id, '/values:batchUpdate', {
        method: 'POST',
        body: { valueInputOption: 'RAW', data: [{ range: a1(Sheet.META.title, 'A1'), values: Sheet.metaValues() }] },
      });
    }
    return done;
  }

  // ---------- 讀信（自動抄表） ----------
  // 叫試算表上的程式讀一次信（讀信網址，見 apps-script/meter.gs 的 doGet），回 { count, fixed, at }；讀信失敗回 { failed: true }
  //   url：業務員叫的是總部的網址（同一支程式）
  //   網址是從試算表讀回來的：不是我們的總部（被人改過）就不連
  async function readMail(url = cloud.meterUrl) {
    try {
      if (!(await Google.trusted(url))) return { failed: true };
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const r = await res.json();
      if (r.at) cloud.meterReadAt = r.at;
      cloud.meterNoSender = !!r.noSender; // 還沒填寄信用 Gmail，程式不讀信（見 apps-script/meter.gs 的 senders_）
      return r;
    } catch (_) {
      return { failed: true };
    }
  }

  // 「2 封張數信待確認、補上 1 筆的設備」；都沒有時是空字串
  const mailText = r => [r?.count && `${r.count} 封張數信待確認`, r?.fixed && `補上 ${r.fixed} 筆的設備`].filter(Boolean).join('、');

  // ---------- 同步一次 ----------
  // 登入過期時不跳出視窗（要使用者點按鈕），只更新狀態；manual 為 true 時完成後提示
  //   mail：有讀信網址時先叫程式讀信，讀到的這次就一起拿回來（打開 App、切回來、按「同步」；改資料後的自動同步不讀）
  //     讀信失敗照樣同步（抄表頁「上次讀信」的時間不會更新），按「同步」時才提示；程式沒回傳時間的是舊版，按「同步」時也提示
  async function run({ manual = false, mail = false } = {}) {
    if (!cloud) return;
    if (running) {
      again = true;
      againMail ||= mail;
      return;
    }
    if (!Google.hasToken()) { emit(); return; }
    running = true;
    error = '';
    offline = false;
    lastRunAt = Date.now();
    emit();
    let demoted = false;
    try {
      let mailed = null;
      if (isSales()) {
        // 讀信和拿資料同時做（讀信要幾秒，排隊會很慢）；這次讀到的下次更新才看得到（試算表上的程式每小時也會自己讀）
        //   自動的（打開、切回來）10 分鐘內讀過就不讀，按「更新」照讀
        const mailing = mail && (manual || salesMailDue()) ? readMail(cloud.hq) : null;
        await pushSales(Store.pendingSnapshot());
        await pullSales(manual);
        if (mailing && (await mailing).at) saveCloud();
        // 剛勾了管理員（見 pullSales）：接著照總部那樣同步，拿整份
        if (!isEditor()) return;
      } else if (isEditor()) {
        // 管理員：和業務員一樣叫總部讀信（10 分鐘內讀過就不讀）；讀信的問題是總部要處理的，不提示，只寫讀到幾筆
        const r = mail && (manual || salesMailDue()) ? await readMail(cloud.hq) : null;
        mailed = r?.at && !r.noSender ? r : null;
      } else if (mail && cloud.meterUrl) mailed = await readMail();
      const snap = Store.pendingSnapshot();
      let meta = await locate();
      // 管理員：總部的試算表打不開時不能重建（那是總部的）
      if (!meta && isEditor()) throw new Error('總部的試算表打不開，請找總部');
      if (!meta) {
        // 試算表被刪掉或丟進垃圾桶：不小心的話重建；想重新開始的話取消連結
        const rebuild = confirm(`雲端的「${NAME}」試算表找不到了，可能被刪除或丟進垃圾桶。\n\n`
          + '按「確定」：用這台裝置的資料重新建立一份。\n按「取消」：取消連結，這台裝置的資料會保留。');
        if (!rebuild) {
          disconnect();
          hooks.toast('已取消連結');
          hooks.notify({ title: '已取消連結', body: '雲端的試算表不見了，你選擇取消連結。這台裝置的資料還在，之後可以再連結。' });
          return;
        }
        meta = await createSpreadsheet(Store.exportPayload());
        Store.clearPending(snap);
        problems = [];
        incomplete = [];
        problemsAt = Date.now();
        cloud.spreadsheetId = meta.id;
        cloud.url = meta.url;
        hooks.toast('已用這台裝置的資料重新建立試算表');
        hooks.notify({ title: '已重新建立試算表', body: '雲端的試算表不見了，已用這台裝置的資料重新建立一份。' });
      } else if (snap.full && !isEditor()) { // 管理員不能整份蓋掉總部的（也看不到匯入）
        await writeAll(meta.id, Store.exportPayload());
        await writeLog(meta, [[U.fmtDateTime(new Date().toISOString()), '總部', '匯入', '全部', '整份換成匯入的檔案', '', '', '', '']]);
        Store.clearPending(snap);
        problems = [];
        incomplete = [];
        problemsAt = Date.now();
      } else {
        Store.clearPending(snap, await exchange(meta, snap));
      }
      cloud.lastSyncAt = new Date().toISOString();
      saveCloud();
      okAt = Date.now();
      if (manual && mailed?.failed) hooks.toast('已同步，但讀信失敗：確認設定的總部程式網址對、部署時「誰可以存取」選了「任何人」', 'error');
      else if (manual && mailed?.noSender) hooks.toast('已同步，但還沒填寄信用 Gmail，所以沒有讀信：到「設定 → 自動抄表 → 機器設定」填', 'error');
      else if (manual && mailed && !mailed.at) hooks.toast('已同步，但試算表上的程式是舊版：重貼程式、存檔，再到「管理部署作業」換新版本', 'error');
      else if (manual) hooks.toast(mailText(mailed) ? `已同步（${mailText(mailed)}）` : '已同步');
    } catch (e) {
      // 管理員被取消了（或不能登入了）：換回業務員模式，下面馬上照業務員那樣再更新一次（沒送出的修改只送抄表、保養，見 pushSales）
      if (e.code === 'not_editor') {
        cloud.edit = false;
        saveCloud();
        demoted = true;
      } else if (e.code === 'network') offline = true;
      else if (e.code !== 'need_login') error = e.message || String(e);
      if (manual && offline) hooks.toast('目前沒有網路，連上後會自動同步');
      else if (manual && error) hooks.toast(`同步失敗：${error}`, 'error');
    } finally {
      running = false;
      emit();
      if (demoted) await run({ manual, mail }); // 等它跑完（排在後面的那一次它會接著跑）
      else if (again) {
        const m = againMail;
        again = againMail = false;
        run({ mail: m });
      }
      if (!running) idleWaiters.splice(0).forEach(fn => fn());
    }
  }

  // ---------- 業務員：送出新增的、向總部拿資料 ----------
  // 新增的抄表、保養（還沒送出的）：照總部試算表的標題列排好送過去，程式檢查過才寫進試算表（見 apps-script/meter.gs 的 salesAdd_）
  //   送完就從待送清單拿掉；沒過的（權限取消了、機器搬走了）在提醒寫原因，接著拿資料時這幾筆就不見了
  //   其他的修改（業務員不能改、不能刪，表單也打不開）不送，一起拿掉
  async function pushSales(snap) {
    const items = salesItems(snap);
    if (items.length) {
      const heads = cloud.heads || {};
      const r = await Google.script(cloud.hq, {
        action: 'add',
        items: items.map(({ table, id }) => {
          const tab = titleOf(table);
          const head = heads[tab] || Sheet.TAB[table].headers;
          return { tab, head, row: Sheet.encodeRow(table, Store.get(table, id), head) };
        }),
      });
      if (r.denied) return; // 拿資料時會清掉、請他找管理員
      if (r.error) throw new Error(/密語/.test(r.error) ? OLD_SCRIPT : r.error);
      const bad = (r.results || []).filter(x => x.error);
      if (bad.length) {
        const lines = bad.map(x => {
          const it = items.find(i => i.id === x.id);
          const rec = it && Store.get(it.table, it.id);
          return `${rec ? describe(it.table, rec) : x.id}：${x.error}`;
        });
        hooks.notify({ title: `有 ${bad.length} 筆沒有送出`, body: `${lines.slice(0, LIST_MAX).join('\n')}\n這幾筆沒有寫進總部，有問題請找管理員。` });
      }
    }
    Store.clearPending(snap);
  }

  // 拿資料：以總部的為主、疊上還沒送出的；不能登入了（取消勾選、填了離職日）：清掉這台的資料，請他找管理員
  //   總部的程式是舊版時，不認得「拿資料」，當成抄表程式回「密語不對」
  async function pullSales(manual) {
    const first = !cloud.lastSyncAt;
    const r = await Google.script(cloud.hq, { action: 'data' });
    if (r.denied) {
      Store.loadRemote({});
      Object.assign(cloud, { denied: true, toner: null, toConfirm: null });
      saveCloud();
      hooks.onData();
      error = r.error;
      return;
    }
    if (r.error) throw new Error(/密語/.test(r.error) ? OLD_SCRIPT : r.error);
    // 勾了管理員：這台只有他負責的那部分，清掉，run 接著照總部那樣同步、拿整份（要送的在 pushSales 已經送了）
    if (r.edit) {
      Store.loadRemote({});
      Object.assign(cloud, { denied: false, edit: true, name: r.name, email: r.email, perms: r.perms || [], all: !!r.all, admin: r.admin, heads: {} });
      saveCloud();
      return;
    }
    const parsed = Sheet.fromValues(r.values || {});
    Store.mergeRemote(parsed.data);
    const heads = Object.fromEntries(['抄表', '保養'].map(t => [t, r.values?.[t]?.[0]]).filter(([, h]) => h));
    Object.assign(cloud, {
      denied: false, name: r.name, email: r.email, perms: r.perms || [], all: !!r.all, admin: r.admin, heads, toner: parsed.toner, toConfirm: parsed.toConfirm,
      lastSyncAt: new Date().toISOString(),
    });
    saveCloud();
    okAt = Date.now();
    hooks.onData();
    if (manual) hooks.toast(first ? `已登入：業務員 ${r.name}` : '已更新');
  }

  function schedule(ms = 3000) {
    clearTimeout(timer);
    timer = setTimeout(() => run(), ms);
  }

  // ---------- 連結 ----------
  async function link() {
    running = true;
    emit();
    try {
      const about = await api(`${Google.DRIVE}/about?fields=user(emailAddress)`);
      const email = about.user.emailAddress;
      const local = Store.exportPayload();
      let meta = null;
      let meterUrl = '';
      let meterReadAt = '';
      let senderMail = '';
      let backupAt = '';
      let toner = null;
      let toConfirm = null;
      const found = await findSpreadsheet();
      if (found) meta = await info(found);

      // 雲端還沒有資料時，這台裝置的資料會寫過去：先確認是這個帳號（例如之前留著別人的資料）
      const localCount = Store.ownCount();
      const upload = async () => !localCount || !!await hooks.choose({
        title: '連結 Google',
        text: `這台裝置上有 ${localCount} 筆資料，會存到 ${email} 的 Google 試算表。`,
        options: [{ key: 'upload', label: '存到 Google 並連結' }],
        cancel: '先不連結',
      });
      if (!meta) {
        if (!await upload()) return;
        meta = await createSpreadsheet(local);
        Store.clearAllPending();
      } else {
        await ensureTabs(meta);
        const parsed = Sheet.fromValues(await pull(meta));
        ({ meterUrl, meterReadAt, senderMail, backupAt, toner, toConfirm } = parsed);
        const remoteCount = countRecords(parsed.data);
        if (!remoteCount) {
          if (!await upload()) return;
          await writeAll(meta.id, local);
          Store.clearAllPending();
        } else {
          // 兩邊都有資料：選以哪邊為主，另一邊整份換掉
          const lines = TABLES.map(t => [t, countRecords({ [t]: parsed.data[t] })]).filter(([, n]) => n)
            .map(([t, n]) => `${SCHEMAS[t].title} ${n} 筆`).join('、');
          const pick = !localCount ? 'cloud' : await hooks.choose({
            title: '連結 Google',
            text: `你的 Google 雲端硬碟裡已經有一份「${NAME}」（${lines}）。\n這台裝置上也有 ${localCount} 筆資料。`,
            options: [
              { key: 'cloud', label: '以 Google 為主', note: `這台換成 Google 的資料，這台目前的 ${localCount} 筆會被取代（建議先匯出 data.json 備份）` },
              { key: 'local', label: '以這台為主', note: 'Google 整份換成這台的資料，Google 上這台沒有的會不見' },
            ],
            cancel: '先不連結',
          });
          if (!pick) return;
          if (pick === 'local') {
            await writeAll(meta.id, local);
            Store.clearAllPending();
            hooks.notify({ title: '已改用這台的資料', body: `連結時雲端已經有資料（${lines}），已整份換成這台裝置的 ${localCount} 筆資料。` });
          } else {
            if (localCount) hooks.notify({ title: '已改用雲端的資料', body: `連結時雲端已經有資料（${lines}），這台裝置原本的 ${localCount} 筆資料被取代了。` });
            Store.loadRemote(parsed.data);
            hooks.onData();
          }
        }
      }
      cloud = { email, spreadsheetId: meta.id, url: meta.url, lastSyncAt: new Date().toISOString(), meterUrl, meterReadAt, senderMail, backupAt, toner, toConfirm };
      saveCloud();
      hooks.toast('已連結 Google 帳號');
    } catch (e) {
      hooks.toast(`連結失敗：${e.message || e}`, 'error');
    } finally {
      running = false;
      emit();
    }
    // 補上在試算表裡手動輸入的資料缺的 id 等
    if (cloud) await run();
  }

  // ---------- 自動抄表的讀信網址、寄信用 Gmail ----------
  // 寫在 _meta 分頁第 2 列、第 4 列（第 1 列是格式版本、第 3 列是試算表上的程式寫的，不動）；空字串是清掉。登入過期時丟出 need_login，請使用者先按「同步」
  async function setMeta(cell, key, field, value) {
    if (!cloud?.spreadsheetId) return;
    await sheetApi(cloud.spreadsheetId, '/values:batchUpdate', {
      method: 'POST',
      body: { valueInputOption: 'RAW', data: [{ range: a1(Sheet.META.title, cell), values: [[key, value]] }] },
    });
    cloud[field] = value;
    saveCloud();
    emit();
  }
  const setMeterUrl = url => setMeta('A2', Sheet.METER_KEY, 'meterUrl', url);
  const setSenderMail = mail => setMeta('A4', Sheet.SENDER_KEY, 'senderMail', mail);

  // ---------- 按鈕 ----------
  // 必須在使用者點擊的當下呼叫：登入過期時要先跳出 Google 視窗
  function login(after) {
    return Google.requestToken({ hint: cloud?.email || '' }).then(
      () => {
        autoLoginTried = false;
        return after === 'link' ? link() : run({ manual: true, mail: true });
      },
      e => {
        if (e.code === 'popup_failed_to_open') {
          Google.redirectLogin({ hint: cloud?.email || '', after });
          return;
        }
        if (e.code !== 'popup_closed' && e.code !== 'superseded') hooks.toast(e.message, 'error');
        emit();
      },
    );
  }

  const startLink = () => login('link');

  // 打開邀請連結後按「登入」：記下總部的網址，用自己的 Gmail 登入，向總部拿資料（必須在使用者點擊的當下呼叫）
  //   先記下來：登入視窗打不開、改成整頁跳轉時，跳回來還知道要向哪裡拿
  //   已經是別的總部的業務員：這台的資料（還有沒送出的）是那個總部的，先清掉，不會送到新的總部
  function join(url) {
    if (cloud?.sales && cloud.hq !== url) {
      Store.loadRemote({});
      Store.clearAllPending();
    }
    cloud = { sales: true, hq: url, email: '', name: '', admin: '' };
    error = '';
    saveCloud();
    emit();
    return login('sync');
  }

  // 業務員離開：清掉這台的資料、總部的網址（總部的資料不會動），交給 app.js 重新載入頁面
  async function leave() {
    if (!cloud?.sales) return;
    clearTimeout(timer);
    await disconnect();
    Store.wipe();
    hooks.onLogout();
  }

  function syncNow() {
    if (Google.hasToken()) return run({ manual: true, mail: true });
    if (!navigator.onLine) {
      noNetwork();
      hooks.toast('目前沒有網路，連上網路後再按「同步」');
      return Promise.resolve();
    }
    return login('sync');
  }

  // 登入過期又沒有網路：Google 的登入視窗載不出來，不跳；提示列顯示沒有網路
  function noNetwork() {
    offline = true;
    emit();
  }

  // 彈出視窗在某些手機上不能用時，改成整頁跳轉登入
  function loginByRedirect() {
    Google.redirectLogin({ hint: cloud?.email || '', after: cloud ? 'sync' : 'link' });
  }

  function disconnect() {
    cloud = null;
    error = '';
    offline = false;
    problems = [];
    incomplete = [];
    saveCloud();
    return Google.signOut();
  }

  // ---------- 登出 ----------
  // 等目前的同步（和排在後面的那一次）都跑完
  const idle = () => (running ? new Promise(fn => idleWaiters.push(fn)) : Promise.resolve());

  // 不能登出的原因（試算表還沒有這台裝置的全部資料）；可以登出時回傳空字串
  //   ok：這次同步成功了
  function logoutBlocker(ok) {
    const lines = [];
    if (!ok) {
      lines.push(offline ? '目前沒有網路，連上網路後再按一次「登出」。'
        : error ? `同步失敗：${error}\n請稍後再按一次「登出」。`
        : '還沒同步完成，請再按一次「登出」。');
    } else if (incomplete.length) {
      // 缺欄位的表沒辦法寫回試算表（見 exchange）；改回標題的說明在 problems 裡
      const tabs = incomplete.map(titleOf);
      const fix = problems.filter(p => tabs.includes(p.tab) && p.row === 1).map(Sheet.problemText);
      lines.push(`試算表的標題被改過，「${tabs.join('」「')}」的資料沒辦法寫回試算表：`,
        ...(fix.length ? fix : ['請到「提醒」看要改回哪個標題']), '改回來之後，再按一次「登出」。');
    } else if (Store.pendingCount()) {
      lines.push(`還有 ${Store.pendingCount()} 筆沒有同步完成，請再按一次「登出」。`);
    }
    return lines.length ? `還不能登出：要先確定試算表裡有這台裝置的全部資料，登出才不會遺失。\n\n${lines.join('\n')}` : '';
  }

  // 必須在使用者點擊的當下呼叫：登入過期時要先跳出 Google 視窗（第一個 await 之前）
  //   ask：最後確認的文字（換成業務員時另外寫），沒有時照平常登出的寫法
  async function logout(ask = '') {
    if (!cloud || cloud.sales || loggingOut) return;
    loggingOut = true;
    emit();
    let wiped = false;
    try {
      if (!Google.hasToken()) await Google.requestToken({ hint: cloud.email });
      wiped = await finishLogout(ask);
    } catch (e) {
      if (e.code === 'popup_failed_to_open') hooks.toast('登入視窗打不開，請先用「改用整頁登入」同步，再按「登出」', 'error');
      else if (e.code !== 'popup_closed' && e.code !== 'superseded') hooks.toast(e.message || String(e), 'error');
    } finally {
      // 清掉資料之後不再更新畫面（提醒會把舊的訊息寫回去），交給 app.js 重新載入頁面
      if (wiped) hooks.onLogout();
      else {
        loggingOut = false;
        emit();
      }
    }
  }

  // 回傳是否已經清掉資料
  async function finishLogout(ask) {
    autoLoginTried = false;
    clearTimeout(timer);
    await idle();
    const start = Date.now();
    await run();
    await idle();
    if (!cloud) return false; // 同步時發現試算表不見了、選擇取消連結：資料留在這台裝置
    const blocker = logoutBlocker(okAt >= start && !error && !offline);
    if (blocker) {
      alert(blocker);
      return false;
    }
    if (!confirm(ask || `登出後，這台裝置上的資料會清除。\n資料都存在 ${cloud.email} 的 Google 試算表裡，下次登入會再抓回來。\n\n確定登出？`)) return false;
    await disconnect();
    Store.wipe();
    return true;
  }

  // 資料改了：登入有效就等幾秒後一起送出；過期了，趁這次點擊（儲存、刪除）跳出 Google 視窗
  //   每次打開 App 只自動跳一次，被關掉或失敗就改顯示「同步」按鈕，不一直打擾；沒有網路時不跳
  function changed() {
    if (!cloud) return;
    if (Google.hasToken()) {
      emit();
      schedule();
      return;
    }
    if (!navigator.onLine) {
      noNetwork();
      return;
    }
    emit();
    if (autoLoginTried || !Google.ready()) return;
    autoLoginTried = true;
    Google.requestToken({ hint: cloud.email }).then(() => { autoLoginTried = false; run(); }, () => emit());
  }

  // ---------- 啟動 ----------
  function init(h) {
    hooks = { ...hooks, ...h };
    Store.onChange(changed);

    const back = Google.consumeRedirect();
    if (back?.error) hooks.toast(back.error, 'error');
    else if (back?.after === 'link') link();
    else if (cloud) run({ manual: back?.after === 'sync', mail: true });

    // 從背景切回來時抓一次最新資料（可能在試算表或另一台裝置改過），也更新「上次同步是幾小時前」的提示
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      emit();
      if (cloud && Google.hasToken() && Date.now() - lastRunAt > 30000) run({ mail: true });
    });
    // 網路恢復時馬上同步；登入過期時沒辦法自動同步，提示列改成請使用者按「同步」
    window.addEventListener('online', () => {
      if (cloud && Google.hasToken()) run();
      else emit();
    });
    emit();
  }

  return { init, state, isSales, isEditor, salesAll, salesCan, salesSee, startLink, join, leave, syncNow, loginByRedirect, logout, setMeterUrl, setSenderMail, describe, readLog };
})();
