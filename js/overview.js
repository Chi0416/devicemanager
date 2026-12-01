// 總覽：最上面寫共幾台、幾種機型；下面是狀態方塊、資料錯誤、待處理、機器回報、各機型有幾台（計算見 records.js）
//   資料錯誤和待處理分開：資料本身有問題、修好就不見的是錯誤（見 ERRORS）；資料沒問題、該去做的事是待處理；抄表程式、張數信送上來的另外一區「機器回報」（見 REPORTED），不和手輸入的混在一起；哪一區沒有就不寫
//   狀態方塊：全部和每一種狀態各一格，寫幾台；點一格，下面的機型只算那個狀態（預設第一個狀態，這台裝置記住上次選的）
//   要處理：合約到期、快到期，合約還沒簽回（拿走超過 14 天），合約狀態異常（行政狀態和日期對不上），保固 30 天內到期，耗材快到了（預估 14 天內），該抄表了，狀態和位置對不上，空著的位置；機器回報：待確認抄表，碳粉快沒了（20% 以下），廢粉盒快滿（已裝 90% 以上），回報停了（超過 3 天）；
//     依資料算，處理掉就自己不見，沒有的那一列不列
//     保固…：點一列打開那份清單（#todo-sheet），點一項打開那台設備（一格放好幾台打開那個位置，裝機、撤機還沒抄表打開抄表表單）；空著的位置：到位置頁、篩好空著的（onPlaces）；合約：到合約頁，只列那一格（onContracts）
//   機型：依世代分組（機型清單的「世代」，空白時照型號猜），一個世代一張卡片，手機、電腦都兩欄，從左到右照世代清單排，同一列的卡片一樣高；
//     卡片標題寫「IM C 系列」和小計，下面一條線；組裡一行一個、照機型清單的順序，細長條是台數
//     點一個到設備頁，篩好狀態和機型（onPick，見 app.js）
function createOverview({ onPick, onPlaces, onContracts }) {
  const KEY = `${Store.PREFIX}overview.status`;
  const statusField = SCHEMAS.devices.fields.find(f => f.key === 'status');
  let status = null; // 選的狀態；'' 是全部；null 是還沒選過（用第一個狀態）
  try { status = localStorage.getItem(KEY); } catch (_) {}

  const el = document.createElement('section');
  el.className = 'panel overview';
  el.hidden = true;
  el.innerHTML = '<div class="overview-body"></div>';
  const bodyEl = el.querySelector('.overview-body');

  const todoDlg = document.getElementById('todo-sheet');
  const todoTitle = todoDlg.querySelector('.sheet-title');
  const todoRows = todoDlg.querySelector('.todo-rows');
  const todoEmpty = todoDlg.querySelector('.todo-empty');
  let todo = null; // 打開的那份清單（TODOS 的 key）

  const ICONS = {
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    pin: '<path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
    drop: '<path d="M12 3.5s6 6.4 6 10.8a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5z"/>',
    meter: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    signal: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.2" r="1"/><path d="M4 4l16 16"/>',
    swap: '<path d="M4 8h15l-4-4M20 16H5l4 4"/>',
  };
  // 結算月份：今年的寫「9 月」，其他年寫「2025/12 月」
  const monthText = m => `${m.slice(0, 4) === U.today().slice(0, 4) ? '' : `${m.slice(0, 4)}/`}${Number(m.slice(5, 7))} 月`;
  const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

  // 要處理的每一種：list 算出來的資料；summary 總覽那一列的小字；row 清單裡一項的大字、小字；open 點了打開什麼
  const TODOS = [
    {
      key: 'contracts', title: '合約到期、快到期', icon: 'doc', tone: 'warn',
      list: () => Records.contractsDue(),
      summary: list => {
        const late = list.filter(r => String(r.endDate) < U.today()).length;
        return [late && `${late} 份已到期`, list.length - late && `${list.length - late} 份 30 天內`].filter(Boolean).join('・');
      },
      // 有已到期的先看已到期
      go: () => onContracts(Records.contractsDue().some(r => String(r.endDate) < U.today()) ? 'over' : 'soon'),
    },
    {
      key: 'contractsOut', title: '合約還沒簽回', icon: 'doc', tone: 'warn',
      list: () => Records.contractsOut(),
      summary: list => `最久拿走 ${Math.round((Date.parse(U.today()) - Date.parse(list[0].outDate)) / 86400000)} 天`,
      go: () => onContracts('out'),
    },
    {
      key: 'contractIssues', title: '合約狀態異常', icon: 'doc', tone: 'warn',
      list: () => Records.contractIssues(),
      summary: () => '行政狀態和日期對不上',
      go: () => onContracts('issue'),
    },
    {
      key: 'warranty', title: '保固 30 天內到期', icon: 'shield', tone: 'warn',
      list: () => Records.warrantyDue(),
      summary: list => `最近一台 ${U.fmtDate(list[0].warranty)}`,
      row: d => ({ title: Records.label(d), sub: [Records.placeName(d.location), warrantyNote(d)?.text].filter(Boolean).join('・') }),
      open: d => Detail.open(d.id),
    },
    {
      // 用張數預估的（見 records.js 的 consumablesDue）；機器回報的廢粉盒、碳粉在「機器回報」那一區
      key: 'consumables', title: '耗材快到了', icon: 'drop', tone: 'warn',
      list: () => Records.consumablesDue(),
      summary: list => {
        const by = new Map();
        list.forEach(x => by.set(x.item, (by.get(x.item) || 0) + 1));
        return `預估 14 天內・${[...by].map(([k, v]) => `${k} ${v}`).join('、')}`;
      },
      row: x => ({ title: `${x.place.name} · ${x.item}`, sub: [Records.label(x.device), x.over ? '已經超過了' : `預估 ${Records.etaText(x.eta)}`].join('・') }),
      open: x => Detail.open(x.device.id),
    },
    {
      // 抄表程式回報碳粉 20% 以下的，一台一列，只寫低的那幾色（見 records.js 的 tonerDue）
      key: 'toner', title: '碳粉快沒了', icon: 'drop', tone: 'warn',
      list: () => Records.tonerDue(),
      summary: () => `機器回報 ${Records.TONER_LOW}% 以下`,
      row: x => ({ title: x.place.name, sub: `${Records.label(x.device)}・碳粉 ${x.low.map(l => `${l.color} ${l.pct}%`).join('、')}` }),
      open: x => Detail.open(x.device.id),
    },
    {
      // 抄表程式回報廢粉盒已裝 90% 以上的，一台一列（見 records.js 的 wasteDue）
      key: 'waste', title: '廢粉盒快滿', icon: 'drop', tone: 'warn',
      list: () => Records.wasteDue(),
      summary: () => `機器回報已裝 ${Records.WASTE_FULL}% 以上`,
      row: x => ({ title: x.place.name, sub: `${Records.label(x.device)}・已裝 ${x.waste}%` }),
      open: x => Detail.open(x.device.id),
    },
    {
      // 張數信、客戶提交的張數還沒寫進抄表（見 records.js 的 confirmsDue）；點了打開設備詳情確認，序號還沒登記的去新增設備
      key: 'confirms', title: '待確認抄表', icon: 'meter', tone: 'warn',
      list: () => Records.confirmsDue(),
      summary: list => {
        const by = new Map();
        list.forEach(x => by.set(x.confirm.source, (by.get(x.confirm.source) || 0) + 1));
        return [...by].map(([k, v]) => `${k} ${v}`).join('・');
      },
      row: x => (x.device
        ? { title: [x.place?.name, Records.label(x.device)].filter(Boolean).join(' · '), sub: Records.confirmWhen(x.confirm) }
        : { title: `序號 ${x.confirm.serial}`, sub: `${Records.confirmWhen(x.confirm)}・對不到設備，點了登記` }),
      open: x => (x.device ? Detail.open(x.device.id) : Form.open('devices', null, { serial: x.confirm.serial })),
    },
    {
      key: 'readings', title: '該抄表了', icon: 'meter', tone: 'warn',
      list: () => Records.readingsDue(),
      summary: () => '照合約的抄表週期，過了 10 天還沒抄',
      row: x => ({ title: `${x.place.name} · ${Records.label(x.device)}`, sub: [x.last ? `上次 ${monthText(x.last)}` : '還沒抄過', x.cycle, `${monthText(x.due)}該抄`].join('・') }),
      open: x => Detail.open(x.device.id),
    },
    {
      key: 'reports', title: '回報停了', icon: 'signal', tone: 'warn',
      list: () => Records.reportsDue(),
      summary: list => `超過 3 天沒回報・最久 ${list[0].days} 天`,
      row: x => ({ title: `${x.place.name} · ${Records.label(x.device)}`, sub: `最後回報 ${Records.reportWhen(x.report)}` }),
      open: x => Detail.open(x.device.id),
    },
    {
      key: 'mismatch', title: '狀態和位置對不上', icon: 'swap', tone: 'warn',
      list: () => Records.statusMismatch(),
      summary: () => '出租中但在倉庫或沒有位置，或庫存但在客戶那裡',
      row: x => ({
        title: [x.place?.name, Records.label(x.device)].filter(Boolean).join(' · '),
        sub: `${x.status}，但${!x.place ? '沒有位置' : x.place.stock ? '在倉庫' : '在客戶那裡'}`,
      }),
      open: x => Detail.open(x.device.id),
    },
    {
      key: 'crowded', title: '一格放好幾台', icon: 'pin', tone: 'warn',
      list: () => Records.crowdedPlaces(),
      summary: () => '一個位置只放一台，要撤機或移機',
      row: x => ({ title: x.place.name, sub: `${x.machines.length} 台：${x.machines.map(d => Records.label(d)).join('、')}` }),
      open: x => Place.open(x.id),
    },
    {
      key: 'noReading', title: '裝機、撤機還沒抄表', icon: 'meter', tone: 'warn',
      list: () => Records.movesNoReading(),
      summary: () => '當天沒有抄表，點一筆補上',
      row: x => ({ title: `${x.place} · ${Records.label(x.device)}`, sub: `${U.fmtDate(x.move.date)} ${x.move.type}` }),
      open: x => {
        const f = Records.readingForMove(x.move);
        Form.open('readings', null, f.preset, f);
      },
    },
    {
      key: 'places', title: '空著的位置', icon: 'pin', tone: 'blue',
      list: () => Records.emptyPlaces(),
      summary: () => '等安裝，或客戶不租了要停用',
      go: () => onPlaces('empty'),
    },
  ];
  const todoOf = k => TODOS.find(t => t.key === k);
  // 資料錯誤，照這個順序
  const ERRORS = ['crowded', 'mismatch', 'contractIssues', 'noReading'];
  // 機器回報：抄表程式、張數信送上來的，照這個順序；和手輸入的資料算出來的分開；其他的是待處理
  const REPORTED = ['confirms', 'toner', 'waste', 'reports'];

  // 狀態方塊：全部、清單裡沒停用的狀態（停用了但還有設備在用的也列）、不在清單裡的狀態
  function options() {
    const used = new Set(Records.shownDevices().map(Records.statusOf).filter(Boolean));
    const listed = Refs.items(statusField, { all: true }).filter(r => Refs.active('statuses', r) || used.has(r.name));
    const names = listed.map(r => r.name);
    return [
      { value: '', label: '全部', tone: '' },
      ...listed.map(r => ({ value: r.name, label: r.name, tone: Refs.tone('statuses', r) })),
      ...[...used].filter(v => !names.includes(v)).map(v => ({ value: v, label: v, tone: '' })),
    ];
  }

  function tilesHTML(opts, count) {
    return `<div class="stat-tiles" role="group" aria-label="狀態">${opts.map(o => `
      <button type="button" class="stat-tile${status === o.value ? ' on' : ''}" data-status="${U.esc(o.value)}" aria-pressed="${status === o.value}">
        <span class="stat-label">${o.value ? `<i class="dot ${U.esc(o.tone)}" aria-hidden="true"></i>` : ''}${U.esc(o.label)}</span>
        <b>${count(o.value)}</b>
      </button>`).join('')}</div>`;
  }

  function todoHTML() {
    const rows = TODOS.map(t => ({ t, list: t.list() })).filter(x => x.list.length);
    if (!rows.length) return '<h3 class="section-head">待處理</h3><p class="todo-none">目前沒有要處理的事</p>';
    const section = (title, items) => (items.length ? `<h3 class="section-head">${title}</h3><ul class="member-list todo-list">${items.map(({ t, list }) => `
      <li><button type="button" class="list-item todo-item" data-todo="${t.key}">
        <span class="todo-icon ${t.tone}">${icon(t.icon)}</span>
        <span class="member-info"><b>${U.esc(t.title)}</b><small>${U.esc(t.summary(list))}</small></span>
        <span class="todo-count ${t.tone}">${list.length}</span><span class="go" aria-hidden="true">›</span>
      </button></li>`).join('')}</ul>` : '');
    const pick = keys => keys.map(k => rows.find(x => x.t.key === k)).filter(Boolean);
    return section('資料錯誤', pick(ERRORS))
      + section('待處理', rows.filter(x => !ERRORS.includes(x.t.key) && !REPORTED.includes(x.t.key)))
      + section('機器回報', pick(REPORTED));
  }

  // 機型：依世代分組（見 records.js 的 modelGroups），一個世代一張卡片、兩欄排；標題「IM C 系列」（其他就寫其他）和小計；組裡一行一個，名字、台數，下面細長條（和最多的那種比）
  function modelsHTML(groups) {
    const total = groups.reduce((n, g) => n + g.count, 0);
    const max = Math.max(1, ...groups.flatMap(g => g.rows.map(r => r.count)));
    const head = `<h3 class="section-head split"><span>機型</span><span>${U.esc(status || '全部')} ${total} 台</span></h3>`;
    if (!groups.length) return `${head}<p class="todo-none">沒有${U.esc(status)}的設備</p>`;
    const cell = r => {
      const inner = `<span class="model-line"><span class="model-name">${U.esc(r.model || '未填機型')}</span><span class="model-count">${r.count}</span></span>` +
        `<span class="model-bar"><i style="width:${Math.round(r.count / max * 100)}%"></i></span>`;
      return r.model
        ? `<li><button type="button" class="model-cell" data-model="${U.esc(r.model)}">${inner}</button></li>`
        : `<li><div class="model-cell empty-model">${inner}</div></li>`;
    };
    return `${head}<div class="model-list">${groups.map(g => `<div class="gen-card">
      <div class="gen-head"><span>${U.esc(g.gen === Records.OTHER_GEN ? g.gen : `${g.gen} 系列`)}</span><span>${g.count} 台</span></div>
      <ul class="gen-rows">${g.rows.map(cell).join('')}</ul></div>`).join('')}</div>`;
  }

  function render() {
    const devices = Records.shownDevices();
    if (!devices.length) {
      bodyEl.innerHTML = '<p class="empty">還沒有設備<br>到「設備」新增</p>';
      renderTodo();
      return;
    }
    const opts = options();
    if (status === null || !opts.some(o => o.value === status)) status = opts[1]?.value ?? '';
    const count = v => devices.filter(d => !v || Records.statusOf(d) === v).length;
    bodyEl.innerHTML = `
      <p class="overview-total"><b>${devices.length}</b> 台設備・${Records.modelCounts('').filter(r => r.model).length} 種機型</p>
      ${tilesHTML(opts, count)}
      ${todoHTML()}
      ${modelsHTML(Records.modelGroups(status))}`;
    renderTodo();
  }

  // 要處理的一份清單（打開時跟著資料重畫：續約了、裝了機器就不見）
  function renderTodo() {
    if (!todo || !todoDlg.open) return;
    const t = todoOf(todo);
    const list = t.list();
    todoTitle.textContent = t.title;
    todoRows.hidden = !list.length;
    todoEmpty.hidden = !!list.length;
    todoRows.innerHTML = list.map(r => {
      const x = t.row(r);
      return `<li><button type="button" class="list-item" data-id="${U.esc(r.id)}">
        <span class="member-info"><b>${U.esc(x.title)}</b>${x.sub ? `<small>${U.esc(x.sub)}</small>` : ''}</span>
        <span class="go" aria-hidden="true">›</span></button></li>`;
    }).join('');
  }

  function openTodo(k) {
    todo = k;
    if (!todoDlg.open) todoDlg.showModal();
    renderTodo();
  }

  bodyEl.addEventListener('click', e => {
    const tile = e.target.closest('[data-status]');
    if (tile) {
      status = tile.dataset.status;
      try { localStorage.setItem(KEY, status); } catch (_) {}
      render();
      return;
    }
    const t = e.target.closest('[data-todo]');
    if (t) {
      const todo = todoOf(t.dataset.todo);
      if (todo.go) todo.go();
      else openTodo(todo.key);
      return;
    }
    const row = e.target.closest('[data-model]');
    if (row) onPick(status, row.dataset.model);
  });
  todoDlg.querySelector('[data-act="close"]').addEventListener('click', () => todoDlg.close());
  todoRows.addEventListener('click', e => {
    const btn = e.target.closest('[data-id]');
    if (!btn) return;
    const t = todoOf(todo);
    const r = t.list().find(x => x.id === btn.dataset.id);
    if (r) t.open(r);
  });

  return { el, refresh: render, changed: render, reset: render };
}
