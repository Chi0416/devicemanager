// 進入點：分頁、列表、表單、設備詳情、位置詳情、客戶詳情、清單、Google 雲端硬碟同步、提醒、資料備份、回收桶
//   底部 6 格：總覽｜客戶｜位置｜設備｜抄表｜更多；更多裡一格一個：合約、保養、維修、手冊、翻新、異動、人員、設定（見 IN_MORE）
//   電腦版的側欄全部展開，不用更多，設定在最下面
//   資料讀出來了才開始（見 storage.js 的 ready）
Store.ready.then(() => {
  // 舊資料轉換（位置獨立成表、合約綁位置，見 records.js 的 upgrade）：畫任何東西之前先做
  Records.upgrade();
  // 回收桶超過 90 天的清掉（見 trash.js）
  Trash.purge();
  const TAB_KEY = `${Store.PREFIX}tab`;
  const LOGOUT_KEY = `${Store.PREFIX}loggedOut`; // 登出後重新載入頁面時顯示「已登出」（sessionStorage，登出清資料時不會被清掉）
  const $ = id => document.getElementById(id);

  // 用手指、滑鼠操作時不畫焦點外框：小視窗打開、關掉時，瀏覽器會把焦點放到裡面的按鈕或剛才點的卡片上，
  //   畫出外框（顏色是系統的強調色，例如橘色），看起來像被選中；按 Tab 用鍵盤時照常畫（見 style.css 的 .pointer）
  document.addEventListener('pointerdown', () => document.documentElement.classList.add('pointer'), true);
  document.addEventListener('keydown', e => { if (e.key === 'Tab') document.documentElement.classList.remove('pointer'); }, true);

  // 連點兩下：彈出的頁面剛開、剛關時不接受點擊，第二下才不會點到下面的卡片，或剛打開那一頁裡的按鈕
  let sheetAt = 0;
  const sheetMoved = () => { sheetAt = performance.now(); };
  const sheets = []; // 開著的 sheet，後開的在後面（畫面上最上面的不一定是 HTML 裡最後一個：位置詳情在設備詳情後面，卻常常先開）
  function sheetsMoved(list) {
    list.filter(m => m.target.tagName === 'DIALOG').forEach(({ target }) => {
      sheetMoved();
      if (sheets.includes(target)) sheets.splice(sheets.indexOf(target), 1);
      if (target.open) sheets.push(target);
    });
  }
  const sheetWatch = new MutationObserver(sheetsMoved);
  sheetWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  document.addEventListener('click', e => {
    if (!e.isTrusted || performance.now() - sheetAt >= 350) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // ---------- 提示訊息（有開啟的 sheet 時顯示在最上面那一層） ----------
  const toastEl = $('toast');
  let toastTimer;
  function toast(msg, kind = '') {
    sheetsMoved(sheetWatch.takeRecords()); // 剛開、剛關的還沒通知到這裡
    (sheets.filter(d => d.open).at(-1) || document.body).appendChild(toastEl);
    toastEl.textContent = msg;
    toastEl.className = `show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = ''; }, kind === 'warn' ? 5000 : kind === 'error' ? 3500 : 1800);
  }

  // ---------- 頁面 ----------
  // 各種紀錄的頁：[資料表, 新增按鈕上寫的]；抄表在底部自己一格，其他在「更多」裡
  const RECORD_PAGES = [['maintenance', '保養'], ['repairs', '維修'], ['manual', '故障碼'], ['refurbs', '翻新'], ['readings', '抄表'], ['contracts', '合約'], ['moves', '異動']];
  const PAGES = {
    overview: { title: '總覽' },
    customers: { title: '客戶' },
    locations: { title: '位置' },
    people: { title: '人員' },
    devices: SCHEMAS.devices,
    ...Object.fromEntries(RECORD_PAGES.map(([k]) => [k, SCHEMAS[k]])),
  };
  const lists = {
    // 總覽：各型號有幾台（見 overview.js）；點一個型號到設備頁，篩好狀態和型號
    overview: createOverview({
      onPick(status, model) {
        showTab('devices');
        lists.devices.show({ filter: status, keyword: model });
        window.scrollTo(0, 0);
      },
      // 要處理的「空著的位置」：到位置頁，篩好空著的
      onPlaces(filter) {
        showTab('locations');
        lists.locations.show({ filter });
        window.scrollTo(0, 0);
      },
      // 要處理的合約：到合約頁，只列那一格（見 contracts.js）
      onContracts(tile) {
        showTab('contracts');
        lists.contracts.show({ tile });
        window.scrollTo(0, 0);
      },
    }),
    // 客戶：每個客戶一張卡片（見 customers.js），點了打開客戶詳情
    customers: createCustomers(),
    // 位置：每個位置一張卡片（見 places.js），點了打開位置詳情
    locations: createPlaces(),
    // 人員：每個人一張卡片（見 people.js），點了打開人員表單
    people: createPeople(),
    // 點設備卡片打開詳情（見 detail.js）；狀態用選單篩選，在分組選單左邊
    devices: createList('devices', SCHEMAS.devices, { openForm: id => Detail.open(id), rows: () => Records.shownDevices(), filterSelect: '全部狀態' }),
    // 合約：上面四個方塊，下面行政狀態的篩選和清單（見 contracts.js）
    contracts: createContracts(),
    // 紀錄：卡片最上面那一排寫位置、設備，和設備卡片一樣小標題在上，下面才是內容（依紀錄的種類，見 records.js 的 recordCells）
    //   維修是修理筆記，不綁哪一台：沒有那一排；待補用選單篩選
    ...Object.fromEntries(RECORD_PAGES.filter(([k]) => k !== 'contracts').map(([k]) => [k, createList(k, SCHEMAS[k], {
      openForm: id => Form.open(k, id),
      device: Records.DEVICE_TABLES.includes(k) ? r => Records.recordCells(k, r) : null,
      filterSelect: k === 'repairs' ? '全部維修' : '',
    })])),
  };
  Object.values(lists).forEach(l => $('panels').appendChild(l.el));
  let current = 'devices';

  // 沒在看的頁先記著，切過去時才重畫（每存一筆不用把每一頁都畫一次）
  const stale = new Set();
  const refreshList = (k, l) => (l.el.hidden ? stale.add(k) : l.refresh());

  // 新增、修改、刪除之後：那一頁重畫，剛改的那筆閃一下；其他頁也重畫（清單改名時設備跟著改、異動改了設備的位置跟著改）
  function onChanged(key, rec) {
    Object.entries(lists).forEach(([k, l]) => (k === key ? l.changed(rec) : refreshList(k, l)));
    Detail.changed(key, rec);
    Place.changed(key, rec);
    Customer.changed(key, rec);
    Lists.refresh();
    if (menu.open) renderMenu();
  }
  // 人員表單的「複製邀請連結」（schema 的 action，見 invite）
  Form.init({ toast, onChanged, action: (t, rec) => { if (t === 'people' && rec) invite(rec); } });
  Picker.init({ toast, onChanged });
  // 清單裡點一個位置、客戶：打開位置詳情、客戶詳情（其他打開表單）
  const DETAILS = { locations: Place, customers: Customer };
  Lists.init({ toast, onChanged, openItem: (t, id) => (DETAILS[t] ? DETAILS[t].open(id) : Form.open(t, id)) });
  Detail.init();
  Place.init();
  Customer.init();

  // ---------- 分頁 ----------
  // 新增按鈕：這一頁新增到哪張表、按鈕上寫什麼；總覽沒有新增按鈕
  // 只能看的表（手冊）沒有新增按鈕
  const ADD = { customers: ['customers', '客戶'], locations: ['locations', '位置'], people: ['people', '人員'], devices: ['devices', '設備'], ...Object.fromEntries(RECORD_PAGES.filter(([k]) => !SCHEMAS[k].readOnly).map(([k, what]) => [k, [k, what]])) };
  // 底部、側欄、更多裡的格子
  const tabBtns = [...document.querySelectorAll('[data-tab]')];
  const addBtn = $('btn-add');
  const addWhat = addBtn.querySelector('.add-what');

  // 更多：收在裡面的頁打開時，底部的更多亮著
  const IN_MORE = ['contracts', 'maintenance', 'repairs', 'manual', 'refurbs', 'moves', 'people'];
  // 業務員看不到的頁（人員；手冊是原廠的，總部程式不給，見 schema.js 的 manual）
  const ADMIN_PAGES = ['people', 'manual'];
  const moreBtn = $('btn-more');
  const morePanel = $('more-panel');
  const moreScrim = $('more-scrim');
  function setMore(open) {
    if (morePanel.hidden !== open) return;
    sheetMoved();
    morePanel.hidden = !open;
    moreScrim.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('more-open', open);
  }
  moreBtn.addEventListener('click', () => setMore(morePanel.hidden));
  moreScrim.addEventListener('click', () => setMore(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !morePanel.hidden) setMore(false); });
  // 打開時畫面變寬成側欄（平板轉向、拉寬視窗）：關掉，不然頁面會卡住不能捲
  matchMedia('(min-width: 960px)').addEventListener('change', e => { if (e.matches) setMore(false); });

  // key：哪一頁；提醒也會直接指定某一頁；業務員沒有人員、手冊頁（這台裝置之前記著那一頁時）
  function showTab(key) {
    if (!lists[key] || (ADMIN_PAGES.includes(key) && Sync.isSales())) key = 'devices';
    current = key;
    renderWho();
    $('page-title').textContent = PAGES[key].title;
    // 業務員只能新增抄表、保養（照權限，見 records.js 的 canAdd）
    const add = ADD[key] && Records.canAdd(ADD[key][0]) ? ADD[key] : null;
    addBtn.disabled = !add;
    if (add) {
      addWhat.textContent = add[1];
      addBtn.setAttribute('aria-label', `新增${add[1]}`);
    }
    tabBtns.forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === key)));
    moreBtn.setAttribute('aria-selected', String(IN_MORE.includes(key)));
    Object.entries(lists).forEach(([k, l]) => { l.el.hidden = k !== key; });
    if (stale.delete(key)) lists[key].refresh();
    try { localStorage.setItem(TAB_KEY, key); } catch (_) {}
  }

  tabBtns.forEach(b => b.addEventListener('click', () => {
    setMore(false);
    if (current !== b.dataset.tab) showTab(b.dataset.tab);
    window.scrollTo(0, 0);
  }));
  addBtn.addEventListener('click', () => { if (ADD[current]) Form.open(ADD[current][0], null); });

  const refreshAll = () => {
    Object.entries(lists).forEach(([k, l]) => refreshList(k, l));
    Detail.refresh();
    Place.refresh();
    Customer.refresh();
  };

  // ---------- 設定：最上面是帳號（Google 雲端硬碟、業務員），其他一項一列，點了打開自己的一頁 ----------
  //   清單（見 lists.js）、總部程式、自動抄表、資料備份；設定的東西變多也不會把設定擠亂
  const menu = $('menu-sheet');
  const settingsMenu = $('settings-menu');
  const listsMenu = $('lists-menu');

  // 設定裡的清單：幾項、幾個不在清單裡；客戶、位置、人員有自己的一頁，這裡不列
  const menuLists = () => Refs.lists().filter(l => !['locations', 'customers', 'people'].includes(l.table)).map(l => ({
    l, n: Refs.listItems(l).length, miss: new Set(Lists.missingOf(l).flatMap(x => x.values)).size,
  }));

  // 一列：名稱、下面一行小字（要處理的紅字）、右邊幾項
  const menuRow = (attr, { title, note = '', warn = false, uses = '' }) => `
    <li>
      <button type="button" class="list-item" ${attr}>
        <span class="member-info"><b>${U.esc(title)}</b>${note ? `<small class="${warn ? 'warn-text' : ''}">${U.esc(note)}</small>` : ''}</span>
        ${uses ? `<span class="uses">${U.esc(uses)}</span>` : ''}<span class="go" aria-hidden="true">›</span>
      </button>
    </li>`;

  // 設定的目錄：每一項寫現在的情形
  function renderSettingsMenu() {
    const st = Sync.state();
    const ls = menuLists();
    const miss = ls.reduce((n, x) => n + x.miss, 0);
    const t = Store.lastExportAt();
    const needLink = '連結 Google 帳號後才能設定';
    const trashN = Trash.groups().length;
    settingsMenu.innerHTML = [
      ['lists', { title: '清單', note: miss ? `${miss} 個不在清單裡` : '', warn: true, uses: `${ls.length} 種` }],
      ['hq', !st.linked ? { title: '總部程式', note: needLink }
        : st.meterUrl ? { title: '總部程式', uses: `已設定（${hqTail(st.meterUrl)}）` }
        : { title: '總部程式', note: '還沒設定：自動抄表、業務員都要用', warn: true }],
      ['meter', !st.linked ? { title: '自動抄表', note: needLink }
        : st.meterNoSender ? { title: '自動抄表', note: '還沒填寄信用 Gmail', warn: true }
        : { title: '自動抄表', note: st.meterReadAt ? `上次讀信 ${U.fmtDateTime(st.meterReadAt)}` : '' }],
      ['backup', st.linked ? { title: '資料備份', ...dailyBackup(st) } : { title: '資料備份', note: t ? `上次匯出：${U.fmtDateTime(t)}` : '尚未匯出過備份' }],
      ...(st.linked && !st.sales ? [['log', { title: '修改紀錄', note: '誰改了什麼' }]] : []),
      ['trash', { title: '回收桶', note: trashN ? '' : '是空的', uses: trashN ? `${trashN} 筆` : '' }],
    ].filter(([k]) => !st.edit || k === 'lists') // 管理員只有清單：總部程式、自動抄表、資料備份、修改紀錄、回收桶是總部的
      .map(([k, row]) => menuRow(`data-open="${k}"`, row)).join('');
  }

  // 清單頁分區：設備照新增設備時表單的順序；沒列在這裡的清單排在「其他」
  const LIST_GROUPS = [
    ['設備', ['options:類別', 'options:品牌', 'options:機型', 'options:世代', 'statuses', 'options:選配件']],
    ['保養', ['options:保養項目']],
    ['廠商', ['vendors']],
  ];

  // 每一份清單一列：名稱、幾項；有不在清單裡的值時寫出來
  function renderListsMenu() {
    const ls = menuLists();
    const listed = LIST_GROUPS.flatMap(([, keys]) => keys);
    const groups = [
      ...LIST_GROUPS.map(([head, keys]) => [head, keys.map(k => ls.find(x => x.l.key === k)).filter(Boolean)]),
      ['其他', ls.filter(x => !listed.includes(x.l.key))],
    ].filter(([, items]) => items.length);
    listsMenu.innerHTML = groups.map(([head, items]) => `
      <h3 class="section-head">${head}</h3>
      <ul class="member-list">${items.map(({ l, n, miss }) =>
        menuRow(`data-list="${U.esc(l.key)}"`, { title: l.title, note: miss ? `${miss} 個不在清單裡` : '', warn: true, uses: `${n} 項` })).join('')}</ul>`).join('');
  }
  listsMenu.addEventListener('click', e => {
    const btn = e.target.closest('[data-list]');
    if (btn) Lists.open(btn.dataset.list);
  });

  // 每天備份（總部程式複製整份試算表，見 apps-script/meter.gs 的 backup）：連結 Google 時設定目錄、資料備份頁寫上次備份
  //   還沒設定總部程式：不算問題；設定了卻沒有備份時間（舊版程式）、超過兩天沒備份：紅字
  const BACKUP_LATE = 2 * 864e5;
  function dailyBackup(st) {
    if (!st.meterUrl) return { note: '設定總部程式後，每天自動備份' };
    if (!st.backupAt) return { note: '總部程式要更新，才會每天備份', warn: true };
    const at = U.fmtDateTime(st.backupAt);
    return Date.now() - Date.parse(st.backupAt) > BACKUP_LATE ? { note: `超過兩天沒備份，上次 ${at}`, warn: true } : { note: `上次每天備份 ${at}` };
  }

  function renderDailyBackup(st) {
    const el = $('daily-backup');
    el.hidden = !st.linked || st.sales; // 業務員（包括管理員）沒有這一頁
    if (el.hidden) return;
    const { note, warn } = dailyBackup(st);
    el.innerHTML = `<b class="${warn ? 'warn-text' : ''}">${U.esc(note)}</b><br>`
      + '總部程式每天把試算表複製一份到雲端硬碟「設備管理 備份」，留 30 天。要找回資料：打開那天的備份，把要的列複製貼回試算表。';
  }

  function renderBackupInfo() {
    renderDailyBackup(Sync.state());
    $('stats').innerHTML = Object.entries(SCHEMAS).map(([k, s]) =>
      `<div><dt>${s.title}</dt><dd>${Store.list(k).length}</dd></div>`).join('');
    const t = Store.lastExportAt();
    $('last-export').textContent = t ? `上次匯出：${U.fmtDateTime(t)}` : '尚未匯出過備份';
  }

  // 資料改了、匯出匯入之後：設定開著時，目錄、清單、資料備份一起重畫
  function renderMenu() {
    renderSettingsMenu();
    renderListsMenu();
    renderBackupInfo();
    renderTrash();
  }

  function openMenu() {
    renderMenu();
    if (!menu.open) menu.showModal();
  }

  $('more-settings').addEventListener('click', () => { setMore(false); openMenu(); });
  $('side-settings').addEventListener('click', () => openMenu());
  menu.querySelector('[data-act="close"]').addEventListener('click', () => menu.close());
  menu.addEventListener('click', e => { if (e.target === menu) menu.close(); }); // 點背景關閉

  // 設定的子頁（index.html 的 .settings-page）：疊在設定上面打開，返回、點背景回到設定
  const pages = { lists: $('lists-page'), hq: $('hq-page'), meter: $('meter-page'), backup: $('backup-page'), log: $('log-page'), trash: $('trash-page') };
  function openPage(key) {
    if (key === 'trash') renderTrash();
    if (key === 'log') ChangeLog.open(pages.log.querySelector('.sheet-body'));
    pages[key].showModal();
    pages[key].querySelector('.sheet-body').scrollTop = 0;
  }
  settingsMenu.addEventListener('click', e => {
    const btn = e.target.closest('[data-open]');
    if (btn) openPage(btn.dataset.open);
  });
  Object.values(pages).forEach(dlg => dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-act="close"]')) dlg.close();
  }));

  // 修改紀錄（見 log.js）：只有總部看得到
  pages.log.addEventListener('click', e => { if (e.target.closest('[data-act="more-log"]')) ChangeLog.more(); });

  // ---------- 回收桶（見 trash.js）：只有總部看得到；還原、永久刪除、清空（要按兩次，不用瀏覽器的確認視窗） ----------
  let armed = null; // 按了第一次的按鈕：{ btn, text, timer }
  function disarm() {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed.btn.textContent = armed.text;
    armed = null;
  }
  function renderTrash() {
    disarm();
    Trash.render(pages.trash.querySelector('.sheet-body'));
  }
  pages.trash.addEventListener('click', e => {
    const back = e.target.closest('[data-restore]');
    if (back) {
      const r = Trash.restore(back.dataset.restore);
      if (r.error) toast(r.error, 'error');
      else {
        toast(`已還原 ${r.count} 筆`);
        onChanged(null, null);
      }
      renderTrash();
      return;
    }
    const btn = e.target.closest('[data-drop], [data-act="clear-trash"]');
    if (!btn) return;
    if (armed?.btn !== btn) {
      disarm();
      armed = { btn, text: btn.textContent, timer: setTimeout(disarm, 5000) };
      btn.textContent = btn.dataset.drop ? '再按一次，永久刪除' : '再按一次，清空回收桶';
      return;
    }
    if (btn.dataset.drop) Trash.drop(btn.dataset.drop);
    else Trash.clear();
    toast(btn.dataset.drop ? '已永久刪除' : '已清空回收桶');
    renderMenu();
  });

  function download(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('btn-export').addEventListener('click', async () => {
    const json = JSON.stringify(Store.exportPayload(), null, 2);
    const file = new File([json], 'data.json', { type: 'application/json' });
    // 手機優先用分享選單（可「儲存到檔案」或傳到雲端），不支援時改成直接下載
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if (e.name === 'AbortError') return;
        download(file);
      }
    } else {
      download(file);
    }
    Store.markExported();
    renderMenu();
    toast('已匯出 data.json');
  });

  // ---------- 以哪邊為主（匯入 data.json、連結 Google） ----------
  //   瀏覽器的「確定／取消」看不出按了會怎樣：每個按鈕寫出選哪邊、會做什麼
  //   options：[{ key, label, note }]；回傳選的 key，按 cancel 那顆、點背景、按 Esc 是 null
  const chooser = $('choose-sheet');
  let chosen = null;
  function choose({ title, text = '', options, cancel = '取消' }) {
    chooser.querySelector('.sheet-title').textContent = title;
    chooser.querySelector('.choose-text').textContent = text;
    chooser.querySelector('.choose-btns').innerHTML = [
      ...options.map(o => `<button type="button" class="wide-btn choice" data-key="${U.esc(o.key)}">
        <b>${U.esc(o.label)}</b>${o.note ? `<small>${U.esc(o.note)}</small>` : ''}</button>`),
      `<button type="button" class="wide-btn" data-key="">${U.esc(cancel)}</button>`,
    ].join('');
    chosen = null;
    chooser.showModal();
    return new Promise(resolve => chooser.addEventListener('close', () => resolve(chosen), { once: true }));
  }
  chooser.addEventListener('click', e => {
    const btn = e.target.closest('[data-key]');
    if (btn) chosen = btn.dataset.key || null;
    if (btn || e.target === chooser) chooser.close(); // 點背景關閉＝取消
  });

  const fileInput = $('file-import');
  $('btn-import').addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;

    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch (e) {
      toast('無法讀取：不是有效的 JSON 檔', 'error');
      return;
    }
    const parsed = Store.parseImport(obj);
    if (!parsed) {
      toast('檔案內容不是設備管理的備份格式', 'error');
      return;
    }

    // 連結了 Google 時選哪邊為主：以檔案為主會整份改寫試算表（其他裝置或試算表裡新增、還沒同步到這台的也會不見）；
    //   以 Google 為主只加入檔案裡多的（見 records.js 的 fileOnly）
    const linked = Sync.state().linked;
    const extra = linked ? Records.fileOnly(parsed) : [];
    const count = of => Object.keys(SCHEMAS).reduce((n, k) => n + of(k).length, 0);
    const pick = await choose({
      title: '匯入 data.json',
      text: `「${file.name}」有 ${count(k => parsed[k])} 筆資料，這台目前有 ${count(k => Store.list(k))} 筆。`,
      options: linked ? [
        { key: 'file', label: '以檔案為主', note: '這台和 Google 都換成檔案的內容。Google 有、檔案沒有的會不見' },
        { key: 'cloud', label: '以 Google 為主', note: `Google 的資料不動，只加入檔案裡 Google 沒有的（${extra.length} 筆）` },
      ] : [
        { key: 'file', label: '匯入', note: '這台的資料換成檔案的內容' },
      ],
    });
    if (!pick) return;

    let renamed = 0;
    if (pick === 'file') Store.replaceAll(parsed);
    else {
      Store.addAll(extra);
      renamed = Records.fileCodes(extra); // 編號撞到的換檔案那筆
    }
    Records.upgrade();
    Object.values(lists).forEach(l => l.reset());
    renderMenu();
    toast(pick === 'file' ? '匯入完成' : extra.length ? `已加入 ${extra.length} 筆${renamed ? `（${renamed} 個編號撞到，換了新的）` : ''}` : '檔案裡沒有 Google 沒有的資料');
  });

  // ---------- Google 雲端硬碟（同步的流程見 sync.js） ----------
  const cloudEl = $('cloud');
  const syncBar = $('sync-bar');
  const syncText = syncBar.querySelector('.sync-text');
  const syncBtn = syncBar.querySelector('.sync-btn');
  let syncAction = null;

  // 「3 小時前」；超過這麼久沒同步、登入又過期時，上方提示列提醒按「同步」
  const STALE = 60 * 60000;
  function ago(iso) {
    const min = Math.max(1, Math.floor((Date.now() - Date.parse(iso)) / 60000));
    if (min < 60) return `${min} 分鐘前`;
    const h = Math.floor(min / 60);
    return h < 24 ? `${h} 小時前` : `${Math.floor(h / 24)} 天前`;
  }

  // 登入過期時連上網路也不會自動同步，要按「同步」重新登入
  const offlineText = st => {
    if (st.needLogin) return st.pending ? `目前沒有網路，${st.pending} 筆資料還沒同步，連上網路後請按「同步」` : '目前沒有網路';
    return st.pending ? `目前沒有網路，${st.pending} 筆資料會在連上網路後自動同步` : '目前沒有網路，連上後會自動同步';
  };

  function syncStatusText(st) {
    if (st.running) return '同步中…';
    if (st.offline) return offlineText(st);
    if (st.error) return `同步失敗：${st.error}`;
    if (st.pending && st.needLogin) return `有 ${st.pending} 筆還沒同步，請按「同步」`;
    if (st.needLogin) return '登入已過期，按「同步」可以抓試算表的最新資料';
    if (st.pending) return `有 ${st.pending} 筆等待同步`;
    return '已是最新';
  }

  const redirectNote = '<p class="note muted">登入視窗打不開時，可以'
    + '<button type="button" class="link-btn" data-act="redirect">改用整頁登入</button>。</p>';

  function renderCloud(st) {
    $('cloud-head').textContent = st.edit ? '管理員' : st.sales ? '業務員' : 'Google 雲端硬碟';
    if (st.sales) {
      // 管理員（見 sync.js 的 isEditor）：看全部、改全部，用自己的 Gmail
      const can = st.edit ? '看全部、改全部' : `${salesCanText(st) ? `新增${salesCanText(st)}` : '只能看'}${st.salesAll ? '・看全部' : ''}`;
      const scope = st.edit ? '看得到、改得到全部；登入權限只有總部能改'
        : `${st.salesAll ? '看得到全部的客戶' : '只看得到你負責的客戶'}；新增的會送到總部，送出後不能改、不能刪`;
      cloudEl.innerHTML = `
        <ul class="member-list cloud-info">
          <li><span class="member-info"><small>姓名</small><b>${U.esc(st.salesName || '—')}</b></span></li>
          <li><span class="member-info"><small>帳號</small><b>${U.esc(st.email || '還沒登入')}</b></span></li>
          <li><span class="member-info"><small>可以做</small><b>${U.esc(can)}</b></span></li>
          <li><span class="member-info"><small>總部</small><b>${U.esc(st.admin || '—')}</b></span></li>
          <li><span class="member-info"><small>總部網址</small><b>${U.esc(hqTail(st.hq))}</b></span></li>
          <li><span class="member-info"><small>上次更新</small><b>${st.lastSyncAt ? U.fmtDateTime(st.lastSyncAt) : '—'}</b></span></li>
          <li><span class="member-info"><small>狀態</small><b class="${st.error ? 'warn' : ''}">${U.esc(salesStatusText(st))}</b></span></li>
        </ul>
        <button type="button" class="wide-btn primary" data-act="sync" ${st.running ? 'disabled' : ''}>${st.running ? '更新中…' : '更新'}</button>
        ${redirectNote}
        <button type="button" class="text-btn danger cloud-logout" data-act="leave">離開</button>
        <p class="note muted cloud-logout-note">${scope}。離開會清掉這台的資料，總部的資料不會動。</p>`;
      return;
    }
    if (!st.configured && !st.linked) {
      cloudEl.innerHTML = '<p class="note muted cloud-intro">雲端同步還沒設定好，目前資料只存在這台裝置。建議定期匯出 data.json 備份。</p>';
      return;
    }
    if (!st.linked) {
      // 業務員：iPhone 主畫面的 App 和 Safari 的資料分開，在 Safari 打開的邀請連結帶不過來，在這裡貼上（見 joinByPaste）
      //   狀態一變就重畫，貼好的連結要留著
      const typed = $('join-link')?.value || '';
      cloudEl.innerHTML = `
        <p class="note muted cloud-intro">連結後，資料會存到你自己的 Google 雲端硬碟（一份試算表）。手機和電腦登入同一個帳號，就能看到同一份資料，也可以直接用 Google 試算表查看、修改。</p>
        <button type="button" class="wide-btn primary" data-act="link" ${st.running ? 'disabled' : ''}>${st.running ? '連結中…' : '連結 Google 帳號'}</button>
        ${redirectNote}
        <div class="field join-link">
          <label for="join-link">業務員、管理員：貼上邀請連結</label>
          <input id="join-link" type="url" inputmode="url" autocomplete="off" placeholder="https://…?join=…">
        </div>
        <button type="button" class="wide-btn" data-act="join" ${st.running ? 'disabled' : ''}>用邀請連結登入</button>`;
      $('join-link').value = typed;
      return;
    }
    cloudEl.innerHTML = `
      <ul class="member-list cloud-info">
        <li><span class="member-info"><small>帳號</small><b>${U.esc(st.email)}</b></span></li>
        <li><span class="member-info"><small>上次同步</small><b>${st.lastSyncAt ? U.fmtDateTime(st.lastSyncAt) : '—'}</b></span></li>
        <li><span class="member-info"><small>狀態</small><b class="${st.error ? 'warn' : ''}">${U.esc(syncStatusText(st))}</b></span></li>
      </ul>
      ${st.problems.length ? `
        <p class="note warn-text">試算表裡有 ${st.problems.length} 個地方看不懂，這幾筆可能不正確。
          哪一列、哪一格請看<button type="button" class="link-btn" data-act="inbox">提醒</button>。</p>` : ''}
      <button type="button" class="wide-btn primary" data-act="sync" ${st.running ? 'disabled' : ''}>${st.running ? '同步中…' : '同步'}</button>
      ${st.url ? `<a class="wide-btn" href="${U.esc(st.url)}" target="_blank" rel="noopener">開啟試算表</a>` : ''}
      ${redirectNote}
      <button type="button" class="text-btn danger cloud-logout" data-act="logout" ${st.running || st.loggingOut ? 'disabled' : ''}>${st.loggingOut ? '登出中…' : '登出'}</button>
      <p class="note muted cloud-logout-note">登出會清除這台裝置上的資料，資料都還在試算表裡。要換別的 Google 帳號時先登出。</p>`;
  }

  // 業務員：沒有要送的資料，只有拿資料
  function salesStatusText(st) {
    if (st.running) return '更新中…';
    if (st.denied) return st.error || '你現在沒有登入權限，請找總部';
    if (st.offline) return st.pending ? `目前沒有網路，${st.pending} 筆會在連上網路後送出` : '目前沒有網路，看的是上次拿到的資料';
    if (st.error) return `更新失敗：${st.error}`;
    if (st.needLogin && st.pending) return `有 ${st.pending} 筆還沒送出，按「更新」重新登入`;
    if (st.needLogin) return st.lastSyncAt ? '登入已過期，按「更新」重新登入' : '還沒登入，按「更新」登入';
    if (st.pending) return `有 ${st.pending} 筆等待送出`;
    return '已是最新';
  }

  // 「同步」要在點擊的當下呼叫（登入過期時會跳出 Google 視窗）
  cloudEl.addEventListener('click', e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'link') Sync.startLink();
    else if (act === 'sync') Sync.syncNow();
    else if (act === 'redirect') Sync.loginByRedirect();
    else if (act === 'join') joinByPaste();
    else if (act === 'logout') Sync.logout();
    else if (act === 'leave') {
      const n = Sync.state().pending;
      const lost = n ? `還有 ${n} 筆${Sync.isEditor() ? '修改' : '新增的'}沒有送出，離開就沒了。\n` : '';
      if (confirm(`${lost}離開後，這台的資料會清掉，總部的資料不會動。之後要再看，請總部重新傳邀請連結。\n\n確定離開？`)) Sync.leave();
    }
    else if (act === 'inbox') {
      menu.close();
      Inbox.open();
    }
  });
  // 貼上邀請連結時先算是不是我們的總部（見 checkHq）
  cloudEl.addEventListener('input', e => {
    const url = e.target.id === 'join-link' && inviteFrom(e.target.value);
    if (url) checkHq(url);
  });

  // ---------- 總部程式、自動抄表 ----------
  //   總部程式：試算表上的小程式（apps-script/meter.gs）部署成網頁應用程式；自動抄表讀信、抄表程式回報、業務員拿資料都用它的網址
  //   每個人貼在自己的試算表上：App 只能碰自己建立的檔案，沒辦法替使用者裝；按鈕直接複製程式，不會貼到舊版
  //   自動抄表：機器把張數寄到 Gmail，總部程式寫進「待確認抄表」（App 確認了才寫進抄表）；客戶電腦上的抄表程式每天或每週回報，寫進「最新回報」
  //   「說明」打開 index.html 的 #meter-help：兩種送法、抄表程式怎麼用、出問題時
  const hqEl = $('hq');
  const meterEl = $('meter');
  let meterCode = null;
  // 先抓好程式：iPhone 只在點擊的當下准許寫入剪貼簿，按了才去抓會被擋
  const loadMeterCode = () => meterCode ||= fetch('apps-script/meter.gs')
    .then(r => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
    .catch(e => { meterCode = null; throw e; });

  // 總部程式網址：試算表上的程式部署成網頁應用程式的網址（公司帳號是 /a/macros/網域/s/…）；存在試算表裡，其他裝置同步後也有（見 sync.js 的 meterUrl）
  const METER_URL = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/;
  const needLinkNote = '<p class="note muted cloud-intro">連結 Google 帳號後才能設定。</p>';

  // 總部程式：只在帳號、試算表、網址變了才重畫：同步狀態一直在變，重畫會清掉正在打的網址、收起打開的步驟
  //   業務員看不到（設定的目錄是 admin-only）
  let hqKey = '';
  function renderHq(st) {
    const key = [st.linked, st.sales, st.email, st.url, st.meterUrl].join('|');
    if (key === hqKey) return;
    hqKey = key;
    if (st.sales || !st.linked) {
      hqEl.innerHTML = st.sales ? '' : needLinkNote;
      return;
    }
    loadMeterCode().catch(() => {});
    const copy = '<button type="button" class="link-btn" data-act="copy-meter">複製程式</button>';
    hqEl.innerHTML = `
      <p class="note muted cloud-intro">總部試算表上的小程式。自動抄表讀信、客戶電腦上的抄表程式、業務員拿資料，都用它的網址。它也每天備份一次試算表。</p>
      <details class="steps-box" ${st.meterUrl ? '' : 'open'}>
        <summary>設定步驟（用電腦做一次）</summary>
        <ol class="steps muted">
          <li>「${st.url ? `<a class="link-btn" href="${U.esc(st.url)}" target="_blank" rel="noopener">打開試算表</a>` : '打開試算表'}」（右上角頭像要是 ${U.esc(st.email)}）→「擴充功能」→「Apps Script」，刪掉原本的內容，按「${copy}」貼上，存檔</li>
          <li>左邊「服務」旁邊的 ＋ →「Google Sheets API」→「新增」</li>
          <li>上方選 install，按「執行」，照畫面允許（「進階」→「前往」）</li>
          <li>「部署」→「新增部署作業」→ 類型選「網頁應用程式」、誰可以存取選「任何人」→「部署」，複製網址貼到下面</li>
        </ol>
      </details>
      <div class="field meter-url">
        <label for="meter-url">總部程式網址</label>
        <input id="meter-url" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${U.esc(st.meterUrl)}">
      </div>
      <button type="button" class="wide-btn" data-act="save-meter-url">儲存網址</button>
      <p class="note muted">之後改了程式：按「${copy}」重貼、存檔，執行一次 install（有跳權限就允許），再「部署」→「管理部署作業」→ 鉛筆 → 版本選「新版本」→「部署」，網址不變。不要按「新增部署作業」，那會換一個新網址。</p>`;
  }

  // 自動抄表：機器設定、說明各一列
  let meterKey = '';
  function renderMeter(st) {
    const key = [st.linked, st.sales, st.meterUrl, st.senderMail, st.meterNoSender].join('|');
    if (key === meterKey) return;
    meterKey = key;
    if (st.sales) {
      meterEl.innerHTML = '';
      return;
    }
    const help = menuRow('data-act="meter-help"', { title: '說明', note: '兩種送法、抄表程式怎麼裝、出問題時' });
    if (!st.linked) {
      meterEl.innerHTML = `${needLinkNote}<ul class="member-list lists-menu">${help}</ul>`;
      return;
    }
    meterEl.innerHTML = `
      <p class="note muted cloud-intro">機器自己寄信、客戶按「提交計數器」的，總部程式放進「待確認抄表」，確認了才寫進抄表；抄表程式每天或每週回報，寫進「最新回報」。</p>
      ${st.meterUrl ? '' : '<p class="note warn-text">先到設定的「總部程式」設定好，才收得到。</p>'}
      <ul class="member-list lists-menu">
        ${menuRow('data-act="machine"', { title: '機器設定', note: st.senderMail ? `寄信用 Gmail：${st.senderMail}` : '還沒填寄信用 Gmail（程式只讀它寄來的信）', warn: !st.senderMail })}
        ${help}
      </ul>
      <p class="note muted">抄表程式裡已經有總部的網址和密語，不用填。5-866-112 寄測試信（結算月份空白，不算帳）。</p>`;
  }

  // 抄表頁最上面一排小字：上次讀信的時間（試算表上的程式每次看完信箱都記下來，同步時讀回來）
  //   有總部程式網址時，打開 App、切回來、按「同步」會先讀信再同步（見 sync.js 的 run）；同步中寫「同步中…」，同步完換回時間
  const meterLine = document.createElement('p');
  meterLine.className = 'meter-line';
  lists.readings.el.querySelector('.list').before(meterLine);
  function renderMeterLine(st) {
    meterLine.hidden = !st.linked || !(st.meterUrl || st.meterReadAt);
    // 還沒填寄信用 Gmail：程式不讀信，請管理員去填（業務員不用管）
    const noSender = st.meterNoSender && !st.sales;
    meterLine.classList.toggle('warn-text', noSender && !st.running);
    meterLine.textContent = st.running ? '同步中…' : noSender ? '沒有讀信：先到「設定 → 自動抄表 → 機器設定」填寄信用 Gmail'
      : `上次讀信 ${st.meterReadAt ? U.fmtDateTime(st.meterReadAt) : '—'}`;
  }

  async function saveMeterUrl() {
    const url = $('meter-url').value.trim();
    if (url && !METER_URL.test(url)) {
      toast('網址不對：要是 https://script.google.com/… 開頭、/exec 結尾', 'error');
      return;
    }
    if (url && !(await checkHq(url))) {
      toast('這不是 App 記的總部網址：新建的部署網址會變，請到「管理部署作業」編輯原本那個、換新版本', 'error');
      return;
    }
    try {
      await Sync.setMeterUrl(url);
      toast(url ? '已儲存，其他裝置同步後也有' : '已清除');
    } catch (e) {
      toast(e.code === 'need_login' ? '登入已過期，先按上面的「同步」再儲存' : `儲存失敗：${e.message || e}`, 'error');
    }
  }

  // 機器設定（index.html 的 #machine-sheet）：最上面填寄信用 Gmail，用到的列跟著打的字寫出來，離開那一格時存進試算表；121 寫登入 App 的那個 Gmail
  const machine = $('machine-sheet');
  const senderInput = $('sender-mail');
  const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function fillSender() {
    const mail = senderInput.value.trim();
    machine.querySelectorAll('[data-sender]').forEach(el => {
      el.textContent = !mail ? '先填上面的寄信用 Gmail' : el.dataset.sender === 'name' ? mail.split('@')[0] : mail;
      el.classList.toggle('muted', !mail);
    });
  }
  function openMachine() {
    const st = Sync.state();
    senderInput.value = st.senderMail;
    fillSender();
    machine.querySelectorAll('[data-email]').forEach(el => { el.textContent = st.email || '—'; });
    machine.showModal();
    machine.querySelector('.sheet-body').scrollTop = 0;
  }
  senderInput.addEventListener('input', fillSender);
  senderInput.addEventListener('change', async () => {
    const mail = senderInput.value.trim();
    if (mail === Sync.state().senderMail) return;
    if (mail && !MAIL.test(mail)) {
      toast('寄信用 Gmail 不對：要像 meter.abc@gmail.com', 'error');
      return;
    }
    if (!Sync.state().linked) {
      toast('連結 Google 後才會記住', 'error');
      return;
    }
    try {
      await Sync.setSenderMail(mail);
      toast(mail ? '已儲存，其他裝置同步後也有' : '已清除');
    } catch (e) {
      toast(e.code === 'need_login' ? '登入已過期，先按設定裡的「同步」再填' : `儲存失敗：${e.message || e}`, 'error');
    }
  });
  machine.querySelector('[data-act="close"]').addEventListener('click', () => machine.close());
  machine.addEventListener('click', e => { if (e.target === machine) machine.close(); }); // 點背景關閉

  // 自動抄表說明（index.html 的 #meter-help）：裡面的「機器設定」疊在上面打開，返回後回到說明
  const meterHelp = $('meter-help');
  function openMeterHelp() {
    meterHelp.showModal();
    meterHelp.querySelector('.sheet-body').scrollTop = 0;
  }
  meterHelp.addEventListener('click', e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close' || e.target === meterHelp) meterHelp.close();
    else if (act === 'machine') openMachine();
  });

  [hqEl, meterEl].forEach(el => el.addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (act === 'save-meter-url') saveMeterUrl();
    else if (act === 'machine') openMachine();
    else if (act === 'meter-help') openMeterHelp();
    else if (act === 'copy-meter') {
      try {
        await navigator.clipboard.writeText(await loadMeterCode());
        toast('已複製，到 Apps Script 貼上');
      } catch (_) {
        toast('複製失敗，請改用電腦的瀏覽器', 'error');
      }
    }
  }));

  // 畫面上方的提示列：只在需要使用者處理時出現；自動同步進行中不出現，免得一直閃
  function renderSyncBar(st) {
    let text = '';
    let btn = '';
    syncAction = null;
    const invite = joinUrl();
    if (invite && st.sales && invite === st.hq) dropJoin();
    if (invite && st.sales && invite !== st.hq) {
      // 已經是業務員，又打開另一個總部的邀請連結：問要不要換過去（這台的資料會換成新總部的）
      text = `收到另一個總部的邀請連結（${hqTail(invite)}），現在連的是 ${hqTail(st.hq)}`;
      btn = '換過去';
      syncAction = () => {
        const lost = st.pending ? `還有 ${st.pending} 筆新增的沒有送出，換過去就沒了。\n` : '';
        if (!confirm(`${lost}換到新的總部後，這台的資料會換成新總部的。\n\n確定換過去？`)) return;
        dropJoin();
        Sync.join(invite);
      };
    } else if (invite && !st.sales) {
      // 收到邀請：這個瀏覽器現在是別人的資料時，先登出（資料留在試算表）或清掉（只存在這台的）
      if (st.linked) {
        text = `收到邀請。要用自己的 Gmail 登入，這個瀏覽器的 ${st.email} 會先登出`;
        btn = '換過去';
        syncAction = () => Sync.logout(`換過去之前，會先同步，再清掉這台的資料。\n資料都留在 ${st.email} 的試算表裡，之後可以再登入。\n\n確定換過去？`);
      } else if (Store.ownCount()) {
        text = '收到邀請。這台的資料只存在這台，換過去會清掉';
        btn = '清掉';
        syncAction = () => {
          if (!confirm('這台的資料沒有存到 Google，清掉就沒了；要留的話，先到設定「匯出 data.json」。\n\n確定清掉，換過去？')) return;
          Store.wipe();
          Store.saved().then(() => location.reload());
        };
      } else {
        text = '收到邀請：用你的 Gmail 登入';
        btn = '登入';
        syncAction = () => {
          dropJoin();
          Sync.join(invite);
        };
      }
    } else if (st.sales && st.denied) {
      text = st.error || '你現在沒有登入權限，請找總部';
    } else if (st.sales && st.needLogin && !st.lastSyncAt && !st.running) {
      text = '還沒登入';
      btn = '登入';
      syncAction = Sync.syncNow;
    } else if (!st.linked) {
      text = '';
    } else if (st.running) {
      if (syncBar.hidden) return;
      text = '同步中…';
    } else if (st.offline) {
      text = offlineText(st);
    } else if (st.error) {
      text = `${st.sales ? '更新' : '同步'}失敗：${st.error}`;
      btn = '重試';
      syncAction = Sync.syncNow;
    } else if (st.pending && st.needLogin) {
      text = `有 ${st.pending} 筆還沒${st.sales ? '送出' : '同步'}`;
      btn = st.sales ? '更新' : '同步';
      syncAction = Sync.syncNow;
    } else if (st.needLogin && (!st.lastSyncAt || Date.now() - Date.parse(st.lastSyncAt) > STALE)) {
      // 登入過期就不會自動同步：試算表或其他裝置改過的資料，要按「同步」才看得到
      text = st.lastSyncAt ? `上次${st.sales ? '更新' : '同步'}是 ${ago(st.lastSyncAt)}` : '還沒有同步過';
      btn = st.sales ? '更新' : '同步';
      syncAction = Sync.syncNow;
    }
    syncBar.hidden = !text;
    syncText.textContent = text;
    syncBtn.hidden = !btn;
    syncBtn.textContent = btn;
  }

  syncBtn.addEventListener('click', () => { if (syncAction) syncAction(); });

  // ---------- 業務員（見 sync.js 的業務員） ----------
  //   管理員在人員表單按「複製邀請連結」：App 的網址加 ?join=總部試算表上的程式的網址（設定的總部程式網址，部署一次大家共用）
  const JOIN_KEY = `${Store.PREFIX}join`;
  // 總部網址只寫最後幾個字（…ImyHkzWyw）：手機、電腦一比就知道是不是連到同一個
  const hqTail = url => { const m = String(url ?? '').match(/\/s\/([\w-]+)\/exec/); return m ? `…${m[1].slice(-9)}` : '—'; };
  async function invite(rec) {
    const url = Sync.state().meterUrl;
    if (!url) {
      toast('先到設定的「總部程式」，把試算表上的程式部署好、填上網址', 'error');
      return;
    }
    const link = `${location.origin}${location.pathname}?join=${encodeURIComponent(url)}`;
    try {
      await navigator.clipboard.writeText(link);
      toast(`已複製，傳給${rec.name}`);
    } catch (_) {
      toast('複製失敗，請改用電腦的瀏覽器', 'error');
    }
  }
  //   業務員打開邀請連結：網址記在這個分頁（重新載入、登出後還在），網址列拿掉；上方提示列請他登入（見 renderSyncBar）
  const joinUrl = () => { try { return sessionStorage.getItem(JOIN_KEY) || ''; } catch (_) { return ''; } };
  // 是不是我們的總部（見 google.js 的 trusted）：要算一下，算過的記著
  //   貼上邀請連結時就先算好：按「用邀請連結登入」的當下才能直接打開登入視窗
  const hqChecked = new Map();
  const checkHq = url => (hqChecked.has(url) ? Promise.resolve(hqChecked.get(url))
    : Google.trusted(url).then(ok => { hqChecked.set(url, ok); return ok; }));
  const NOT_HQ = '這個邀請連結不是我們的總部，請找總部重新複製';
  const dropJoin = () => { try { sessionStorage.removeItem(JOIN_KEY); } catch (_) {} };
  (() => {
    const params = new URLSearchParams(location.search);
    const url = params.get('join');
    if (url === null) return;
    params.delete('join');
    const rest = params.toString();
    history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
    if (!METER_URL.test(url)) {
      toast('邀請連結不完整，請總部重新複製', 'error');
      return;
    }
    checkHq(url).then(ok => {
      if (!ok) return toast(NOT_HQ, 'error');
      try { sessionStorage.setItem(JOIN_KEY, url); } catch (_) {}
      renderSyncBar(Sync.state());
    });
  })();
  //   設定裡貼上邀請連結（整個連結，或只有總部網址）：和打開邀請連結一樣記下來，按的當下接著做提示列的按鈕（登入，或先問要不要換）
  function inviteFrom(text) {
    const s = String(text ?? '').trim();
    let url = s;
    try { url = new URL(s).searchParams.get('join') ?? s; } catch (_) {}
    return METER_URL.test(url) ? url : '';
  }
  function joinByPaste() {
    const url = inviteFrom($('join-link')?.value);
    if (!url) {
      toast('邀請連結不完整，請總部重新複製', 'error');
      return;
    }
    if (!hqChecked.has(url)) return void checkHq(url).then(joinByPaste); // 還沒算好（貼完馬上按）：算好再接著做
    if (!hqChecked.get(url)) return void toast(NOT_HQ, 'error');
    try { sessionStorage.setItem(JOIN_KEY, url); } catch (_) {}
    renderSyncBar(Sync.state());
    if (syncAction) syncAction();
  }
  //   業務員模式：編輯的按鈕藏起來（style.css 的 .sales），新增只有抄表、保養（照權限）；可以做什麼寫在設定裡
  //   換了模式、權限、看全部時全部重畫（設備頁、總覽只算他的，新增按鈕跟著權限）
  const salesCanText = st => [st.salesPerms.includes('記抄表') && '抄表', st.salesPerms.includes('記保養') && '保養'].filter(Boolean).join('、');
  let salesKey = null;
  // 總覽的標題旁邊寫登入的帳號（管理員、業務員一樣，其他頁不寫）；只存在這台的不寫
  let whoText = '';
  function renderWho() {
    const el = $('who');
    el.textContent = whoText;
    el.hidden = !whoText || current !== 'overview';
  }
  document.body.classList.toggle('sales', Sync.isSales());
  function showSales(st) {
    whoText = st.linked ? st.email || st.salesName : '';
    renderWho();
    const k = [st.sales, st.edit, st.salesAll, st.salesPerms.join()].join('|');
    const first = salesKey === null;
    if (k === salesKey) return;
    salesKey = k;
    if (first) return; // 打開 App 時已經照存著的狀態畫好了
    document.body.classList.toggle('sales', st.sales && !st.edit); // 管理員的畫面照總部
    refreshAll();
    Lists.refresh();
    checkLists();
    checkReports();
    showTab(current);
  }

  // ---------- 啟動 ----------
  if (!Store.available) {
    const banner = $('banner');
    banner.textContent = Store.unreadable ? '這台存的資料讀不出來：請把這個頁面關掉再打開一次。現在輸入的不會存。'
      : '這個瀏覽器目前不允許儲存資料（可能是無痕模式或隱私設定），輸入的資料關掉頁面後就會消失。';
    banner.hidden = false;
  }
  // 請瀏覽器盡量不要自動清掉這個網站的資料
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  refreshAll();
  // 換日後回到這個頁面（例如手機隔天從背景切回來）時全部重畫：快到期的提醒跟著今天的日期變
  let renderedDay = U.today();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || U.today() === renderedDay) return;
    renderedDay = U.today();
    refreshAll();
  });
  let savedTab = 'devices';
  try { savedTab = localStorage.getItem(TAB_KEY) || 'devices'; } catch (_) {}
  showTab(savedTab);
  try {
    if (sessionStorage.getItem(LOGOUT_KEY)) {
      sessionStorage.removeItem(LOGOUT_KEY);
      toast('已登出，這台裝置上的資料已清除');
    }
  } catch (_) {}

  // ---------- 提醒（見 inbox.js） ----------
  // 點提醒：打開那一筆資料、打開試算表、切到相關頁面、打開回收桶或同步
  Inbox.init({
    onAction(a) {
      if (a.type === 'record') {
        if (!Store.get(a.table, a.id)) {
          toast('這筆資料已經不在了');
          return;
        }
        showTab(a.table);
        Form.open(a.table, a.id);
      } else if (a.type === 'device') {
        // 保固快到期：打開設備詳情
        if (!Store.get('devices', a.id)) {
          toast('這台設備已經不在了');
          return;
        }
        Detail.open(a.id);
      } else if (a.type === 'tab') {
        showTab(a.tab);
        window.scrollTo(0, 0);
      } else if (a.type === 'sheet') {
        const url = Sync.state().url;
        if (url) window.open(url, '_blank', 'noopener');
        else toast('還沒有連結 Google 試算表');
      } else if (a.type === 'trash') {
        // 管理員看不到回收桶（舊的提醒還留著打開回收桶）
        if (Sync.isEditor()) {
          toast('回收桶只有總部看得到');
          return;
        }
        openMenu();
        openPage('trash');
      } else if (a.type === 'sync') {
        Sync.syncNow();
      } else if (a.type === 'list-import') {
        // 不在清單裡的值：一次加進清單
        const n = Refs.importMissing(a.scope);
        onChanged(Refs.listOfScope(a.scope)?.table, null);
        toast(n ? `已加入 ${n} 項到清單` : '都已經在清單裡了');
      } else if (a.type === 'list-open') {
        const l = Refs.listOfScope(a.scope);
        if (l) Lists.open(l.key);
      }
    },
  });

  // 設備裡填過、但不在清單裡的值（試算表手打的、清單做好之前填的）：每個範圍一則提醒，附「加入清單」
  //   找不到設備的紀錄（在試算表裡打錯了設備編號）、找不到的位置編號：各一則提醒，列出是哪幾筆
  function checkLists() {
    // 業務員只拿到一部分（別的位置、清單外的人都不在），不提醒找不到、不在清單裡
    const sales = Sync.isSales();
    const lostPlaces = Records.lostPlaces();
    Inbox.reconcile('lostplace:', lostPlaces.length ? [{
      key: 'lostplace:all',
      title: `有 ${lostPlaces.length} 筆資料找不到位置`,
      body: `${lostPlaces.slice(0, 10).map(o => `${SCHEMAS[o.table].title}：${SCHEMAS[o.table].describe?.(o.rec) || ''}（${o.value}）`).join('\n')}`
        + `${lostPlaces.length > 10 ? `\n…等 ${lostPlaces.length} 筆` : ''}\n可能是試算表裡的位置編號打錯了，改成正確的編號或位置的名稱就好。`,
    }] : []);
    const lost = Records.orphans();
    Inbox.reconcile('orphan:', lost.length ? [{
      key: 'orphan:records',
      title: `有 ${lost.length} 筆紀錄找不到設備`,
      body: `${lost.slice(0, 10).map(o => `${SCHEMAS[o.table].title}：${Records.describe(o.table, o.rec) || '沒有填設備'}`).join('\n')}`
        + `${lost.length > 10 ? `\n…等 ${lost.length} 筆` : ''}\n可能是設備編號打錯了，改成正確的編號就好。`,
    }] : []);
    Inbox.reconcile('notinlist:', (sales ? [] : Refs.missing()).map(m => ({
      key: `notinlist:${m.key}`,
      title: `有 ${m.values.length} 個${m.name}不在清單裡`,
      body: `${m.values.slice(0, 10).join('、')}${m.values.length > 10 ? `…等 ${m.values.length} 個` : ''}\n加進清單後，選單裡就選得到。`,
      buttons: [
        { label: '加入清單', action: { type: 'list-import', scope: m.key } },
        { label: '打開清單', action: { type: 'list-open', scope: m.key } },
      ],
    })));
  }
  checkLists();
  Store.onChange(checkLists);

  // 合約到期、快到期，合約還沒簽回，保固 30 天內到期：一份合約、一台設備各一則（計算見 records.js，總覽的「要處理」也是這些）
  //   處理掉（重新簽約、填實際結束日、保固過了）就變成「已解決」；內容只寫日期，天數每天變不會每天重新標成未讀
  function checkDue() {
    Inbox.reconcile('contract:', Records.contractsDue().map(c => ({
      key: `contract:${c.id}`,
      title: `${String(c.endDate) < U.today() ? '合約已到期' : '合約快到期'}：${Records.contractPlaces(c).join('、') || '沒有填位置'}`,
      body: `到期日 ${U.fmtDate(c.endDate)}`,
      action: { type: 'record', table: 'contracts', id: c.id },
    })));
    Inbox.reconcile('contract-out:', Records.contractsOut().map(c => ({
      key: `contract-out:${c.id}`,
      title: `合約還沒簽回：${Records.contractPlaces(c).join('、') || '沒有填位置'}`,
      body: `${c.taker ? `${c.taker} ` : ''}${U.fmtDate(c.outDate)} 拿走`,
      action: { type: 'record', table: 'contracts', id: c.id },
    })));
    Inbox.reconcile('warranty:', Records.warrantyDue().map(d => ({
      key: `warranty:${d.id}`,
      title: `保固快到期：${Records.label(d)}`,
      body: `保固到 ${U.fmtDate(d.warranty)}${d.location ? `（${Records.placeName(d.location)}）` : ''}`,
      action: { type: 'device', id: d.id },
    })));
  }
  checkDue();
  Store.onChange(checkDue);

  // 業務員回報的問題（抄表、保養的「業務員回報」）：一筆一則，點了打開那一筆；管理員清空就變成已解決；業務員自己那邊不提醒
  function checkReports() {
    const list = Sync.isSales() ? [] : ['readings', 'maintenance'].flatMap(t => Store.list(t)
      .filter(r => String(r.report ?? '').trim()).map(r => ({ t, r })));
    Inbox.reconcile('report:', list.map(({ t, r }) => ({
      key: `report:${t}:${r.id}`,
      title: `業務員回報：${Records.describe(t, r)}`,
      body: `${String(r.report).trim()}\n改好後把「業務員回報」清空。`,
      action: { type: 'record', table: t, id: r.id },
    })));
  }
  checkReports();
  Store.onChange(checkReports);

  // 試算表的資料讀回來之後，全部重畫
  Sync.init({
    toast,
    choose,
    notify: Inbox.add,
    onData() {
      refreshAll();
      Lists.refresh();
      checkLists();
      checkDue();
      checkReports();
      if (menu.open) renderMenu();
    },
    onStatus(st) {
      showSales(st);
      renderSyncBar(st);
      renderCloud(st);
      if (menu.open) renderSettingsMenu();
      renderDailyBackup(st);
      renderHq(st);
      renderMeter(st);
      renderMeterLine(st);
      Inbox.syncStatus(st);
    },
    // 登出：這台裝置的資料已經清掉，重新載入頁面，畫面和記在記憶體裡的東西全部從空白開始
    onLogout() {
      try { sessionStorage.setItem(LOGOUT_KEY, '1'); } catch (_) {}
      Store.saved().then(() => location.reload());
    },
  });

  // 離線也打得開（見 sw.js）：版本號跟著這個檔案網址後面的 ?v=，換版本時存在手機裡的那份也一起換
  if ('serviceWorker' in navigator) {
    const v = new URL(document.currentScript?.src || location.href).searchParams.get('v') || '';
    navigator.serviceWorker.register(`sw.js?v=${encodeURIComponent(v)}`).catch(() => {});
  }
});
