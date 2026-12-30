// 紀錄的測試：node --test tests/*.test.mjs
//   位置（編號、改名、一格一台、位置詳情）、異動（位置歷程）、合約（綁位置、修改紀錄）、抄表用量、保養、翻新、選配件（records.js）
//   紀錄的設備欄和保養項目（refs.js）、舊資料轉換
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const FILES = ['util', 'schema', 'storage', 'refs', 'records'];

// sales：業務員模式（假的 Sync，見 sync.js 的業務員）；all：看全部
function app({ today = '2026-10-11', sales = false, all = false } = {}) {
  const ls = {};
  const ctx = vm.createContext({
    localStorage: {
      getItem: k => (k in ls ? ls[k] : null),
      setItem: (k, v) => { ls[k] = String(v); },
      removeItem: k => { delete ls[k]; },
      key: i => Object.keys(ls)[i] ?? null,
      get length() { return Object.keys(ls).length; },
    },
    alert: () => {},
  });
  for (const f of FILES) vm.runInContext(readFileSync(new URL(`../js/${f}.js`, import.meta.url), 'utf8'), ctx, { filename: `${f}.js` });
  vm.runInContext(`U.today = () => '${today}'`, ctx);
  if (sales) vm.runInContext(`var Sync = { isSales: () => true, salesAll: () => ${all}, salesCan: () => true, salesSee: () => true }`, ctx);
  const a = vm.runInContext('({ Store, Refs, Records, SCHEMAS })', ctx);
  const field = (t, key) => a.SCHEMAS[t].fields.find(f => f.key === key);
  // 新增一筆：沒寫的欄位用空白（和表單存的一樣）
  const add = (t, rec) => a.Store.add(t, { ...a.Refs.blankRecord(t), ...rec });
  return { ...a, field, add };
}

const plain = v => JSON.parse(JSON.stringify(v));
// 紀錄卡片下面那一排（小標題＋內容）接成一行，方便比對；有一格要提醒就算提醒
const line = (Records, table, r) => {
  const cells = Records.recordCells(table, r);
  return { text: cells.map(c => c.value).filter(Boolean).join(' · '), warn: cells.some(c => c.warn) };
};

// 位置（存編號，畫面上寫名稱）：L0001 公司倉庫（倉庫）、L0002 大華貿易 3F、L0003 安心診所 櫃台
const WH = 'L0001';
const DH = 'L0002';
const AX = 'L0003';

// 兩台設備（名稱是機身號碼，編號只在系統裡用）：24-0001 一開始放在公司倉庫，25-0001 還沒填位置
function withDevices() {
  const a = app();
  a.add('locations', { code: WH, name: '公司倉庫', stock: true });
  a.add('locations', { code: DH, name: '大華貿易 3F' });
  a.add('locations', { code: AX, name: '安心診所 櫃台' });
  const d1 = a.add('devices', { code: '24-0001', name: '#1001', serial: '3101R800451', status: '出租中', location: WH });
  const d2 = a.add('devices', { code: '25-0001', name: '#1002', status: '庫存' });
  return { ...a, d1, d2 };
}

