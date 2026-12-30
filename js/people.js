// 人員頁（更多裡一格，電腦版在側欄）：每個人一張卡片，點了打開人員表單
//   照名稱排；卡片：姓名、職稱部門、電話，業務員、管理員有標籤（職稱已經寫一樣的不加，見 schema.js 的 card）
//   上面篩選選單（在職／業務員／管理員／已離職，後面寫幾個人）、搜尋（姓名、員工編號、職稱、部門、電話、Email），選單在左、搜尋框在右
//   電腦版（960px 以上）改成表格，一列一個人：姓名、員工編號、職稱部門、電話、Email、標籤（和 list.js 的 schema.table 一樣的樣子）
function createPeople() {
  const FILTERS = [['', '在職'], ['sales', '業務員'], ['edit', '管理員'], ['off', '已離職']];
  const state = { keyword: '', filter: '', flashId: null };

  const el = document.createElement('section');
  el.className = 'panel people';
  el.hidden = true;
  el.innerHTML = `
    <div class="filterbar">
      <div class="filterbar-row">
        <select class="f-kind" aria-label="篩選"></select>
        <input class="f-keyword" type="search" placeholder="搜尋姓名、部門或電話" autocomplete="off" enterkeyhint="search">
      </div>
    </div>
    <div class="list"></div>`;
  const keywordInput = el.querySelector('.f-keyword');
  const kindSel = el.querySelector('.f-kind');
  Dropdown.attach(kindSel);
  const listEl = el.querySelector('.list');

  const rows = () => Store.list('people').slice().sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-Hant', { numeric: true }));
  const here = r => Refs.active('people', r);
  const textOf = r => [r.name, r.code, r.jobTitle, r.dept, r.phone, r.email].map(v => v ?? '').join(' ').toLowerCase();
  const inKind = (r, f) => (f === 'off' ? !here(r) : f === 'sales' || f === 'edit' ? here(r) && !!r[f] : here(r));
  const tagHTML = t => (t ? `<span class="badge blue">${t}</span>` : '');

  function cardHTML(r) {
    const off = !here(r);
    const sub = SCHEMAS.people.card.sub(r);
    return `
      <button type="button" class="card place-card${off ? ' off' : ''}${r.id === state.flashId ? ' flash' : ''}" data-id="${U.esc(r.id)}">
        <span class="card-top">
          <span class="card-title">${U.esc(r.name)}</span>
          ${off ? '<span class="badge gray">已離職</span>' : tagHTML(SCHEMAS.people.card.tag(r))}
        </span>
        ${sub ? `<span class="card-sub">${U.esc(sub)}</span>` : ''}
        ${r.phone ? `<span class="card-sub">電話：${U.esc(r.phone)}</span>` : ''}
      </button>`;
  }

  // 標籤：已離職、管理員、業務員（職稱已經寫一樣的不加）
  const tagOf = r => (!here(r) ? '<span class="badge gray">已離職</span>' : tagHTML(SCHEMAS.people.card.tag(r)));
  const cell = (v, cls = '') => `<td class="${[cls, !v && 'none'].filter(Boolean).join(' ')}"${cls === 'clip' && v ? ` title="${U.esc(v)}"` : ''}>${U.esc(v) || '—'}</td>`;
  const rowHTML = r => `
    <tr data-id="${U.esc(r.id)}" tabindex="0"${r.id === state.flashId ? ' class="flash"' : ''}>
      ${cell(r.name, 'main')}${cell(r.code)}${cell(SCHEMAS.people.card.sub(r))}${cell(r.phone)}${cell(r.email, 'clip')}
      <td class="tag">${tagOf(r)}</td>
    </tr>`;
  const tableHTML = list => `
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>姓名</th><th>員工編號</th><th>職稱部門</th><th>電話</th><th class="clip">Email</th><th></th></tr></thead>
      <tbody>${list.map(rowHTML).join('')}</tbody>
    </table></div>`;
  // 電腦版用表格：視窗拉寬、拉窄時跟著換
  const wide = matchMedia('(min-width: 960px)');
  wide.addEventListener('change', () => render());

  function render() {
    const all = rows();
    const kw = state.keyword.trim().toLowerCase();
    const matched = kw ? all.filter(r => textOf(r).includes(kw)) : all;
    kindSel.innerHTML = FILTERS.map(([f, label]) => `<option value="${f}">${label} (${matched.filter(r => inKind(r, f)).length})</option>`).join('');
    kindSel.value = state.filter;
    const list = matched.filter(r => inKind(r, state.filter));
    // 表格模式：頁面放寬、只在框裡捲（見 style.css）；沒有符合的資料時也是
    listEl.classList.toggle('as-table', wide.matches);
    listEl.innerHTML = !list.length ? `<p class="empty">${all.length ? '沒有符合條件的人員' : '還沒有人員<br>點右上角「＋ 新增人員」開始建立'}</p>`
      : wide.matches ? tableHTML(list) : list.map(cardHTML).join('');
    listEl.querySelector('tr.flash')?.scrollIntoView({ block: 'nearest' });
    state.flashId = null;
  }

  keywordInput.addEventListener('input', () => { state.keyword = keywordInput.value; render(); });
  kindSel.addEventListener('change', () => { state.filter = kindSel.value; render(); });
  listEl.addEventListener('click', e => {
    const card = e.target.closest('.card, .tbl tr[data-id]');
    if (card) Form.open('people', card.dataset.id);
  });
  // 表格的一列用 Tab 選到時，按 Enter 打開
  listEl.addEventListener('keydown', e => {
    const tr = e.key === 'Enter' && e.target.closest('.tbl tr[data-id]');
    if (tr) Form.open('people', tr.dataset.id);
  });

  // 新增或修改了人員：那一張閃一下；被篩選、搜尋藏起來的話先清掉
  function changed(rec) {
    const r = rec && Store.get('people', rec.id);
    if (r) {
      if (!inKind(r, state.filter)) state.filter = here(r) ? '' : 'off';
      if (state.keyword && !textOf(r).includes(state.keyword.trim().toLowerCase())) {
        state.keyword = '';
        keywordInput.value = '';
      }
      state.flashId = r.id;
    }
    render();
  }

  function reset() {
    Object.assign(state, { keyword: '', filter: '', flashId: null });
    keywordInput.value = '';
    render();
  }

  return { el, refresh: render, changed, reset, show: reset };
}
