// 修改紀錄（設定 → 修改紀錄）：誰、什麼時候、改了哪一筆的哪一欄，改之前、改之後；只有總部打得開
//   存在試算表的「修改紀錄」分頁，不跟著同步，打開這一頁才去讀（見 sync.js 的 readLog）；管理員、業務員的 App 讀不到（見 meter.gs 的 guardEdit_）
//   新的在上面；同一個人同一分鐘改同一筆的合成一張；上面選人、搜尋（哪一筆、欄位、改之前後）
const ChangeLog = (() => {
  const PAGE = 100; // 一次列幾張，按「再顯示」往下
  const state = { rows: null, error: '', who: '', keyword: '', shown: PAGE };
  let box = null;
  let turn = 0; // 第幾次打開：慢回來的舊結果不要

  const tableOf = title => Object.keys(SCHEMAS).find(t => SCHEMAS[t].title === title);
  // 哪一筆：還在的寫現在的名稱（設備寫機型＋名稱），刪掉了的寫當時記的
  function nameOf(r) {
    const t = tableOf(r.table);
    const rec = t && r.id && Store.get(t, r.id);
    if (rec) return Sync.describe(t, rec);
    const words = r.desc.split(' ').map(w => { const d = Store.list('devices').find(x => x.code && x.code === w); return d ? Records.label(d) : w; });
    return `${r.table}${r.desc && `：${words.join(' ')}`}`;
  }
  // 值：位置、設備存的是編號，換成名稱
  function valueOf(r, v) {
    const f = SCHEMAS[tableOf(r.table)]?.fields.find(x => x.label === r.field);
    if (!v) return '（空白）';
    if (f?.ref === 'locations') return Refs.valuesOf(f, v).map(Records.placeName).join('、');
    if (f?.ref === 'devices') return String(U.display(f, v) || v);
    if (f?.type === 'number' && !isNaN(v)) return U.display(f, Number(v));
    return v;
  }
  const labelOf = r => {
    const f = SCHEMAS[tableOf(r.table)]?.fields.find(x => x.label === r.field);
    return f?.formLabel || r.field;
  };

  // [{ at, who, what, table, desc, field, old, now, id }]（舊到新）→ 一張一組，新的在前：{ at, who, what, name, lines }
  function groups(rows) {
    const out = new Map();
    rows.forEach((r, i) => {
      const k = [r.at, r.who, r.what, r.table, r.id || `${r.desc}#${r.desc ? '' : i}`].join('\n');
      if (!out.has(k)) out.set(k, { at: r.at, who: r.who, what: r.what, name: nameOf(r), lines: [] });
      if (r.field) out.get(k).lines.push(`${labelOf(r)}：${valueOf(r, r.old)} → ${valueOf(r, r.now)}`);
    });
    return [...out.values()].reverse();
  }

  function listHTML() {
    if (state.error) return `<p class="empty">${U.esc(state.error)}</p>`;
    if (!state.rows) return '<p class="empty">讀取中…</p>';
    const kw = state.keyword.trim().toLowerCase();
    const list = groups(state.rows.filter(r => !state.who || r.who === state.who))
      .filter(g => !kw || [g.name, ...g.lines].join('\n').toLowerCase().includes(kw));
    if (!list.length) return `<p class="empty">${state.rows.length ? '沒有符合條件的紀錄' : '還沒有修改紀錄'}</p>`;
    const more = list.length - state.shown;
    return `<ul class="member-list">${list.slice(0, state.shown).map(g => `
      <li><span class="member-info">
        <b>${U.esc(`${g.what} ${g.name}`)}</b>
        ${g.lines.map(l => `<span class="log-line">${U.esc(l)}</span>`).join('')}
        <small>${U.esc(`${g.at}・${g.who}`)}</small>
      </span></li>`).join('')}</ul>
      ${more > 0 ? `<button type="button" class="wide-btn" data-act="more-log">再顯示（還有 ${more} 筆）</button>` : ''}`;
  }
  const renderList = () => { box.querySelector('.log-list').innerHTML = listHTML(); };

  function render() {
    const names = [...new Set((state.rows || []).map(r => r.who).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    box.innerHTML = `
      <p class="note muted cloud-intro">留一年。直接在試算表裡改的寫「試算表」，刪除的看回收桶。</p>
      <div class="filterbar log-filter"><div class="filterbar-row">
        <select class="f-who" aria-label="誰改的"><option value="">全部的人</option>${names.map(n => `<option value="${U.esc(n)}">${U.esc(n)}</option>`).join('')}</select>
        <input class="f-keyword" type="search" placeholder="搜尋名稱、欄位或內容" autocomplete="off" enterkeyhint="search">
      </div></div>
      <div class="log-list"></div>`;
    const sel = box.querySelector('.f-who');
    const inp = box.querySelector('.f-keyword');
    sel.value = state.who;
    inp.value = state.keyword;
    Dropdown.attach(sel);
    sel.addEventListener('change', () => { state.who = sel.value; state.shown = PAGE; renderList(); });
    inp.addEventListener('input', () => { state.keyword = inp.value; state.shown = PAGE; renderList(); });
    renderList();
  }

  async function open(el) {
    box = el;
    const mine = ++turn;
    Object.assign(state, { rows: null, error: '', who: '', keyword: '', shown: PAGE });
    render();
    let rows = null;
    let error = '';
    try {
      rows = await Sync.readLog();
    } catch (e) {
      error = e.code === 'need_login' ? '登入已過期，先回設定按「同步」' : e.code === 'network' ? '目前沒有網路' : `讀不到修改紀錄：${e.message || e}`;
    }
    if (mine !== turn) return;
    Object.assign(state, { rows, error });
    render();
  }

  function more() {
    state.shown += PAGE;
    renderList();
  }

  return { open, more, groups };
})();