// ---------- 位置歷程 ----------
test('位置：設備目前的位置＝最新一筆異動的新位置（依日期，同一天依新增的先後）', () => {
  const { Store, Records, add, d1 } = withDevices();
  add('moves', { id: 'm1', device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('moves', { id: 'm3', device: '24-0001', date: '2026-05-01', type: '移機', from: DH, to: AX });
  add('moves', { id: 'm2', device: '24-0001', date: '2026-01-01', type: '其他', from: '', to: WH }); // 後來補登的舊紀錄
  assert.deepEqual(plain(Records.syncLocations()), [{ table: 'devices', id: d1.id }]);
  assert.equal(Store.get('devices', d1.id).location, AX);
  // 同一天兩筆：後新增的為準
  add('moves', { id: 'm4', device: '24-0001', date: '2026-05-01', type: '撤機', from: AX, to: WH });
  Records.syncLocations();
  assert.equal(Store.get('devices', d1.id).location, WH);
  // 沒有變：不用改
  assert.deepEqual(plain(Records.syncLocations()), []);
});

test('位置：點錯了就改或刪那一筆，位置自動回到對的；最後一筆刪掉時回到那一筆的原位置', () => {
  const { Store, Records, SCHEMAS, add, d1, d2 } = withDevices();
  const m1 = add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  const m2 = add('moves', { device: '24-0001', date: '2026-05-01', type: '移機', from: DH, to: AX });
  SCHEMAS.moves.afterSave(null, m2);
  assert.equal(Store.get('devices', d1.id).location, AX);
  // 刪掉最新一筆：回到前一筆的新位置
  Store.remove('moves', m2.id);
  SCHEMAS.moves.afterRemove(m2);
  assert.equal(Store.get('devices', d1.id).location, DH);
  // 這一筆其實是另一台設備的：兩台都重新算，原來那台沒有異動了，回到原位置
  const before = { ...m1 };
  Store.update('moves', m1.id, { device: '25-0001' });
  SCHEMAS.moves.afterSave(before, Store.get('moves', m1.id));
  assert.equal(Store.get('devices', d1.id).location, WH);
  assert.equal(Store.get('devices', d2.id).location, DH);
  assert.equal(Records.hasMoves('24-0001'), false);
  assert.equal(Records.hasMoves('25-0001'), true);
});

test('位置：還沒有異動的設備，表單上的位置照常可以填；有了異動之後只顯示', () => {
  const { Records, add, d1, field } = withDevices();
  const lock = field('devices', 'location').lock;
  assert.equal(lock(d1), '');
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  assert.equal(lock(d1), '要換位置請新增異動');
  // 新增異動時，原位置先帶入設備目前的位置
  assert.equal(field('moves', 'from').calc({ device: '24-0001' }), WH);
  assert.equal(field('moves', 'from').calc({ device: '' }), '');
  assert.equal(field('moves', 'from').hidden, true); // 表單上不顯示，選了位置（設備）就填好
  assert.equal(Records.deviceNote('24-0001'), '#1001 · 3101R800451');
});

// ---------- 位置 ----------
test('位置：存編號、畫面上寫名稱；改名只改位置那一列，舊名字記在「以前的名字」；搜尋時以前的名字也找得到', () => {
  const { Store, Refs, Records, SCHEMAS, field, add, d1 } = withDevices();
  const m = add('moves', { device: '24-0001', date: '2026-03-01', type: '移機', from: WH, to: DH });
  assert.equal(Records.placeName(DH), '大華貿易 3F');
  assert.equal(Records.placeName('L0099'), 'L0099'); // 找不到時照原本的字
  assert.equal(Records.moveTitle(m), '公司倉庫 → 大華貿易 3F');
  assert.equal(field('devices', 'location').format(WH), '公司倉庫'); // 設備卡片、分組上寫名稱
  const p = Store.list('locations').find(x => x.code === DH);
  const before = { ...p };
  Store.update('locations', p.id, { name: '大華國際 3F' });
  assert.deepEqual(plain(SCHEMAS.locations.afterSave(before, Store.get('locations', p.id))), [{ table: 'locations', id: p.id }]);
  assert.equal(Store.get('locations', p.id).oldNames, '大華貿易 3F（到 2026/10/11）');
  assert.equal(Store.get('moves', m.id).to, DH); // 異動不用改
  assert.equal(Records.moveTitle(Store.get('moves', m.id)), '公司倉庫 → 大華國際 3F');
  // 再改一次：多一行
  const again = { ...Store.get('locations', p.id) };
  Store.update('locations', p.id, { name: '大華 3F' });
  Records.keepOldName(again, Store.get('locations', p.id));
  assert.equal(Store.get('locations', p.id).oldNames, '大華貿易 3F（到 2026/10/11）\n大華國際 3F（到 2026/10/11）');
  // 名字沒變（改了別的欄位）：不記
  assert.deepEqual(plain(Records.keepOldName(Store.get('locations', p.id), Store.get('locations', p.id))), []);
  // 以前的名字：搜尋、下拉選單打字、依名字找都找得到
  assert.match(Records.placeText(DH), /大華貿易 3F/);
  assert.match(Refs.targetOf('locations').also(Store.get('locations', p.id)), /大華貿易 3F/);
  assert.equal(Records.placeByName('大華貿易 3F').code, DH);
  assert.equal(Records.placeByName('大華 3F').code, DH);
  assert.equal(Records.placeByName('沒有這個'), null);
  assert.equal(Refs.usesText('locations', Store.get('locations', p.id)), '1 筆異動');
  assert.equal(Store.get('devices', d1.id).location, WH);
});

test('一格一台：選了一個已經放著別台機器的位置時提醒；倉庫不提醒；下拉選單寫現在放著哪台', () => {
  const { Store, Refs, Records, field, add, d1, d2 } = withDevices();
  Store.update('devices', d1.id, { location: DH });
  const to = field('moves', 'to').note;
  assert.deepEqual(plain(to({ to: DH, device: '25-0001' })), { text: '這裡現在是 #1001', warn: true });
  assert.equal(to({ to: DH, device: '24-0001' }), ''); // 自己
  assert.equal(to({ to: AX, device: '25-0001' }), ''); // 空的
  assert.equal(field('devices', 'location').note({ location: DH, code: '25-0001' }).text, '這裡現在是 #1001');
  Store.update('devices', d1.id, { location: WH });
  Store.update('devices', d2.id, { location: WH });
  assert.equal(to({ to: WH, device: '26-0001' }), ''); // 倉庫可以放好幾台
  const wh = Store.list('locations').find(x => x.code === WH);
  assert.equal(Refs.sub('locations', wh), '2 台');
  assert.equal(Refs.sub('locations', Store.list('locations').find(x => x.code === AX)), '');
  Store.update('devices', d2.id, { location: AX });
  assert.equal(Refs.sub('locations', Store.list('locations').find(x => x.code === AX)), '#1002');
  assert.deepEqual(plain(Records.machinesAt(AX).map(d => d.code)), ['25-0001']);
  add('devices', { code: '26-0001', name: '#2000', location: AX });
});

test('位置詳情：進出這一格的異動；機器放在這一格期間做的保養、抄表（換機前後分得開）', () => {
  const { Records, add } = withDevices();
  // #1001 1/5 裝到大華，7/1 搬去安心；#1002 7/1 換進大華
  add('moves', { device: '24-0001', date: '2026-01-05', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-07-01', type: '移機', from: DH, to: AX });
  add('moves', { device: '25-0001', date: '2026-07-01', type: '安裝', from: WH, to: DH });
  const a = add('maintenance', { device: '24-0001', date: '2026-03-10', item: '碳粉 K' });
  const b = add('maintenance', { device: '24-0001', date: '2026-05-20', item: '感光鼓' });
  const c = add('maintenance', { device: '24-0001', date: '2026-09-15', item: '碳粉 K' });
  const d = add('maintenance', { device: '25-0001', date: '2026-08-01', item: '碳粉 C' });
  assert.deepEqual(plain(Records.recordsAt('maintenance', DH).map(r => r.id)).sort(), [a.id, b.id, d.id].sort());
  assert.deepEqual(plain(Records.recordsAt('maintenance', AX).map(r => r.id)), [c.id]);
  assert.equal(Records.movesAt(DH).length, 3);
  assert.equal(Records.movesAt(AX).length, 1);
  // 搜尋只找那時候在那裡的：#1001 現在在安心，3 月那筆不會被「安心」找到
  assert.doesNotMatch(Records.deviceText('24-0001', '2026-03-10'), /安心/);
  assert.match(Records.deviceText('24-0001', '2026-03-10'), /大華貿易 3F/);
  assert.match(Records.deviceText('24-0001', '2026-09-15'), /安心診所 櫃台/);
});

test('位置詳情的異動：一台待過一段，現在放著的在最上面；換機那天兩台各一段；開始記異動之前就在的沒有進來；沒有異動的也算', () => {
  const { Records, add } = withDevices();
  // #1003 本來就在大華，2025/01/01 撤回倉庫；#1001 2025/03/05 裝到大華，2026/01/10 換成 #1002（先撤再裝）；#1004 在安心，沒有異動
  add('devices', { code: '26-0002', name: '#1003', location: DH });
  add('devices', { code: '26-0001', name: '#1004', location: AX });
  add('moves', { device: '26-0002', date: '2025-01-01', type: '撤機', from: DH, to: WH });
  add('moves', { device: '24-0001', date: '2025-03-05', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-01-10', type: '撤機', from: DH, to: WH });
  add('moves', { device: '25-0001', date: '2026-01-10', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  const stays = code => plain(Records.staysAt(code).map(s => [s.device, s.in?.date ?? null, s.out?.date ?? null]));
  assert.deepEqual(stays(DH), [['25-0001', '2026-01-10', null], ['24-0001', '2025-03-05', '2026-01-10'], ['26-0002', null, '2025-01-01']]);
  assert.deepEqual(stays(AX), [['26-0001', null, null]]);
  // 倉庫：還在的越晚進來越上面，再來越晚離開的越上面
  assert.deepEqual(stays(WH), [['24-0001', '2026-01-10', null], ['26-0002', '2025-01-01', null], ['25-0001', null, '2026-01-10'], ['24-0001', null, '2025-03-05']]);
  assert.deepEqual(plain(Records.staysAt('')), []);
  // 待了多久
  assert.equal(Records.spanText('2025-08-15', '2026-03-28'), '7 個月');
  assert.equal(Records.spanText('2024-05-01', '2026-03-01'), '1 年 10 個月');
  assert.equal(Records.spanText('2024-03-01', '2026-03-01'), '2 年');
  assert.equal(Records.spanText('2026-01-31', '2026-02-28'), '28 天');
  assert.equal(Records.spanText('2026-03-28', '2026-03-28'), '當天');
  assert.equal(Records.spanText('', '2026-03-28'), '');
});

test('搬機器那天的紀錄算客戶那邊：撤機那天抄的算原客戶、安裝那天抄的算新客戶，換機那天兩台都算這一格；客戶搬家算新位置', () => {
  const { Records, add } = withDevices();
  const NEW = 'L0004';
  add('locations', { code: NEW, name: '安心診所 新辦公室' });
  // #1001 3/1 裝到大華、6/30 撤回倉庫；#1002 同一天換進大華；#1001 8/1 裝到安心、9/1 跟著客戶搬到新辦公室
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-06-30', type: '撤機', from: DH, to: WH });
  add('moves', { device: '25-0001', date: '2026-06-30', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-08-01', type: '安裝', from: WH, to: AX });
  add('moves', { device: '24-0001', date: '2026-09-01', type: '移機', from: AX, to: NEW });
  const r = (device, date) => add('readings', { device, date, bw: 100 }).id;
  const first = r('24-0001', '2026-03-01');
  const last = r('24-0001', '2026-06-30');
  const swap = r('25-0001', '2026-06-30');
  const after = r('24-0001', '2026-07-15');
  assert.deepEqual(plain(Records.recordsAt('readings', DH)).map(x => x.id).sort(), [first, last, swap].sort());
  assert.deepEqual(plain(Records.recordsAt('readings', WH)).map(x => x.id), [after]);
  assert.deepEqual(plain(line(Records, 'readings', { device: '24-0001', date: '2026-06-30' })), { text: '大華貿易 3F · #1001', warn: false });
  assert.equal(Records.locationAt('24-0001', '2026-08-01'), AX);
  assert.equal(Records.locationAt('24-0001', '2026-09-01'), NEW); // 兩邊都是客戶：算新位置
  assert.equal(Records.locationAt('25-0001', '2026-01-01'), WH); // 第一筆異動之前：原位置
});

test('異動的表單：第一格寫「原位置」（打位置找設備）；新位置的選單空的位置在最上面，再來是倉庫，最後是已經放著機器的', () => {
  const { Store, Refs, field, d2 } = withDevices();
  assert.equal(field('moves', 'device').formLabel, '原位置');
  assert.equal(field('readings', 'device').formLabel, '位置');
  Store.update('devices', d2.id, { location: DH });
  const order = () => plain(Refs.items(field('moves', 'to')).map(r => r.code));
  assert.deepEqual(order(), [AX, WH, DH]);
  // 機器搬走了，那一格變成空的，排到最上面
  Store.update('devices', d2.id, { location: WH });
  assert.deepEqual(order().slice(0, 2).sort(), [AX, DH].sort());
  assert.equal(order()[2], WH);
});

test('異動的狀態：撤機先帶庫存、安裝先帶出租中，可以改；存了最新一筆時設備的狀態跟著改，補登以前的、只改備註、刪掉都不會改', () => {
  const { Store, Records, SCHEMAS, field, add, d1 } = withDevices();
  const calc = field('moves', 'status').calc;
  assert.equal(calc({ type: '撤機' }), '庫存');
  assert.equal(calc({ type: '安裝' }), '出租中');
  assert.equal(calc({ type: '移機' }), ''); // 其他類型不帶，設備的狀態不改
  const save = rec => { const m = add('moves', rec); SCHEMAS.moves.afterSave(null, m); return m; };
  const status = () => Store.get('devices', d1.id).status;
  save({ device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH, status: '出租中' });
  const out = save({ device: '24-0001', date: '2026-06-30', type: '撤機', from: DH, to: WH, status: '維修中' }); // 故障：改成維修中
  assert.equal(status(), '維修中');
  // 補登以前的異動：不是最新的一筆，不改
  save({ device: '24-0001', date: '2026-01-01', type: '其他', from: '', to: WH, status: '庫存' });
  assert.equal(status(), '維修中');
  // 修好了自己改成庫存；之後只改那筆異動的備註，不會蓋掉
  Store.update('devices', d1.id, { status: '庫存' });
  const before = { ...out };
  Store.update('moves', out.id, { note: '無法開機' });
  SCHEMAS.moves.afterSave(before, Store.get('moves', out.id));
  assert.equal(status(), '庫存');
  // 狀態空白：不改
  save({ device: '24-0001', date: '2026-08-01', type: '其他', from: WH, to: AX, status: '' });
  assert.equal(status(), '庫存');
  // 刪掉異動：位置回去，狀態不會改回去
  const last = Records.of('moves', '24-0001').find(m => m.date === '2026-08-01');
  Store.remove('moves', last.id);
  SCHEMAS.moves.afterRemove(last);
  assert.equal(Store.get('devices', d1.id).location, WH);
  assert.equal(status(), '庫存');
  // 狀態清單裡沒有「庫存」（改了名字）：不帶
  const st = Store.list('statuses').find(s => s.name === '庫存');
  Store.update('statuses', st.id, { name: '在庫' });
  assert.equal(calc({ type: '撤機' }), '');
});

test('異動的原位置接上前一筆：刪掉中間一筆、改了舊的新位置、補登以前的，前後都接得起來；第一筆照原本的', () => {
  const { Store, Records, SCHEMAS, field, add } = withDevices();
  const save = rec => { const m = add('moves', rec); SCHEMAS.moves.afterSave(null, m); return m; };
  const chain = () => plain(Records.of('moves', '24-0001').sort((a, b) => a.date.localeCompare(b.date)).map(m => `${m.from}>${m.to}`));
  const m1 = save({ device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  const m2 = save({ device: '24-0001', date: '2026-05-01', type: '移機', from: DH, to: AX });
  save({ device: '24-0001', date: '2026-08-01', type: '撤機', from: AX, to: WH });
  // 刪掉中間那筆：撤機的原位置變成大華
  Store.remove('moves', m2.id);
  SCHEMAS.moves.afterRemove(m2);
  assert.deepEqual(chain(), [`${WH}>${DH}`, `${DH}>${WH}`]);
  // 改了第一筆的新位置：下一筆跟著改
  const before = { ...m1 };
  Store.update('moves', m1.id, { to: AX });
  SCHEMAS.moves.afterSave(before, Store.get('moves', m1.id));
  assert.deepEqual(chain(), [`${WH}>${AX}`, `${AX}>${WH}`]);
  // 補登在所有異動之前：原位置是開始記異動前在哪裡，原本的第一筆接上它
  const from = field('moves', 'from').calc;
  assert.equal(from({ device: '24-0001', date: '2026-01-10' }), WH);
  save({ device: '24-0001', date: '2026-01-10', type: '其他', from: WH, to: DH });
  assert.deepEqual(chain(), [`${WH}>${DH}`, `${DH}>${AX}`, `${AX}>${WH}`]);
  // 新增時的原位置：那天之前最後一筆的新位置；同一天已經有的算在前面；還沒有異動的是設備現在的位置
  assert.equal(from({ device: '24-0001', date: '2026-04-01' }), AX);
  assert.equal(from({ device: '24-0001', date: '2026-08-01' }), WH);
  assert.equal(from({ device: '25-0001', date: '2026-08-01' }), '');
  // 編輯時不算自己；第一筆照原本的
  const first = Records.of('moves', '24-0001').find(m => m.date === '2026-01-10');
  assert.equal(from({ device: '24-0001', date: '2026-01-10', id: first.id }), WH);
  assert.equal(from({ device: '24-0001', date: '2026-03-01', id: m1.id }), DH);
});

test('異動的類型：安裝 倉庫 → 客戶、撤機 客戶 → 倉庫、移機 客戶 → 客戶；下拉選單只列合得上的，存檔時檢查', () => {
  const { Store, Refs, Records, field, add, d1, d2 } = withDevices();
  const d3 = add('devices', { code: '26-0001', name: '#1003', status: '出租中', location: DH });
  const d4 = add('devices', { code: '26-0002', name: '#1004', status: '報廢', location: WH });
  const devices = type => plain(Refs.items(field('moves', 'device'), { values: { type } }).map(r => r.code)).sort();
  const places = type => plain(Refs.items(field('moves', 'to'), { values: { type } }).map(r => r.code)).sort();
  // 安裝：倉庫裡的、還沒有位置的機器（報廢的不列）；裝到客戶的位置
  assert.deepEqual(devices('安裝'), [d1.code, d2.code].sort());
  assert.deepEqual(places('安裝'), [AX, DH].sort());
  // 撤機：放在客戶那裡的機器；撤到倉庫
  assert.deepEqual(devices('撤機'), [d3.code]);
  assert.deepEqual(places('撤機'), [WH]);
  assert.deepEqual(devices('移機'), [d3.code]);
  assert.deepEqual(places('移機'), [AX, DH].sort());
  // 其他、還沒選類型：全部
  assert.equal(devices('其他').length, 4);
  assert.equal(devices('').length, 4);
  assert.equal(places('其他').length, 3);
  // 打了一個沒列出來的：選單裡寫為什麼
  assert.equal(field('moves', 'to').onlyNote({ type: '撤機' }), '撤機只列倉庫');
  assert.equal(field('moves', 'device').onlyNote({ type: '安裝' }), '安裝只列倉庫裡的機器（報廢的不列）');
  // 存檔時檢查：類型和原位置、新位置對不上
  const typeCheck = field('moves', 'type').check;
  const toCheck = field('moves', 'to').check;
  assert.equal(typeCheck({ type: '安裝', device: d3.code, from: DH }), '這台不在倉庫');
  assert.equal(typeCheck({ type: '安裝', device: d2.code, from: '' }), '');
  assert.equal(typeCheck({ type: '撤機', device: d1.code, from: WH }), '這台在倉庫');
  assert.equal(typeCheck({ type: '撤機', device: d2.code, from: '' }), '這台還沒有位置');
  assert.equal(typeCheck({ type: '其他', device: d1.code, from: WH }), '');
  assert.equal(toCheck({ type: '撤機', to: DH }), '撤機要選倉庫');
  assert.equal(toCheck({ type: '安裝', to: WH }), '安裝要選客戶的位置，不是倉庫');
  assert.equal(toCheck({ type: '安裝', to: AX }), '');
  assert.equal(field('moves', 'device').check({ type: '安裝', device: d4.code }), '這台是「報廢」，不能安裝');
  // 舊資料：類型、位置都沒改的不擋（只改備註照常可以存）
  const old = add('moves', { device: d3.code, date: '2026-01-01', type: '撤機', from: DH, to: AX });
  assert.equal(toCheck({ id: old.id, type: '撤機', from: DH, to: AX }), '');
  assert.equal(toCheck({ id: old.id, type: '撤機', from: DH, to: DH }), '撤機要選倉庫');
  // 從詳情頁新增：機器在倉庫先選安裝、在客戶那裡先選撤機、報廢的不選；位置詳情：倉庫先選撤機，其他先選安裝
  assert.equal(Records.moveTypeFor(d1), '安裝');
  assert.equal(Records.moveTypeFor(d2), '安裝');
  assert.equal(Records.moveTypeFor(Store.get('devices', d3.id)), '撤機');
  assert.equal(Records.moveTypeFor(d4), '');
  assert.equal(Records.moveTypeAt(Store.list('locations').find(p => p.code === WH)), '撤機');
  assert.equal(Records.moveTypeAt(Store.list('locations').find(p => p.code === AX)), '安裝');
});

test('異動的表單：編輯時原位置鎖住、寫當時的位置；日期打錯時提醒；新位置下面提醒合約、一格一台；連續撤機時倉庫留著', () => {
  const { Records, field, add } = withDevices();
  const f = field('moves', 'device');
  assert.equal(f.lock({ id: 'x' }), '選錯機器的話，刪掉這筆重新新增');
  add('moves', { device: '24-0001', date: '2026-10-06', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  // 原位置寫那天機器在哪裡：10/06 裝到大華之前在公司倉庫
  assert.equal(f.shown({ device: '24-0001', date: '2026-10-11' }), '大華貿易 3F');
  assert.equal(f.shown({ device: '24-0001', date: '2026-09-01' }), '公司倉庫');
  assert.equal(f.shown({ device: '25-0001', date: '2026-10-11' }), ''); // 還沒有位置：照平常的寫法（機型＋名稱）
  // 日期：比最近一筆早（不會改到現在的位置）、在今天之後（今天是 2026-10-11）
  const date = field('moves', 'date').note;
  assert.deepEqual(plain(date({ device: '24-0001', date: '2026-09-01' })), { text: '比 10/06 那筆早\n不會改到現在的位置', warn: true });
  assert.equal(date({ device: '24-0001', date: '2026-10-08' }), '');
  assert.deepEqual(plain(date({ device: '24-0001', date: '2026-10-12' })), { text: '在今天之後', warn: true });
  // 新位置下面：撤機時原來那一格還有合約；沒有合約時提醒可以停用；安裝到還沒有合約的位置
  const to = field('moves', 'to').note;
  assert.deepEqual(plain(to({ type: '撤機', device: '24-0001', from: DH, to: WH })), { text: '客戶不租了的話，大華貿易 3F 可以勾停用', warn: false });
  add('contracts', { locations: DH, signDate: '2026-01-05', endDate: '2027-03-15' });
  assert.deepEqual(plain(to({ type: '撤機', device: '24-0001', from: DH, to: WH })),
    { text: '大華貿易 3F 還有合約（到 2027/03/15）\n客戶不租了：合約填實際結束日、位置勾停用', warn: false });
  assert.deepEqual(plain(to({ type: '安裝', device: '25-0001', from: '', to: AX })), { text: '這個位置還沒有合約', warn: true });
  assert.deepEqual(plain(to({ type: '安裝', device: '25-0001', from: '', to: DH })), { text: '這裡現在是 #1001', warn: true });
  // 異動沒有「儲存，再新增一筆」，新位置不留
  assert.equal(field('moves', 'to').keep, undefined);
  assert.equal(Records.disableCheck({ disabled: 'true', code: DH }), '這裡還放著 #1001，先撤機');
});

test('業務員：人員勾業務員、預設全部權限、要填 Email；位置的業務員只列勾了業務員、沒離職的人，不能「＋ 新增」，倉庫不用填', () => {
  const { Store, Refs, Records, field, add } = app();
  // 人員：勾了業務員才有權限，權限預設全部打開；業務員一定要填 Email
  assert.equal(field('people', 'perms').showIf({ sales: '' }), false);
  assert.equal(field('people', 'perms').calc({ sales: 'true' }), '記抄表、記保養');
  assert.equal(field('people', 'all').showIf({ sales: 'true' }), false); // 看全部：以前勾過的才出現
  assert.equal(field('people', 'all').showIf({ sales: 'true', all: 'true' }), true);
  assert.equal(field('people', 'all').showIf({ sales: '' }), false);
  assert.equal(field('people', 'perms').calc({ sales: '' }), '');
  const email = field('people', 'email').check;
  assert.equal(email({ sales: 'true', email: ' ' }), '要登入的人要填 Email');
  assert.equal(email({ edit: 'true', email: '' }), '要登入的人要填 Email');
  assert.equal(email({ sales: 'true', email: 'a@gmail.com' }), '');
  assert.equal(email({ sales: '', email: '' }), '');
  const a = add('people', { name: '阿明', email: 'a@gmail.com', sales: true, perms: '記抄表、記保養' });
  add('people', { name: '小華' });
  add('people', { name: '老王', sales: true, leaveDate: '2026-10-01' });
  assert.equal(Refs.sub('people', a), '業務員');
  // 位置：只列勾了業務員、沒離職的；沒有「＋ 新增」；倉庫不出現這一欄
  const f = field('locations', 'sales');
  assert.deepEqual(plain(Refs.items(f, { values: {} }).map(r => r.name)), ['阿明']);
  assert.equal(f.noAdd, true);
  assert.equal(f.showIf({ stock: 'true' }), false);
  assert.equal(f.showIf({ stock: '' }), true);
  // 選了沒勾業務員的人（打名字、試算表裡打的）不能存；倉庫、本來就是這個人的不擋
  assert.equal(Records.salesCheck({ sales: '小華' }), '「小華」沒有勾業務員，先到人員勾');
  assert.equal(Records.salesCheck({ sales: '阿明' }), '');
  assert.equal(Records.salesCheck({ sales: '小華', stock: 'true' }), '');
  const p = add('locations', { code: 'L0001', name: '大華貿易 3F', sales: '小華' });
  assert.equal(Records.salesCheck({ id: p.id, sales: '小華' }), '');
  // 人員改名：位置上的業務員跟著改
  assert.equal(Refs.usesOf('people', a).length, 0);
  Store.update('locations', p.id, { sales: '阿明' });
  assert.deepEqual(plain(Refs.usesOf('people', a).map(u => u.key)), ['sales']);
});

test('位置頁的業務員：名單只有勾了業務員、沒離職的；人員裡沒有、沒勾、離職的算有問題；業務員模式不判斷，只看自己客戶的不寫', () => {
  const { Records, add } = app();
  add('people', { name: '阿明', sales: true });
  add('people', { name: '小華' });
  add('people', { name: '老王', sales: true, leaveDate: '2026-10-11' }); // 離職那天就拿不到（和 meter.gs 的 salesPerson_ 一樣）
  add('people', { name: '阿芳', sales: true, leaveDate: '2026-10-12' });
  assert.deepEqual(plain(Records.salesPeople()), ['阿明', '阿芳']);
  assert.equal(Records.salesBad('阿明'), false);
  assert.equal(Records.salesBad(' 阿芳 '), false);
  assert.equal(Records.salesBad('小華'), true);
  assert.equal(Records.salesBad('老王'), true);
  assert.equal(Records.salesBad('沒這個人'), true);
  assert.equal(Records.salesLimited(), false);
  // 業務員模式拿到的人員只有姓名（沒有業務員的勾選）：不能當成有問題
  const sales = app({ sales: true });
  sales.add('people', { name: '阿明' });
  assert.equal(sales.Records.salesBad('阿明'), false);
  assert.equal(sales.Records.salesLimited(), true);
  assert.equal(app({ sales: true, all: true }).Records.salesLimited(), false);
});

// 客戶：鼎泰國際有 3F、4F（停用）兩個位置；宏遠集團是宏遠建設的母公司（自己沒有位置）
function withCustomers() {
  const a = app();
  a.add('people', { name: '阿明', sales: true });
  a.add('people', { name: '小華' });
  const dt = a.add('customers', { name: '鼎泰國際', short: '鼎泰', code: 'DT01', taxId: '01234567', sales: '阿明', phone: '02-2345-6789' });
  const hy = a.add('customers', { name: '宏遠集團', billAddress: '台北市信義區松仁路 100 號' });
  const hc = a.add('customers', { name: '宏遠建設', parent: '宏遠集團', billAddress: '台北市信義區松仁路 100 號' });
  a.add('locations', { code: WH, name: '公司倉庫', stock: true });
  const f3 = a.add('locations', { code: 'L0002', name: '鼎泰國際 3F', customer: '鼎泰國際', sales: '阿明' });
  a.add('locations', { code: 'L0003', name: '鼎泰國際 4F', customer: ' 鼎泰國際 ', disabled: true });
  a.add('locations', { code: 'L0004', name: '宏遠建設 總務部', customer: '宏遠建設' });
  return { ...a, dt, hy, hc, f3 };
}

test('客戶：位置的客戶存名稱；客戶的位置（倉庫不算）、旗下公司；位置搜尋找得到客戶名稱；改名時位置、旗下公司跟著改', () => {
  const { Store, Refs, Records, dt, hy, hc, f3 } = withCustomers();
  assert.equal(Records.customerOf(f3).id, dt.id);
  assert.equal(Records.customerOf({ stock: true, customer: '鼎泰國際' }), null); // 倉庫不算客戶的位置
  assert.deepEqual(plain(Records.customerPlaces(dt).map(p => p.name)), ['鼎泰國際 3F', '鼎泰國際 4F']);
  assert.deepEqual(plain(Records.childrenOf(hy).map(c => c.name)), ['宏遠建設']);
  assert.deepEqual(plain(Records.customerPlaces(hy)), []);
  assert.ok(Records.placeText('L0002').includes('鼎泰國際'));
  assert.ok(Records.customerText(dt).includes('01234567'));
  assert.ok(Records.customerText(dt).includes('DT01')); // 代號也找得到
  assert.ok(Records.customerText({ name: '台灣積體電路製造', short: '台積電' }).includes('台積電')); // 簡稱也找得到
  // 用到的位置、旗下公司：不能刪
  assert.match(Refs.removeBlock('customers', dt), /還有 2 個位置用到「鼎泰國際」，不能刪除/);
  assert.match(Refs.removeBlock('customers', hy), /還有 1 個客戶用到「宏遠集團」/);
  // 改名：位置的客戶、旗下公司的母公司一起改
  Store.update('customers', hy.id, { name: '宏遠控股' });
  Refs.renameRefs('customers', hy, Store.get('customers', hy.id));
  assert.equal(Store.get('customers', hc.id).parent, '宏遠控股');
  Store.update('customers', dt.id, { name: '鼎泰' });
  Refs.renameRefs('customers', dt, Store.get('customers', dt.id));
  assert.equal(Store.get('locations', f3.id).customer, '鼎泰');
});

test('客戶的最新回報：現在放著的機器照位置排；停用的位置、別的客戶、倉庫不算；母公司連旗下公司；黑白機只有 K；20% 以下算低', () => {
  const { Records, add, dt, hy, hc } = withCustomers();
  add('devices', { code: '26-0001', name: '#1001', serial: 'A1', location: 'L0002' });
  add('devices', { code: '26-0002', name: '#1002', serial: 'B2', location: 'L0003' }); // 停用的位置
  add('devices', { code: '26-0003', name: '#1003', serial: 'C3', location: 'L0004' });
  add('devices', { code: '26-0004', name: '#1004', serial: 'D4', location: WH });
  const toner = [{ serial: 'A1', date: '2026-10-11', time: '08:30', bw: 100, color: null, K: 15, Y: null, M: null, C: null }];
  const row = x => [x.device.code, x.place.name, x.report?.bw ?? null];
  assert.deepEqual(plain(Records.customerReports(dt, toner).map(row)), [['26-0001', '鼎泰國際 3F', 100]]);
  assert.deepEqual(plain(Records.customerReports(hc, toner).map(row)), [['26-0003', '宏遠建設 總務部', null]]);
  assert.deepEqual(plain(Records.customerReports(hy, toner).map(row)), [['26-0003', '宏遠建設 總務部', null]]);
  assert.deepEqual(plain(Records.tonerColors(toner[0])), ['K']);
  assert.deepEqual(plain(Records.tonerColors({ K: 80, Y: null, M: 60, C: null })), ['K', 'Y', 'M', 'C']);
  assert.deepEqual(plain(Records.tonerColors(null)), ['K', 'Y', 'M', 'C']);
  assert.equal(Records.tonerIsLow(20), true);
  assert.equal(Records.tonerIsLow(21), false);
  assert.equal(Records.tonerIsLow(null), false);
  // 廢粉盒是已裝幾 %：90% 以上算快滿
  assert.equal(Records.wasteIsFull(90), true);
  assert.equal(Records.wasteIsFull(89), false);
  assert.equal(Records.wasteIsFull(null), false);
  assert.equal(Records.wasteIsFull(undefined), false);
});

test('客戶卡片的最新回報：機器裡最久沒回報的那台，寫法和設備卡片一樣；沒回報過的不算，都沒回報過是 null', () => {
  const { Records, add } = withCustomers(); // 今天 2026-10-11
  const a = add('devices', { code: '26-0001', serial: 'A1', location: 'L0002' });
  const b = add('devices', { code: '26-0002', serial: 'B2', location: 'L0002' });
  const c = add('devices', { code: '26-0003', serial: 'C3', location: 'L0002' }); // 沒回報過
  const toner = [
    { serial: 'A1', date: '2026-10-11', time: '08:30' },
    { serial: 'B2', date: '2026-10-06', time: '09:00' },
  ];
  assert.deepEqual(plain(Records.oldestReportNote([a, b, c], toner)), { text: '5 天前', tone: 'old' });
  assert.deepEqual(plain(Records.oldestReportNote([a, c], toner)), { text: '今天 08:30', tone: 'fresh' });
  // 同一天看時間
  assert.deepEqual(plain(Records.oldestReportNote([a, b], [toner[0], { serial: 'B2', date: '2026-10-11', time: '07:10' }])), { text: '今天 07:10', tone: 'fresh' });
  assert.equal(Records.oldestReportNote([c], toner), null);
  assert.equal(Records.oldestReportNote([], toner), null);
});

test('耗材快到了只列預估的：機器有回報廢粉盒幾 % 的那台不列預估的廢粉盒；廢粉盒快滿：回報 90% 以上的一台一筆，越滿的越上面；倉庫、停用的位置、沒回報的不列', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  add('locations', { code: 'L0004', name: '停用的位置', disabled: true });
  add('moves', { device: '24-0001', date: '2026-06-01', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  add('devices', { code: '25-0002', name: '#1003', serial: 'B2', status: '出租中', location: AX });
  add('devices', { code: '25-0003', name: '#1004', serial: 'C3', status: '出租中', location: 'L0004' });
  add('devices', { code: '25-0004', name: '#1005', serial: 'D4', status: '庫存', location: WH });
  // 24-0001 的廢粉盒設定壽命 1 萬張，已經印超過：預估的會列「已經超過了」
  add('readings', { device: '24-0001', date: '2026-06-01', month: '', bw: 100000, color: 0 });
  add('readings', { device: '24-0001', date: '2026-10-01', month: '2026-09', bw: 120000, color: 0 });
  const opt = Store.list('options').find(o => o.list === '保養項目' && o.name === '廢粉盒');
  Store.update('options', opt.id, { life: 10000 });
  const due = () => Records.consumablesDue().map(x => [x.place.code, x.device.code, x.item, x.over]);
  const full = () => Records.wasteDue().map(x => [x.place.code, x.device.code, x.waste]);
  assert.deepEqual(plain(due()), [[DH, '24-0001', '廢粉盒', true]]);
  assert.deepEqual(plain(full()), []);
  const report = (serial, waste) => ({ serial, device: '', date: '2026-10-11', time: '08:30', bw: 1, color: null, K: 80, Y: null, M: null, C: null, waste });
  const set = list => Store.replaceAll(Store.parseImport({ ...Store.exportPayload(), toner: list }));
  // 機器回報 40%：那台用回報的，不列預估的；停用的位置、倉庫的不列
  set([report('3101R800451', 40), report('B2', 92), report('C3', 100), report('D4', 95)]);
  assert.deepEqual(plain(due()), []);
  assert.deepEqual(plain(full()), [[AX, '25-0002', 92]]);
  // 越滿的越上面
  set([report('3101R800451', 100), report('B2', 92)]);
  assert.deepEqual(plain(due()), []);
  assert.deepEqual(plain(full()), [[DH, '24-0001', 100], [AX, '25-0002', 92]]);
  // 沒有百分比的（舊版抄表程式、讀不到）：照舊用預估的；89% 不算快滿
  set([report('3101R800451', null), report('B2', 89)]);
  assert.deepEqual(plain(due()), [[DH, '24-0001', '廢粉盒', true]]);
  assert.deepEqual(plain(full()), []);
});

test('碳粉快沒了：最新回報 20% 以下的一台一筆、只留低的那幾色，最低的越少越上面；回報那天之後換過那一色的不算；倉庫、停用的位置、沒回報的不列', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  add('locations', { code: 'L0004', name: '停用的位置', disabled: true });
  add('moves', { device: '24-0001', date: '2026-06-01', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  add('devices', { code: '25-0002', name: '#1003', serial: 'B2', status: '出租中', location: AX });
  add('devices', { code: '25-0003', name: '#1004', serial: 'C3', status: '出租中', location: 'L0004' });
  add('devices', { code: '25-0004', name: '#1005', serial: 'D4', status: '庫存', location: WH });
  const due = () => Records.tonerDue().map(x => [x.place.code, x.device.code, x.low.map(l => `${l.color}${l.pct}`).join(' ')]);
  const report = (serial, K, Y = null, M = null, C = null, date = '2026-10-11') => ({ serial, device: '', date, time: '08:30', bw: 1, color: null, K, Y, M, C, waste: null });
  const set = list => Store.replaceAll(Store.parseImport({ ...Store.exportPayload(), toner: list }));
  assert.deepEqual(plain(due()), []);
  // 20% 算低、21% 不算；彩色機只寫低的那幾色；最低的那一色越少越上面；停用的位置、倉庫的不列
  set([report('3101R800451', 20), report('B2', 50, 21, 8, 15), report('C3', 5), report('D4', 5)]);
  assert.deepEqual(plain(due()), [[AX, '25-0002', 'M8 C15'], [DH, '24-0001', 'K20']]);
  // 都不低、讀不到的不列
  set([report('3101R800451', 21), report('B2', null, null, null, null)]);
  assert.deepEqual(plain(due()), []);
  // 回報那天（含）之後換過那一色的不算；之前換的、換別色的照列
  set([report('3101R800451', 3, null, null, null, '2026-10-08'), report('B2', 10, 80, 8, 80, '2026-10-08')]);
  add('maintenance', { device: '24-0001', date: '2026-10-07', item: '碳粉 K' });
  add('maintenance', { device: '25-0002', date: '2026-10-08', item: '碳粉 M' });
  assert.deepEqual(plain(due()), [[DH, '24-0001', 'K3'], [AX, '25-0002', 'K10']]);
  add('maintenance', { device: '24-0001', date: '2026-10-09', item: '碳粉 K' });
  assert.deepEqual(plain(due()), [[AX, '25-0002', 'K10']]);
});

test('還沒選客戶的位置：客戶空白或打的名字不在客戶裡；倉庫、停用的不算；選了客戶就不列', () => {
  const { Store, Records, add } = withCustomers();
  const a = add('locations', { code: 'L0005', name: '安心診所 櫃台' });
  add('locations', { code: 'L0006', name: '不在清單', customer: '沒有這個客戶' });
  add('locations', { code: 'L0007', name: '舊位置', disabled: true });
  assert.deepEqual(plain(Records.noCustomerPlaces().map(p => p.name)), ['不在清單', '安心診所 櫃台']);
  Store.update('locations', a.id, { customer: '宏遠建設' });
  assert.deepEqual(plain(Records.noCustomerPlaces().map(p => p.name)), ['不在清單']);
});

test('客戶的主要業務員：只列勾了業務員的人；位置選了客戶時業務員先帶他，倉庫不帶', () => {
  const { Refs, Records, field, dt } = withCustomers();
  const f = field('customers', 'sales');
  assert.deepEqual(plain(Refs.items(f, { values: {} }).map(r => r.name)), ['阿明']);
  assert.equal(f.noAdd, true);
  assert.equal(Records.salesCheck({ sales: '小華' }, 'customers'), '「小華」沒有勾業務員，先到人員勾');
  assert.equal(Records.salesCheck({ id: dt.id, sales: '阿明' }, 'customers'), '');
  const calc = field('locations', 'sales').calc;
  assert.equal(calc({ customer: '鼎泰國際' }), '阿明');
  assert.equal(calc({ customer: '鼎泰國際', stock: 'true' }), '');
  assert.equal(calc({ customer: '宏遠建設' }), '');
  assert.equal(field('locations', 'customer').showIf({ stock: 'true' }), false);
});

test('母公司只分一層：選單不列自己、已經有母公司的；底下有公司的不能再有母公司', () => {
  const { Refs, Records, field, dt, hy, hc } = withCustomers();
  const f = field('customers', 'parent');
  assert.deepEqual(plain(Refs.items(f, { values: { id: dt.id, name: '鼎泰國際' } }).map(r => r.name)), ['宏遠集團']);
  assert.equal(Records.parentCheck({ id: dt.id, name: '鼎泰國際', parent: '宏遠集團' }), '');
  assert.equal(Records.parentCheck({ id: dt.id, name: '鼎泰國際', parent: '' }), '');
  assert.equal(Records.parentCheck({ id: dt.id, name: '鼎泰國際', parent: '鼎泰國際' }), '不能選自己');
  assert.equal(Records.parentCheck({ id: hy.id, name: '宏遠集團', parent: '鼎泰國際' }), '底下有 1 間公司，不能再有母公司');
  assert.equal(Records.parentCheck({ id: dt.id, name: '鼎泰國際', parent: '宏遠建設' }), '「宏遠建設」也有母公司，選最上面的「宏遠集團」');
  assert.equal(Records.parentCheck({ id: null, name: '新公司', parent: '宏遠集團' }), '');
  assert.equal(Refs.sub('customers', hc), '母公司 宏遠集團');
  assert.equal(Refs.sub('customers', dt), '代號 DT01 · 統編 01234567');
});

test('「儲存，再新增一筆」：異動、合約、抄表、翻新沒有（一次一筆）；設備連續新增時，位置是倉庫才留著', () => {
  const { SCHEMAS, field } = withDevices();
  assert.deepEqual(plain(Object.keys(SCHEMAS).filter(k => SCHEMAS[k].once)), ['moves', 'contracts', 'readings', 'refurbs']);
  ['moves', 'contracts', 'readings', 'refurbs'].forEach(k => assert.deepEqual(plain(SCHEMAS[k].fields.filter(x => x.keep)), [], k));
  const keep = field('devices', 'location').keep;
  assert.equal(keep({ location: WH }), true);
  assert.equal(keep({ location: AX }), false);
  assert.equal(keep({ location: '' }), false);
});

test('位置停用：還放著機器的不能停用（先撤機）；空的、本來就停用的照常可以存', () => {
  const { Store, field, d1, d2 } = withDevices();
  const check = field('locations', 'disabled').check;
  Store.update('devices', d2.id, { location: WH });
  assert.equal(check({ disabled: 'true', code: WH }), '這裡還放著 2 台，先撤機');
  Store.update('devices', d1.id, { location: DH });
  assert.equal(check({ disabled: 'true', code: DH }), '這裡還放著 #1001，先撤機');
  assert.equal(check({ disabled: 'true', code: AX }), '');
  assert.equal(check({ disabled: '', code: DH }), '');
  const dh = Store.list('locations').find(p => p.code === DH);
  Store.update('locations', dh.id, { disabled: true });
  assert.equal(check({ id: dh.id, disabled: 'true', code: DH }), '');
});

// ---------- 合約 ----------
test('合約綁位置：一個位置目前的合約是簽約日最新的那一份；機器目前的合約是它所在位置的，換機時不用改', () => {
  const { Store, Records, SCHEMAS, add, d1, d2 } = withDevices();
  const old = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2025-12-31', content: '舊合約' });
  const now = add('contracts', { locations: `${DH}、${AX}`, signDate: '2026-01-01', endDate: '2026-10-30', content: '月租 3,000\n含 2,000 張', readDay: '每月 25 日' });
  assert.equal(Records.currentContract(DH).id, now.id);
  assert.equal(Records.currentContract(AX).id, now.id); // 一份合約寫兩個位置
  assert.equal(Records.currentContract(WH), null);
  assert.equal(Records.isCurrentContract(old), false);
  assert.equal(Records.isCurrentContract(now), true);
  assert.deepEqual(plain(Records.contractNote(now)), { text: '2026/10/30 到期・剩 19 天・抄表 每月 25 日', warn: true });
  assert.deepEqual(plain(Records.contractNote(old)), { text: '2025/12/31 到期', warn: false });
  assert.deepEqual(plain(Records.contractNote({ ...old, readDay: '25 日', cycle: '每季' })), { text: '2025/12/31 到期・抄表 每季 25 日', warn: false });
  assert.equal(SCHEMAS.contracts.card.title(now), '月租 3,000');
  assert.deepEqual(plain(Records.contractsAt(DH).map(c => c.id)), [old.id, now.id]);
  // 機器：放在大華就是大華的合約；故障換機，新的那台放進大華，直接是同一份
  assert.equal(Records.deviceContract('24-0001'), null); // 在倉庫
  Store.update('devices', d1.id, { location: DH });
  assert.equal(Records.deviceContract('24-0001').id, now.id);
  Store.update('devices', d1.id, { location: WH });
  Store.update('devices', d2.id, { location: DH });
  assert.equal(Records.deviceContract('25-0001').id, now.id);
  // 卡片最上面寫合約的位置；說明寫位置和簽約日
  assert.deepEqual(plain(line(Records, 'contracts', now)), { text: '大華貿易 3F、安心診所 櫃台', warn: false });
  assert.deepEqual(plain(line(Records, 'contracts', { locations: '' })), { text: '沒有填位置', warn: true });
  assert.equal(Records.describe('contracts', now), '大華貿易 3F、安心診所 櫃台 2026/01/01 簽約');
  assert.match(SCHEMAS.contracts.searchText(now), /安心診所 櫃台/);
});

test('合約：目前的合約已經過了到期日；提前結束了就沒有目前的合約', () => {
  const { Records, add } = withDevices();
  const c = add('contracts', { locations: DH, signDate: '2025-01-01', endDate: '2026-09-30' });
  assert.deepEqual(plain(Records.endText(c)), { text: '2026/09/30 已到期', warn: true });
  const early = add('contracts', { locations: AX, signDate: '2025-01-01', endDate: '2027-12-31', earlyEnd: '2026-06-30' });
  assert.equal(Records.currentContract(AX), null);
  assert.deepEqual(plain(Records.endText(early)), { text: '2026/06/30 已提前結束', warn: false });
  const later = add('contracts', { locations: WH, signDate: '2025-01-01', endDate: '2027-12-31', earlyEnd: '2026-12-31' });
  assert.equal(Records.currentContract(WH).id, later.id); // 還沒到提前結束那天
  assert.deepEqual(plain(Records.endText(later)), { text: '2026/12/31 提前結束', warn: false });
});

test('合約的開始日：空白照簽約日；開始日還沒到的不算目前（舊的繼續算），標「還沒開始」，到那天才換', () => {
  const { Store, Refs, Records, add } = withDevices(); // 今天 2026-10-11
  const status = (r, code) => plain(Records.contractStatus(r, code) ?? null);
  const old = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-12-31' });
  const next = add('contracts', { locations: DH, signDate: '2026-10-01', startDate: '2027-01-01', endDate: '2029-12-31' });
  assert.equal(Records.currentContract(DH).id, old.id);
  assert.equal(Records.currentContracts().get(Refs.norm(DH)).id, old.id);
  assert.deepEqual(status(old), { label: '目前', cls: 'blue' });
  assert.deepEqual(status(next), { label: '還沒開始', cls: 'pending', pending: true });
  assert.equal(Records.contractDate(next), '2027-01-01'); // 清單上的日期是開始日
  assert.deepEqual(plain(Records.pendingShort(next)), { text: '還沒開始', sub: '2027/01/01', warn: false });
  assert.equal(Records.pendingContracts().get(Refs.norm(DH)).id, next.id);
  // 開始日到了（今天）才換；舊的沒有標籤
  Store.update('contracts', next.id, { startDate: '2026-10-11' });
  const now = Store.get('contracts', next.id);
  assert.equal(Records.currentContract(DH).id, next.id);
  assert.equal(Records.currentContracts().get(Refs.norm(DH)).id, next.id);
  assert.equal(status(old), null);
  assert.equal(Records.pendingContracts().size, 0);
  assert.equal(Records.describe('contracts', now), '大華貿易 3F 2026/10/11 開始');
  // 不簽約的客戶：簽約日空白，只有開始日
  const noSign = add('contracts', { locations: AX, signDate: null, startDate: '2026-01-01' });
  assert.equal(Records.currentContract(AX).id, noSign.id);
  assert.equal(Records.contractDate(noSign), '2026-01-01');
  // 開始日空白照簽約日
  const signOnly = add('contracts', { locations: WH, signDate: '2026-01-05' });
  assert.equal(Records.contractDate(signOnly), '2026-01-05');
  assert.equal(Records.currentContract(WH).id, signOnly.id);
  assert.equal(Records.startText(signOnly), '2026/01/05 簽約');
});

test('一份合約寫兩個位置、只重簽一個：這個位置的清單只標新的，舊的對另一個位置還是目前的', () => {
  const { Records, add } = withDevices();
  const old = add('contracts', { locations: `${DH}、${AX}`, signDate: '2024-01-01' });
  const now = add('contracts', { locations: DH, signDate: '2026-01-01' });
  const label = (r, code) => Records.contractStatus(r, code)?.label ?? null;
  assert.equal(label(old, DH), null);
  assert.equal(label(now, DH), '目前');
  assert.equal(label(old, AX), '目前');
  assert.equal(label(old), '目前'); // 紀錄、客戶的清單看每個位置
  assert.equal(label(now), '目前');
});

test('合約快到期：已經先簽好續約（還沒開始）的舊合約不提醒；還在簽的不算續約了', () => {
  const { Records, add } = withDevices(); // 今天 2026-10-11
  const ids = () => plain(Records.contractsDue().map(r => r.id));
  const old = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-10-30' });
  assert.deepEqual(ids(), [old.id]);
  add('contracts', { locations: DH, signDate: null, outDate: '2026-10-01', taker: '林小芳' });
  assert.deepEqual(ids(), [old.id]);
  add('contracts', { locations: DH, signDate: '2026-10-05', startDate: '2026-10-31', endDate: '2028-10-30' });
  assert.deepEqual(ids(), []);
  assert.equal(Records.currentContract(DH).id, old.id); // 還沒到開始日，目前的還是舊的
});

test('紙本合約：拿走了還沒簽回標「簽約中」、不算目前；超過 14 天提醒；簽回、提前結束、位置停用就不提醒', () => {
  const { Store, Records, SCHEMAS, field, add } = withDevices(); // 今天 2026-10-11
  const ids = () => plain(Records.contractsOut().map(r => r.id));
  const c = add('contracts', { locations: DH, signDate: null, outDate: '2026-09-20', taker: '林小芳', content: '月租 3,000' });
  assert.equal(Records.currentContract(DH), null);
  assert.deepEqual(plain(Records.contractStatus(c)), { label: '簽約中', cls: 'pending', pending: true });
  assert.equal(Records.contractDate(c), '2026-09-20'); // 清單上寫拿走日
  assert.deepEqual(plain(Records.contractOutText(c)), { text: '林小芳 拿走 21 天，還沒簽回', warn: true });
  assert.deepEqual(plain(Records.contractNote(c)), { text: '林小芳 拿走 21 天，還沒簽回', warn: true });
  assert.deepEqual(plain(Records.pendingShort(c)), { text: '簽約中', sub: '林小芳 拿走 21 天，還沒簽回', warn: true });
  assert.equal(Records.describe('contracts', c), '大華貿易 3F');
  assert.deepEqual(ids(), [c.id]);
  // 剛好 14 天才提醒；今天拿走的、沒寫誰的
  const d13 = add('contracts', { locations: AX, signDate: null, outDate: '2026-09-28' });
  const d14 = add('contracts', { locations: AX, signDate: null, outDate: '2026-09-27' });
  assert.deepEqual(plain(Records.contractOutText(d13)), { text: '拿走 13 天，還沒簽回', warn: false });
  assert.deepEqual(ids(), [c.id, d14.id]); // 拿走最久的在最上面
  assert.equal(Records.contractOutText({ outDate: '2026-10-11' }).text, '今天拿走，還沒簽回');
  // 簽回了不提醒；填了日期才算目前的合約
  Store.update('contracts', c.id, { backDate: '2026-10-08' });
  assert.equal(Records.contractOutText(Store.get('contracts', c.id)), null);
  assert.deepEqual(ids(), [d14.id]);
  assert.equal(Records.contractStatus(Store.get('contracts', c.id)).label, '簽約中');
  Store.update('contracts', c.id, { signDate: '2026-10-05' });
  assert.equal(Records.currentContract(DH).id, c.id);
  // 機器先裝了、紙本還在外面：開始日到了就算目前，同時繼續提醒
  const out = add('contracts', { locations: WH, signDate: null, startDate: '2026-09-01', outDate: '2026-09-01', taker: '陳志明' });
  assert.equal(Records.currentContract(WH).id, out.id);
  assert.deepEqual(ids(), [out.id, d14.id]);
  // 提前結束不提醒；位置都停用了不提醒
  Store.update('contracts', out.id, { earlyEnd: '2026-10-01' });
  assert.deepEqual(ids(), [d14.id]);
  const gone = add('locations', { code: 'L0011', name: '舊客戶', disabled: true });
  add('contracts', { locations: gone.code, signDate: null, outDate: '2026-01-01' });
  assert.deepEqual(ids(), [d14.id]);
  // 表單：簽約日、開始日、拿走日至少填一個；簽回了要填日期；拿走的人填了拿走日才先帶第一個位置的業務員
  const check = field('contracts', 'signDate').check;
  assert.equal(check({}), '簽約日、開始日、拿走日至少填一個');
  ['signDate', 'startDate', 'outDate'].forEach(k => assert.equal(check({ [k]: '2026/10/01' }), ''));
  const note = field('contracts', 'backDate').note;
  assert.deepEqual(plain(note({ backDate: '2026/10/01' })), { text: '還要填簽約日或開始日', warn: true });
  assert.equal(note({ backDate: '2026/10/01', signDate: '2026/09/30' }), '');
  assert.equal(note({}), '');
  const place = Store.list('locations').find(p => p.code === DH);
  Store.update('locations', place.id, { sales: '林小芳' });
  assert.equal(Records.contractTaker({ locations: `${DH}、${AX}`, outDate: '2026/10/01' }), '林小芳');
  assert.equal(Records.contractTaker({ locations: DH, outDate: '' }), '');
  assert.equal(field('contracts', 'endDate').hint, '到期前 30 天開始提醒');
  // 表單的四段
  const heads = SCHEMAS.contracts.formOrder.map(k => field('contracts', k).section).filter(Boolean);
  assert.deepEqual(plain(heads), ['位置與期間', '內容與收費', '抄表', '行政']);
});

test('行政狀態：只是報表的分類，時間照日期算；只有作廢不算目前的合約，也不會蓋掉舊的', () => {
  const { Store, Records, SCHEMAS, field, add } = withDevices(); // 今天 2026-10-11
  const ids = list => plain(list.map(r => r.id));
  const old = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-11-01', adminStatus: '生效中' });
  // 到期日還沒過：其他狀態不影響目前的合約；結案的、洽談中不提醒到期
  ['洽談中', '生效中', '合約完成', '免簽', '不扣款', '退租'].forEach(v => {
    Store.update('contracts', old.id, { adminStatus: v });
    assert.equal(Records.currentContract(DH).id, old.id, v);
    assert.deepEqual(ids(Records.contractsDue()), ['生效中', '免簽', '不扣款'].includes(v) ? [old.id] : [], v);
  });
  Store.update('contracts', old.id, { adminStatus: '生效中' });
  // 作廢的新合約：不算目前、沒有標籤，舊的繼續算，也不算續約了，紙本不提醒
  const bad = add('contracts', { locations: DH, signDate: '2026-10-01', startDate: '2026-12-01', outDate: '2026-01-01', adminStatus: '作廢' });
  assert.equal(Records.currentContract(DH).id, old.id);
  assert.equal(Records.contractStatus(bad), null);
  assert.deepEqual(ids(Records.contractsDue()), [old.id]);
  assert.deepEqual(ids(Records.contractsOut()), []);
  Store.update('contracts', bad.id, { startDate: '2026-02-01' });
  assert.equal(Records.currentContract(DH).id, old.id); // 開始日過了也一樣
  assert.equal(Records.currentContracts().size, 1);
  // 合約頁的標籤寫行政狀態，沒選的寫未填；顏色照選項；「目前」是詳情清單的（照日期算）
  assert.deepEqual(plain(Records.contractTag(Store.get('contracts', bad.id))), { label: '作廢', cls: 'red' });
  const blank = add('contracts', { locations: AX, signDate: '2026-01-01' });
  assert.deepEqual(plain(Records.contractTag(blank)), { label: '未填', cls: 'gray' });
  assert.deepEqual(plain(Records.contractStatus(blank)), { label: '目前', cls: 'blue' });
  // 洽談中：什麼日期都沒有也可以存，標籤寫洽談中；還不算目前的合約
  const talk = add('contracts', { locations: WH, signDate: null, adminStatus: '洽談中' });
  assert.equal(Records.contractStatus(talk).label, '洽談中');
  assert.equal(Records.currentContract(WH), null);
  const signCheck = field('contracts', 'signDate').check;
  assert.equal(signCheck({ adminStatus: '洽談中' }), '');
  assert.equal(signCheck({ adminStatus: '生效中' }), '簽約日、開始日、拿走日至少填一個');
  // 新增時一定要選，舊合約可以留空；合約完成、退租沒填實際結束日時提醒
  const status = field('contracts', 'adminStatus');
  assert.equal(status.check({}), '請選行政狀態');
  assert.equal(status.check({ id: 'x' }), '');
  assert.equal(status.check({ adminStatus: '生效中' }), '');
  assert.deepEqual(plain(status.note({ adminStatus: '退租' })), { text: '還要填實際結束日', warn: true });
  assert.deepEqual(plain(status.note({ adminStatus: '退租', endDate: '2026-01-01' })), { text: '還要填實際結束日', warn: true });
  assert.deepEqual(plain(status.note({ adminStatus: '合約完成' })), { text: '還要填實際結束日', warn: true });
  assert.deepEqual(plain(status.note({ adminStatus: '合約完成', endDate: '2027-01-01' })), { text: '還要填實際結束日', warn: true });
  assert.equal(status.note({ adminStatus: '合約完成', endDate: '2026-01-01' }), ''); // 到期日過了：當作到期那天結束
  assert.equal(status.note({ adminStatus: '退租', earlyEnd: '2026-10-01' }), '');
  assert.equal(status.note({ adminStatus: '作廢' }), '');
  // 開發人、簽約人只列勾了業務員的人員
  ['developer', 'signer'].forEach(k => {
    assert.equal(field('contracts', k).ref, 'people');
    assert.equal(field('contracts', k).only()({ sales: true }), true);
    assert.equal(field('contracts', k).only()({ sales: false }), false);
  });
  add('people', { name: '阿明' });
  add('people', { name: '小芳', sales: true });
  assert.equal(field('contracts', 'developer').check({ developer: '阿明' }), '「阿明」沒有勾業務員，先到人員勾');
  assert.equal(field('contracts', 'signer').check({ signer: '阿明' }), '「阿明」沒有勾業務員，先到人員勾');
  assert.equal(field('contracts', 'signer').check({ signer: '小芳' }), '');
  const kept = add('contracts', { locations: AX, signDate: '2020-01-01', signer: '阿明' });
  assert.equal(field('contracts', 'signer').check({ id: kept.id, signer: '阿明' }), ''); // 舊資料本來就是他：照常可以存
  // 稅別、行政狀態在表單上是下拉選單
  ['taxType', 'adminStatus'].forEach(k => assert.equal(field('contracts', k).select, true));
  assert.deepEqual(plain(field('contracts', 'taxType').toggle.map(o => o.value)), ['含稅', '稅外加', '不計稅']);
  // 卡片：內容空白時標題寫月租費
  assert.equal(SCHEMAS.contracts.card.title({ rent: 3500 }), '月租 3,500 元');
  assert.equal(SCHEMAS.contracts.card.title({}), '合約');
  // 表單的排法
  assert.deepEqual(plain(SCHEMAS.contracts.formOrder), ['locations', 'signDate', 'years', 'startDate', 'endDate', 'earlyEnd', 'taxType', 'rent', 'content', 'billing', 'deposit', 'cycle', 'readDay', 'adminStatus', 'developer', 'signer', 'taker', 'outDate', 'backDate']);
});

test('已到期不會堆滿結案的合約：結案、洽談中不提醒；合約完成過了到期日算結束，機器還在就是有機器沒合約；免簽、不扣款有填到期日才提醒', () => {
  const { Store, Records, add, d1 } = withDevices(); // 今天 2026-10-11
  const ids = list => plain(list.map(r => r.id));
  const over = (locations, adminStatus) => add('contracts', { locations, signDate: '2024-01-01', endDate: '2026-09-30', adminStatus });
  const r1 = add('locations', { code: 'L0101', name: '甲' }), r2 = add('locations', { code: 'L0102', name: '乙' }), r3 = add('locations', { code: 'L0103', name: '丙' });
  const r4 = add('locations', { code: 'L0104', name: '丁' }), r5 = add('locations', { code: 'L0105', name: '戊' });
  const done = over(r1.code, '合約完成');
  over(r2.code, '退租');
  const free = over(r3.code, '免簽');
  const noPay = over(r4.code, '不扣款');
  const blank = over(r5.code, '');
  assert.deepEqual(ids(Records.contractsDue()).sort(), [free.id, noPay.id, blank.id].sort()); // 到期日一樣時照 id
  // 合約完成、到期日過了：不是目前的合約，不用填實際結束日，寫已結束，沒有異常
  assert.equal(Records.currentContract(r1.code), null);
  assert.equal(Records.contractStatus(done), null);
  assert.deepEqual(plain(Records.endText(done)), { text: '2026/09/30 已結束', warn: false });
  assert.equal(Records.contractIssue(done), '');
  // 機器還在：有機器沒合約
  assert.deepEqual(plain(Records.placesNoContract().map(p => p.name)), []);
  Store.update('devices', d1.id, { location: r1.code });
  assert.deepEqual(plain(Records.placesNoContract().map(p => p.name)), ['甲']);
  // 退租沒填實際結束日：還是目前的合約（時間照日期），算異常；填了就結束
  const out = add('contracts', { locations: AX, signDate: '2026-01-01', outDate: '2026-01-01', adminStatus: '退租' });
  assert.equal(Records.currentContract(AX).id, out.id);
  assert.equal(Records.contractOutText(out), null); // 結案了，紙本不提醒
  Store.update('contracts', out.id, { earlyEnd: '2026-10-01' });
  assert.equal(Records.currentContract(AX), null);
});

test('狀態異常：八種矛盾；舊合約沒選行政狀態的只看日期順序；修好就不見；業務員不用看', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  const why = over => Records.contractIssue({ locations: DH, id: 'x', ...over });
  const start = { signDate: '2026-01-01' };
  // 5 少了結束日
  assert.equal(why({ ...start, adminStatus: '退租' }), '還沒填實際結束日');
  assert.equal(why({ ...start, adminStatus: '退租', endDate: '2026-02-01' }), '還沒填實際結束日');
  assert.equal(why({ ...start, adminStatus: '退租', earlyEnd: '2026-02-01' }), '');
  assert.equal(why({ ...start, adminStatus: '合約完成' }), '還沒填實際結束日');
  assert.equal(why({ ...start, adminStatus: '合約完成', endDate: '2027-01-01' }), '還沒填實際結束日');
  assert.equal(why({ ...start, adminStatus: '合約完成', endDate: '2026-02-01' }), '');
  // 6 結束了，狀態沒改
  ['生效中', '免簽', '不扣款'].forEach(s => assert.equal(why({ startDate: '2026-01-01', adminStatus: s, earlyEnd: '2026-02-01' }), '已經結束，狀態還沒改', s));
  assert.equal(why({ ...start, adminStatus: '生效中', earlyEnd: '2026-12-01' }), ''); // 還沒到那天
  // 8 已開始，還寫洽談中
  assert.equal(why({ startDate: '2026-10-11', adminStatus: '洽談中' }), '已經開始，狀態還沒改');
  assert.equal(why({ startDate: '2026-12-01', adminStatus: '洽談中' }), '');
  assert.equal(why({ adminStatus: '洽談中' }), '');
  // 9 寫生效中，卻沒有日期
  ['生效中', '免簽', '不扣款'].forEach(s => assert.equal(why({ adminStatus: s }), '沒有開始日、簽約日', s));
  assert.equal(why({ startDate: '2027-01-01', adminStatus: '生效中' }), ''); // 續約先簽好、還沒開始是正常的
  // 10 免簽卻有簽約資料
  assert.equal(why({ ...start, adminStatus: '免簽' }), '不應該有簽約資料');
  assert.equal(why({ startDate: '2026-01-01', outDate: '2026-01-01', adminStatus: '免簽' }), '不應該有簽約資料');
  assert.equal(why({ startDate: '2026-01-01', adminStatus: '免簽' }), '');
  // 11 日期順序不對（沒選行政狀態的也看）
  assert.equal(why({ ...start, endDate: '2025-12-31' }), '日期順序不對');
  assert.equal(why({ ...start, earlyEnd: '2025-12-31', adminStatus: '退租' }), '日期順序不對');
  // 12 狀態不在選項裡
  assert.equal(why({ ...start, adminStatus: '打錯字' }), '行政狀態不在選項裡');
  // 舊合約沒選行政狀態：其他都不算；過了到期日還生效中也不算（在已到期）
  assert.equal(why({ ...start }), '');
  assert.equal(why({ ...start, endDate: '2026-02-01', adminStatus: '生效中' }), '');
  // 7 被取代，狀態沒改：所有位置都有新合約才算；只重簽一個位置不算
  const old = add('contracts', { locations: `${DH}、${AX}`, signDate: '2024-01-01', adminStatus: '生效中' });
  add('contracts', { locations: DH, signDate: '2026-01-01', adminStatus: '生效中' });
  assert.equal(Records.contractIssue(old), '');
  const next = add('contracts', { locations: AX, signDate: '2026-02-01', startDate: '2027-01-01', adminStatus: '生效中' });
  assert.equal(Records.contractIssue(old), ''); // 新的還沒開始：舊的還有效
  Store.update('contracts', next.id, { startDate: '2026-02-01' });
  assert.equal(Records.contractIssue(old), '已被新合約取代，狀態還沒改');
  // 列出來；修好就不見；位置都停用的不算
  assert.deepEqual(plain(Records.contractIssues().map(r => r.id)), [old.id]);
  Store.update('contracts', old.id, { adminStatus: '合約完成', earlyEnd: '2025-12-31' });
  assert.deepEqual(plain(Records.contractIssues()), []);
  const gone = add('locations', { code: 'L0011', name: '舊客戶', disabled: true });
  add('contracts', { locations: gone.code, signDate: '2026-01-01', adminStatus: '退租' });
  assert.deepEqual(plain(Records.contractIssues()), []);
  // 業務員不用看
  const sales = app({ sales: true });
  sales.add('locations', { code: DH, name: '大華貿易 3F' });
  sales.add('contracts', { locations: DH, signDate: '2026-01-01', adminStatus: '退租' });
  assert.deepEqual(plain(sales.Records.contractIssues()), []);
});

test('年限帶到期日：開始日（空白照簽約日）加幾年；實際結束日的字：比到期日早是提前結束，其他是結束；免簽沒有到期日時寫免簽', () => {
  const { Records, add } = withDevices(); // 今天 2026-10-11
  const end = Records.contractEndFrom;
  assert.equal(end({ signDate: '2026-11-02', years: '1' }), '2027-11-02');
  assert.equal(end({ signDate: '2026-11-02', startDate: '2027-01-01', years: '3' }), '2030-01-01');
  assert.equal(end({ signDate: '2026-11-02', years: '1.5' }), '2028-05-02');
  assert.equal(end({ signDate: '2026-11-02', years: '' }), '');
  assert.equal(end({ years: '2' }), '');
  assert.equal(end({ signDate: '2026-11-02', years: '-1' }), '');
  const txt = r => plain(Records.endText(r));
  assert.deepEqual(txt({ endDate: '2027-12-31', earlyEnd: '2026-06-30' }), { text: '2026/06/30 已提前結束', warn: false });
  assert.deepEqual(txt({ earlyEnd: '2026-06-30' }), { text: '2026/06/30 已結束', warn: false });
  assert.deepEqual(txt({ endDate: '2026-06-30', earlyEnd: '2026-06-30' }), { text: '2026/06/30 已結束', warn: false });
  assert.deepEqual(txt({ earlyEnd: '2026-12-01' }), { text: '2026/12/01 結束', warn: false });
  const short = c => plain(Records.contractShort(c));
  assert.deepEqual(short({ earlyEnd: '2026-12-01' }), { text: '結束', sub: '2026/12/01', warn: false });
  assert.deepEqual(short({ adminStatus: '免簽' }), { text: '免簽', sub: '', warn: false });
  assert.deepEqual(short({ adminStatus: '生效中' }), { text: '沒有到期日', sub: '', warn: false });
  assert.deepEqual(short({ adminStatus: '免簽', endDate: '2027-12-31' }), { text: '到 2027/12/31', sub: '', warn: false });
  add('contracts', { locations: DH, signDate: null, startDate: '2026-01-01', adminStatus: '免簽' });
  assert.equal(Records.currentContract(DH).adminStatus, '免簽');
});

test('合約頁照到期日排：還沒到期的最近到期在前，再來沒有到期日的，最後是過了的；填了實際結束日的看實際結束日', () => {
  const { Records, add } = withDevices(); // 今天 2026-10-11
  const far = add('contracts', { locations: DH, signDate: '2026-01-01', endDate: '2029-01-01', content: '遠' });
  const near = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-11-01', content: '近' });
  const today = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-10-11', content: '今天' });
  const none = add('contracts', { locations: AX, signDate: '2026-01-01', content: '沒有' });
  const old = add('contracts', { locations: AX, signDate: '2020-01-01', endDate: '2022-01-01', content: '很久' });
  const late = add('contracts', { locations: AX, signDate: '2024-01-01', endDate: '2026-09-01', content: '剛過' });
  const ended = add('contracts', { locations: AX, signDate: '2024-01-01', endDate: '2030-01-01', earlyEnd: '2026-08-01', content: '提前' });
  const sorted = [far, none, old, near, ended, late, today].sort(Records.compareContractDue).map(r => r.content);
  assert.deepEqual(plain(sorted), ['今天', '近', '遠', '沒有', '剛過', '提前', '很久']);
  assert.equal(Records.contractDueDate(ended), '2026-08-01');
  assert.equal(Records.contractDueDate(none), '');
});

test('合約頁的方塊：有機器沒合約（倉庫、停用的不算，還在簽的也算沒合約）', () => {
  const { Store, Records, add, d1, d2 } = withDevices(); // 今天 2026-10-11
  add('contracts', { locations: DH, signDate: '2026-01-01', endDate: '2027-12-31' });
  // 有機器沒合約：有合約的、倉庫、沒放機器的都不算
  const names = () => plain(Records.placesNoContract().map(p => p.name));
  Store.update('devices', d2.id, { location: DH });
  assert.deepEqual(names(), []);
  const bare = add('locations', { code: 'L0012', name: '新客戶' });
  assert.deepEqual(names(), []);
  Store.update('devices', d1.id, { location: bare.code });
  assert.deepEqual(names(), ['新客戶']);
  const signing = add('contracts', { locations: bare.code, signDate: null, outDate: '2026-10-01' });
  assert.deepEqual(names(), ['新客戶']); // 還在簽：還算沒合約
  Store.update('contracts', signing.id, { signDate: '2026-10-05' });
  assert.deepEqual(names(), []);
});

test('合約：「重新簽約」新增一份，帶入位置、內容、計費方式、抄表日期、抄表週期；改了什麼記在修改紀錄，刪掉合約時一起刪', () => {
  const { Store, Records, SCHEMAS, add } = withDevices();
  const s = SCHEMAS.contracts;
  assert.deepEqual(plain(s.copy.keys), ['locations', 'years', 'taxType', 'rent', 'content', 'billing', 'deposit', 'readDay', 'cycle', 'developer']);
  assert.deepEqual(plain(s.copy.watch), ['locations', 'signDate', 'startDate', 'endDate', 'rent', 'billing']);
  assert.deepEqual(plain(s.fields.map(f => f.label)), ['位置', '簽約日', '到期日', '實際結束日', '合約內容', '計費方式', '抄表日期', '抄表週期', '開始日', '押金', '拿走的人', '拿走日', '簽回日', '年限', '稅別', '月租費', '行政狀態', '開發人', '簽約人']);
  assert.deepEqual(plain(s.fields.find(f => f.key === 'earlyEnd').was), ['提前結束日']); // 試算表的舊標題，同步時改成新的
  const c = add('contracts', { locations: DH, signDate: '2026-01-05', endDate: '2028-12-31', readDay: '每月 25 號', billing: '每張 0.4' });
  // 新增時不記
  assert.deepEqual(plain(s.afterSave(null, c)), []);
  const before = { ...c };
  Store.update('contracts', c.id, { readDay: '每月 5 號', locations: `${DH}、${AX}` });
  const logged = s.afterSave(before, Store.get('contracts', c.id));
  assert.equal(logged.length, 2);
  assert.deepEqual(plain(s.history(c)), [
    { date: '2026-10-11', text: '位置：大華貿易 3F → 大華貿易 3F、安心診所 櫃台' },
    { date: '2026-10-11', text: '抄表日期：每月 25 號 → 每月 5 號' },
  ]);
  // 日期寫成 2026/10/11、空白寫（空白）
  const b2 = { ...Store.get('contracts', c.id) };
  Store.update('contracts', c.id, { endDate: null });
  s.afterSave(b2, Store.get('contracts', c.id));
  assert.equal(s.history(c).at(-1).text, '到期日：2028/12/31 → （空白）'); // 舊到新
  const log = Store.list('contractLog').find(r => r.field === '到期日');
  assert.deepEqual(plain([log.contract, log.before, log.after]), [c.id, '2028/12/31', '']);
  // 沒改：不記
  assert.deepEqual(plain(Records.logContract(Store.get('contracts', c.id), Store.get('contracts', c.id))), []);
  // 刪掉合約：修改紀錄一起刪
  Store.remove('contracts', c.id);
  s.afterRemove(c);
  assert.equal(Store.list('contractLog').length, 0);
});

// ---------- 抄表 ----------
test('抄表：使用量跟算帳一樣，這次減上一次抄表（保養填的張數不算）；比上一次少時提醒（保養填的也算）', () => {
  const { Records, add } = withDevices();
  const r1 = add('readings', { device: '24-0001', date: '2026-07-25', bw: 10000, color: 500 });
  const s1 = add('maintenance', { device: '24-0001', date: '2026-08-10', item: '碳粉 K', bw: 10800 });
  const r2 = add('readings', { device: '24-0001', date: '2026-08-25', bw: 11500, color: 620 });
  const r3 = add('readings', { device: '24-0001', date: '2026-09-25', bw: 11200, color: 700 });
  add('readings', { device: '25-0001', date: '2026-08-01', bw: 1 }); // 別台的不算
  assert.deepEqual(plain(Records.usageNote(r1)), { text: '沒有上次', warn: false });
  assert.deepEqual(plain(Records.usageNote(r2)), { text: '使用量 黑白 1,500・彩色 120', warn: false }); // 跟 07/25 抄表比，中間保養的 10,800 不算
  assert.deepEqual(plain(Records.usageNote(r3)), { text: '黑白比上一次少（上次 11,500，2026/08/25）', warn: true });
  // 卡片的黑白、彩色兩格：比上一次少的橘字（順便抄也提醒）
  assert.deepEqual(plain(Records.readingCols(r3))[0], { label: '黑白', use: '比上次少', tone: 'warn', count: '11,200' });
  assert.equal(Records.countsText(s1), '黑白 10,800');
  assert.equal(Records.latest('readings', '24-0001', 'date').id, r3.id);
});

test('抄表：同一天好幾筆（自動抄表一天寄好幾封）照張數排，不照 id 的先後；表單新增時同一天的還是都算之前', () => {
  const { Records, add } = withDevices();
  add('readings', { device: '24-0001', date: '2026-10-01', bw: 122000, color: 2800, month: '2026-09' });
  // 同一次同步補上的 id：先後和寄的先後相反
  const c = add('readings', { id: 'm1', device: '24-0001', date: '2026-10-20', bw: 122962, color: 2862 });
  const b = add('readings', { id: 'm2', device: '24-0001', date: '2026-10-20', bw: 122961, color: 2862 });
  const a = add('readings', { id: 'm3', device: '24-0001', date: '2026-10-20', bw: 122957, color: 2862 });
  assert.deepEqual(plain(Records.usageNote(a)), { text: '使用量 黑白 957・彩色 62', warn: false });
  // 同一天的是順便抄：使用量都跟 10/01 結算的那筆比；照張數排才不會說比上次少
  assert.deepEqual(plain(Records.usageNote(b)), { text: '使用量 黑白 961・彩色 62', warn: false });
  assert.deepEqual(plain(Records.usageNote(c)), { text: '使用量 黑白 962・彩色 62', warn: false });
  assert.equal(Records.countNote({ ...b, bw: '122961' }, 'bw'), '上次 122,000（10/01）\n使用量 961');
  // 新增：同一天的都算之前，打得比較少就提醒
  assert.deepEqual(plain(Records.countNote({ device: '24-0001', date: '2026-10-20', bw: '122950', id: null }, 'bw')),
    { text: '上次 122,962（10/20）\n比上次少，歸零過先補登', warn: true });
});

test('抄表：表單上寫上次的張數和使用量；新增時同一天的都算之前，編輯時不跟自己比', () => {
  const { Records, add } = withDevices();
  const r1 = add('readings', { device: '24-0001', date: '2026-08-25', bw: 11500, color: 620 });
  // 兩行：上次（今年的日期不寫年）／使用量或比上次少
  assert.equal(Records.countNote({ device: '24-0001', date: '2026-09-25', bw: '12,000', id: null }, 'bw'), '上次 11,500（08/25）\n使用量 500');
  assert.deepEqual(plain(Records.countNote({ device: '24-0001', date: '2026-08-25', bw: '11000', id: null }, 'bw')),
    { text: '上次 11,500（08/25）\n比上次少，歸零過先補登', warn: true });
  assert.equal(Records.countNote({ device: '24-0001', date: '2026-09-25', color: '', id: null }, 'color'), '上次 620（08/25）');
  assert.equal(Records.countNote({ device: '24-0001', date: '2026-08-25', bw: '11500', id: r1.id }, 'bw'), ''); // 第一筆，前面沒有
  assert.equal(Records.countNote({ device: '', date: '2026-09-25', bw: '1', id: null }, 'bw'), '');
  // 去年的寫年
  add('readings', { device: '25-0001', date: '2025-12-25', bw: 900 });
  assert.equal(Records.countNote({ device: '25-0001', date: '2026-01-25', bw: '', id: null }, 'bw'), '上次 900（2025/12/25）');
});

test('抄表的結算月份：自己選、不預設，空白是安裝當天的起點（不算帳）；同一台同一個月抄兩次時提醒（還是可以存）；列表依結算月份分組、卡片寫哪天抄的', () => {
  const { Records, SCHEMAS, add, field } = withDevices();
  const f = field('readings', 'month');
  assert.equal(f.type, 'month');
  assert.equal(f.optional, true); // 安裝當天的起點可以空白
  assert.equal(f.default, undefined);  // 不預設
  assert.equal(f.keep, undefined);
  const r1 = add('readings', { device: '24-0001', date: '2026-10-03', month: '2026-09', bw: 1000 });
  const r2 = add('readings', { device: '24-0001', date: '2026-10-28', month: '2026-10', bw: 1500 });
  assert.deepEqual(plain(f.note({ device: '24-0001', month: '2026-09', id: null })), { text: '這個月已經抄過了（10/03）', warn: true });
  assert.equal(f.note({ device: '24-0001', month: '2026-09', id: r1.id }), ''); // 編輯自己那筆
  assert.equal(f.note({ device: '25-0001', month: '2026-09', id: null }), '');  // 別台
  assert.equal(f.note({ device: '24-0001', month: '', id: null }), '空白＝不算帳'); // 還沒填日期
  assert.equal(f.note({ device: '24-0001', date: '2026-11-15', month: '', id: null }), '空白＝順便抄，不算帳');
  assert.equal(f.note({ device: '25-0001', date: '2026-11-15', month: '', id: null }), '空白＝第一次抄表，不算帳'); // 沒有安裝、移機紀錄
  assert.deepEqual(plain(SCHEMAS.readings.period),
    { key: 'month', unit: 'month', label: '結算月份', then: 'date', fallback: 'date', emptyHead: '結算月份空白' });
  assert.equal(SCHEMAS.readings.card.title(r2), '2026/10/28 抄');
  assert.deepEqual(plain(Records.readingCols(r2)), [{ label: '黑白', use: '500', tone: '', count: '1,500' }]);
  assert.equal(Records.readingTag(r2), null);
  // 填了結算月份、之前沒有抄表：使用量寫「—」，右上角「沒有上次」
  assert.deepEqual(plain(Records.readingTag(r1)), { label: '沒有上次', cls: 'gray' });
  assert.deepEqual(plain(Records.readingCols(r1)), [{ label: '黑白', use: '—', tone: 'muted', count: '1,000' }]);
  assert.equal(Records.describe('readings', r1), '#1001 2026/09 抄表');
});

test('結算月份空白：機器放到這個位置後第一次抄的是起點，其他的是順便抄（一期不切開）；換機、換回來；撤機那天空白時提醒', () => {
  const { Records, field, add } = withDevices();
  const note = field('readings', 'month').note;
  const read = (device, date, month, bw) => add('readings', { device, date, month, bw });
  const moved = (device, date, type, from, to) => { add('moves', { device, date, type, from, to }); Records.syncLocations(); };
  // #1001 8/1 裝到大華，9/10 路過順便抄
  moved('24-0001', '2026-08-01', '安裝', WH, DH);
  const a1 = read('24-0001', '2026-08-01', '', 1000);
  read('24-0001', '2026-09-01', '2026-08', 2000);
  const a3 = read('24-0001', '2026-09-10', '', 2500);
  assert.deepEqual(plain(Records.readingTag(a1)), { label: '裝機抄表', cls: 'gray' });
  assert.deepEqual(plain(Records.readingTag(a3)), { label: '順便抄', cls: 'gray' });
  assert.deepEqual(plain(Records.readingCols(a3)), [{ label: '黑白', use: '—', tone: 'muted', count: '2,500' }]);
  // 9/15 換機：#1001 撤機那天的抄表空白時提醒要填；換上去的 #1002 那天抄的是起點
  moved('24-0001', '2026-09-15', '撤機', DH, WH);
  moved('25-0001', '2026-09-15', '安裝', WH, DH);
  assert.deepEqual(plain(note({ device: '24-0001', date: '2026-09-15', month: '', id: null })),
    { text: '撤機前最後一次，要填結算月份，不然這段不算', warn: true });
  assert.equal(note({ device: '25-0001', date: '2026-09-15', month: '', id: null }), '空白＝裝機抄表，不算帳');
  read('24-0001', '2026-09-15', '2026-09', 3000);
  read('25-0001', '2026-09-15', '', 500);
  read('25-0001', '2026-10-01', '2026-09', 1300);
  // 11/1 #1001 修好換回來：以前在這裡抄過，換回來那天抄的還是起點
  moved('25-0001', '2026-11-01', '撤機', DH, WH);
  moved('24-0001', '2026-11-01', '安裝', WH, DH);
  read('25-0001', '2026-11-01', '2026-10', 2000);
  const back = read('24-0001', '2026-11-01', '', 3000);
  read('24-0001', '2026-12-01', '2026-11', 3500);
  assert.equal(Records.readingKind(back), '裝機抄表');
  // 9 月：#1001 9/1～9/15 的 1,000（不是從順便抄的 2,500 算起）＋ #1002 的 800；放在倉庫那段不算
  assert.deepEqual(plain(Records.placeUsage(DH)).map(p => [p.month, p.months, p.bw]),
    [['2026-08', 1, 1000], ['2026-09', 1, 1800], ['2026-10', 1, 700], ['2026-11', 1, 500]]);
});

test('中途接手的舊客戶（沒有安裝、移機紀錄）：第一筆空白的寫「第一次抄表」，還是起點，下一次從它算', () => {
  const { Records, add } = withDevices();
  const read = (date, month, bw) => add('readings', { device: '25-0001', date, month, bw });
  const first = read('2026-11-15', '', 5000);
  const again = read('2026-11-20', '', 5200);
  const bill = read('2026-12-01', '2026-11', 5800);
  assert.equal(Records.readingKind(first), '第一次抄表');
  assert.deepEqual(plain(Records.readingTag(first)), { label: '第一次抄表', cls: 'gray' });
  assert.equal(Records.readingKind(again), '順便抄');
  assert.deepEqual(plain(Records.readingCols(bill)), [{ label: '黑白', use: '800', tone: '', count: '5,800' }]);
});

test('結算月份選錯：日期比較晚的月份反而早、同一個位置兩筆一樣的月份，卡片右上角橘色標籤、表單提醒；改好就沒了；同一個月搬到別的客戶的不算', () => {
  const { Store, Records, field, add } = withDevices();
  const note = field('readings', 'month').note;
  const read = (date, month, bw) => add('readings', { device: '24-0001', date, month, bw });
  const tag = r => plain(Records.readingTag(Store.get('readings', r.id)));
  read('2026-06-25', '2026-06', 16000);
  const jul = read('2026-07-25', '2026-08', 19000); // 7 月的帳選成 8 月
  const aug = read('2026-08-25', '2026-07', 22000); // 8 月的帳選成 7 月
  // 張數一直變多，「比上次少」抓不到
  assert.deepEqual(tag(aug), { label: '月份順序不對', cls: 'orange' });
  assert.equal(tag(jul), null);
  assert.deepEqual(plain(Records.readingUse(aug)), { text: '月份順序不對・使用量 黑白 3,000', warn: true });
  assert.deepEqual(plain(note(aug)), { text: '比 07/25 那筆的月份早', warn: true });
  assert.deepEqual(plain(note(jul)), { text: '比 08/25 那筆的月份晚', warn: true });
  Store.update('readings', jul.id, { month: '2026-07' });
  Store.update('readings', aug.id, { month: '2026-08' });
  assert.equal(tag(aug), null);
  assert.equal(note(Store.get('readings', aug.id)), '');
  // 9 月的帳又選成 8 月：兩筆都標
  const sep = read('2026-09-25', '2026-08', 25000);
  assert.deepEqual(tag(aug), { label: '月份重複', cls: 'orange' });
  assert.deepEqual(tag(sep), { label: '月份重複', cls: 'orange' });
  assert.deepEqual(plain(note({ device: '24-0001', date: '2026-09-25', month: '2026-08', id: null })), { text: '這個月已經抄過了（08/25）', warn: true });
  // #1002 10/15 在大華撤機結 10 月的帳，10/20 裝到安心診所，10/31 也結 10 月的帳：不同位置，不算重複
  const moved = (date, type, from, to) => { add('moves', { device: '25-0001', date, type, from, to }); Records.syncLocations(); };
  moved('2026-09-01', '安裝', WH, DH);
  add('readings', { device: '25-0001', date: '2026-09-01', month: '', bw: 100 });
  const out = add('readings', { device: '25-0001', date: '2026-10-15', month: '2026-10', bw: 900 });
  moved('2026-10-15', '撤機', DH, WH);
  moved('2026-10-20', '安裝', WH, AX);
  add('readings', { device: '25-0001', date: '2026-10-20', month: '', bw: 950 });
  const inn = add('readings', { device: '25-0001', date: '2026-10-31', month: '2026-10', bw: 1400 });
  assert.equal(tag(out), null);
  assert.equal(tag(inn), null);
  assert.equal(note(inn), '');
});

test('一次整理好的資料（每台的紀錄、異動、張數）：新增、補登、修改、刪除、改設備編號、匯入之後都跟著變；拿到的陣列改了不影響', () => {
  const { Store, Records, add, d1 } = withDevices();
  add('readings', { device: '24-0001', date: '2026-07-25', bw: 1000 });
  const r3 = add('readings', { device: '24-0001', date: '2026-09-25', month: '2026-09', bw: 3000 });
  assert.equal(Records.usageNote(r3).text, '使用量 黑白 2,000');
  const r2 = add('readings', { device: '24-0001', date: '2026-08-25', month: '2026-08', bw: 2400 }); // 補登中間那筆
  assert.equal(Records.usageNote(r3).text, '使用量 黑白 600');
  Store.update('readings', r2.id, { bw: 2500 });
  assert.equal(Records.usageNote(r3).text, '使用量 黑白 500');
  Store.remove('readings', r2.id);
  assert.equal(Records.usageNote(r3).text, '使用量 黑白 2,000');
  Records.of('readings', '24-0001').reverse();
  assert.deepEqual(plain(Records.of('readings', '24-0001').map(r => r.bw)), [1000, 3000]);
  // 設備改了編號：紀錄還寫舊的，找不到設備
  Store.update('devices', d1.id, { code: '24-0009' });
  assert.equal(Records.device('24-0001'), null);
  assert.equal(Records.device('24-0009').id, d1.id);
  assert.equal(Records.of('readings', '24-0009').length, 0);
  add('moves', { device: '24-0009', date: '2026-08-01', type: '安裝', from: WH, to: DH });
  assert.equal(Records.locationAt('24-0009', '2026-08-02'), DH);
  assert.deepEqual(plain(Records.machinesAt(WH).map(d => d.id)), [d1.id]); // 設備的位置還沒跟著改（syncLocations 才改）
  // 匯入整份、改用試算表的
  Store.replaceAll({ devices: [{ id: 'x', code: '24-0001' }], readings: [] });
  assert.equal(Records.device('24-0009'), null);
  assert.equal(Records.device('24-0001').id, 'x');
  assert.equal(Records.of('readings', '24-0001').length, 0);
  Store.loadRemote({ devices: [] });
  assert.equal(Records.device('24-0001'), null);
});

test('抄表列表的速度：100 台每月抄、兩年（2,500 筆），每張卡片要算的 2 秒內算完（以前每張卡片都從頭找全部的抄表，要 11 秒）', () => {
  const { Store, Records, SCHEMAS } = app();
  const data = { locations: [{ id: 'w', code: 'L0000', name: '公司倉庫', stock: true }], devices: [], moves: [], readings: [] };
  for (let i = 1; i <= 100; i++) {
    const code = `24-${String(i).padStart(4, '0')}`, loc = `L${String(i).padStart(4, '0')}`;
    data.locations.push({ id: `l${i}`, code: loc, name: `客戶 ${i}` });
    data.devices.push({ id: `d${i}`, code, name: `#${1000 + i}`, location: loc });
    data.moves.push({ id: `m${i}`, device: code, date: '2024-12-20', type: '安裝', from: 'L0000', to: loc });
    data.readings.push({ id: `r${i}-0`, device: code, date: '2024-12-20', month: '', bw: 1000 });
    for (let m = 1; m <= 24; m++) {
      const ym = `${2024 + Math.ceil(m / 12)}-${String((m - 1) % 12 + 1).padStart(2, '0')}`;
      data.readings.push({ id: `r${i}-${m}`, device: code, date: `${ym}-25`, month: ym, bw: 1000 + m * 3000 });
    }
  }
  Store.replaceAll(data);
  const t = Date.now();
  Store.list('readings').forEach(r => {
    Records.recordCells('readings', r);
    SCHEMAS.readings.card.cols(r);
    SCHEMAS.readings.status(r);
  });
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
  assert.equal(Records.readingCols(Store.list('readings').at(-1))[0].use, '3,000');
});

// ---------- 保養、翻新 ----------
test('保養、翻新：卡片標題和最下面一行；保養填的張數不算進抄表的使用量（跟算帳一樣）', () => {
  const { Records, SCHEMAS, add } = withDevices();
  const k = add('maintenance', { device: '24-0001', date: '2026-09-10', item: '碳粉 K', bw: 12000, color: 100, note: '客戶說卡紙\n第二行' });
  const p = add('maintenance', { device: '24-0001', date: '2026-09-10', item: '感光鼓' }); // 同一趟換的第二樣
  const f = add('refurbs', { device: '24-0001', date: '2026-09-20', stockDate: '2026-09-25', engineer: '陳志明', country: '日', painted: true,
    source: '日本拍賣', content: '換外殼\n清潔內部' });
  const r = add('readings', { device: '24-0001', date: '2026-09-25', bw: 12600 });
  assert.equal(SCHEMAS.maintenance.card.title(k), '碳粉 K');
  assert.equal(SCHEMAS.refurbs.card.title(f), '換外殼');
  assert.deepEqual(plain(Records.workNote(k)), { text: '黑白 12,000・彩色 100・客戶說卡紙', warn: false });
  assert.deepEqual(plain(Records.refurbNote(f)), { text: '2026/09/25 入庫・陳志明・日・噴漆・廠商或來源 日本拍賣', warn: false });
  assert.equal(Records.workNote(p), null);
  // 保養卡片：標題下面黑白、彩色兩欄（第一次換碳粉 K，使用量寫「—」），備註另外一行；沒填張數的不寫
  assert.deepEqual(plain(SCHEMAS.maintenance.card.cols(k)), [
    { label: '黑白', use: '—', tone: 'muted', count: '12,000' }, { label: '彩色', use: '—', tone: 'muted', count: '100' }]);
  assert.deepEqual(plain(SCHEMAS.maintenance.note(k)), { text: '客戶說卡紙', warn: false });
  assert.deepEqual(plain(SCHEMAS.maintenance.card.cols(p)), []);
  // 列表同一個月裡照日期排（不是照新增的先後）
  for (const t of ['moves', 'contracts', 'maintenance', 'refurbs']) assert.equal(SCHEMAS[t].period.then, SCHEMAS[t].period.key, t);
  assert.deepEqual(plain(Records.usageNote(r)), { text: '沒有上次', warn: false }); // 之前只有保養填的 12,000，不算
  assert.equal(Records.describe('maintenance', k), '#1001 2026/09/10 碳粉 K');
  assert.equal(Records.describe('refurbs', f), '#1001 2026/09/20 翻新');
  // 保養只記在哪裡換了哪個：沒有廠商、費用；連續新增時日期留著
  //   輸入的人、業務員回報：業務員用的（見 PLAN.md 的業務員）
  assert.deepEqual(plain(SCHEMAS.maintenance.fields.map(x => x.key)), ['device', 'date', 'item', 'bw', 'color', 'note', 'by', 'report']);
  assert.deepEqual(plain(SCHEMAS.maintenance.fields.filter(x => x.keep).map(x => x.key)), ['date']);
});

test('保養卡片的使用量：裝到這裡之後還沒換過的從安裝那天的讀數算；在別的客戶那裡換的不算；倉庫、裝進來當天換的寫「—」；補登了跟著變', () => {
  const { Records, SCHEMAS, add } = withDevices();
  const use = r => plain(SCHEMAS.maintenance.card.cols(r)).map(c => c.use);
  // 先在安心診所，換過碳粉 K；08/05 移機到大華（起點 185,000）
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: AX });
  add('maintenance', { device: '24-0001', date: '2026-05-01', item: '碳粉 K', bw: 150000 });
  add('moves', { device: '24-0001', date: '2026-08-05', type: '移機', from: AX, to: DH });
  Records.syncLocations();
  add('readings', { device: '24-0001', date: '2026-08-05', bw: 185000 });
  const k = add('maintenance', { device: '24-0001', date: '2026-10-05', item: '碳粉 K', bw: 190000 });
  assert.deepEqual(use(k), ['5,000']); // 不是跟 05/01 在安心換的 150,000 比
  assert.equal(Records.itemNote(k), '安裝 08/05\n到現在約 5,000 張');
  // 補登 09/01 在大華換過：改成跟它比
  add('maintenance', { device: '24-0001', date: '2026-09-01', item: '碳粉 K', bw: 187000 });
  assert.deepEqual(use(k), ['3,000']);
  // 別的項目也一樣，從安裝那天算
  const drum = add('maintenance', { device: '24-0001', date: '2026-10-06', item: '感光鼓', bw: 190100 });
  assert.deepEqual(use(drum), ['5,100']);
  // 裝進來當天換的、在倉庫換的：沒有起點
  const same = add('maintenance', { device: '24-0001', date: '2026-08-05', item: '廢粉盒', bw: 185000 });
  assert.deepEqual(use(same), ['—']);
  add('moves', { device: '24-0001', date: '2026-10-20', type: '撤機', from: DH, to: WH });
  Records.syncLocations();
  const wh = add('maintenance', { device: '24-0001', date: '2026-10-25', item: '清潔保養', bw: 191000 });
  assert.deepEqual(use(wh), ['—']);
  // 25-0001 沒有異動、也沒換過：「—」；補登 09/01 安裝：那天沒抄表，照前後兩次推算（約 4,273），寫「約」
  const other = add('maintenance', { device: '25-0001', date: '2026-10-05', item: '碳粉 K', bw: 5000 });
  assert.deepEqual(use(other), ['—']);
  add('moves', { device: '25-0001', date: '2026-09-01', type: '安裝', from: WH, to: AX });
  Records.syncLocations();
  add('readings', { device: '25-0001', date: '2026-08-20', bw: 4000 });
  add('readings', { device: '25-0001', date: '2026-09-11', bw: 4500 });
  assert.deepEqual(use(other), ['約 727']);
});

test('抄表卡片的使用量跟算帳一樣：中間保養填的張數、順便抄都不算；同一天先記保養也不會變 0', () => {
  const { Records, SCHEMAS, add } = withDevices();
  add('moves', { device: '24-0001', date: '2026-08-05', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  add('readings', { device: '24-0001', date: '2026-08-05', bw: 185000 }); // 安裝當天的起點
  const b = add('readings', { device: '24-0001', date: '2026-09-05', month: '2026-08', bw: 187600 });
  add('maintenance', { device: '24-0001', date: '2026-09-20', item: '碳粉 K', bw: 189000 });
  add('readings', { device: '24-0001', date: '2026-09-25', bw: 189500 }); // 順便抄
  add('maintenance', { device: '24-0001', date: '2026-10-05', item: '感光鼓', bw: 190000 }); // 同一天先記保養，張數一樣
  const c = add('readings', { device: '24-0001', date: '2026-10-05', month: '2026-09', bw: 190000 });
  assert.equal(Records.readingCols(b)[0].use, '2,600');
  assert.equal(Records.readingCols(c)[0].use, '2,400');
  assert.equal(Records.placeUsage(DH).at(-1).bw, 2400);
  assert.deepEqual(plain(Records.usageNote(c)), { text: '使用量 黑白 2,400', warn: false });
  // 表單（10/04 新增）：上次寫 09/05 那筆結算的，使用量跟卡片一樣；比順便抄、保養填的少照樣提醒
  const bw = SCHEMAS.readings.fields.find(f => f.key === 'bw');
  assert.equal(bw.note({ device: '24-0001', date: '2026-10-04', bw: '190,300', id: null }), '上次 187,600（09/05）\n使用量 2,700');
  assert.deepEqual(plain(bw.note({ device: '24-0001', date: '2026-10-04', bw: '189,400', id: null })), { text: '上次 189,500（09/25）\n比上次少，歸零過先補登', warn: true });
});

test('保養卡片的使用量：上次換同一項到這次（黑白、彩色分開）；上次沒填張數的照抄表推算寫「約」；比上次少橘字；表單張數下面不寫使用量', () => {
  const { Records, SCHEMAS, add } = withDevices();
  const cols = r => plain(SCHEMAS.maintenance.card.cols(r)).map(c => [c.label, c.use, c.tone, c.count]);
  add('readings', { device: '24-0001', date: '2026-06-01', bw: 100000, color: 5000 });
  add('readings', { device: '24-0001', date: '2026-08-01', month: '2026-07', bw: 108000, color: 6000 });
  const k1 = add('maintenance', { device: '24-0001', date: '2026-05-01', item: '碳粉 K', bw: 98000, color: 4800 });
  add('maintenance', { device: '24-0001', date: '2026-07-01', item: '碳粉 C', bw: 104000, color: 5500 }); // 別的項目不算
  const k2 = add('maintenance', { device: '24-0001', date: '2026-07-16', item: '碳粉 K', bw: 106000, color: 5800 });
  assert.deepEqual(cols(k1), [['黑白', '—', 'muted', '98,000'], ['彩色', '—', 'muted', '4,800']]);
  assert.deepEqual(cols(k2), [['黑白', '8,000', '', '106,000'], ['彩色', '1,000', '', '5,800']]);
  // 上次沒填張數：照前後的張數推算（07/17 在 07/16 保養的 106,000 和 08/01 抄表的 108,000 中間：約 106,125）
  const k3 = add('maintenance', { device: '24-0001', date: '2026-07-17', item: '感光鼓' });
  const k4 = add('maintenance', { device: '24-0001', date: '2026-09-01', item: '感光鼓', bw: 110000 });
  assert.deepEqual(cols(k3), []);
  assert.deepEqual(cols(k4), [['黑白', '約 3,875', '', '110,000']]);
  // 比上次少：橘字
  const k5 = add('maintenance', { device: '24-0001', date: '2026-09-20', item: '碳粉 K', bw: 100000 });
  assert.deepEqual(cols(k5), [['黑白', '比上次少', 'warn', '100,000']]);
  // 表單：張數下面只寫上次的（抄表照樣寫使用量）；項目下面寫上次換到現在幾張
  const typed = { device: '24-0001', date: '2026-08-15', item: '碳粉 K', bw: '112,000', id: null };
  assert.equal(SCHEMAS.maintenance.fields.find(f => f.key === 'bw').note(typed), '上次 108,000（08/01）');
  assert.equal(SCHEMAS.readings.fields.find(f => f.key === 'bw').note(typed), '上次 108,000（08/01）\n使用量 4,000');
});

// ---------- 計數器歸零：記成一筆保養，張數填歸零前最後的，之後的接著算 ----------
// #1001 8/1 裝到大華；read、work 記抄表、保養，use 是卡片上黑白的使用量
function withReset({ sales = false } = {}) {
  const a = sales ? app({ sales: true, all: true }) : app();
  a.add('locations', { code: WH, name: '公司倉庫', stock: true });
  a.add('locations', { code: DH, name: '大華貿易 3F' });
  a.add('locations', { code: AX, name: '安心診所 櫃台' });
  a.add('devices', { code: '24-0001', name: '#1001', serial: 'S1', status: '出租中', location: DH });
  const move = (date, type, from, to) => { a.add('moves', { device: '24-0001', date, type, from, to }); a.Records.syncLocations(); };
  move('2026-01-01', '安裝', WH, DH);
  const read = (date, month, bw, more = {}) => a.add('readings', { device: '24-0001', date, month, bw, ...more });
  const work = (date, item, bw, more = {}) => a.add('maintenance', { device: '24-0001', date, item, bw, ...more });
  const reset = (date, bw, more) => work(date, '計數器歸零', bw, more);
  const use = r => {
    const t = a.Store.get('readings', r.id) ? 'readings' : 'maintenance';
    return plain(a.SCHEMAS[t].card.cols(a.Store.get(t, r.id)))[0]?.use;
  };
  const place = code => plain(a.Records.placeUsage(code)).map(p => [p.month, p.bw]);
  return { ...a, move, read, work, reset, use, place };
}

test('計數器歸零：抄表的使用量是歸零前加歸零後，下一期照常；黑白、彩色分開；位置用量一樣；刪掉歸零就變回比上次少', () => {
  const { Store, Records, read, reset, use, place } = withReset();
  read('2026-01-01', '', 100000, { color: 5000 });
  read('2026-06-30', '2026-06', 110000, { color: 6000 });
  const z = reset('2026-07-10', 113000, { color: 6100 });
  const jul = read('2026-07-31', '2026-07', 4000, { color: 50 });
  const aug = read('2026-08-31', '2026-08', 9000, { color: 80 });
  assert.deepEqual(plain(Records.readingCols(jul)),
    [{ label: '黑白', use: '7,000', tone: '', count: '4,000' }, { label: '彩色', use: '150', tone: '', count: '50' }]);
  assert.equal(use(aug), '5,000');
  assert.deepEqual(place(DH), [['2026-06', 10000], ['2026-07', 7000], ['2026-08', 5000]]);
  // 表單上預告的一樣
  assert.match(Records.countNote({ device: '24-0001', date: '2026-07-31', bw: '4,000', id: jul.id }, 'bw'), /使用量 7,000$/);
  // 歸零那筆：只寫歸零前的張數，沒有使用量，不是耗材
  assert.deepEqual(plain(Records.workCols(z))[0], { label: '黑白', use: '—', tone: 'muted', count: '113,000' });
  assert.ok(!Records.consumablesAt(DH).some(x => x.item === '計數器歸零'));
  // 改歸零前的張數、刪掉：馬上跟著算
  Store.update('maintenance', z.id, { bw: 112000 });
  assert.equal(use(jul), '6,000');
  Store.remove('maintenance', z.id);
  assert.equal(use(jul), '比上次少');
});

test('計數器歸零：換碳粉跟上次換同一支比，歸零好幾次都接起來，不會抓到更早的歸零', () => {
  const { work, reset, read, use } = withReset();
  read('2026-01-01', '', 100000);
  const k1 = work('2026-02-01', '碳粉 K', 102000);
  reset('2026-03-01', 105000);
  const k2 = work('2026-04-01', '碳粉 K', 3000);
  reset('2026-05-01', 9000);
  reset('2026-06-01', 2000);
  const k3 = work('2026-07-01', '碳粉 K', 4000);
  const k4 = work('2026-08-01', '碳粉 K', 12000);
  assert.deepEqual([k1, k2, k3, k4].map(use), ['2,000', '6,000', '12,000', '8,000']);
});

test('計數器歸零當天：照輸入的先後；比歸零前知道的還少的一定算歸零後（補登歸零）', () => {
  // 先換碳粉再歸零、先歸零再換碳粉；舊張數很小也分得出來
  const a = withReset();
  a.read('2026-01-01', '', 100);
  const before = a.work('2026-03-01', '碳粉 K', 300, { id: 'a1' });
  a.reset('2026-03-01', 500, { id: 'a2' });
  const after = a.work('2026-03-01', '碳粉 C', 250, { id: 'a3', color: 5 });
  const later = a.work('2026-04-01', '碳粉 K', 1000);
  assert.equal(a.use(before), '200');
  assert.equal(a.use(after), '650'); // 裝機 100 → 歸零前 500，再加歸零後 250
  assert.equal(a.use(later), '1,200'); // 300 → 500，再加 1,000
  // 先存了歸零後的碳粉，同一天才補登歸零
  const b = withReset();
  b.read('2026-01-01', '', 100000);
  const k = b.work('2026-03-01', '碳粉 K', 5, { id: 'b1' });
  b.reset('2026-03-01', 113000, { id: 'b2' });
  assert.equal(b.use(k), '13,005');
});

test('計數器歸零：碳粉張數留空照前後推算，之後補上就照補的算；歸零前張數留空用之前最新的', () => {
  const { Store, read, work, reset, use } = withReset();
  read('2026-01-01', '', 100000);
  work('2026-09-01', '碳粉 K', 110000);
  const z = reset('2026-10-10', 113000);
  const blank = work('2026-10-20', '碳粉 K', null);
  const last = work('2026-11-05', '碳粉 K', 4000);
  assert.equal(use(blank), undefined);
  assert.equal(use(last), '約 2,462');
  Store.update('maintenance', blank.id, { bw: 1000 });
  assert.deepEqual([use(blank), use(last)], ['4,000', '3,000']);
  Store.update('maintenance', z.id, { bw: null });
  assert.equal(use(blank), '1,000'); // 110,000 之後印的不知道，只算歸零後的
});

test('計數器歸零：在倉庫歸零再裝到新客戶，兩邊分開算；撤機、裝機都沒抄表時，原本客戶的不算到新客戶', () => {
  // 都有抄
  const a = withReset();
  a.read('2026-01-01', '', 100000);
  a.read('2026-06-30', '2026-06', 110000);
  a.move('2026-07-05', '撤機', DH, WH);
  a.read('2026-07-05', '2026-07', 113000);
  a.reset('2026-07-08', 113020);
  a.move('2026-07-20', '安裝', WH, AX);
  const start = a.read('2026-07-20', '', 5);
  a.read('2026-08-31', '2026-08', 2000);
  assert.deepEqual(plain(a.Records.readingTag(start)), { label: '裝機抄表', cls: 'gray' });
  assert.equal(a.Records.usageNote(start).warn, false); // 不再寫比上次少
  assert.deepEqual(a.place(DH), [['2026-06', 10000], ['2026-07', 3000]]);
  assert.deepEqual(a.place(AX), [['2026-08', 1995]]);
  // 都沒抄：新客戶從歸零後的 0 算
  const b = withReset();
  b.read('2026-01-01', '', 100000);
  b.read('2026-06-30', '2026-06', 110000);
  b.move('2026-07-05', '撤機', DH, WH);
  b.reset('2026-07-08', 113000);
  b.move('2026-07-20', '安裝', WH, AX);
  const aug = b.read('2026-08-31', '2026-08', 2000);
  assert.deepEqual(b.place(AX), [['2026-08', 2000]]);
  assert.equal(b.use(aug), '2,000');
  assert.deepEqual(b.place(DH), [['2026-06', 10000]]);
});

test('計數器歸零：業務員抄歸零後的張數存得了，跟歸零後的比；沒有歸零、真的比較少的照舊擋', () => {
  const a = withReset({ sales: true });
  a.read('2026-01-01', '', 100000);
  const check = (date, bw) => a.Records.countCheck({ device: '24-0001', date, bw, id: null }, 'bw');
  assert.match(check('2026-08-01', '4000'), /比上一次/);
  a.reset('2026-07-10', 113000);
  assert.equal(check('2026-08-01', '4000'), '');
  a.read('2026-08-01', '2026-07', 4000);
  assert.match(check('2026-08-31', '3000'), /比上一次（4,000/);
});

test('計數器歸零：耗材接著累計；最新回報是歸零後的照樣用，歸零當天的回報看張數', () => {
  const a = withReset();
  a.read('2026-01-01', '', 100000);
  a.work('2026-02-01', '感光鼓', 101000);
  a.reset('2026-07-10', 113000);
  a.read('2026-07-31', '2026-07', 4000);
  const used = report => plain(a.Records.consumablesAt(DH, undefined, report ? [{ serial: 'S1', ...report }] : [])).find(x => x.item === '感光鼓').used;
  assert.equal(used(null), 16000);
  assert.equal(used({ date: '2026-08-05', bw: 5000, color: null }), 17000);
  const b = withReset();
  b.read('2026-01-01', '', 100000);
  b.reset('2026-07-10', 113000);
  const drum = bw => plain(b.Records.consumablesAt(DH, undefined, [{ serial: 'S1', date: '2026-07-10', bw, color: null }])).find(x => x.item === '感光鼓').used;
  assert.equal(drum(113000), 13000); // 早上歸零前回報的
  assert.equal(drum(20), 13020); // 歸零後回報的
});

test('計數器歸零：別台沒歸零的完全不受影響', () => {
  const a = withReset();
  a.add('devices', { code: '25-0001', name: '#1002', location: AX });
  a.add('readings', { device: '25-0001', date: '2026-01-01', month: '', bw: 500 });
  a.reset('2026-07-10', 113000);
  const r = a.add('readings', { device: '25-0001', date: '2026-08-01', month: '2026-07', bw: 400 });
  assert.equal(a.use(r), '比上次少');
});

test('計數器歸零的表單：機器、項目帶好不能改；張數帶那天以前最新的（抄表、保養、最新回報），改日期重新帶；比之前知道的少存不了', () => {
  const { Store, Records, SCHEMAS, read, work, reset, field } = withReset();
  read('2026-01-01', '', 100000, { color: 5000 });
  work('2026-06-01', '碳粉 K', 109000);
  const d = Store.list('devices')[0];
  const [preset, opts] = plain(Records.resetForm(d));
  assert.deepEqual([preset, opts.fixed, opts.once], [{ device: '24-0001', item: '計數器歸零' }, ['device', 'item'], true]);
  assert.equal(SCHEMAS.maintenance.formTitle(preset), '計數器歸零');
  assert.equal(SCHEMAS.maintenance.formTitle({}), '保養');
  const bw = field('maintenance', 'bw');
  const color = field('maintenance', 'color');
  const v = (date, more = {}) => ({ ...preset, date, bw: '', color: '', id: null, ...more });
  assert.equal(bw.calc(v('2026-07-10')), 109000);
  assert.equal(bw.calc(v('2026-03-01')), 100000); // 改日期：那天以前的
  assert.equal(color.calc(v('2026-07-10')), 5000);
  assert.equal(bw.calc(v('')), '');
  assert.equal(bw.calc({ ...v('2026-07-10'), item: '碳粉 K' }), ''); // 平常的保養不帶
  assert.equal(bw.note(v('2026-07-10')), '上次 109,000（06/01）\n保養');
  assert.match(bw.check(v('2026-07-10', { bw: '4000' })), /比歸零前最後知道的（109,000，06\/01 保養）少/);
  assert.equal(bw.check(v('2026-07-10', { bw: '109,000' })), '');
  assert.equal(bw.check(v('2026-07-10')), '填歸零前最後的張數');
  assert.equal(color.check(v('2026-07-10')), ''); // 彩色可以空白
  // 第二次歸零：只看上一次歸零之後的
  reset('2026-07-10', 113000);
  read('2026-07-31', '2026-07', 4000);
  assert.equal(bw.calc(v('2026-09-01')), 4000);
  assert.equal(bw.check(v('2026-09-01', { bw: '5000' })), '');
});

test('計數器歸零的表單：最新回報比較新就帶回報的，已經變少的（可能歸零後了）不帶；補登時同一天歸零後的不帶', () => {
  const calc = (report, date = '2026-07-10') => {
    const a = withReset();
    a.read('2026-01-01', '', 100000);
    a.work('2026-07-10', '碳粉 K', 5);
    a.Store.toner = () => [{ serial: 'S1', color: null, ...report }];
    return a.field('maintenance', 'bw').calc({ device: '24-0001', item: '計數器歸零', date, id: null });
  };
  assert.equal(calc({ date: '2026-07-09', bw: 112800 }), 112800);
  assert.equal(calc({ date: '2026-07-10', bw: 20 }), 100000);
  assert.equal(calc({ date: '2026-07-15', bw: 114000 }), 100000); // 歸零那天之後才回報的
});

test('計數器歸零：只有管理員能登記；編輯時項目不能改；不列成清單裡沒有的項目', () => {
  const a = withReset();
  const z = a.reset('2026-07-10', 113000);
  const item = a.field('maintenance', 'item');
  assert.ok(item.lock(z));
  assert.equal(item.lock({ item: '碳粉 K' }), '');
  assert.equal(a.Records.canReset(), true);
  assert.equal(item.check({ item: '計數器歸零' }), '');
  assert.ok(!a.Refs.missing().some(s => plain(s.values).includes('計數器歸零')));
  assert.match(a.SCHEMAS.maintenance.removeNote(z), /比上次少/);
  const s = withReset({ sales: true });
  assert.equal(s.Records.canReset(), false);
  assert.equal(s.field('maintenance', 'item').check({ item: '計數器歸零' }), '計數器歸零請找管理員登記');
});

test('計數器歸零：卡片下面寫歸零前＋歸零後；填成歸零前的張數時問一下；比上次少存好後寫去哪裡補登', () => {
  const { Store, Records, SCHEMAS, read, work, reset, field } = withReset();
  const line = (t, r) => plain(SCHEMAS[t].note(Store.get(t, r.id)))?.text;
  read('2026-01-01', '', 100000, { color: 5000 });
  read('2026-06-30', '2026-06', 110000, { color: 6000 });
  work('2026-06-30', '碳粉 K', 110000);
  const jul = read('2026-07-31', '2026-07', 4000, { color: 50, note: '櫃台' });
  assert.match(SCHEMAS.readings.warnAfter(jul), /計數器歸零過的話，到設備詳情/);
  const note = bw => plain(field('readings', 'bw').note({ device: '24-0001', date: '2026-07-20', month: '2026-07', bw, id: null }));
  assert.deepEqual(note('4,000'), { text: '上次 110,000（06/30）\n比上次少，歸零過先補登', warn: true });
  const z = reset('2026-07-10', 113000, { color: 6100 });
  assert.equal(SCHEMAS.readings.warnAfter(jul), '');
  assert.equal(line('readings', jul), '黑白 歸零前 3,000＋歸零後 4,000・彩色 歸零前 100＋歸零後 50・櫃台');
  assert.equal(line('maintenance', z), '張數是歸零前的');
  assert.equal(note('4,000'), '07/10 歸零過\n使用量 7,000');
  assert.deepEqual(note('113,500'), { text: '07/10 歸零過\n是歸零前的張數嗎？', warn: true });
  const k = work('2026-08-05', '碳粉 K', 4500);
  assert.equal(line('maintenance', k), '歸零前 3,000＋歸零後 4,500');
  const aug = read('2026-08-31', '2026-08', 9000, { color: 80 });
  assert.equal(line('readings', aug), undefined); // 沒跨過歸零的不寫
  // 之後的張數長到超過歸零前的，不再問
  assert.equal(plain(field('readings', 'bw').note({ device: '24-0001', date: '2026-12-31', month: '2026-12', bw: '120,000', id: null })), '上次 9,000（08/31）\n使用量 111,000');
  // 刪掉的不提醒
  Store.remove('readings', aug.id);
  assert.equal(SCHEMAS.readings.warnAfter(aug), '');
});

test('翻新：翻新日期、入庫日、工程師（人員）、序號、國別（美／日）、廠商或來源、噴漆；沒有費用、張數', () => {
  const { Store, SCHEMAS, field, d1 } = withDevices();
  assert.deepEqual(plain(SCHEMAS.refurbs.fields.map(x => x.label)),
    ['設備', '翻新日期', '入庫日', '工程師', '序號', '國別', '廠商或來源', '噴漆', '翻新項目', '備註']);
  assert.equal(field('refurbs', 'engineer').ref, 'people');
  assert.deepEqual(plain(field('refurbs', 'country').toggle.map(o => o.value)), ['美', '日']);
  assert.equal(field('refurbs', 'painted').type, 'flag');
  // 序號先帶入設備現在的序號；改成不一樣的時候提醒（不會去改設備）
  Store.update('devices', d1.id, { serial: '3101R800451' });
  const serial = field('refurbs', 'serial');
  assert.equal(serial.calc({ device: '24-0001' }), '3101R800451');
  assert.equal(serial.note({ device: '24-0001', serial: '3101r800451' }), ''); // 大小寫不同不算
  assert.deepEqual(plain(serial.note({ device: '24-0001', serial: '3101R800999' })), { text: '設備是 3101R800451', warn: true });
  assert.equal(serial.note({ device: '25-0001', serial: '3101R800999' }), ''); // 設備還沒填序號
  assert.equal(Store.get('devices', d1.id).serial, '3101R800451');
});

test('維修（修理筆記）：機型、發生日期、故障代碼、狀況、原因、處理方式、備註，不綁哪一台；代碼存大寫、去掉空格；打好代碼，下面列已經寫過的修法', () => {
  const { Records, SCHEMAS, field, add } = withDevices();
  assert.deepEqual(plain(SCHEMAS.repairs.fields.map(x => x.label)), ['機型', '發生日期', '故障代碼', '狀況', '原因', '處理方式', '備註']);
  assert.deepEqual(plain(SCHEMAS.repairs.fields.filter(x => !x.optional).map(x => x.key)), ['model', 'fault']); // 發現時先存這兩個，其他修好再補
  assert.equal(field('repairs', 'model').list, '機型');
  assert.equal(field('repairs', 'model').keep, true); // 同一個機型連續寫好幾筆
  assert.equal(field('repairs', 'date').default(), '2026-10-11'); // 發生日期帶今天，可以改
  assert.equal(field('repairs', 'date').optional, true); // 加這一欄之前寫的沒有日期
  assert.equal(field('repairs', 'fault').clean('sc 542 ', {}), 'SC542');
  assert.equal(field('repairs', 'fault').clean('ｓｃ５４２', {}), 'SC542'); // 全形
  assert.ok(!Records.TABLES.includes('repairs')); // 沒有設備欄：設備、位置詳情不列

  const a = add('repairs', { model: 'MPC2504', date: '2025-12-11', fault: 'SC542', fix: '插頭鬆了，重插' });
  const c = add('repairs', { model: 'MPC3003', date: '2026-09-30', fault: 'SC542', symptom: '跳代碼', fix: '清熱敏電阻\n第二行' });
  const b = add('repairs', { model: 'MPC3003', date: '2026-05-02', fault: 'SC542', cause: '加熱組壞了' }); // 補登以前的
  add('repairs', { model: 'MPC3003', fault: 'J007', symptom: '卡紙', fix: '清搓紙輪' });
  const note = field('repairs', 'fault').note;
  assert.equal(note({ model: 'MPC3003', fault: '' }), '');
  assert.equal(note({ model: 'MPC3003', fault: 'SC999' }), '還沒有寫過這個代碼');
  // 同機型的在前，再來發生日期新的在前（不是寫的先後），其他機型的寫機型；沒寫處理方式的寫原因
  assert.equal(note({ model: 'mpc3003', fault: 'sc542' }), '這個機型寫過 2 筆，其他機型 1 筆\n・09/30 清熱敏電阻\n・05/02 加熱組壞了，還沒寫怎麼修\n・2025/12/11 MPC2504：插頭鬆了，重插');
  assert.equal(note({ model: '', fault: 'SC542' }).split('\n')[0], '寫過 3 筆');
  assert.equal(note({ id: c.id, model: 'MPC3003', fault: 'SC542' }).split('\n')[0], '這個機型寫過 1 筆，其他機型 1 筆'); // 編輯那一筆時不算自己
  // 卡片：最上面一排機型・發生日期，標題只寫代碼，下面狀況（換行接成一行，最多兩行），最下面處理方式的第一行（沒寫時空著）
  const card = SCHEMAS.repairs.card;
  assert.equal(card.head(c), 'MPC3003 · 2026/09/30');
  assert.equal(card.head({ ...c, date: '' }), 'MPC3003');
  assert.equal(card.title(c), 'SC542');
  assert.equal(card.sub({ symptom: ' 開機後跳代碼\n 有焦味 ' }), '開機後跳代碼 有焦味');
  assert.equal(card.subLines, 2);
  assert.deepEqual(plain(Records.repairNote(c)), { text: '清熱敏電阻', warn: false });
  assert.equal(Records.repairNote(b), null);
  assert.equal(Records.describe('repairs', b), 'MPC3003 SC542');
  // 還沒寫處理方式的：卡片標「待補」，列表可以篩；只填了代碼的寫「還沒寫怎麼修」
  assert.equal(SCHEMAS.repairs.status(c), null);
  assert.deepEqual(plain(SCHEMAS.repairs.status(b)), { label: '待補', cls: 'orange' });
  assert.equal(SCHEMAS.repairs.filter.of(b), '待補');
  assert.equal(SCHEMAS.repairs.filter.of(c), '');
  add('repairs', { model: 'MPC3003', date: '2026-10-11', fault: 'SC542', fix: '  ' }); // 只有空白也算沒寫
  assert.equal(note({ model: 'MPC3003', fault: 'SC542' }).split('\n')[1], '・10/11 還沒寫怎麼修');
  // 列表：機型依名字（清單沒排過），同一個機型依代碼（卡紙這類也是代碼），同一個代碼發生日期新的在前
  const rows = [b, a, c].concat(add('repairs', { model: 'MPC2504', date: '2026-01-01', fault: '卡紙' }));
  assert.deepEqual(plain([...rows].sort(SCHEMAS.repairs.order).map(r => `${r.model} ${r.fault} ${r.date}`)),
    ['MPC2504 卡紙 2026-01-01', 'MPC2504 SC542 2025-12-11', 'MPC3003 SC542 2026-09-30', 'MPC3003 SC542 2026-05-02']);
});

test('手冊：代碼、頁數、說明、可能原因、處理方式，App 上只能看；維修打代碼時先列手冊，空一行，再列實戰', () => {
  const { SCHEMAS, field, add } = withDevices();
  assert.deepEqual(plain(SCHEMAS.manual.fields.map(x => x.label)), ['故障代碼', '頁數', '說明', '可能原因', '處理方式']);
  assert.deepEqual(plain(SCHEMAS.manual.fields.filter(x => !x.optional).map(x => x.key)), ['code']);
  assert.equal(SCHEMAS.manual.readOnly, true); // App 上只能看，要改到試算表上改
  assert.equal(field('manual', 'code').clean('sc 542', {}), 'SC542'); // 和維修的寫法一樣才對得起來
  const note = field('repairs', 'fault').note;
  // 手冊還是空的（還沒匯入、業務員）：不寫手冊那段
  assert.equal(note({ model: 'MPC3003', fault: 'SC542' }), '還沒有寫過這個代碼');
  add('manual', { code: 'SC542', page: 312, desc: '加熱溫度異常', cause: '熱敏電阻\n加熱燈', fix: '1. 檢查熱敏電阻\n2. 換加熱燈' });
  add('manual', { code: 'SC101', desc: '曝光燈異常' });
  assert.equal(note({ model: 'MPC3003', fault: 'sc542' }),
    '手冊：加熱溫度異常（第 312 頁）\n可能原因：熱敏電阻、加熱燈\n處理方式：1. 檢查熱敏電阻\n2. 換加熱燈\n\n實戰：還沒有寫過這個代碼');
  add('repairs', { model: 'MPC3003', date: '2026-09-30', fault: 'SC542', fix: '感測器髒，清乾淨' });
  assert.equal(note({ model: 'MPC3003', fault: 'SC542' }).split('\n').slice(-2).join('\n'), '實戰：這個機型寫過 1 筆\n・09/30 感測器髒，清乾淨');
  assert.equal(note({ model: 'MPC3003', fault: 'SC999' }), '手冊：沒有這個代碼\n\n實戰：還沒有寫過這個代碼');
  // 前面的 SC 可以不打；只打主碼的列細項
  assert.equal(note({ model: 'MPC3003', fault: '542' }).split('\n')[0], '手冊：加熱溫度異常（第 312 頁）');
  add('manual', { code: 'SC672-21', page: 690, desc: 'Controller start-up error' });
  add('manual', { code: 'SC672-10', page: 690, desc: 'Controller communication error' });
  assert.equal(note({ model: 'MPC3003', fault: 'SC672' }).split('\n\n')[0],
    '手冊：有 2 個細項\n・SC672-10 Controller communication error（第 690 頁）\n・SC672-21 Controller start-up error（第 690 頁）');
  assert.equal(note({ model: 'MPC3003', fault: '672-21' }).split('\n')[0], '手冊：Controller start-up error（第 690 頁）');
  // 列表：依代碼（數字照大小）
  assert.deepEqual(plain(['SC542', 'SC101', 'SC1001'].map(code => ({ code, id: code })).sort(SCHEMAS.manual.order).map(r => r.code)), ['SC101', 'SC542', 'SC1001']);
  assert.equal(SCHEMAS.manual.card.sub({ desc: '加熱溫度異常' }), '加熱溫度異常');
});

test('保養項目：預設碳粉、感光鼓…，一筆選一個；幾筆在用、不能刪、改名一起改；不在清單裡的提醒', () => {
  const { Store, Refs, field, add } = withDevices();
  const f = field('maintenance', 'item');
  assert.deepEqual(plain(Refs.items(f).map(r => r.name)).sort(), ['加熱組', '廢粉盒', '感光鼓', '清潔保養', '碳粉 C', '碳粉 K', '碳粉 M', '碳粉 Y'].sort());
  assert.deepEqual(plain(Refs.items(field('parts', 'name')).map(r => r.name)).sort(), ['傳真卡', '底座', '裝訂器', '送紙匣'].sort());
  assert.equal(Store.ownCount(), 5); // 只有自己加的位置和設備，預設項目不算
  const s = add('maintenance', { device: '24-0001', date: '2026-09-10', item: '碳粉 K' });
  const k = Store.list('options').find(o => o.name === '碳粉 K');
  assert.equal(Refs.usesText('options', k), '1 筆保養');
  assert.match(Refs.removeBlock('options', k), /^還有 1 筆保養用到「碳粉 K」，不能刪除/);
  const before = { ...k };
  Store.update('options', k.id, { name: '黑色碳粉' });
  Refs.renameRefs('options', before, Store.get('options', k.id));
  assert.equal(Store.get('maintenance', s.id).item, '黑色碳粉');
  // 試算表手打了清單裡沒有的項目
  add('maintenance', { device: '24-0001', date: '2026-09-11', item: '定影器' });
  assert.deepEqual(plain(Refs.missing().map(m => [m.key, m.values])), [['options:保養項目', ['定影器']]]);
});

// ---------- 設備欄 ----------
test('紀錄的設備欄：表單上寫「位置」、選單顯示位置、存編號；幾筆紀錄在用；不能「＋ 新增」、不列在「不在清單裡」', () => {
  const { Store, Refs, Records, field, add, d1, d2 } = withDevices();
  const f = field('readings', 'device');
  assert.equal(f.formLabel, '位置');
  assert.deepEqual(plain(Refs.items(f).map(r => r.code)), ['25-0001', '24-0001']); // 依選單上寫的字排（位置、還沒填位置的寫名稱）
  assert.equal(Refs.targetOf('devices').label(d1), '公司倉庫');
  assert.equal(Refs.targetOf('devices').label(d2), '#1002'); // 還沒填位置的顯示機型＋名稱
  assert.equal(Refs.sub('devices', d1), '#1001 · 3101R800451'); // 選單的小字有序號，打序號也找得到
  assert.equal(Refs.find(f, '24-0001').id, d1.id);
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('readings', { device: '24-0001', date: '2026-03-25', bw: 100 });
  add('readings', { device: '99-0001', date: '2026-03-25', bw: 100 }); // 打錯的編號
  assert.equal(Refs.usesText('devices', d1), '1 筆異動、1 筆抄表');
  assert.deepEqual(plain(Refs.missing()), []);
  assert.deepEqual(plain(Records.orphans().map(o => [o.table, o.rec.device])), [['readings', '99-0001']]);
  assert.deepEqual(plain(line(Records, 'readings', { device: '99-0001' })), { text: '99-0001：找不到這台設備', warn: true });
  assert.deepEqual(plain(line(Records, 'moves', { device: '24-0001' })), { text: '#1001', warn: false });
  // 卡片上寫那時候在哪裡：3/1 安裝到大華之前在公司倉庫
  assert.deepEqual(plain(line(Records, 'readings', { device: '24-0001', date: '2026-03-25' })), { text: '大華貿易 3F · #1001', warn: false });
  assert.deepEqual(plain(line(Records, 'readings', { device: '24-0001', date: '2026-02-01' })), { text: '公司倉庫 · #1001', warn: false });
  // 搜尋紀錄時打序號找得到
  assert.match(Records.deviceText('24-0001'), /3101R800451/);
  // 在試算表裡改了設備編號：紀錄一起改
  const before = { ...d1 };
  Store.update('devices', d1.id, { code: '24-0009' });
  Refs.renameRefs('devices', before, Store.get('devices', d1.id));
  assert.equal(Records.of('readings', '24-0009').length, 1);
  assert.equal(Records.of('moves', '24-0009').length, 1);
});

test('刪除設備：不擋，異動、抄表、保養連同刪除，別台的不動', () => {
  const { Store, Refs, add, d1 } = withDevices();
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('readings', { device: '24-0001', date: '2026-03-01', bw: 100 });
  add('maintenance', { device: '24-0001', date: '2026-04-01', item: '碳粉 K' });
  add('readings', { device: '25-0001', date: '2026-03-01', bw: 5 });
  assert.equal(Refs.removeBlock('devices', d1), '');
  const along = Refs.removeAlong('devices', d1);
  assert.deepEqual(plain(along.map(u => [u.table, u.keep])), [['moves', false], ['readings', false], ['maintenance', false]]);
  Refs.removeWith('devices', d1, along);
  Store.remove('devices', d1.id);
  assert.equal(Store.list('moves').length, 0);
  assert.deepEqual(plain(Store.list('readings').map(r => r.device)), ['25-0001']);
  assert.equal(Store.list('maintenance').length, 0);
});

test('刪除位置：放著、放過設備的擋下來；合約一起刪（修改紀錄跟著刪），寫了別的位置的只拿掉這一個', () => {
  const { Store, Refs, add, d1, d2 } = withDevices();
  const dh = Store.list('locations').find(p => p.code === DH);
  const ax = Store.list('locations').find(p => p.code === AX);
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-06-01', type: '撤機', from: DH, to: WH });
  const only = add('contracts', { locations: DH, signDate: '2026-03-01', rent: 1000 });
  add('contractLog', { contract: only.id, date: '2026-03-05', field: '月租費', before: '900', after: '1000' });
  const shared = add('contracts', { locations: `${DH}、${AX}`, signDate: '2026-03-01' });
  // 以前放過（異動用到）：擋下來，合約不算在裡面
  assert.match(Refs.removeBlock('locations', dh), /^還有 2 筆異動用到「大華貿易 3F」，不能刪除。要刪的話，先刪掉放過這裡的設備/);
  // 現在放著：也擋
  Store.update('devices', d2.id, { location: AX });
  assert.match(Refs.removeBlock('locations', ax), /^還有 1 台設備用到「安心診所 櫃台」，不能刪除/);
  // 設備刪掉後可以刪：只寫這個位置的合約整份刪，寫了別的位置的只拿掉這一個
  Refs.removeWith('devices', d1);
  Store.remove('devices', d1.id);
  assert.equal(Refs.removeBlock('locations', dh), '');
  const along = Refs.removeAlong('locations', dh);
  assert.deepEqual(plain(along.map(u => [u.id, u.keep])), [[only.id, false], [shared.id, true]]);
  assert.equal(Refs.usesText('locations', dh, along.filter(u => !u.keep)), '1 筆合約');
  Refs.removeWith('locations', dh, along);
  Store.remove('locations', dh.id);
  assert.deepEqual(plain(Store.list('contracts').map(c => c.id)), [shared.id]);
  assert.equal(Store.get('contracts', shared.id).locations, AX);
  // 整份刪的修改紀錄跟著刪；只拿掉位置的記一筆
  assert.deepEqual(plain(Store.list('contractLog').map(r => [r.contract, r.field, r.before, r.after])),
    [[shared.id, '位置', '大華貿易 3F、安心診所 櫃台', '安心診所 櫃台']]);
});

test('編號重複換號：這台裝置上新增的紀錄跟著這台裝置上新增的設備；分不出來時留在沒換號的那台', () => {
  const { Store, Records, add } = withDevices();
  const remote = add('devices', { id: 'a1', code: '26-0001', name: '別台裝置新增的' });
  const mine = add('devices', { id: 'a2', code: '26-0001', name: '這台新增的' });
  const r1 = add('readings', { id: 'r1', device: '26-0001', date: '2026-10-01', bw: 1 });
  const r2 = add('readings', { id: 'r2', device: '26-0001', date: '2026-10-02', bw: 2 });
  const local = new Set(['devices:a2', 'readings:r2']);
  Store.update('devices', mine.id, { code: '26-0002' });
  const fixed = [{ id: mine.id, from: '26-0001', to: '26-0002', name: mine.name }];
  assert.deepEqual(plain(Records.followCodes(fixed, (t, id) => local.has(`${t}:${id}`))), [{ table: 'readings', id: 'r2' }]);
  assert.equal(Store.get('readings', r1.id).device, '26-0001');
  assert.equal(Store.get('readings', r2.id).device, '26-0002');
  // 兩台都是試算表讀回來的（分不出來）：不動
  Store.update('devices', remote.id, { code: '26-0003' });
  assert.deepEqual(plain(Records.followCodes([{ id: remote.id, from: '26-0002', to: '26-0003' }], () => false)), []);
});

// ---------- 選配件 ----------
test('選配件：裝著的在前、拆掉的在後；已拆除的標籤', () => {
  const { SCHEMAS, Records, add } = withDevices();
  const a = add('parts', { device: '24-0001', name: '送紙匣', installDate: '2026-01-05', removeDate: '2026-06-01' });
  const b = add('parts', { device: '24-0001', name: '裝訂器', installDate: '2026-02-01', serial: 'SR1' });
  const c = add('parts', { device: '24-0001', name: '傳真卡', installDate: '2026-03-01' });
  assert.deepEqual([a, b, c].sort(SCHEMAS.parts.order).map(r => r.name), ['傳真卡', '裝訂器', '送紙匣']);
  assert.deepEqual(plain(SCHEMAS.parts.status(a)), { label: '已拆除', cls: 'gray' });
  assert.equal(SCHEMAS.parts.status(b), null);
  assert.deepEqual(plain(Records.partNote(b)), { text: '序號 SR1・2026/02/01 安裝', warn: false });
});

test('選配件：設備表單的按鈕不是設備的欄位，試算表沒有這一欄', () => {
  const { SCHEMAS, field } = app();
  assert.equal(field('devices', 'parts'), undefined);
  assert.deepEqual(plain(SCHEMAS.devices.extra.map(f => f.key)), ['parts']);
  assert.equal(SCHEMAS.devices.formOrder.at(-1), 'parts');
});

test('選配件：按鈕照清單的順序，停用的不列；這台裝著、清單上沒有的也列，大小寫不同算同一種', () => {
  const { Store, Records, add, d1 } = withDevices();
  const base = ['送紙匣', '裝訂器', '傳真卡', '底座'];
  assert.deepEqual(plain(Records.partChoices(null)), base);
  const scan = add('options', { list: '選配件', name: 'ARDF', order: 5 });
  add('parts', { device: d1.code, name: 'ardf' });
  add('parts', { device: d1.code, name: '舊的抽屜' });
  add('parts', { device: d1.code, name: '底座', removeDate: '2026-01-01' });
  assert.deepEqual(plain(Records.partChoices(d1)), [...base, 'ARDF', '舊的抽屜']);
  assert.deepEqual(plain(Records.partNames(d1)), ['ARDF', '舊的抽屜']);
  Store.update('options', scan.id, { disabled: true });
  assert.deepEqual(plain(Records.partChoices(null)), base);
  assert.deepEqual(plain(Records.partNames(d1)), ['ARDF', '舊的抽屜']);
});

test('選配件：新增設備選的每個新增一筆，安裝日期寫購買日期，沒填空白', () => {
  const { SCHEMAS, Records, d1, d2 } = withDevices();
  SCHEMAS.devices.saveExtra(null, { ...d1, buyDate: '2026-03-01' }, { parts: ['送紙匣', '裝訂器'] });
  assert.deepEqual(plain(Records.of('parts', d1.code).map(p => [p.name, p.installDate, p.removeDate])),
    [['送紙匣', '2026-03-01', null], ['裝訂器', '2026-03-01', null]]);
  SCHEMAS.devices.saveExtra(null, { ...d2, buyDate: null }, { parts: ['底座'] });
  assert.deepEqual(plain(Records.of('parts', d2.code).map(p => [p.name, p.installDate])), [['底座', null]]);
});

test('選配件：編輯設備時單面改雙面，一次記拆除和安裝，日期寫今天；沒動的不變，舊紀錄留著', () => {
  const { SCHEMAS, Records, add, d1 } = withDevices();
  const one = add('parts', { device: d1.code, name: '單面掃描', installDate: '2026-01-05' });
  const tray = add('parts', { device: d1.code, name: '送紙匣', installDate: '2026-01-05', serial: 'PB1' });
  SCHEMAS.devices.saveExtra({ ...d1 }, d1, { parts: ['送紙匣', '雙面掃描'] });
  const rows = Records.of('parts', d1.code);
  assert.deepEqual(plain(rows.find(p => p.id === one.id)).removeDate, '2026-10-11');
  assert.deepEqual(plain(rows.find(p => p.id === tray.id)), { ...plain(tray), removeDate: null });
  const two = rows.find(p => p.name === '雙面掃描');
  assert.deepEqual(plain([two.installDate, two.removeDate]), ['2026-10-11', null]);
  assert.equal(rows.length, 3);
  assert.deepEqual(plain(Records.partNames(d1)), ['送紙匣', '雙面掃描']);
});

test('選配件：沒改就不會多紀錄；同一種裝兩個的取消時一起拆；還沒有紀錄的舊機器補登安裝日期空白', () => {
  const { SCHEMAS, Records, Store, add, d1, d2 } = withDevices();
  add('parts', { device: d1.code, name: '送紙匣' });
  add('parts', { device: d1.code, name: '送紙匣' });
  SCHEMAS.devices.saveExtra({ ...d1 }, d1, { parts: ['送紙匣'] });
  assert.equal(Store.list('parts').length, 2);
  assert.ok(Records.of('parts', d1.code).every(p => !p.removeDate));
  SCHEMAS.devices.saveExtra({ ...d1 }, d1, { parts: [] });
  assert.ok(Records.of('parts', d1.code).every(p => p.removeDate === '2026-10-11'));
  assert.equal(Records.partsHint(d2), '還沒登記過配件，安裝日期會留空');
  SCHEMAS.devices.saveExtra({ ...d2 }, d2, { parts: ['底座'] });
  assert.equal(Records.of('parts', d2.code)[0].installDate, null);
  assert.equal(Records.partsHint(d2), '取消的記今天拆除，新選的記今天安裝');
  assert.equal(Records.partsHint(null), '');
});

test('選配件：撤機的備註下面列出要核對的；其他類型、舊的異動、沒有配件的不寫', () => {
  const { Records, add, d1, d2 } = withDevices();
  add('parts', { device: d1.code, name: '送紙匣' });
  add('parts', { device: d1.code, name: '底座' });
  add('parts', { device: d1.code, name: '裝訂器', removeDate: '2026-01-01' });
  const note = v => Records.partsCheckNote(v);
  assert.equal(note({ type: '撤機', device: d1.code }), '核對配件：送紙匣、底座');
  assert.equal(note({ type: '安裝', device: d1.code }), '');
  assert.equal(note({ type: '撤機', device: d1.code, id: 'm1' }), '');
  assert.equal(note({ type: '撤機', device: d2.code }), '');
  assert.equal(note({ type: '撤機', device: '' }), '');
});

// ---------- 總覽 ----------
test('總覽：各機型有幾台，先篩狀態；機型的大小寫、空格不同算同一種；照機型清單的順序，沒填機型的排最後', () => {
  const { Records, add } = withDevices();
  add('devices', { code: '26-0002', name: 'a', status: '出租中', brand: 'Ricoh', model: 'IM C6000' });
  add('devices', { code: '26-0003', name: 'b', status: '出租中', brand: 'Ricoh', model: 'im c6000' });
  add('devices', { code: '26-0004', name: 'c', status: '出租中', brand: 'Ricoh', model: 'IMC6000' });
  add('devices', { code: '26-0005', name: 'd', status: '出租中', brand: 'Ricoh', model: 'IM C4500' });
  add('devices', { code: '26-0006', name: 'e', status: '出租中', model: '' });
  add('devices', { code: '26-0007', name: 'f', status: '庫存', brand: 'Ricoh', model: 'IM C4500' });
  add('devices', { code: '26-0008', name: 'g', status: '出租中 ', brand: 'Ricoh', model: 'IM C4500' }); // 試算表手打多了空白
  // withDevices 的兩台：24-0001 出租中、25-0001 庫存，都沒填機型
  // 機型清單還沒排：依名字
  assert.deepEqual(plain(Records.modelCounts('出租中')), [
    { model: 'IM C4500', brand: 'Ricoh', count: 2 },
    { model: 'IM C6000', brand: 'Ricoh', count: 3 },
    { model: '', brand: '', count: 2 },
  ]);
  // 機型清單排過：照清單的順序
  add('options', { list: '機型', name: 'IM C6000', order: 1 });
  add('options', { list: '機型', name: 'IM C4500', order: 2 });
  assert.deepEqual(plain(Records.modelCounts('出租中').map(r => r.model)), ['IM C6000', 'IM C4500', '']);
  assert.deepEqual(plain(Records.modelCounts('庫存')), [
    { model: 'IM C4500', brand: 'Ricoh', count: 1 },
    { model: '', brand: '', count: 1 },
  ]);
  assert.equal(Records.modelCounts('').reduce((n, r) => n + r.count, 0), 9);
  assert.deepEqual(plain(Records.modelCounts('報廢')), []);
});

test('機型的世代：照型號猜（IM C、C xx04…、黑白 MP），機型選的優先；總覽依世代分組、寫小計、照世代清單的順序，猜不到的放「其他」排最後', () => {
  const { Store, Refs, Records, add, field } = withDevices();
  const guess = Records.guessGen;
  assert.deepEqual(['IMC6000', 'IM C4500', 'IMC300', 'C6004EX', 'MP C3504', 'C3503', 'C2503', 'MPC4501', 'C5501', 'C3300', 'C5000', 'MP5055', 'MP4000B', '借機']
    .map(guess), ['IM C', 'IM C', 'IM C', 'C xx04', 'C xx04', 'C xx03', 'C xx03', 'C xx01', 'C xx01', 'C xx00', 'C xx00', '黑白 MP', '黑白 MP', '']);
  // 機型表單：世代只有機型有，從世代清單選；空白時寫會怎麼算
  const gen = field('options', 'gen');
  assert.equal(gen.showIf({ list: '機型' }), true);
  assert.equal(gen.showIf({ list: '品牌' }), false);
  assert.deepEqual([gen.type, gen.ref, gen.list], ['ref', 'options', '世代']);
  assert.deepEqual(plain(Refs.items(gen).map(o => o.name)), ['IM C', 'C xx04', 'C xx03', 'C xx01', 'C xx00', '黑白 MP']); // 預設的世代
  assert.equal(Records.genNote({ name: 'IMC6000', gen: '' }), '空白時照型號算：IM C');
  assert.equal(Records.genNote({ name: '借機', gen: '' }), '空白時放在「其他」');
  assert.equal(Records.genNote({ name: '借機', gen: '其他' }), '');
  // 分組：照世代清單的順序；機型選了世代的照選的
  ['IMC6000', 'C4501', '借機', 'C3504', 'IMC4500'].forEach((name, i) => add('options', { list: '機型', name, order: i + 1 }));
  add('options', { list: '機型', name: 'C3503', order: 6, gen: 'C xx04' }); // 自己歸到 xx04
  const dev = (code, model) => add('devices', { code, name: code, status: '出租中', model });
  dev('26-0001', 'IMC6000'); dev('26-0002', 'IMC6000'); dev('26-0003', 'C4501'); dev('26-0004', '借機');
  dev('26-0005', 'C3504'); dev('26-0006', 'IMC4500'); dev('26-0007', 'C3503');
  const groups = () => plain(Records.modelGroups('出租中').map(g => [g.gen, g.count, g.rows.map(r => r.model || '未填')]));
  assert.deepEqual(groups(), [
    ['IM C', 3, ['IMC6000', 'IMC4500']],
    ['C xx04', 2, ['C3504', 'C3503']],
    ['C xx01', 1, ['C4501']],
    ['其他', 2, ['借機', '未填']], // withDevices 的 24-0001 出租中、沒填機型
  ]);
  // 世代清單把 C xx01 拖到最上面：總覽跟著排；不在世代清單裡的排在清單的後面、「其他」前面
  const l = Refs.lists().find(x => x.key === 'options:世代');
  Refs.moveTo(l, Store.list('options').find(o => o.list === '世代' && o.name === 'C xx01').id, 0);
  Store.update('options', Store.list('options').find(o => o.name === 'C3503').id, { gen: '舊機' });
  assert.deepEqual(groups().map(g => g[0]), ['C xx01', 'IM C', 'C xx04', '舊機', '其他']);
});

test('世代清單：沒有預設世代的試算表（舊的），機型用到的世代（照型號猜的也算）列成不在清單裡，一鍵加進來；改名時照型號猜的機型也一起改', () => {
  const { Store, Refs, add } = withDevices();
  Store.list('options').filter(o => o.list === '世代').forEach(o => Store.remove('options', o.id));
  add('options', { list: '機型', name: 'IMC6000', order: 1 });
  add('options', { list: '機型', name: 'IMC4500', order: 2 });
  add('options', { list: '機型', name: 'C3503', order: 3, gen: 'C xx04' });
  add('options', { list: '機型', name: '借機', order: 4 });
  add('options', { list: '品牌', name: 'Ricoh' }); // 品牌沒有世代
  const miss = plain(Refs.missing().find(m => m.key === 'options:世代'));
  assert.deepEqual(miss.values, ['C xx04', 'IM C']);
  assert.equal(Refs.importMissing('options:世代'), 2);
  assert.equal(Refs.missing().find(m => m.key === 'options:世代'), undefined);
  const im = Store.list('options').find(o => o.list === '世代' && o.name === 'IM C');
  assert.equal(Refs.usesText('options', im), '2 種機型'); // 照型號猜的也算
  assert.match(Refs.removeBlock('options', im), /還有 2 種機型用到「IM C」/);
  // 改名：照型號猜的兩種機型寫上新的名字，不會又變成不在清單裡
  const before = { ...im };
  Store.update('options', im.id, { name: 'IM C 系列' });
  assert.equal(Refs.renameRefs('options', before, Store.get('options', im.id)).length, 2);
  assert.deepEqual(plain(Store.list('options').filter(o => o.list === '機型').map(o => [o.name, o.gen ?? ''])),
    [['IMC6000', 'IM C 系列'], ['IMC4500', 'IM C 系列'], ['C3503', 'C xx04'], ['借機', '']]);
  assert.equal(Refs.missing().find(m => m.key === 'options:世代'), undefined);
});

test('位置的用量：以一期算（兩次抄表之間），每月抄、一季抄都比每月平均；換機那個月兩台加起來；第一次抄表不算', () => {
  const { Records, Refs, add } = withDevices(); // 今天 2026-10-11
  // 大華每月抄：#1001 3/1 裝進去、7/1 換成 #1002
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-07-01', type: '撤機', from: DH, to: WH });
  add('moves', { device: '25-0001', date: '2026-07-01', type: '安裝', from: WH, to: DH });
  const read = (device, date, month, bw, color) => add('readings', { device, date, month, bw, color });
  read('24-0001', '2026-03-01', '2026-02', 1000, 100); // 安裝當天：起點，不算用量
  read('24-0001', '2026-04-01', '2026-03', 3000, 300);
  read('24-0001', '2026-05-01', '2026-04', 5000, 500);
  read('24-0001', '2026-07-01', '2026-06', 9000, 900); // 5 月漏抄：這一期兩個月
  read('25-0001', '2026-07-01', '2026-06', 200, 0);    // 換上去的那台：起點
  read('25-0001', '2026-08-01', '2026-07', 2200, 50);
  // 中間保養填的張數不分段（整期才不會少算）
  add('maintenance', { device: '25-0001', date: '2026-08-20', item: '碳粉 K', bw: 3000, color: 60 });
  read('25-0001', '2026-09-01', '2026-08', 4400, 100);
  const dh = plain(Records.placeUsage(DH));
  assert.deepEqual(dh.map(p => [p.month, p.months, p.bw, p.color, p.total]), [
    ['2026-03', 1, 2000, 200, 2200],
    ['2026-04', 1, 2000, 200, 2200],
    ['2026-06', 2, 4000, 400, 4400],
    ['2026-07', 1, 2000, 50, 2050],
    ['2026-08', 1, 2200, 50, 2250],
  ]);
  // 卡片：最近一期、和前一期比每月平均
  const s = Records.usageSummary(Records.placeUsage(DH));
  assert.equal(s.label, '8 月');
  assert.equal(s.total, 2250);
  assert.equal(Math.round(s.change * 100), 10); // 2250 比 2050
  // 一季抄一次：寫幾月到幾月、每月平均；跟前一季比每月平均
  add('moves', { device: '24-0001', date: '2026-07-02', type: '安裝', from: WH, to: AX });
  read('24-0001', '2026-07-02', '2026-06', 9000, 900);
  read('24-0001', '2026-10-01', '2026-09', 18000, 900);
  const ax = Records.usageSummary(Records.placeUsage(AX));
  assert.deepEqual(plain(ax), { label: '7–9 月', months: 3, total: 9000, perMonth: 3000, bw: 9000, color: 0, change: null });
  assert.equal(Records.usageSummary([]), null);
  assert.deepEqual(plain(Records.placeUsage('L0099')), []);
  // 合約：已到期、剩幾天、到哪天、提前結束、沒有到期日
  const short = c => plain(Records.contractShort(c));
  assert.deepEqual(short({ endDate: '2026-09-30' }), { text: '已到期', sub: '2026/09/30', warn: true });
  assert.deepEqual(short({ endDate: '2026-11-05' }), { text: '剩 25 天', sub: '2026/11/05', warn: true });
  assert.deepEqual(short({ endDate: '2027-12-31' }), { text: '到 2027/12/31', sub: '', warn: false });
  assert.deepEqual(short({ endDate: '2027-12-31', earlyEnd: '2026-12-31' }), { text: '提前結束', sub: '2026/12/31', warn: false });
  assert.deepEqual(short({}), { text: '沒有到期日', sub: '', warn: false });
  assert.equal(Records.contractShort(null), null);
  // 每個位置目前的合約（一次算好）：和 currentContract 一樣
  const old = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2025-12-31' });
  const now = add('contracts', { locations: `${DH}、${AX}`, signDate: '2026-01-01', endDate: '2028-12-31' });
  add('contracts', { locations: WH, signDate: '2026-01-01', earlyEnd: '2026-02-01' });
  const map = Records.currentContracts(); // 位置編號（大小寫、全形半形不同也認得）→ 合約
  const at = code => map.get(Refs.norm(code));
  assert.equal(at(DH).id, now.id);
  assert.equal(at(AX).id, now.id);
  assert.equal(at(WH), undefined);
  assert.notEqual(at(DH).id, old.id);
});

test('位置詳情的用量：最近 12 個月一個月一條（一季抄的三個月一樣高、沒抄到的空著）；比去年同期', () => {
  const { Records } = withDevices();
  const P = (month, months, bw, color) => ({ month, months, bw, color, total: (bw || 0) + (color || 0) });
  // 2025/10–2026/09：每月抄，2026/04–06 改成一季抄（6 月那期 3 個月），2025/12 漏抄（2026/01 那期 2 個月）
  const periods = [
    P('2025-09', 1, 1000, 100), P('2025-10', 1, 1100, 100), P('2025-11', 1, 1200, 100),
    P('2026-01', 2, 2000, 200), P('2026-02', 1, 900, 100), P('2026-03', 1, 1000, 100),
    P('2026-06', 3, 3600, 300), P('2026-07', 1, 1300, 100), P('2026-09', 2, 2200, 200),
  ];
  const m = Records.monthlyUsage(periods);
  assert.equal(m.length, 12);
  assert.equal(m[0].month, '2025-10');
  assert.equal(m.at(-1).month, '2026-09');
  const at = k => m.find(x => x.month === k);
  assert.deepEqual(plain(at('2026-04')), { month: '2026-04', bw: 1200, color: 100, total: 1300 }); // 一季的每月平均
  assert.deepEqual(plain(at('2026-05')), plain({ ...at('2026-04'), month: '2026-05' }));
  assert.equal(at('2025-12').total, 1100); // 漏抄：和 1 月平分
  assert.equal(at('2026-08').total, 1200); // 9 月那期 2 個月
  assert.deepEqual(plain(Records.monthlyUsage([])), []);
  // 比去年同期：9 月那期（8、9 月）每月 1,200，去年 8、9 月沒有完整的抄表 → 不比
  assert.equal(Records.yearOverYear(periods), null);
  // 去年 8 月也有：每月 1,100 → 漲 9%
  const withAgo = [P('2025-08', 1, 1000, 100), ...periods];
  assert.equal(Math.round(Records.yearOverYear(withAgo) * 100), 9);
  assert.equal(Records.yearOverYear([]), null);
});

test('安裝、撤機、移機存好後接著抄表：機器和日期帶好；安裝那筆的結算月份空白只當起點；位置寫那天在哪裡', () => {
  const { Records, SCHEMAS, field, add } = withDevices();
  const next = SCHEMAS.moves.next;
  assert.deepEqual(plain(next({ type: '安裝', device: '24-0001', date: '2026-10-06' })), {
    table: 'readings', preset: { device: '24-0001', date: '2026-10-06', note: '裝機' },
    message: '已存好安裝。接著抄表：這天是裝機抄表，結算月份可以空白',
    stress: '裝機當天一定要抄，這是算帳的起點',
  });
  assert.equal(next({ type: '撤機', device: '24-0001', date: '2026-10-06' }).stress, '歸零前一定要先抄，歸零後就查不回來');
  assert.equal(next({ type: '移機', device: '24-0001', date: '2026-10-06' }).stress, '');
  assert.equal(next({ type: '撤機', device: '24-0001', date: '2026-10-06' }).message, '已存好撤機。接著抄表：最後一次，填這次要結帳的結算月份');
  assert.equal(next({ type: '移機', device: '24-0001', date: '2026-10-06' }).message, '已存好移機。接著抄表：這天是新位置的起點，結算月份可以空白');
  assert.equal(next({ type: '其他', device: '24-0001', date: '2026-10-06' }), null);
  // 安裝當天的起點（沒有結算月份）不算一期，下一次抄表的用量從它算起
  add('moves', { device: '24-0001', date: '2026-10-06', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  add('readings', { device: '24-0001', date: '2026-10-06', month: '', bw: 1000, color: 100 });
  add('readings', { device: '24-0001', date: '2026-11-05', month: '2026-10', bw: 3000, color: 400 });
  assert.deepEqual(plain(Records.placeUsage(DH)).map(p => [p.month, p.months, p.bw, p.color]), [['2026-10', 1, 2000, 300]]);
  // 抄表表單的位置寫那天機器在哪裡：撤機那天抄的是原來的客戶
  add('moves', { device: '24-0001', date: '2026-12-01', type: '撤機', from: DH, to: WH });
  Records.syncLocations();
  const shown = field('readings', 'device').shown;
  assert.equal(shown({ device: '24-0001', date: '2026-12-01' }), '大華貿易 3F');
  assert.equal(shown({ device: '24-0001', date: '2026-12-02' }), '公司倉庫');
  assert.equal(shown({ device: '24-0001', date: '' }), '');
});

test('耗材：安裝那天當新的、每次換之間印幾張的平均、已用幾 %、預估哪天到；有設定壽命的用設定的；快到了列在要處理', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  add('moves', { device: '24-0001', date: '2026-06-01', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  const read = (date, month, bw) => add('readings', { device: '24-0001', date, month, bw, color: 0 });
  read('2026-06-01', '', 100000); // 安裝當天的起點
  read('2026-07-01', '2026-06', 104000);
  read('2026-08-01', '2026-07', 108000);
  read('2026-09-01', '2026-08', 112000);
  read('2026-10-01', '2026-09', 116000);
  add('maintenance', { device: '24-0001', date: '2026-07-16', item: '碳粉 K', bw: 106000, color: 0 }); // 安裝到這次：6,000 張
  add('maintenance', { device: '24-0001', date: '2026-09-16', item: '碳粉 K' }); // 沒填張數：前後兩次抄表推算 114,000
  const k = Records.consumablesAt(DH).find(x => x.item === '碳粉 K');
  assert.equal(k.kind, 'total');
  assert.equal(k.avg, 7000); // (6,000 + 8,000) / 2
  assert.equal(k.life, 7000);
  assert.equal(k.lifeSet, false);
  assert.equal(k.count, 2);
  assert.deepEqual(plain(k.start), { date: '2026-09-16', install: false, guess: '', pages: 114000 });
  assert.equal(k.used, 2000);
  assert.equal(k.approx, true);
  assert.equal(Math.round(k.pct * 100), 29);
  assert.equal(k.eta, '2026-11-07'); // 15 天印 2,000 張，剩 5,000 張
  assert.equal(k.soon, false);
  assert.equal(Records.etaText(k.eta), '2026/11 上旬');
  // 感光鼓：預設壽命 10 萬（設定的），沒換過，從安裝算起
  const drum = () => Records.consumablesAt(DH).find(x => x.item === '感光鼓');
  assert.equal(drum().lifeSet, true);
  assert.equal(drum().life, 100000);
  assert.equal(drum().used, 16000);
  assert.equal(drum().soon, false);
  // 壽命改成 17,000：一週多就到了，列在要處理；改成 15,000：已經超過
  const opt = Store.list('options').find(o => o.list === '保養項目' && o.name === '感光鼓');
  Store.update('options', opt.id, { life: 17000 });
  assert.equal(drum().soon, true);
  assert.deepEqual(plain(Records.consumablesDue().map(x => [x.place.code, x.item, x.over])), [[DH, '感光鼓', false]]);
  Store.update('options', opt.id, { life: 15000 });
  assert.equal(drum().over, true);
  // 沒換過、也沒設定壽命的不列；倉庫不算
  assert.equal(Records.consumablesAt(DH).some(x => x.item === '廢粉盒'), false);
  assert.deepEqual(plain(Records.consumablesAt(WH)), []);
  // 算哪種張數：碳粉 C、M、Y 只算彩色，保養項目設定的優先
  assert.equal(Records.itemKind('碳粉 C', {}), 'color');
  assert.equal(Records.itemKind('碳粉 K', {}), 'total');
  assert.equal(Records.itemKind('感光鼓', { pages: '彩色' }), 'color');
  assert.equal(Records.pagesNote({ name: '碳粉 Y', pages: '' }), '空白時照名稱：只算彩色');
  // 保養表單：上次換到現在印了幾張，比平均少很多時提醒
  assert.deepEqual(plain(Records.itemNote({ device: '24-0001', item: '碳粉 K', date: '2026-10-10', bw: '', color: '' })),
    { text: '上次換 09/16，約 2,000 張\n比平均 7,000 少很多', warn: true });
  assert.equal(Records.itemNote({ device: '24-0001', item: '碳粉 K', date: '2026-10-10', bw: '120000', color: '0' }),
    '上次換 09/16\n到現在約 6,000 張');
  // 還沒換過碳粉 C：從安裝那天算（這台彩色一直是 0）
  assert.equal(Records.itemNote({ device: '24-0001', item: '碳粉 C', date: '2026-10-10' }), '安裝 06/01\n到現在約 0 張');
});

test('耗材現在的張數：抄表、保養填的、最新回報，日期新的那個（同一天用回報的）；回報比最後一筆少的不用', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  add('moves', { device: '24-0001', date: '2026-06-01', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  add('readings', { device: '24-0001', date: '2026-06-01', month: '', bw: 100000, color: 0 });
  add('readings', { device: '24-0001', date: '2026-10-01', month: '2026-09', bw: 116000, color: 0 });
  const set = (date, bw) => Store.replaceAll(Store.parseImport({ ...Store.exportPayload(),
    toner: [{ serial: '3101R800451', device: '', date, time: '08:30', bw, color: null, K: 80, Y: null, M: null, C: null, waste: null }] }));
  const drum = () => Records.consumablesAt(DH).find(x => x.item === '感光鼓');
  assert.equal(drum().used, 16000); // 還沒有回報：到 10/01 的抄表
  set('2026-10-11', 120000);
  assert.equal(drum().used, 20000);
  assert.equal(drum().eta, '2028-03-22'); // 132 天印 20,000 張，從 10/11 算剩 80,000 張要 528 天
  set('2026-10-01', 116500); // 同一天用回報的
  assert.equal(drum().used, 16500);
  set('2026-09-20', 118000); // 回報比抄表舊
  assert.equal(drum().used, 16000);
  set('2026-10-11', 1); // 回報比最後一筆少（讀錯了）
  assert.equal(drum().used, 16000);
});

test('耗材的起點：安裝那天之前從沒抄過的從 0 算；中途接手（沒有安裝紀錄）又還沒換過的從第一筆張數算，一筆都沒有從 0 算，都不算進平均', () => {
  const { Store, Records, SCHEMAS, add } = withDevices(); // 今天 2026-10-11
  const set = list => Store.replaceAll(Store.parseImport({ ...Store.exportPayload(), toner: list }));
  const report = (serial, bw) => ({ serial, device: '', date: '2026-10-11', time: '08:30', bw, color: null, K: 80, Y: null, M: null, C: null, waste: null });
  const drumAt = code => Records.consumablesAt(code).find(x => x.item === '感光鼓');
  // 新機：06/01 裝到大華，那天沒抄表、之前也沒抄過，回報 1,000 張
  add('moves', { device: '24-0001', date: '2026-06-01', type: '安裝', from: WH, to: DH });
  Records.syncLocations();
  set([report('3101R800451', 1000)]);
  assert.deepEqual(plain(drumAt(DH).start), { date: '2026-06-01', install: true, guess: '', pages: 0 });
  assert.equal(drumAt(DH).used, 1000);
  assert.equal(drumAt(DH).approx, true);
  assert.notEqual(drumAt(DH).eta, null);
  // 第一次換：從 0 算的那段不算進平均，保養卡片寫「—」（不知道裝的時候已經印了多少）
  const k = add('maintenance', { device: '24-0001', date: '2026-10-05', item: '碳粉 K', bw: 900 });
  assert.equal(Records.consumablesAt(DH).find(x => x.item === '碳粉 K').avg, null);
  assert.deepEqual(plain(SCHEMAS.maintenance.card.cols(k)).map(c => c.use), ['—']);

  // 中途接手：25-0002 直接放在安心診所，沒有異動
  add('devices', { code: '25-0002', name: '#1003', serial: 'B2', status: '出租中', location: AX });
  // 什麼都沒有：從 0 算，沒有現在的張數，算不出用了多少
  assert.deepEqual(plain(drumAt(AX).start), { date: '', install: false, guess: 'zero', pages: 0 });
  assert.equal(drumAt(AX).used, null);
  // 有回報 250,000：從 0 算，已經超過，沒有預估日期，列在要處理（感光鼓、加熱組預設壽命都是 10 萬）
  set([report('3101R800451', 1000), report('B2', 250000)]);
  assert.equal(drumAt(AX).used, 250000);
  assert.equal(drumAt(AX).over, true);
  assert.equal(drumAt(AX).eta, null);
  assert.deepEqual(plain(Records.consumablesDue().map(x => [x.place.code, x.item, x.over])), [[AX, '感光鼓', true], [AX, '加熱組', true]]);
  // 08/01 抄過一次：從那天的張數算
  add('readings', { device: '25-0002', date: '2026-08-01', month: '2026-07', bw: 240000 });
  assert.deepEqual(plain(drumAt(AX).start), { date: '2026-08-01', install: false, guess: 'first', pages: 240000 });
  assert.equal(drumAt(AX).used, 10000);
  assert.equal(drumAt(AX).approx, true);
  assert.notEqual(drumAt(AX).eta, null);
  // 09/01 換過：從那次算；第一筆到換的那段不算進平均；保養卡片照舊沒有起點
  const drum = add('maintenance', { device: '25-0002', date: '2026-09-01', item: '感光鼓', bw: 245000 });
  assert.deepEqual(plain(drumAt(AX).start), { date: '2026-09-01', install: false, guess: '', pages: 245000 });
  assert.equal(drumAt(AX).used, 5000);
  assert.equal(drumAt(AX).avg, null);
  assert.equal(drumAt(AX).approx, false);
  assert.deepEqual(plain(SCHEMAS.maintenance.card.cols(drum)).map(c => c.use), ['—']);
});

test('要處理：合約到期、快到期（重新簽約、提前結束、位置停用了就不算），保固 30 天內到期（報廢的不算），空著的位置', () => {
  const { Store, Records, add, d1, d2 } = withDevices(); // 今天 2026-10-11
  const ids = list => plain(list.map(r => r.id));
  // 合約：已到期、30 天內、還早、沒有到期日
  const late = add('contracts', { locations: DH, signDate: '2024-01-01', endDate: '2026-09-30' });
  const soon = add('contracts', { locations: AX, signDate: '2025-01-01', endDate: '2026-11-05' });
  add('contracts', { locations: 'L0009', signDate: '2025-01-01', endDate: '2027-12-31' });
  add('contracts', { locations: 'L0010', signDate: '2025-01-01' });
  assert.deepEqual(ids(Records.contractsDue()), [late.id, soon.id]); // 依到期日
  // 大華重新簽約：舊的不是目前的合約了
  add('contracts', { locations: DH, signDate: '2026-10-01', endDate: '2029-09-30' });
  assert.deepEqual(ids(Records.contractsDue()), [soon.id]);
  // 安心填了提前結束日（已經過了）：沒有目前的合約
  Store.update('contracts', soon.id, { earlyEnd: '2026-10-01' });
  assert.deepEqual(ids(Records.contractsDue()), []);
  // 位置都停用了（客戶走了）的不算
  const gone = add('locations', { code: 'L0011', name: '舊客戶', disabled: true });
  add('contracts', { locations: gone.code, signDate: '2024-01-01', endDate: '2026-01-31' });
  assert.deepEqual(ids(Records.contractsDue()), []);
  // 保固：30 天內（今天到期也算）、過了不列、報廢不列；依到期日
  Store.update('devices', d1.id, { warranty: '2026-11-10' });
  Store.update('devices', d2.id, { warranty: '2026-10-11' });
  const d3 = add('devices', { code: '26-0001', name: '#1003', status: '報廢', warranty: '2026-10-20' });
  add('devices', { code: '26-0002', name: '#1004', status: '出租中', warranty: '2026-10-10' });
  add('devices', { code: '26-0003', name: '#1005', status: '出租中', warranty: '2026-11-11' });
  assert.deepEqual(ids(Records.warrantyDue()), [d2.id, d1.id]);
  assert.ok(!Records.warrantyDue().some(d => d.id === d3.id));
  // 空著的位置：不是倉庫、沒停用、沒放機器（24-0001 在公司倉庫，25-0001 沒有位置）
  assert.deepEqual(plain(Records.emptyPlaces().map(p => p.code)).sort(), [AX, DH].sort());
  Store.update('devices', d2.id, { location: AX });
  assert.deepEqual(plain(Records.emptyPlaces().map(p => p.code)), [DH]);
  // 進出這個位置的最後一筆異動
  add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH });
  const out = add('moves', { device: '24-0001', date: '2026-06-30', type: '撤機', from: DH, to: WH });
  assert.equal(Records.lastMoveAt(DH).id, out.id);
  assert.equal(Records.lastMoveAt(AX), null);
});

test('一格一台，新增異動時擋：那天放著別台不能存；換機先撤再裝（同一天可以）；補登以前的、倉庫、改舊的不擋', () => {
  const { Store, SCHEMAS, field, add, d1, d2 } = withDevices();
  const FULL = '一個位置只放一台，要先撤機';
  const to = field('moves', 'to').check;
  const save = rec => { const m = add('moves', rec); SCHEMAS.moves.afterSave(null, m); return m; };
  const install = save({ device: d1.code, date: '2026-03-01', type: '安裝', from: WH, to: DH, status: '出租中' });
  const put = (date, more = {}) => to({ type: '安裝', device: d2.code, from: '', to: DH, date, ...more });
  assert.equal(Store.get('devices', d1.id).location, DH);
  // 大華放著 #1001：別台裝不進去，自己可以；其他類型也擋；空的位置可以
  assert.equal(put('2026-10-01'), FULL);
  assert.equal(put('2026-03-01'), FULL); // 同一天裝進來的也算
  assert.equal(put('2026-10-01', { type: '其他' }), FULL);
  assert.equal(put('2026-10-01', { device: d1.code }), '');
  assert.equal(put('2026-10-01', { to: AX }), '');
  assert.equal(to({ type: '其他', device: d1.code, from: WH, to: WH, date: '2026-10-01' }), ''); // 倉庫可以放好幾台
  // 補登：#1001 還沒來之前可以
  assert.equal(put('2026-02-28'), '');
  // 撤機之後：同一天換機可以；撤機之前那段照擋，寫那天是哪台
  save({ device: d1.code, date: '2026-06-30', type: '撤機', from: DH, to: WH, status: '庫存' });
  assert.equal(Store.get('devices', d1.id).location, WH);
  assert.equal(put('2026-06-30'), '');
  assert.equal(put('2026-05-01'), '這裡 2026/05/01 是 #1001，一個位置只放一台');
  // 改舊的不擋（兩台打反才改得回來）；類型和位置對不上照擋
  const old = save({ device: d2.code, date: '2026-07-01', type: '安裝', from: '', to: DH, status: '出租中' });
  assert.equal(put('2026-07-01', { id: old.id }), '');
  assert.equal(put('2026-05-01', { id: old.id }), '');
  assert.equal(put('2026-07-02', { id: install.id, device: d1.code, from: WH }), '');
  assert.equal(put('2026-07-01', { id: old.id, to: WH }), '安裝要選客戶的位置，不是倉庫');
  // 新增時原位置就是新位置：沒有放新的進去
  assert.equal(to({ type: '其他', device: d1.code, from: DH, to: DH, date: '2026-10-01' }), '');
  // 沒有異動的機器不知道哪天放進來的，算一直在這裡
  add('devices', { code: '26-0001', name: '#2000', status: '出租中', location: AX });
  assert.equal(put('2020-01-01', { to: AX }), FULL);
});

test('一格一台，修舊資料：兩台打反改得回來；改舊的、刪掉、補登存得進去，存完寫現在放幾台', () => {
  const { Store, SCHEMAS, Records, field, add, d1, d2 } = withDevices();
  const to = field('moves', 'to').check;
  const note = SCHEMAS.moves.warnAfter;
  const save = rec => { const m = add('moves', rec); SCHEMAS.moves.afterSave(null, m); return m; };
  const edit = (m, more) => {
    const before = { ...Store.get('moves', m.id) };
    Store.update('moves', m.id, more);
    SCHEMAS.moves.afterSave(before, Store.get('moves', m.id));
    return Store.get('moves', m.id);
  };
  const crowded = () => plain(Records.crowdedPlaces().map(x => x.place.code));
  // 打反：#1001 應該到大華、#1002 應該到安心，改哪一筆都會先碰到另一台
  const ma = save({ device: d1.code, date: '2026-10-01', type: '安裝', from: WH, to: AX, status: '出租中' });
  const mb = save({ device: d2.code, date: '2026-10-01', type: '安裝', from: '', to: DH, status: '出租中' });
  assert.equal(note(ma), '');
  assert.equal(to({ id: ma.id, type: '安裝', device: d1.code, from: WH, to: DH, date: '2026-10-01' }), '');
  const fixedA = edit(ma, { to: DH });
  assert.equal(note(fixedA), '大華貿易 3F 現在放 2 台，總覽會列著');
  assert.deepEqual(crowded(), [DH]);
  assert.equal(to({ id: mb.id, type: '安裝', device: d2.code, from: '', to: AX, date: '2026-10-01' }), '');
  const fixedB = edit(mb, { to: AX });
  assert.equal(note(fixedB), '');
  assert.equal(note(fixedA), '');
  assert.deepEqual(crowded(), []);
  // 刪掉舊機器的撤機：回到有別台的位置，存得進去、會提醒；刪掉新機器的安裝就好了
  const out = save({ device: d1.code, date: '2026-10-20', type: '撤機', from: DH, to: WH, status: '庫存' });
  assert.equal(note(out), ''); // 在倉庫
  add('devices', { code: '26-0001', name: '#2000', status: '庫存', location: WH });
  const next = save({ device: '26-0001', date: '2026-10-20', type: '安裝', from: WH, to: DH, status: '出租中' });
  Store.remove('moves', out.id);
  SCHEMAS.moves.afterRemove(out);
  assert.equal(note(out), '大華貿易 3F 現在放 2 台，總覽會列著');
  Store.remove('moves', next.id);
  SCHEMAS.moves.afterRemove(next);
  assert.deepEqual(crowded(), []);
  // 補登：#1001 是 10/1 進來的；那天之後照擋，比它進來還早的存得進去，存完提醒
  const d4 = add('devices', { code: '26-0002', name: '#2001', status: '庫存', location: WH });
  assert.equal(to({ type: '安裝', device: d4.code, from: WH, to: DH, date: '2026-10-02' }), '一個位置只放一台，要先撤機');
  assert.equal(to({ type: '安裝', device: d4.code, from: WH, to: DH, date: '2026-09-01' }), '');
  const back = save({ device: d4.code, date: '2026-09-01', type: '安裝', from: WH, to: DH, status: '出租中' });
  assert.equal(note(back), '大華貿易 3F 現在放 2 台，總覽會列著');
});

test('刪掉、或改日期排到後面的第一筆異動：下一筆的原位置接回去，機器不會變成以前就在那裡', () => {
  const { Store, Records, SCHEMAS, field, add, d1, d2 } = withDevices();
  const save = rec => { const m = add('moves', rec); SCHEMAS.moves.afterSave(null, m); return m; };
  const from = id => Store.get('moves', id).from;
  // 補登一筆在最前面，再刪掉：下一筆回到原本的原位置
  const first = save({ device: d1.code, date: '2026-03-01', type: '安裝', from: WH, to: DH });
  const out = save({ device: d1.code, date: '2026-06-30', type: '撤機', from: DH, to: WH });
  const early = save({ device: d1.code, date: '2025-01-01', type: '安裝', from: WH, to: AX });
  assert.equal(from(first.id), AX);
  Store.remove('moves', early.id);
  SCHEMAS.moves.afterRemove(early);
  assert.equal(from(first.id), WH);
  assert.equal(Records.placeBefore(d1.code, '2025-06-01'), WH);
  assert.equal(field('moves', 'to').check({ type: '安裝', device: d2.code, from: '', to: AX, date: '2025-06-01' }), '');
  // 刪掉第一筆安裝：撤機變第一筆，原位置是倉庫（不是剛刪掉的大華）
  Store.remove('moves', first.id);
  SCHEMAS.moves.afterRemove(first);
  assert.equal(from(out.id), WH);
  assert.equal(Records.placeBefore(d1.code, '2026-05-01'), WH);
  // 改日期排到後面：安裝改到撤機之後
  const inst = save({ device: d2.code, date: '2026-03-01', type: '安裝', from: '', to: DH });
  const leave = save({ device: d2.code, date: '2026-06-30', type: '撤機', from: DH, to: WH });
  const before = { ...Store.get('moves', inst.id) };
  Store.update('moves', inst.id, { date: '2026-07-01' });
  SCHEMAS.moves.afterSave(before, Store.get('moves', inst.id));
  assert.equal(from(leave.id), '');
  assert.equal(from(inst.id), WH);
  assert.equal(Store.get('devices', d2.id).location, DH);
  // 刪掉後面的：第一筆不動
  const keep = save({ device: '25-0001', date: '2026-08-01', type: '撤機', from: DH, to: WH });
  Store.remove('moves', keep.id);
  SCHEMAS.moves.afterRemove(keep);
  assert.equal(from(leave.id), '');
});

test('撤機的新位置先帶第一個倉庫，可以改成別的倉庫；切到撤機時還是客戶的位置才換掉；停用的倉庫不帶', () => {
  const { Store, field, add } = withDevices();
  const f = field('moves', 'to');
  assert.equal(f.calc({ type: '撤機' }), WH);
  assert.equal(f.calc({ type: '安裝' }), '');
  assert.equal(f.calc({ type: '移機' }), '');
  assert.equal(f.calc({ type: '其他' }), '');
  assert.equal(f.calc({ type: '' }), '');
  add('locations', { code: 'L0004', name: '維修中心', stock: true });
  assert.equal(f.calc({ type: '撤機' }), WH);
  assert.equal(f.check({ type: '撤機', to: 'L0004' }), ''); // 可以改成別的倉庫
  assert.equal(f.check({ type: '撤機', to: DH }), '撤機要選倉庫');
  assert.equal(f.calcOver({ type: '撤機', to: DH }), true);
  assert.equal(f.calcOver({ type: '撤機', to: 'L0004' }), false);
  assert.equal(f.calcOver({ type: '撤機', to: '' }), true);
  assert.equal(f.calcOver({ type: '安裝', to: DH }), false);
  Store.update('locations', Store.list('locations').find(p => p.code === WH).id, { disabled: true });
  assert.equal(f.calc({ type: '撤機' }), 'L0004');
});

test('存好安裝、撤機、移機接著抄表：機器、日期帶好，備註先寫裝機、撤機、移機；其他類型不接', () => {
  const { SCHEMAS } = withDevices();
  const next = SCHEMAS.moves.next;
  const preset = type => plain(next({ device: '24-0001', date: '2026-05-01', type }).preset);
  assert.deepEqual(preset('安裝'), { device: '24-0001', date: '2026-05-01', note: '裝機' });
  assert.deepEqual(preset('撤機'), { device: '24-0001', date: '2026-05-01', note: '撤機' });
  assert.deepEqual(preset('移機'), { device: '24-0001', date: '2026-05-01', note: '移機' });
  assert.equal(next({ device: '24-0001', date: '2026-05-01', type: '移機' }).table, 'readings');
  assert.match(next({ device: '24-0001', date: '2026-05-01', type: '移機' }).message, /^已存好移機/);
  assert.equal(next({ device: '24-0001', date: '2026-05-01', type: '其他' }), null);
  assert.equal(next({ device: '', date: '2026-05-01', type: '安裝' }), null);
});

test('刪異動時寫出同一天的抄表（不會一起刪）：一筆寫張數，好幾筆寫幾筆；別天、別台的不算', () => {
  const { SCHEMAS, add, d1, d2 } = withDevices();
  const note = SCHEMAS.moves.removeNote;
  const m = { device: d1.code, date: '2026-05-01' };
  assert.equal(note(m), '');
  add('readings', { device: d1.code, date: '2026-04-30', month: '2026-04', bw: 900 });
  add('readings', { device: d2.code, date: '2026-05-01', month: '2026-04', bw: 800 });
  assert.equal(note(m), '');
  add('readings', { device: d1.code, date: '2026-05-01', month: '', bw: 12000, color: 30 });
  assert.equal(note(m), '這天還有 1 筆抄表（黑白 12,000・彩色 30），不會一起刪');
  add('readings', { device: d1.code, date: '2026-05-01', month: '2026-04', bw: 12100 });
  assert.equal(note(m), '這天還有 2 筆抄表，不會一起刪');
});

test('要處理：裝機、撤機還沒抄表（最近 60 天的安裝、撤機、移機，當天沒抄）；補上就不見；業務員不列；日期、機器不能改', () => {
  const { Store, Records, add } = withDevices(); // 今天 2026-10-11
  const list = () => plain(Records.movesNoReading().map(x => [x.device.code, x.move.date, x.move.type, x.place]));
  const m = (date, type, from, to, device = '24-0001') => add('moves', { device, date, type, from, to });
  assert.deepEqual(list(), []);
  const inst = m('2026-10-01', '安裝', WH, DH);
  assert.deepEqual(list(), [['24-0001', '2026-10-01', '安裝', '大華貿易 3F']]);
  // 別天的抄表、別台的抄表不算；當天那台有抄就不見（結算月份不看）
  add('readings', { device: '24-0001', date: '2026-10-02', month: '', bw: 10 });
  add('readings', { device: '25-0001', date: '2026-10-01', month: '', bw: 10 });
  assert.equal(list().length, 1);
  const r = add('readings', { device: '24-0001', date: '2026-10-01', month: '2026-09', bw: 5 });
  assert.deepEqual(list(), []);
  Store.remove('readings', r.id);
  // 撤機寫原位置；移機寫新位置；越早的越上面；其他類型、沒有這台的不列
  m('2026-09-20', '撤機', DH, WH);
  m('2026-09-25', '移機', DH, AX);
  m('2026-09-26', '其他', DH, AX);
  m('2026-09-27', '安裝', WH, AX, '99-9999');
  assert.deepEqual(list(), [
    ['24-0001', '2026-09-20', '撤機', '大華貿易 3F'],
    ['24-0001', '2026-09-25', '移機', '安心診所 櫃台'],
    ['24-0001', '2026-10-01', '安裝', '大華貿易 3F'],
  ]);
  // 60 天內才列：第 60 天還在，第 61 天不見；今天之後的不列
  m('2026-08-12', '安裝', WH, DH);
  m('2026-08-11', '安裝', WH, DH);
  m('2026-10-12', '安裝', WH, DH);
  assert.equal(list()[0][1], '2026-08-12');
  assert.equal(list().length, 4);
  // 補的表單：機器、日期帶好不能改，備註先帶，撤機強調歸零前先抄
  const open = Records.readingForMove(inst);
  assert.deepEqual(plain(open.preset), { device: '24-0001', date: '2026-10-01', note: '裝機' });
  assert.deepEqual(plain(open.fixed), ['device', 'date']);
  assert.equal(open.message, '補裝機抄表：晚抄的在備註寫實際哪天，結算月份可以空白');
  assert.equal(open.stress, '');
  assert.equal(Records.readingForMove({ device: '24-0001', date: '2026-09-20', type: '撤機' }).stress, '歸零前一定要先抄，歸零後就查不回來');
  assert.equal(Records.readingForMove({ device: '24-0001', date: '2026-09-20', type: '其他' }), null);
});

test('要處理：業務員不列裝機、撤機還沒抄表', () => {
  const { Records, add } = app({ sales: true });
  add('locations', { code: DH, name: '大華貿易 3F' });
  add('devices', { code: '24-0001', name: '#1001', location: DH });
  add('moves', { device: '24-0001', date: '2026-10-01', type: '安裝', from: '', to: DH });
  assert.deepEqual(plain(Records.movesNoReading()), []);
});

test('一格一台，還沒補編號的機器（試算表手打）也算一台', () => {
  const { field, add, d2 } = withDevices();
  add('devices', { code: '', name: '#手打', status: '出租中', location: AX });
  assert.equal(field('moves', 'to').check({ type: '安裝', device: d2.code, from: '', to: AX, date: '2026-10-01' }), '一個位置只放一台，要先撤機');
  assert.equal(field('devices', 'location').check({ code: '', location: AX }), '一個位置只放一台，要先撤機');
  assert.equal(field('devices', 'location').note({ code: '', location: AX }).text, '這裡現在是 #手打');
});

test('取消勾倉庫：還放著兩台以上不能取消；剩一台、本來就沒勾、新增、沒取消的不擋', () => {
  const { Store, field, d1, d2 } = withDevices();
  const check = field('locations', 'stock').check;
  const at = code => Store.list('locations').find(p => p.code === code);
  Store.update('devices', d2.id, { location: WH });
  assert.equal(check({ id: at(WH).id, code: WH, stock: 'false' }), '這裡還放著 2 台，先撤到剩一台');
  assert.equal(check({ id: at(WH).id, code: WH, stock: 'true' }), '');
  assert.equal(check({ code: '', stock: 'false' }), '');
  Store.update('devices', d1.id, { location: DH });
  assert.equal(check({ id: at(WH).id, code: WH, stock: 'false' }), '');
  Store.update('devices', d2.id, { location: DH });
  assert.equal(check({ id: at(DH).id, code: DH, stock: 'false' }), ''); // 本來就沒勾
});

test('一格一台，設備表單：放了別台的位置不能存；沒改位置的舊資料照常可以存；倉庫、空白不擋', () => {
  const { Store, field, add, d1, d2 } = withDevices();
  const FULL = '一個位置只放一台，要先撤機';
  const check = field('devices', 'location').check;
  Store.update('devices', d1.id, { location: DH });
  assert.equal(check({ code: '', location: DH }), FULL); // 新增
  assert.equal(check({ id: d2.id, code: d2.code, location: DH }), FULL);
  assert.equal(check({ id: d1.id, code: d1.code, location: DH }), ''); // 自己
  assert.equal(check({ code: '', location: AX }), '');
  assert.equal(check({ code: '', location: WH }), '');
  assert.equal(check({ code: '', location: '' }), '');
  // 已經放兩台（試算表裡改的）：沒改位置不擋，改到別的有機器的位置才擋
  Store.update('devices', d2.id, { location: DH });
  assert.equal(check({ id: d2.id, code: d2.code, location: DH }), '');
  add('devices', { code: '26-0001', name: '#2000', location: AX });
  assert.equal(check({ id: d2.id, code: d2.code, location: AX }), FULL);
});

test('要處理：一格放好幾台（倉庫不算、停用的也算；依名稱排），撤機或移機之後就不見；紀錄跟著機器，不會混', () => {
  const { Store, Records, SCHEMAS, add, d1, d2 } = withDevices();
  const list = () => plain(Records.crowdedPlaces().map(x => [x.place.code, x.machines.map(d => d.code)]));
  assert.deepEqual(list(), []);
  Store.update('devices', d1.id, { location: DH });
  assert.deepEqual(list(), []); // 一台
  Store.update('devices', d2.id, { location: DH });
  assert.deepEqual(list(), [[DH, ['24-0001', '25-0001']]]);
  const d3 = add('devices', { code: '26-0001', name: '#2000', location: AX });
  const d4 = add('devices', { code: '26-0002', name: '#2001', location: AX });
  assert.deepEqual(list().map(x => x[0]), [DH, AX]); // 照名稱
  Store.update('locations', Store.list('locations').find(p => p.code === AX).id, { disabled: true });
  assert.deepEqual(list().map(x => x[0]), [DH, AX]); // 停用的只有試算表改得到，也要看得到
  // 倉庫放好幾台不算
  Store.update('devices', d3.id, { location: WH });
  Store.update('devices', d4.id, { location: WH });
  assert.deepEqual(list().map(x => x[0]), [DH]);
  // 紀錄記在機器上：搬走之後，搬之前的還在原位置，搬之後的在新位置
  add('readings', { device: d2.code, date: '2026-05-01', month: '2026-04', bw: 100 });
  const m = add('moves', { device: d2.code, date: '2026-06-01', type: '移機', from: DH, to: AX });
  SCHEMAS.moves.afterSave(null, m);
  add('readings', { device: d2.code, date: '2026-07-01', month: '2026-06', bw: 200 });
  assert.deepEqual(list(), []);
  assert.deepEqual(plain(Records.recordsAt('readings', DH).map(r => r.date)), ['2026-05-01']);
  assert.deepEqual(plain(Records.recordsAt('readings', AX).map(r => r.date)), ['2026-07-01']);
});

test('要處理：狀態和位置對不上（出租中但在倉庫或沒有位置、庫存但在客戶那裡）；選錯機器刪掉異動時會列，改好狀態就不見', () => {
  const { Store, Records, SCHEMAS, add, d1, d2 } = withDevices();
  const list = () => plain(Records.statusMismatch().map(x => [x.place?.code ?? '', x.device.code, x.status]));
  // 24-0001 出租中卻在公司倉庫；25-0001 沒有位置不算
  assert.deepEqual(list(), [[WH, '24-0001', '出租中']]);
  // 安裝到大華：就對了
  const m1 = add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: WH, to: DH, status: '出租中' });
  SCHEMAS.moves.afterSave(null, m1);
  assert.deepEqual(list(), []);
  // 選錯機器、刪掉：位置回到倉庫，狀態還是出租中
  Store.remove('moves', m1.id);
  SCHEMAS.moves.afterRemove(m1);
  assert.equal(Store.get('devices', d1.id).location, WH);
  assert.deepEqual(list(), [[WH, '24-0001', '出租中']]);
  Store.update('devices', d1.id, { status: '庫存' });
  assert.deepEqual(list(), []);
  // 庫存卻在客戶那裡；維修中、報廢放在哪裡都可以；依位置名稱排
  Store.update('devices', d1.id, { location: DH });
  Store.update('devices', d2.id, { location: AX });
  add('devices', { code: '26-0001', name: '#1003', status: '維修中', location: WH });
  add('devices', { code: '26-0002', name: '#1004', status: '報廢', location: 'L0011' });
  add('locations', { code: 'L0011', name: '和平藥局' });
  assert.deepEqual(list(), [[DH, '24-0001', '庫存'], [AX, '25-0001', '庫存']]);
  // 出租中卻沒有位置（以前新增設備時的預設）：排最後；庫存、維修中沒有位置不算；安裝到客戶那裡就不見
  const d5 = add('devices', { code: '26-0003', name: '#1005', status: '出租中' });
  add('devices', { code: '26-0004', name: '#1006', status: '庫存' });
  add('devices', { code: '26-0005', name: '#1007', status: '維修中' });
  assert.deepEqual(list(), [[DH, '24-0001', '庫存'], [AX, '25-0001', '庫存'], ['', '26-0003', '出租中']]);
  const m2 = add('moves', { device: '26-0003', date: '2026-10-01', type: '安裝', from: '', to: 'L0011', status: '出租中' });
  SCHEMAS.moves.afterSave(null, m2);
  assert.equal(Store.get('devices', d5.id).location, 'L0011');
  assert.deepEqual(list(), [[DH, '24-0001', '庫存'], [AX, '25-0001', '庫存']]);
});

test('要處理：該抄表了（照合約的抄表週期，空白當每月；該抄的結算月份過完再 10 天還沒抄），回報停了（超過 3 天）', () => {
  const setup = today => {
    const a = app({ today });
    a.add('locations', { code: WH, name: '公司倉庫', stock: true });
    a.add('locations', { code: DH, name: '大華貿易 3F' });
    a.add('locations', { code: AX, name: '安心診所 櫃台' });
    a.add('locations', { code: 'L0004', name: '晨光設計' });
    a.add('locations', { code: 'L0005', name: '舊客戶', disabled: true });
    a.add('locations', { code: 'L0006', name: '和平藥局' });
    a.add('locations', { code: 'L0007', name: '青山國小' });
    const dev = (code, location, more = {}) => a.add('devices', { code, name: `#${code}`, serial: `S${code}`, status: '出租中', location, ...more });
    const move = (device, date, type, from, to) => a.add('moves', { device, date, type, from, to });
    const read = (device, date, month, bw) => a.add('readings', { device, date, month, bw });
    // 大華：沒有合約（每月），9 月抄過
    dev('24-0001', DH);
    move('24-0001', '2026-03-01', '安裝', WH, DH);
    read('24-0001', '2026-03-01', '', 1000);
    read('24-0001', '2026-09-25', '2026-09', 5000);
    // 安心：合約每季，9 月抄過
    dev('24-0002', AX);
    move('24-0002', '2026-03-01', '安裝', WH, AX);
    read('24-0002', '2026-09-30', '2026-09', 3000);
    a.add('contracts', { locations: AX, signDate: '2026-02-20', endDate: '2028-02-20', cycle: '每季' });
    // 晨光：10/05 剛裝，只有起點
    dev('24-0003', 'L0004');
    move('24-0003', '2026-10-05', '安裝', WH, 'L0004');
    read('24-0003', '2026-10-05', '', 2000);
    // 和平藥局：以前的客戶抄到 2025/06 撤機，10/20 裝了新的一台（從搬進來那天算）
    dev('24-0004', WH, { status: '庫存' });
    move('24-0004', '2025-01-01', '安裝', WH, 'L0006');
    read('24-0004', '2025-07-01', '2025-06', 8000);
    move('24-0004', '2025-07-01', '撤機', 'L0006', WH);
    dev('24-0005', 'L0006');
    move('24-0005', '2026-10-20', '安裝', WH, 'L0006');
    // 不列：倉庫、停用的位置、報廢、沒有異動也沒抄過的
    dev('24-0006', 'L0005');
    move('24-0006', '2025-01-01', '安裝', WH, 'L0005');
    dev('24-0007', 'L0007', { status: '報廢' });
    move('24-0007', '2025-01-01', '安裝', WH, 'L0007');
    dev('24-0008', 'L0007');
    return a;
  };
  const due = a => plain(a.Records.readingsDue().map(x => [x.place.code, x.device.code, x.cycle, x.last, x.due]));
  // 10 月的帳：11/10 還來得及，11/11 就列
  assert.deepEqual(due(setup('2026-11-10')), []);
  assert.deepEqual(due(setup('2026-11-11')), [[DH, '24-0001', '每月', '2026-09', '2026-10']]);
  // 12/11：晨光（10 月裝，11 月該抄）、和平藥局（10 月裝）也列；越早該抄的越上面，同一個月照位置名稱
  assert.deepEqual(due(setup('2026-12-11')), [
    [DH, '24-0001', '每月', '2026-09', '2026-10'],
    ['L0006', '24-0005', '每月', '', '2026-11'],
    ['L0004', '24-0003', '每月', '', '2026-11'],
  ]);
  // 每季的安心：9 月抄過，12 月該抄，2027/01/11 才列
  const a = setup('2027-01-11');
  assert.deepEqual(due(a).find(x => x[0] === AX), [AX, '24-0002', '每季', '2026-09', '2026-12']);
  // 抄了就不見（自動抄表寫進來的也一樣）；換成雙月：9 月抄過，11 月該抄
  a.add('readings', { device: '24-0002', date: '2027-01-02', month: '2026-12', bw: 4000 });
  assert.ok(!due(a).some(x => x[0] === AX));
  const b = setup('2026-12-11');
  b.add('contracts', { locations: DH, signDate: '2026-02-20', endDate: '2028-02-20', cycle: '雙月' });
  assert.deepEqual(due(b).find(x => x[0] === DH), [DH, '24-0001', '雙月', '2026-09', '2026-11']);
  // 換機：換機那天抄了原來那台的帳（算大華的），新的那台從搬進來那天算
  b.add('moves', { device: '24-0001', date: '2026-12-01', type: '撤機', from: DH, to: WH });
  b.add('devices', { code: '25-0001', name: '#25-0001', status: '出租中', location: DH });
  b.add('moves', { device: '25-0001', date: '2026-12-01', type: '安裝', from: WH, to: DH });
  b.Records.syncLocations();
  b.add('readings', { device: '24-0001', date: '2026-12-01', month: '2026-11', bw: 6000 });
  assert.ok(!due(b).some(x => x[0] === DH)); // 12 月搬進來、雙月，下一次 2027/02

  // 回報停了：超過 3 天（4 天起），越久的越上面；倉庫、沒回報過的不列
  const c = setup('2026-10-21');
  const rep = (code, date) => ({ serial: `S${code}`, device: code, date, time: '08:00' });
  const list = [rep('24-0001', '2026-10-17'), rep('24-0002', '2026-10-18'), rep('24-0003', '2026-09-01'), rep('24-0004', '2026-01-01')];
  assert.deepEqual(plain(c.Records.reportsDue(list).map(x => [x.place.code, x.device.code, x.days])), [['L0004', '24-0003', 50], [DH, '24-0001', 4]]);
});

test('設備：編號不顯示，認機器看機型＋名稱；名稱下面寫序號；同機型同名稱時提醒；列表照機型清單的順序', () => {
  const { Store, SCHEMAS, Records, field, add } = withDevices();
  const s = SCHEMAS.devices;
  assert.equal(s.card.code, undefined);
  assert.deepEqual(plain(s.card.grid), ['location', 'keeper']); // 機型寫在標題，不另外一格
  assert.equal(field('devices', 'code').hidden, true);
  assert.equal(field('devices', 'code').auto !== undefined, true); // 系統還是會給編號
  const a = add('devices', { code: '26-0011', name: '#1234', model: 'IMC4500', serial: '3101R800999', status: '出租中' });
  assert.equal(s.card.title(a), 'IMC4500 #1234');
  assert.equal(s.card.sub(a), '序號 3101R800999');
  assert.equal(s.describe(a), 'IMC4500 #1234');
  assert.equal(Records.fullLabel(a), 'IMC4500 #1234 · 3101R800999');
  const note = field('devices', 'name').note;
  assert.deepEqual(plain(note({ name: '#1234', model: 'IMC4500', id: null })), { text: '同機型已經有這個名稱', warn: true });
  assert.equal(note({ name: '#1234', model: 'IMC4500', id: a.id }), ''); // 編輯自己
  assert.equal(note({ name: '#1234', model: 'IMC6000', id: null }), ''); // 別的機型可以同名
  // 照機型清單的順序，同一個機型依名稱（照數字大小）
  add('options', { list: '機型', name: 'IMC6000', order: 1 });
  add('options', { list: '機型', name: 'IMC4500', order: 2 });
  const b = add('devices', { code: '26-0012', name: '#998', model: 'IMC4500', status: '出租中' });
  const c = add('devices', { code: '26-0013', name: '#5000', model: 'IMC6000', status: '出租中' });
  const order = [a, b, c, ...Store.list('devices').slice(0, 2)].sort(s.order).map(d => d.name);
  assert.deepEqual(order, ['#5000', '#998', '#1234', '#1001', '#1002']); // 沒填機型的排最後
});

test('紀錄分頁卡片最上面一行：位置 · 機型 名稱（不寫序號），保養、抄表寫那時候的位置；異動只寫機器', () => {
  const { Records, add } = withDevices();
  add('moves', { device: '24-0001', date: '2025-03-05', type: '安裝', from: WH, to: DH });
  add('moves', { device: '24-0001', date: '2026-04-01', type: '移機', from: DH, to: AX });
  const m = add('maintenance', { device: '24-0001', date: '2025-08-01', item: '碳粉 K' });
  const r = add('readings', { device: '24-0001', date: '2026-09-25', month: '2026-09', bw: 1 });
  const mv = add('moves', { device: '24-0001', date: '2026-04-01', type: '其他', to: AX });
  assert.deepEqual(plain(line(Records, 'maintenance', m)), { text: '大華貿易 3F · #1001', warn: false });
  assert.deepEqual(plain(line(Records, 'readings', r)), { text: '安心診所 櫃台 · #1001', warn: false });
  assert.deepEqual(plain(line(Records, 'moves', mv)), { text: '#1001', warn: false });
  assert.deepEqual(plain(line(Records, 'readings', { device: '99-0001' })), { text: '99-0001：找不到這台設備', warn: true });
});

// ---------- 位置換成編號、舊資料轉換 ----------
test('舊資料轉換：選項裡的位置清單 → 位置表；設備、異動寫名字的 → 編號；合約的設備 → 合約期間那台機器所在的位置；做過就不會再做', () => {
  const a = app();
  const { Store, Records } = a;
  a.add('options', { list: '位置', name: '公司倉庫', disabled: false });
  a.add('options', { list: '位置', name: '大華貿易 3F', disabled: false });
  a.add('options', { list: '位置', name: '舊點', disabled: true });
  a.add('options', { list: '品牌', name: 'Ricoh' });
  const d = a.add('devices', { code: '24-0001', name: '#1001', location: '安心診所 櫃台' }); // 不在清單裡的也建一個
  const m1 = a.add('moves', { device: '24-0001', date: '2025-03-05', type: '安裝', from: '公司倉庫', to: '大華貿易 3F' });
  const m2 = a.add('moves', { device: '24-0001', date: '2026-04-01', type: '移機', from: '大華貿易 3F', to: '安心診所 櫃台' });
  const old = Store.add('contracts', { device: '24-0001', signDate: '2025-03-01', endDate: '2026-03-31' }); // 簽約時還在倉庫
  const now = Store.add('contracts', { device: '24-0001', signDate: '2026-03-28', endDate: '2028-03-31' });
  assert.equal(Records.upgrade(), true);
  assert.deepEqual(plain(Store.list('locations').map(p => [p.code, p.name, !!p.stock, !!p.disabled])), [
    ['L0001', '公司倉庫', true, false],
    ['L0002', '大華貿易 3F', false, false],
    ['L0003', '舊點', false, true],
    ['L0004', '安心診所 櫃台', false, false],
  ]);
  assert.deepEqual(plain(Store.list('options').filter(o => o.list === '位置')), []);
  assert.equal(Store.list('options').filter(o => o.list === '品牌').length, 1);
  assert.equal(Store.get('devices', d.id).location, 'L0004');
  assert.deepEqual(plain([Store.get('moves', m1.id).from, Store.get('moves', m1.id).to, Store.get('moves', m2.id).to]), ['L0001', 'L0002', 'L0004']);
  assert.equal(Store.get('contracts', old.id).locations, 'L0002'); // 合約期間在大華（不是簽約那天的倉庫）
  assert.equal(Store.get('contracts', now.id).locations, 'L0004');
  assert.equal(Store.get('contracts', now.id).device, undefined);
  assert.equal(Records.upgrade(), false);
});

test('試算表裡打了位置的名字：換成編號（以前的名字也認得），沒有的建一個；打錯的編號提醒找不到', () => {
  const { Store, Records, add } = withDevices();
  const dh = Store.list('locations').find(p => p.code === DH);
  Store.update('locations', dh.id, { oldNames: '大華舊名（到 2026/01/01）' });
  const m1 = add('moves', { device: '24-0001', date: '2026-03-01', type: '安裝', from: '公司倉庫', to: '大華舊名' });
  const m2 = add('moves', { device: '24-0001', date: '2026-04-01', type: '移機', from: DH, to: '新客戶 1F' });
  const c = add('contracts', { locations: '安心診所 櫃台、L0099', signDate: '2026-01-01' });
  const changed = plain(Records.fixPlaceRefs());
  const made = Store.list('locations').find(p => p.name === '新客戶 1F');
  assert.equal(made.code, 'L0004');
  assert.deepEqual(changed.map(x => x.table).sort(), ['contracts', 'locations', 'moves', 'moves']);
  assert.deepEqual(plain([Store.get('moves', m1.id).from, Store.get('moves', m1.id).to, Store.get('moves', m2.id).to]), [WH, DH, 'L0004']);
  assert.equal(Store.get('contracts', c.id).locations, `${AX}、L0099`);
  assert.deepEqual(plain(Records.lostPlaces().map(x => [x.table, x.value])), [['contracts', 'L0099']]);
  assert.deepEqual(plain(Records.fixPlaceRefs()), []);
});

test('位置編號重複換號：這台裝置上新增的異動、合約跟著這台裝置上新增的位置', () => {
  const { Store, Records, add } = withDevices();
  add('locations', { id: 'p1', code: 'L0004', name: '別台裝置新增的' });
  add('locations', { id: 'p2', code: 'L0004', name: '這台新增的' });
  add('moves', { id: 'mv', device: '24-0001', date: '2026-10-01', type: '安裝', from: WH, to: 'L0004' });
  add('contracts', { id: 'c1', locations: `${DH}、L0004`, signDate: '2026-10-01' });
  add('contracts', { id: 'c2', locations: 'L0004', signDate: '2026-10-01' }); // 試算表讀回來的，留在沒換號的那個
  const local = new Set(['locations:p2', 'moves:mv', 'contracts:c1']);
  Store.update('locations', 'p2', { code: 'L0005' });
  const out = plain(Records.followCodes([{ id: 'p2', from: 'L0004', to: 'L0005' }], (t, id) => local.has(`${t}:${id}`), 'locations'));
  assert.deepEqual(out, [{ table: 'moves', id: 'mv' }, { table: 'contracts', id: 'c1' }]);
  assert.equal(Store.get('moves', 'mv').to, 'L0005');
  assert.equal(Store.get('contracts', 'c1').locations, `${DH}、L0005`);
  assert.equal(Store.get('contracts', 'c2').locations, 'L0004');
});

test('紀錄卡片下面那一排：和設備卡片一樣小標題在上（位置｜設備，設備寫機型＋名稱），異動沒有位置，合約只有位置', () => {
  const { Records, Store, add, d1 } = withDevices();
  Store.update('devices', d1.id, { model: 'IMC4500' });
  const m = add('maintenance', { device: '24-0001', date: '2026-09-10', item: '碳粉 K' });
  const mv = add('moves', { device: '24-0001', date: '2026-09-01', type: '其他', to: Store.list('devices')[0].location });
  assert.deepEqual(plain(Records.recordCells('maintenance', m).map(c => [c.label, c.value])), [['位置', Records.placeName(Store.get('devices', d1.id).location)], ['設備', 'IMC4500 #1001']]);
  assert.deepEqual(plain(Records.recordCells('moves', mv).map(c => [c.label, c.value])), [['設備', 'IMC4500 #1001']]);
  assert.deepEqual(plain(Records.recordCells('contracts', { locations: '' })), [{ label: '位置', value: '沒有填位置', warn: true }]);
});

test('匯入 data.json、以 Google 為主：用 id 比對，只加這台沒有的；清單（狀態、選項）裡同名的不加', () => {
  const { Store, Records, add } = app();
  const s = Store.list('statuses')[0];
  add('options', { list: '類別', name: '投影機' });
  const parsed = Store.parseImport({
    devices: [{ id: 'd1', name: '筆電' }],
    statuses: [{ ...s, color: '紅' }, { id: 'x1', name: s.name }, { id: 'x2', name: '外借' }],
    options: [{ id: 'x3', list: '類別', name: ' 投影機 ' }, { id: 'x4', list: '品牌', name: '投影機' }, { id: 'x5', list: '品牌', name: '投影機' }],
  });
  const extra = Records.fileOnly(parsed);
  assert.deepEqual(plain(extra.map(o => `${o.table}:${o.rec.id}`)), ['devices:d1', 'statuses:x2', 'options:x4']);
  Store.addAll(extra);
  assert.equal(Store.get('statuses', s.id).color, s.color); // 同一個 id 的照這台的
  assert.equal(Store.pendingCount(), 4); // 加進來的要寫回試算表（還有前面新增的投影機）
});

test('匯入 data.json、以 Google 為主：設備、位置編號撞到時換檔案那筆，檔案裡用到它的跟著換，原本的不動', () => {
  const { Store, Records, add } = app();
  add('locations', { id: 'p1', code: 'L0001', name: '總部的位置' });
  add('devices', { id: 'h1', code: '26-0001', name: '總部的機器', buyDate: '2026-01-05' });
  add('readings', { id: 'm0', device: '26-0001', date: '2026-10-01', bw: 100 });
  const parsed = Store.parseImport({
    locations: [{ id: 'q1', code: 'L0001', name: '他的位置' }, { id: 'q2', code: 'L0002', name: '他的倉庫' }],
    devices: [{ id: 'f1', code: '26-0001', name: '他的機器', buyDate: '2026-03-01' }, { id: 'f2', code: '26-0005', name: '沒撞到' }],
    moves: [{ id: 'mv', device: '26-0001', date: '2026-10-01', type: '安裝', from: 'L0002', to: 'L0001' }],
    contracts: [{ id: 'c1', locations: 'L0001、L0002', signDate: '2026-10-01' }],
    readings: [{ id: 'm1', device: '26-0001', date: '2026-10-02', bw: 5 }],
  });
  const extra = Records.fileOnly(parsed);
  Store.addAll(extra);
  assert.equal(Records.fileCodes(extra), 2);
  assert.equal(Store.get('devices', 'h1').code, '26-0001');
  assert.equal(Store.get('locations', 'p1').code, 'L0001');
  assert.equal(Store.get('devices', 'f1').code, '26-0006'); // 今年最大的下一號
  assert.equal(Store.get('devices', 'f2').code, '26-0005');
  assert.equal(Store.get('locations', 'q1').code, 'L0003');
  assert.equal(Store.get('locations', 'q2').code, 'L0002');
  assert.deepEqual(plain([Store.get('moves', 'mv').device, Store.get('moves', 'mv').to]), ['26-0006', 'L0003']);
  assert.equal(Store.get('contracts', 'c1').locations, 'L0003、L0002');
  assert.equal(Store.get('readings', 'm1').device, '26-0006');
  assert.equal(Store.get('readings', 'm0').device, '26-0001'); // 原本的紀錄不動
});

test('最新回報：設備卡片序號那一行的右邊寫多久以前（今天、昨天寫時間），今天、昨天綠字、超過 3 天橘字；不寫碳粉；沒回報過的不寫', () => {
  const { Records, Store } = app({ today: '2026-10-21' });
  const at = (date, more = {}) => [{ serial: ' a1 ', device: '', date, time: '08:30', K: 80, Y: null, M: null, C: null, ...more }];
  const d = { serial: 'A1', code: '26-0001' };
  assert.deepEqual(plain(Records.reportNote(d, at('2026-10-21', { Y: 15, M: 60, C: 10 }))), { text: '今天 08:30', tone: 'fresh' });
  assert.deepEqual(plain(Records.reportNote(d, at('2026-10-20'))), { text: '昨天 08:30', tone: 'fresh' });
  assert.deepEqual(plain(Records.reportNote(d, at('2026-10-19'))), { text: '2 天前', tone: '' });
  assert.equal(Records.reportNote(d, at('2026-10-18')).text, '3 天前');
  assert.equal(Records.reportNote(d, at('2026-10-18')).tone, ''); // 3 天：週五回報、週一還沒回報
  assert.deepEqual(plain(Records.reportNote(d, at('2026-10-17'))), { text: '4 天前', tone: 'old' });
  assert.equal(Records.reportNote(d, at('')), null);
  assert.equal(Records.reportNote(d, []), null);
  // 沒有序號的用設備編號找
  assert.equal(Records.reportNote({ serial: '', code: '26-0002' }, [{ serial: 'X9', device: '26-0002', date: '2026-10-21', time: '' }]).text, '今天');
  assert.equal(Records.reportWhen(at('2026-10-20')[0]), '2026/10/20 08:30・昨天');
  // 沒連結 Google 時用匯入的 data.json 裡的
  Store.replaceAll(Store.parseImport({ devices: [], toner: at('2026-10-21') }));
  assert.equal(Records.reportNote(d).text, '今天 08:30');
});

test('待確認抄表：抄表裡沒有這台、同一天的才列，新的在上面，序號還沒登記的也列；有待確認的不列在該抄表了；確認時結算月份帶上個月、測試的空白', () => {
  const { Records, Store, add } = app({ today: '2026-11-15' });
  add('locations', { code: 'L0001', name: '大華貿易' });
  add('locations', { code: 'L0002', name: '安心診所' });
  add('devices', { code: '26-0001', name: '#1001', serial: 'A1', status: '出租中', location: 'L0001' });
  add('devices', { code: '26-0002', name: '#1002', serial: 'B2', status: '出租中', location: 'L0002' });
  add('moves', { device: '26-0001', date: '2026-08-01', type: '安裝', from: '', to: 'L0001' });
  add('readings', { device: '26-0001', date: '2026-09-01', month: '2026-08', bw: 100 });
  const due = () => plain(Records.readingsDue().map(x => x.device.code));
  assert.deepEqual(due(), ['26-0001']); // 還沒有待確認：9 月該抄沒抄

  const list = [
    { serial: 'a1', device: '', date: '2026-11-01', time: '09:50', bw: 600, color: 20, source: '張數信' },
    { serial: 'B2', device: '26-0002', date: '2026-11-03', time: '08:30', bw: 50, color: null, source: '客戶提交' },
    { serial: 'Z9', device: '', date: '2026-11-02', time: '10:00', bw: 7, color: null, source: '張數信（測試）' },
    { serial: 'Q1', device: '', date: '', time: '', bw: null, color: null, source: '張數信' }, // 看不懂的不列
  ];
  Store.replaceAll(Store.parseImport({ ...Store.exportPayload(), toConfirm: list })); // 沒連結 Google 時用匯入的
  const rows = () => plain(Records.confirmsDue().map(x => [x.device?.code ?? null, x.confirm.serial, x.place?.name ?? null]));
  assert.deepEqual(rows(), [['26-0002', 'B2', '安心診所'], [null, 'Z9', null], ['26-0001', 'a1', '大華貿易']]);
  assert.equal(Records.confirmWhen(list[1]), '客戶提交・2026/11/03 08:30');
  assert.deepEqual(due(), []); // 有張數等確認：列在待確認抄表

  const d1 = Store.list('devices')[0];
  assert.deepEqual(plain(Records.confirmValues(d1, list[0])), { device: '26-0001', date: '2026-11-01', month: '2026-10', bw: 600, color: 20, note: '張數信 09:50' });
  assert.equal(Records.confirmValues(d1, { ...list[2], date: '2026-11-02' }).month, ''); // 測試的當起點
  assert.equal(Records.confirmValues(d1, { ...list[0], date: '2027-01-01' }).month, '2026-12');
  assert.equal(Records.confirmValues(d1, list[1]).color, '');

  // 確認了（抄表裡有這台、同一天的，張數改過也算）：不再列
  add('readings', { device: '26-0001', date: '2026-11-01', month: '2026-10', bw: 601 });
  assert.deepEqual(rows().map(r => r[1]), ['B2', 'Z9']);
  assert.equal(Records.toConfirm(d1), null);
});

test('業務員新增抄表、保養時，張數比這台上一次少就存不了（管理員照樣只提醒）；打開舊的那筆不擋', () => {
  for (const sales of [false, true]) {
    const { add, field } = app({ sales });
    add('devices', { code: '26-0001', name: '#1001' });
    add('readings', { device: '26-0001', date: '2026-10-01', bw: 1000, color: 50 });
    const msg = sales ? '比上一次（1,000，10/01）少，請再確認；真的沒錯請找管理員' : '';
    const v = { device: '26-0001', date: '2026-10-11', bw: '900', color: '60' };
    assert.equal(field('readings', 'bw').check(v), msg);
    assert.equal(field('readings', 'color').check(v), '');
    assert.equal(field('readings', 'bw').check({ ...v, bw: '1000' }), '');
    assert.equal(field('readings', 'bw').check({ ...v, id: 'x' }), ''); // 打開舊的那筆（只能寫回報）
    assert.equal(field('maintenance', 'bw').check({ device: '26-0001', date: '2026-10-11', bw: '10' }), msg);
  }
});

test('抄表、保養卡片最下面一行：有業務員回報時寫回報（橘字），不然寫備註第一行和是誰輸入的', () => {
  const { Records, field } = app();
  assert.deepEqual(plain(Records.workLine({ note: '換紙匣', by: '阿明', report: '阿明：張數打錯\n應該是 42,460' })), { text: '回報：阿明：張數打錯', warn: true });
  assert.deepEqual(plain(Records.workLine({ note: '換紙匣\n第二行', by: '阿明', report: '' })), { text: '換紙匣・阿明 輸入', warn: false });
  assert.deepEqual(plain(Records.workLine({ note: '', by: '阿明' })), { text: '阿明 輸入', warn: false });
  assert.equal(Records.workLine({ note: '', by: '' }), null);
  // 業務員回報：管理員有寫的才出現（清空後藏起來）；輸入的人表單上不出現
  assert.equal(field('readings', 'report').showIf({ report: '' }), false);
  assert.equal(field('readings', 'report').showIf({ report: '阿明：x' }), true);
  assert.equal(field('maintenance', 'by').hidden, true);
});

test('表單的順序（formOrder）：寫的欄位都有、不重複；新增時不出現停用、以前的名字、提前結束日', () => {
  const { SCHEMAS, field } = app();
  Object.entries(SCHEMAS).forEach(([t, s]) => {
    const keys = [...s.fields, ...(s.extra || [])].map(f => f.key);
    (s.formOrder || []).forEach(k => assert.ok(keys.includes(k), `${t} 的 formOrder 沒有 ${k}`));
    assert.equal(new Set(s.formOrder || []).size, (s.formOrder || []).length, `${t} 的 formOrder 重複`);
  });
  [['locations', 'disabled'], ['locations', 'oldNames'], ['contracts', 'earlyEnd'], ['vendors', 'disabled'], ['statuses', 'disabled'], ['options', 'disabled']]
    .forEach(([t, k]) => {
      assert.equal(field(t, k).showIf({ id: null }), false, `${t}.${k} 新增時`);
      assert.equal(field(t, k).showIf({ id: 'x' }), true, `${t}.${k} 編輯時`);
    });
});

test('不同欄位寫一樣的字只寫一次：設備名稱、序號', () => {
  const { Records, Refs, add } = app();
  // 平常的樣子不變
  const d = { model: 'IMC6000', name: '#1001', serial: '3235R279595' };
  assert.equal(Records.label(d), 'IMC6000 #1001');
  assert.equal(Records.fullLabel(d), 'IMC6000 #1001 · 3235R279595');
  // 名稱打成機型、序號（大小寫、前後空白不一樣也算）
  assert.equal(Records.label({ model: 'IMC3500', name: 'IMC3500' }), 'IMC3500');
  assert.equal(Records.label({ model: 'IMC3500', name: ' imc3500 ' }), 'IMC3500');
  assert.equal(Records.fullLabel({ model: 'IMC3500', name: '3101R', serial: '3101R' }), 'IMC3500 3101R');
  assert.equal(Records.fullLabel({ model: 'IMC3500', name: 'IMC3500', serial: '3101R' }), 'IMC3500 · 3101R');
  // 都沒填時照舊寫編號
  assert.equal(Records.label({ code: 'D0001' }), 'D0001');
  assert.equal(Records.fullLabel({ code: 'D0001', serial: '3101R' }), 'D0001 · 3101R');
  // 選設備的下拉選單：有位置時小字寫機型、名稱、序號；沒位置時機型、名稱已經寫在上面，小字只寫序號
  add('locations', { code: 'L0001', name: '大華貿易 3F' });
  const on = add('devices', { code: 'D0001', model: 'IMC6000', name: '#1001', serial: '3235R', location: 'L0001' });
  const off = add('devices', { code: 'D0002', model: 'IMC3500', name: '#2037', serial: '3101R' });
  assert.equal(Refs.sub('devices', on), 'IMC6000 #1001 · 3235R');
  assert.equal(Refs.sub('devices', off), '3101R');
});

test('不同欄位寫一樣的字只寫一次：人員', () => {
  const { Refs, SCHEMAS, add } = app();
  const card = SCHEMAS.people.card.sub;
  const person = rec => add('people', { name: `人員${Math.random()}`, ...rec });
  // 清單的小字：勾了業務員又寫職稱業務員
  assert.equal(Refs.sub('people', person({ jobTitle: '業務員', dept: '業務部', sales: true })), '業務員 · 業務部');
  assert.equal(Refs.sub('people', person({ jobTitle: '業務', dept: '業務', sales: false })), '業務');
  assert.equal(Refs.sub('people', person({ jobTitle: '資深業務員', dept: '業務部', sales: true })), '資深業務員 · 業務部 · 業務員');
  assert.equal(Refs.sub('people', person({ sales: false })), '');
  // 人員頁的卡片：業務員只寫一次，職稱寫了就不加標籤；職稱沒寫的靠標籤看出來
  const shown = rec => { const r = person(rec); return [card(r), SCHEMAS.people.card.tag(r)]; };
  assert.deepEqual(shown({ jobTitle: '業務員', dept: '業務部', sales: true }), ['業務員 · 業務部', '']);
  assert.deepEqual(shown({ jobTitle: '業務員', dept: '業務部', sales: false }), ['業務員 · 業務部', '']);
  assert.deepEqual(shown({ jobTitle: ' 業務員 ', sales: true }), ['業務員', '']);
  assert.deepEqual(shown({ jobTitle: '資深業務員', dept: '業務部', sales: true }), ['資深業務員 · 業務部', '業務員']);
  assert.deepEqual(shown({ dept: '業務部', sales: true }), ['業務部', '業務員']);
  assert.deepEqual(shown({ jobTitle: '業務', dept: '業務', sales: false }), ['業務', '']);
});
