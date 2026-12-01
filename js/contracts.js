// 合約頁（更多裡一格，電腦版在側欄）：上面四個要處理的方塊，下面行政狀態的下拉選單、搜尋和清單（卡片和其他紀錄一樣，標籤寫行政狀態，見 list.js）
//   清單照到期日排：還沒到期的最近到期在最上面，再來沒有到期日的，最後是過了的（見 records.js 的 compareContractDue）
//   方塊：快到期、已到期、還沒簽回、有機器沒合約；有狀態異常時多一格，佔滿一排；數字是全部的（不跟著搜尋），計算見 records.js，總覽的要處理也是這些
//     狀態異常：行政狀態和日期對不上的（見 records.js 的 contractIssue），標籤寫「狀態不對」，下面一行寫原因；修好就不見
//     點一格只列那些（搜尋、行政狀態清掉），再點一次回到全部；0 的不能點；正在看的一格處理完了回到全部
//     有機器沒合約列的是位置：一個位置一張卡片，點了打開位置詳情，在那裡新增合約
//       電腦版（960px 以上）和合約一樣排成表格：位置、機器、合約狀況（頁面才不會縮回窄的）
//   行政狀態：行政手動切換，報表照它分；舊合約沒選的寫「未填」
function createContracts() {
  const late = r => String(r.endDate) < U.today();
  const TILES = [
    { key: 'soon', label: '快到期', warn: true, list: () => Records.contractsDue().filter(r => !late(r)) },
    { key: 'over', label: '已到期', warn: true, list: () => Records.contractsDue().filter(late) },
    { key: 'out', label: '還沒簽回', warn: true, list: () => Records.contractsOut() },
    { key: 'none', label: '有機器沒合約', warn: true, list: () => Records.placesNoContract() },
    { key: 'issue', label: '狀態異常', warn: true, wide: true, list: () => Records.contractIssues() },
  ];
  const tileOf = k => TILES.find(t => t.key === k) || null;
  const state = { tile: '' };
  let shown = new Set(); // 正在看的一格列了哪幾筆：存了之後不在這一格的，是處理完了還是新的

  const list = createList('contracts', SCHEMAS.contracts, {
    openForm: id => Form.open('contracts', id),
    device: r => Records.recordCells('contracts', r),
    status: r => (state.tile === 'issue' ? { label: '狀態不對', cls: 'orange' } : Records.contractTag(r)),
    note: r => (state.tile === 'issue'
      ? { text: [String(r.adminStatus ?? '').trim(), Records.contractIssue(r)].filter(Boolean).join('：'), warn: true } : Records.contractNote(r)),
    filterKey: 'adminStatus',
    filterEmpty: '未填',
    filterSelect: '全部狀態',
    period: {
      ...SCHEMAS.contracts.period,
      noSelect: true,
      date: r => Records.contractDueDate(r),
      emptyHead: '沒有到期日',
      head: d => `${U.fmtDate(d)} ${U.weekday(d)}${d >= U.today() ? ' 到期' : ''}`,
    },
    order: (a, b) => Records.compareContractDue(a, b),
    rows: () => (state.tile && state.tile !== 'none' ? tileOf(state.tile).list() : Store.list('contracts')),
  });
  list.el.hidden = false;

  const el = document.createElement('section');
  el.className = 'panel';
  el.hidden = true;
  el.innerHTML = `
    <div class="stat-tiles contract-tiles" role="group" aria-label="篩選"></div>
    <div class="list place-list" hidden></div>`;
  const tilesEl = el.querySelector('.contract-tiles');
  const placesEl = el.querySelector('.place-list');
  el.insertBefore(list.el, placesEl);

  function placeCardHTML(p) {
    const ms = Records.machinesAt(p.code);
    const c = DetailRows.contract(null, Records.contractsAt(p.code));
    return `
      <button type="button" class="card" data-place="${U.esc(p.id)}">
        <span class="card-top"><span class="card-title">${U.esc(p.name || p.code)}</span></span>
        <span class="card-sub">${U.esc(ms.length > 1 ? `${ms.length} 台` : Records.label(ms[0]))}</span>
        <span class="card-note${c.warn ? ' warn' : ''}">${U.esc([c.main, c.sub].filter(Boolean).join('・'))}</span>
      </button>`;
  }

  // 電腦版的表格：一個位置一列（樣子和 list.js 的表格一樣，見 style.css 的 .tbl）
  const wide = matchMedia('(min-width: 960px)');
  wide.addEventListener('change', () => { if (state.tile === 'none') render(); });
  const td = (v, cls = '') => `<td class="${[cls, !v && 'none'].filter(Boolean).join(' ')}"${cls.includes('clip') && v ? ` title="${U.esc(v)}"` : ''}>${U.esc(v) || '—'}</td>`;
  function placeRowHTML(p) {
    const ms = Records.machinesAt(p.code);
    const c = DetailRows.contract(null, Records.contractsAt(p.code));
    return `
      <tr data-id="${U.esc(p.id)}" tabindex="0">
        ${td(p.name || p.code, 'main')}${td(ms.length > 1 ? `${ms.length} 台` : Records.label(ms[0]))}${td([c.main, c.sub].filter(Boolean).join('・'), `clip${c.warn ? ' warn' : ''}`)}
      </tr>`;
  }
  const placesTableHTML = places => `
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>位置</th><th>機器</th><th class="clip">合約狀況</th></tr></thead>
      <tbody>${places.map(placeRowHTML).join('')}</tbody>
    </table></div>`;

  // 方塊和下面那一格的內容；有機器沒合約列位置，其他交給清單
  function render(renderList = () => list.refresh()) {
    if (state.tile && !tileOf(state.tile).list().length) state.tile = '';
    tilesEl.innerHTML = TILES.map(t => {
      const n = t.list().length;
      if (t.wide && !n) return '';
      return `
      <button type="button" class="stat-tile${t.warn && n ? ' warn' : ''}${t.wide ? ' wide' : ''}${state.tile === t.key ? ' on' : ''}" data-tile="${t.key}" aria-pressed="${state.tile === t.key}"${n ? '' : ' disabled'}>
        <span class="stat-label">${U.esc(t.label)}</span>
        <b>${n}</b>
      </button>`;
    }).join('');
    const places = state.tile === 'none';
    list.el.hidden = places;
    placesEl.hidden = !places;
    shown = new Set(state.tile ? tileOf(state.tile).list().map(r => r.id) : []);
    placesEl.classList.toggle('as-table', places && wide.matches);
    if (places) placesEl.innerHTML = wide.matches ? placesTableHTML(Records.placesNoContract()) : Records.placesNoContract().map(placeCardHTML).join('');
    else renderList();
  }

  tilesEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-tile]');
    if (!btn) return;
    state.tile = state.tile === btn.dataset.tile ? '' : btn.dataset.tile;
    render(() => list.show());
  });
  // 點位置的卡片或表格的一列：打開位置詳情；表格的一列用 Tab 選到時，按 Enter 也可以
  placesEl.addEventListener('click', e => {
    const card = e.target.closest('[data-place], .tbl tr[data-id]');
    if (card) Place.open(card.dataset.place || card.dataset.id);
  });
  placesEl.addEventListener('keydown', e => {
    const tr = e.key === 'Enter' && e.target.closest('.tbl tr[data-id]');
    if (tr) Place.open(tr.dataset.id);
  });

  // 新增或修改了合約：那一張閃一下
  //   正在看的一格裡的那筆改完不在這一格了（填了簽回日）：處理完了，留在這一格；新的、本來就不在這一格的：回到全部才看得到
  function changed(rec) {
    const t = tileOf(state.tile);
    const inTile = !!rec && !!t && t.list().some(r => r.id === rec.id);
    if (t && t.key !== 'none' && rec && !inTile && !shown.has(rec.id)) state.tile = '';
    render(() => (rec && (!state.tile || inTile) ? list.changed(rec) : list.refresh()));
  }

  function reset() {
    state.tile = '';
    render(() => list.reset());
  }

  // 從總覽跳過來：只列那一格
  function show({ tile = '' } = {}) {
    state.tile = tile;
    render(() => list.show());
  }

  return { el, refresh: () => render(), changed, reset, show };
}
