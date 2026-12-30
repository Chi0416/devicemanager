// 資料表的欄位定義（除了 optional 的欄位，全部必填）
//   type:        date | month | text | number | url | email | tel（網址、Email、電話都存成文字，表單上換成對應的鍵盤）
//                month（月份）：存 2026-09，試算表上是文字 2026/09，表單上是年月的選單
//                ref（從清單選，存的是名字）：ref 是哪張表（statuses、options、people、vendors、devices、locations、customers）；
//                     options 另外寫 list（類別、品牌…）
//                     紀錄的「設備」欄也是 ref：存設備編號（devices 的 target 見下面）；位置存位置編號（locations）
//                     many：可以選好幾個，存成「L0001、L0002」（合約的位置）
//                     rank：下拉選單先依它排（數字小的在前），同一級再照平常的排法；rank() 回傳 (一項) → 數字
//                           每次列選單時呼叫一次，先算好要用的（異動的新位置：空的位置在最上面）
//                     only：下拉選單依表單填的內容只列一部分：only(values) 回傳 (一項) → true/false，不用篩時回傳 null（異動依類型）
//                     onlyNote：打了一項沒列出來的名字時，選單裡寫為什麼：onlyNote(values) 回傳文字
//                     noAdd：這一欄的下拉選單不能「＋ 新增」（位置的業務員：要先到人員勾業務員）
//                multi（可以複選）：choices 是選項，存成「甲、乙」；choices 可以是函式：choices(這一筆（新增時是 null）) 回傳選項（設備的選配件，從清單來）
//                     rows：不管幾個選項都一排 3 個（選項的多少會變的）
//                flag（勾選）：存 true／false，試算表上是核取方塊
//   optional:    可以空白
//   format:      列表卡片上的顯示方式
//   digits:      數字顯示時最少的小數位數
//   full:        表單中佔滿整列（預設半列）
//   tight:       表單上字距縮一點（主機板號碼 15 碼在半格裡放得下）
//   section:     表單裡從這個欄位開始的一段的小標題（基本資料、機器識別…）；照表單上的順序（formOrder）算；一段的欄位全部藏起來時小標題也藏
//   formLabel:   表單上的名稱和試算表的標題不一樣時（紀錄的設備欄：試算表寫「設備」，表單上寫「位置」，異動寫「原位置」）
//   placeholder: 從清單選的欄位裡的灰字，沒有時寫「選擇或搜尋」
//   hidden:      表單上不顯示，由 calc 填好（異動的原位置）
//   multiline:   表單上是可以換行的大格子（備註）
//   upper:       存檔時英文字母轉大寫（員工編號、序號）
//   auto:        系統自己產生、不能改（設備的編號）：auto(這一筆) 回傳新的值；新增時存檔才給，給了就不會變
//   keep:        連續新增時保留該欄的值（一次買好幾台時，類別、品牌、購買日期不用重填）
//                可以是函式：keep(values) 為 true 時才留（設備的位置：倉庫才留）
//   default:     新增時預先填入的值；可以是函式（設備的位置：第一個倉庫）
//   hint:        顯示在表單欄位下方的說明；可以是函式：hint(這一筆（新增時是 null）)
//   note:        依表單目前填的內容，顯示在欄位下方的提醒：note(values) 回傳文字或 { text, warn }，不用提醒時回傳空字串
//                values 是各欄位目前填的內容，另外 values.id 是正在編輯的那一筆的 id（新增時是 null）
//                位置先留好，沒有提醒時也空著（提醒出現時表單不會跳）；文字要放得進 noteLines 行，多的會被截掉
//   noteLines:   提醒留幾行（預設 1；張數的「上次…／使用量…」是 2 行，用 \n 換行；0 是不留位置，字多時自己換行：表單最後一格的核對配件）
//   clean:       存檔前整理打的字：clean(打的字, values) 回傳要存的值（主機板號碼補上 RNP、轉大寫；機型轉大寫）
//                清單的名字：下拉選單的「＋ 新增」也照它整理（見 refs.js 的 quickAdd）
//   calc:        依表單目前填的內容先填好：calc(values) 回傳要填的值，沒有時回傳空字串
//   calcOver:    算出來的值變了時，calcOver(values) 為 true 就連自己填的也換掉（切到撤機時，新位置還是客戶的）
//                只在依的欄位改了、算出來的值跟著變時才填；欄位空白、或還是上次填的值時才換，自己改過的不蓋掉（見 form.js）
//   lock:        舊資料不能在表單上改的原因：lock(這一筆) 回傳說明（有異動的設備，位置要新增異動），可以改時回傳空字串
//   shown:       畫面上寫的字依其他欄位算的：shown(values)（異動的原位置寫那天機器在哪裡）；回傳空字串時照平常的寫法
//                從清單選的欄位選好後、不能改的欄位都照它寫
//   check:       存檔時和其他欄位一起檢查：check(values) 回傳錯誤（寫在這一格下面、不存），沒問題時回傳空字串
//   showIf:      依其他欄位才出現：showIf(values) 為 false 時藏起來（選項的世代只有機型有）
//   caps:        手機鍵盤預設大寫（編號、序號常有英文字母）
//   suggest:     表單下方的快選按鈕（預設值 + 最近輸入過的值），只是提示，不限制；有預設值時試算表也有下拉選單
//   select:      有 toggle 的欄位在表單上改成下拉選單，不佔位置（合約的稅別、行政狀態）
//   toggle:      表單上改成左右切換的按鈕（有 toggle 時不顯示 suggest 的快選按鈕）：[{ value, label, tone, match }]
//                value 是存的值；tone 是顏色（列表上的標籤也用這個顏色）；match 是認得的寫法（試算表手打的字）
//   was:         這個欄位以前在試算表上的標題（改名前），讀得到舊標題的試算表，同步時改成新標題
//   （資料表）title:     頁面標題，也是試算表的分頁名稱
//   （資料表）formTitle: 表單標題用的名稱，沒有時用 title；可以是函式：formTitle(這一筆或新增時帶入的值)（選項寫清單的名稱）
//   （資料表）formOrder: 表單上先排的欄位（其他照 fields 的順序）；試算表照 fields 的順序（後來加的欄位試算表上排在最後，表單上照這裡排）
//                       表單的排法：常填的在上面、系統自己記的在下面；自動帶的跟在它依的欄位後面；同一組的放在一起，長的表單加小標題（section）；
//                       停用放最後，新增時不出現（showIf: v => !!v.id）
//   （資料表）describe:  一筆資料的簡短說明（儲存後的提示、提醒裡用）：describe(列)；沒有時用 card 的編號、名稱、標籤
//   （資料表）unit:      筆數的單位（「3 台設備」），被清單引用時的說明用
//   （資料表）card:      列表卡片：code 灰色小字、title 名稱（可以是函式：title(列)）、sub(列) 名稱下面一行小字（subLines 最多幾行）、badge 標籤、primary 右上角、
//                       head(列) 名稱上面一排灰字，有 head 時標籤放在那一排的右邊、
//                       side(列) sub 那一行的右邊（標籤下面）：{ text, tone } 或 null，tone 是 fresh 綠字／old 橘字
//                       grid 卡片下方的欄位（沒有時列出其餘全部）
//   （資料表）table:     電腦版改成表格時的欄位（沒有時電腦版也是卡片），寫法見 list.js
//   （資料表）status:    沒有 badge 時的標籤：status(列) 回傳 { label, cls } 或 null（目前的合約、已拆除）
//   （資料表）statusHead: 放在詳情裡時，標籤寫在日期旁邊、有標籤的卡片藍框；紀錄的頁留在卡片上（合約，見 list.js）
//   （資料表）note:      卡片最下面的一行：note(列) 回傳 { text, warn } 或 null
//   （資料表）period:    依日期篩選與分組：{ key, unit: 'month' | 'day', label }，新到舊；沒有時依 order 或 sort 排序
//                       date(列)：日期要算的時候（合約：開始日空白照簽約日），沒有時是 key 那一欄
//                       fallback：key 空白時照哪個欄位排（抄表：結算月份空白的照抄表日期）；emptyHead：空白的那一組的標題
//   （資料表）order:     沒有 period 時的排序：order(a, b)，和陣列的 sort 一樣
//   （資料表）sort:      沒有 period、order 時的排序欄位（由小到大）
//   （資料表）filter:    列表上方的篩選按鈕（依這個欄位：toggle 的選項，或從清單選的欄位的清單，例如狀態）
//                       也可以是算出來的：{ label, toggle: [{ value, label, tone }], of(列) 回傳 value 或空字串 }（維修的待補）
//   （資料表）groups:    可以選的分組方式：[[欄位, 名稱]]
//   （資料表）search:    搜尋框找哪些欄位；沒有時找 card 的 code 和 title
//   （資料表）searchText: 另外讓搜尋找得到的字：searchText(列)（紀錄的設備名稱、位置）
//   （資料表）searchHint: 搜尋框裡的灰字；沒有時寫 search 前兩個欄位
//   （資料表）unique:    不能和其他筆重複的欄位組合：[[欄位, …], …]；全部空白的不算
//   （資料表）uniqueMsg: 重複時的提醒：uniqueMsg(已經有的那一筆, 欄位組合) 回傳文字
//   （資料表）noList:    不用 list.js 的列表（選項、廠商在設定的「清單」裡管理，見 lists.js；人員有自己的一頁，見 people.js）
//   （資料表）target:    被其他表的 ref 欄位引用（見 refs.js）：
//                       name 名字的欄位；group 分清單的欄位（options 的 list）
//                       active(列) 會不會出現在下拉選單；sub(列) 下拉選單裡名字後面的小字；off 停用時的標籤
//                       pickSub(列) 下拉選單裡的小字要和 sub 不一樣時（人員：清單寫職稱、部門、業務員，下拉選單只寫部門）
//                       order 排序的欄位（數字小的在前，沒有時依名字排）；tone(列) 標籤的顏色（狀態）
//                       label(列) 下拉選單和欄位上顯示的字，和存的名字不一樣時（設備：顯示位置、存編號；位置：顯示名稱、存編號）
//                         有 label 的不列在「不在清單裡」（存的是編號，不能用打的字加進清單），下拉選單依 label 排
//                       addAs 下拉選單裡「＋ 新增」時打的字放在哪個欄位（位置：名稱；沒有時放 name 的欄位）
//                       also(列) 下拉選單裡打字時另外找得到的字（位置：以前的名字）
//                       removeHint 有人在用、不能刪除時的建議
//                       noAdd 下拉選單裡不能「＋ 新增」、不列在「不在清單裡」（設備：紀錄的設備欄只能選已經有的設備）
//                       cascade 刪除時連同用到它的紀錄一起處理（先問），不是擋下來：true 是全部（設備），或列出哪幾張表（位置：合約）
//                         可以選好幾個的欄位還寫了別的（合約還有別的位置），只拿掉這一個；其他的整筆刪（見 refs.js 的 removeAlong）
//                       cascadeHint 連同處理時，刪除說明最後的建議
//   （資料表）copy:      編輯時表單下面的「以這筆為底新增」按鈕（合約的「重新簽約」）：
//                       { label 按鈕上的字, keys 帶過去的欄位, watch 改了這些欄位時 note 變橘色, note 按鈕下面的說明 }
//   （資料表）action:    編輯時表單下面另一個按鈕（和 copy 同一個位置，人員的「複製邀請連結」）：
//                       { key, label 按鈕上的字, show(這一筆) 要不要出現, note(這一筆) 按鈕下面的說明 }；按了交給 app.js（Form.init 的 action）
//   hqOnly:    管理員不能改、只有總部能改的欄位：hqOnly(這一筆，新增時是 null) 為 true 時只顯示（人員的登入權限）
//   （資料表）removeBlock: 不能刪的原因：removeBlock(這一筆)，可以刪時是空字串
//   （資料表）history:   編輯時表單最下面的修改紀錄：history(這一筆) 回傳 [{ date, text }]
//   （資料表）readOnly:  只能看：沒有新增按鈕，打開一筆時全部只顯示，沒有儲存、刪除（手冊，資料只從試算表來）
//   （資料表）once:      新增時沒有「儲存，再新增一筆」（異動、抄表、翻新、合約：一次一筆，連續輸入很容易同一台機器多存一筆）
//   （資料表）next:      新增好按「儲存」後接著打開的表單：next(存好的那一筆) 回傳 { table, preset, message, stress（要強調的一句，可以沒有） } 或 null（安裝、撤機後抄表）
//   （資料表）extra:     只在表單上、不是這張表的欄位（試算表沒有這一欄，設備的選配件）：寫法和 fields 一樣，formOrder 可以排它；目前只有複選
//                       extraValues(這一筆) 編輯時帶入的值；saveExtra(改之前（新增時是 null）, 改之後, { 欄位: 選了的名字 }) 存好後交給它
//   （資料表）removeNote: 按第一次刪除時，下面多寫一行：removeNote(這一筆) 回傳字或空字串（異動：同一天的抄表不會一起刪）
//   （資料表）warnAfter: 存好、刪掉之後要提醒的字（異動存完一格放了好幾台），提示換成橘色、留久一點；參數是那一筆
//   （資料表）afterSave、afterRemove: 新增、修改、刪除之後要跟著改的（異動改了，設備的位置跟著算）：
//                       afterSave(改之前（新增時是 null）, 改之後)、afterRemove(刪掉的那一筆)
//   （資料表）seed:      全新的裝置上預先放的資料（id 用 seed- 開頭，沒改過時不算這台裝置的資料，見 storage.js）
//   （資料表）intro、empty: 列表最上面的說明、還沒有資料時列表顯示的文字

// 狀態的顏色：試算表上寫中文，畫面上換成對應的樣式（見 style.css 的 .badge.blue 等）
const COLORS = [
  { value: '藍', tone: 'blue' }, { value: '紫', tone: 'purple' }, { value: '橘', tone: 'orange' },
  { value: '綠', tone: 'green' }, { value: '灰', tone: 'gray' }, { value: '紅', tone: 'red' },
];
const toneOf = color => COLORS.find(c => c.value === String(color ?? '').trim())?.tone || '';

// 預設的狀態（出租用語）；報廢不用提醒
const DEFAULT_STATUSES = [
  { name: '出租中', color: '藍' },
  { name: '庫存', color: '紫' },
  { name: '維修中', color: '橘' },
  { name: '報廢', color: '灰', quiet: true },
];

// 只有名字的清單，都放在「選項」表，用「清單」欄分（位置以前也在這裡，2026-10-11 搬到自己的「位置」表）
//   世代：機型的世代從這裡選，總覽依世代分組、照這份清單的順序；機型沒選時照型號猜（見 records.js 的 guessGen）
const OPTION_LISTS = ['類別', '品牌', '機型', '世代', '保養項目', '選配件'];
// 可以自己排順序的清單（設定 → 清單 →「排序」，按住 ≡ 拖拉）；其他的依名字排（品牌）
const SORTED_LISTS = ['類別', '機型', '世代', '保養項目', '選配件'];
// 機型存大寫（imc6000 → IMC6000）；其他清單照打的存（品牌 Ricoh）
const cleanOption = (v, values) => (values.list === '機型' ? U.toHalf(v).toUpperCase() : v);
// 預設項目（沒改過時不算這台裝置的資料），照寫的順序排；id 的開頭：類別是 seed-1…，其他加上清單的代號
const DEFAULT_OPTIONS = [
  { list: '類別', id: '', names: ['事務機', '打卡鐘', '碎紙機'] },
  // 世代的名字和照型號猜的一樣（見 records.js 的 guessGen）；猜不到的放「其他」，不用列
  { list: '世代', id: 'gen', names: ['IM C', 'C xx04', 'C xx03', 'C xx01', 'C xx00', '黑白 MP'] },
  // 感光鼓、加熱組預設壽命 10 萬張（提前回收保養，不等故障）；碳粉空白，用這個客戶的平均
  { list: '保養項目', id: 'mt', names: ['碳粉 K', '碳粉 C', '碳粉 M', '碳粉 Y', '感光鼓', '加熱組', '廢粉盒', '清潔保養'],
    extra: { 感光鼓: { life: 100000 }, 加熱組: { life: 100000 } } },
  { list: '選配件', id: 'part', names: ['送紙匣', '裝訂器', '傳真卡', '底座'] },
];

// 故障代碼存大寫、去掉空格（sc 542 → SC542），維修和手冊才對得起來
const cleanFault = v => U.toHalf(v).replace(/\s+/g, '').toUpperCase();
// 左右切換的選項：[{ value, tone }] → toggle 的寫法
const toggleOf = list => list.map(o => ({ value: o.value, label: o.value, tone: o.tone, match: new RegExp(`^${o.value}$`) }));
// 合約的行政狀態：行政手動切換，報表照它分；到期提醒、目前的合約照日期算，例外：作廢不算目前的合約，合約完成過了到期日算結束，結案的不提醒到期（見 records.js）
const CONTRACT_STATUS = [
  { value: '洽談中', tone: 'purple' }, { value: '生效中', tone: 'blue' }, { value: '合約完成', tone: 'green' }, { value: '免簽', tone: 'gray' },
  { value: '不扣款', tone: 'gray' }, { value: '退租', tone: 'orange' }, { value: '作廢', tone: 'red' },
];
const TAX_TYPES = [{ value: '含稅', tone: '' }, { value: '稅外加', tone: '' }, { value: '不計稅', tone: '' }]; // 合約的稅別
const MOVE_TYPES = [{ value: '安裝', tone: 'blue' }, { value: '撤機', tone: 'gray' }, { value: '移機', tone: 'purple' }, { value: '其他', tone: '' }];
const COUNTRIES = [{ value: '美', tone: '' }, { value: '日', tone: '' }]; // 翻新的國別
const PAGE_KINDS = [{ value: '全部', tone: '' }, { value: '彩色', tone: '' }]; // 保養項目算哪種張數（全部＝黑白加彩色）
// 合約的抄表週期（總覽的「該抄表了」照它算，空白當每月，見 records.js 的 readingsDue）
const READ_CYCLES = ['每月', '雙月', '每季', '半年', '每年'].map(value => ({ value, tone: '' }));
// 業務員的權限（人員勾了業務員才有；新的業務員預設全部打開，見 PLAN.md 的業務員）：只能新增，不能改、不能刪
const SALES_PERMS = ['記抄表', '記保養'];

// 設備的編號：年份兩位數＋流水號四位數（26-0001），年份照購買日期，沒填購買日期用今年
//   同一年的取最大的號碼往下編；舊的、自己打的編號（NB-001）不影響
const CODE_RE = /^(\d{2})-(\d{4,})$/;
function nextDeviceCode(rec = {}) {
  const yy = String(U.parseDate(rec.buyDate ?? '') || U.today()).slice(2, 4);
  const max = Store.list('devices').reduce((n, r) => {
    const m = String(r.code ?? '').match(CODE_RE);
    return m && m[1] === yy ? Math.max(n, Number(m[2])) : n;
  }, 0);
  return `${yy}-${String(max + 1).padStart(4, '0')}`;
}

// 位置的編號：L＋流水號四位數（L0001），取最大的號碼往下編
const LOC_RE = /^L(\d{4,})$/;
function nextLocationCode() {
  const max = Store.list('locations').reduce((n, r) => {
    const m = String(r.code ?? '').match(LOC_RE);
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
  return `L${String(max + 1).padStart(4, '0')}`;
}

// 同步之後整理編號（見 sync.js）：
//   沒有編號的（在試算表裡手打、沒填編號的列）補上
//   系統給的編號重複了（手機和電腦都沒網路時各新增一台）：先新增的留著，後新增的換下一號
//   回傳改到的 [{ id, from, to, name }]；from 是空字串時是補上的
function fixCodes(table, re, next) {
  const out = [];
  const seen = new Set();
  // id 前段是新增的時間，照 id 排就是照新增的先後
  [...Store.list(table)].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)).forEach(r => {
    const code = String(r.code ?? '').trim();
    if (code && !(re.test(code) && seen.has(code))) {
      seen.add(code);
      return;
    }
    const to = next(r);
    Store.update(table, r.id, { code: to });
    seen.add(to);
    out.push({ id: r.id, from: code, to, name: r.name });
  });
  return out;
}
const fixDeviceCodes = () => fixCodes('devices', CODE_RE, nextDeviceCode);
const fixLocationCodes = () => fixCodes('locations', LOC_RE, nextLocationCode);

// 主機板號碼（事務機的 DNS 名稱）：RNP＋12 碼，例如 RNP123456789012
//   只打後面 12 碼也可以，存檔時補上 RNP；英文轉大寫、拿掉空白和分隔符號
//   不提醒格式：有人只打後六碼，照打的存
function cleanBoard(v) {
  const t = U.toHalf(String(v ?? '')).trim().toUpperCase().replace(/[\s:.\-]/g, '');
  return /^[0-9A-Z]{12}$/.test(t) && !t.startsWith('RNP') ? `RNP${t}` : t;
}

// 狀態清單裡排第一個的（設備的狀態帶不出庫存、出租中時用，見 records.js 的 deviceStatus）
const firstStatus = () => Refs.items(SCHEMAS.devices.fields.find(f => f.key === 'status'))[0]?.name ?? '';
// 新增設備時預設的位置：選單裡排第一個的倉庫；沒有倉庫時空白
const firstStock = () => Refs.items(SCHEMAS.devices.fields.find(f => f.key === 'location')).find(p => p.stock)?.code ?? '';
// 這個狀態要不要提醒（報廢、遺失這類勾了「不用提醒」的不提醒）
const quietStatus = name => !!Refs.find(SCHEMAS.devices.fields.find(f => f.key === 'status'), name)?.quiet;

// 保固：快到期（30 天內）標色，過期寫出來；不用提醒的狀態（報廢）不寫
const WARRANTY_SOON = 30;
function warrantyNote(r) {
  if (!r.warranty || quietStatus(r.status)) return null;
  const days = Math.round((Date.parse(r.warranty) - Date.parse(U.today())) / 86400000);
  const date = U.fmtDate(r.warranty);
  if (days < 0) return { text: `保固已過期（${date}）`, warn: false };
  if (days <= WARRANTY_SOON) return { text: days ? `保固剩 ${days} 天（${date}）` : `保固今天到期（${date}）`, warn: true };
  return { text: `保固到 ${date}`, warn: false };
}

// 停用的選項、廠商；離職日已經過了的人員
const notDisabled = r => !r.disabled;
const stillHere = r => !r.leaveDate || r.leaveDate > U.today();
// 人員：可以登入的（業務員、管理員）；現在登入的是管理員，不是總部（欄位的 hqOnly 不能改）
const canLogin = r => !!(r?.sales || r?.edit);
const onlyHq = () => typeof Sync !== 'undefined' && Sync.isEditor();

// 紀錄（異動、合約、抄表、保養、翻新、選配件）共用的欄位；計算見 records.js
//   設備：存設備編號（24-0001）；表單上寫「位置」，打位置找設備（一個位置放一台），下面寫編號和名稱
//   選好後寫那天機器在哪裡（撤機那天的抄表寫原來的客戶，不是剛撤回的倉庫）
const deviceField = (more = {}) => ({
  key: 'device', label: '設備', formLabel: '位置', placeholder: '打位置找設備', type: 'ref', ref: 'devices', full: true,
  note: v => Records.deviceNote(v.device), shown: v => (v.date ? Records.placeName(Records.locationAt(v.device, v.date)) : ''), ...more,
});
const dateField = (key, label, more = {}) => ({ key, label, type: 'date', default: () => U.today(), ...more });
const noteField = () => ({ key: 'note', label: '備註', type: 'text', optional: true, full: true, multiline: true });
// 張數：下面寫上一次的張數和使用量，比上一次少時提醒
//   業務員打的張數比這台上一次少時存不了（見 records.js 的 countCheck）
const countField = (key, label, more = {}) => ({
  key, label, type: 'number', optional: true, note: v => Records.countNote(v, key), noteLines: 2, check: v => Records.countCheck(v, key), ...more,
});
// 抄表、保養的「輸入的人」：業務員送的，總部的程式填他的名字（App 不填，表單上不出現）
const byField = () => ({ key: 'by', label: '輸入的人', type: 'text', optional: true, hidden: true });
// 「業務員回報」：業務員打開一筆抄表、保養，只能寫這一格（其他都不能改），送到總部時前面加他的名字；
//   管理員處理好後清空（有寫的才出現，提醒見 app.js 的 checkReports）；業務員新增時不出現
const reportField = () => ({
  key: 'report', label: '業務員回報', type: 'text', optional: true, full: true, multiline: true,
  hint: '業務員寫哪裡有問題，管理員會收到；管理員處理好後清空',
  showIf: v => (typeof Sync !== 'undefined' && Sync.isSales() ? !!v.id : !!String(v.report ?? '').trim()),
});
// 紀錄列表上方選月份；同一個月裡照日期排，新的在上面（同一天的照新增的先後）
const recordMonth = key => ({ key, unit: 'month', label: '月份', then: key });
// 表格裡位置、設備那一格（和卡片最上面那一排一樣，見 records.js 的 recordCells）
const cellOf = (r, label, table = 'readings') => {
  const c = Records.recordCells(table, r).find(x => x.label === label);
  return c ? { text: c.value, warn: c.warn } : '';
};
// 抄表、保養表格的張數：use 使用量、count 計數器；算不出來的寫「—」，比上次少橘字（和卡片一樣，見 records.js 的 readingCols、workCols）
const countOf = (r, label, k, cols = Records.readingCols) => {
  const c = cols(r).find(x => x.label === label);
  if (!c || c[k] === '—') return '';
  return k === 'use' ? { text: c.use, warn: c.tone === 'warn' } : c.count;
};

// 合約表格的備註：狀態異常寫原因；不然寫紙本還沒簽回、抄表週期和日期
const contractRemark = r => {
  const issue = Records.contractIssue(r);
  if (issue) return { text: issue, warn: true };
  const out = Records.contractOutText(r);
  const read = [r.cycle, Records.firstLine(r.readDay)].filter(Boolean).join(' ');
  return { text: [out?.text, read && `抄表 ${read}`].filter(Boolean).join('・'), warn: !!out?.warn };
};

// 位置：存位置編號（L0001），畫面上寫名稱（見 records.js 的 placeName）
const placeField = (key, label, more = {}) => ({
  key, label, type: 'ref', ref: 'locations', format: v => Records.placeName(v), ...more,
});

const SCHEMAS = {
  //   編號（24-0001）是系統用來對紀錄的，畫面上不顯示；認機器看「機型＋名稱」（名稱填機身號碼 #1234）
  devices: {
    title: '設備',
    unit: '台設備',
    order: (a, b) => Records.deviceOrder(a, b), // 照機型清單的順序，同一個機型依名稱
    filter: 'status',
    groups: [['category', '類別'], ['model', '機型'], ['keeper', '保管人']],
    search: ['serial', 'name', 'brand', 'model', 'board', 'keeper'],
    searchText: r => Records.placeText(r.location),
    searchHint: '搜尋序號、名稱或位置',
    // 標題寫機型＋名稱（IMC6000 #1001），下面一行寫機器序號（查機器、印紀錄時最常用）
    //   序號那一行的右邊（狀態標籤下面）寫最新回報多久以前（今天 08:30、5 天前）；沒回報過的不寫（見 records.js 的 reportNote）
    card: { title: r => Records.label(r), sub: r => (r.serial ? `序號 ${r.serial}` : ''), side: r => Records.reportNote(r), badge: 'status', grid: ['location', 'keeper'] },
    // 電腦版的表格：卡片上的都有，再加保固（卡片最下面那一行）
    table: [
      { label: '設備', text: r => Records.label(r), main: true },
      { key: 'serial' },
      { key: 'location', clip: true },
      { key: 'keeper' },
      { label: '狀態', tag: true },
      { label: '最新回報', text: r => Records.reportNote(r) },
      { label: '保固', text: r => warrantyNote(r) },
    ],
    // 表單上：類別、品牌、機型、名稱（卡片寫機型＋名稱，名稱的提醒要先選機型）；狀態跟著位置帶，放在位置後面
    formOrder: ['code', 'category', 'brand', 'model', 'name', 'serial', 'board', 'location', 'status', 'keeper', 'buyDate', 'price', 'vendor', 'warranty', 'parts'],
    note: warrantyNote,
    describe: r => Records.label(r),
    unique: [['code'], ['board']],
    uniqueMsg: (dup, keys) => (keys[0] === 'board'
      ? `這個主機板號碼已經用在 ${Records.label(dup)}`
      : `編號 ${dup.code} 已經用過了（${Records.label(dup)}）`),
    // 紀錄的「設備」欄從這裡選：顯示位置、存編號（沒填位置的顯示機型＋名稱）；刪除設備時連同它的紀錄一起刪（見 form.js）
    // 業務員模式：選單只列放在他位置的（以前放過、已經搬走的不列，見 records.js 的 isShown）
    //   小字寫機型、名稱、序號；沒填位置的機型、名稱已經寫在上面，小字只寫序號
    target: { name: 'code', label: r => Records.placeName(r.location) || Records.label(r), sub: r => (Records.placeName(r.location) ? Records.fullLabel(r) : Records.serialOf(r)), noAdd: true, cascade: true,
      cascadeHint: '不再使用的話，建議把狀態改成「報廢」，紀錄會留著。', active: r => Records.isShown(r) },
    empty: '還沒有設備<br>點右上角「＋ 新增」開始記錄',
    // 選配件：一排按鈕，選了什麼就是這台目前裝什麼；存在選配件那張表，設備表沒有這一欄（見 records.js 的 saveDeviceParts）
    extra: [{ key: 'parts', label: '選配件', type: 'multi', choices: d => Records.partChoices(d), rows: true, optional: true, full: true, keep: true,
      section: '選配件', hint: d => Records.partsHint(d) }],
    extraValues: d => ({ parts: Records.partNames(d).join('、') }),
    saveExtra: (before, after, extra) => Records.saveDeviceParts(before, after, extra.parts),
    fields: [
      // 年份照購買日期（沒填用今年），給了就不會變；表單上不顯示
      { key: 'code',     label: '編號',     type: 'text', auto: nextDeviceCode, hidden: true, section: '基本資料' },
      // 機身號碼（#1234）；可以空白（卡片寫機型，沒有機型時寫編號）；同機型已經有一樣的名稱時提醒（還是可以存）
      { key: 'name',     label: '名稱',     type: 'text', optional: true, note: v => Records.nameNote(v) },
      // 跟著位置帶：倉庫帶庫存、客戶的位置帶出租中；自己改過的不蓋掉
      { key: 'status',   label: '狀態',     type: 'ref', ref: 'statuses', calc: v => Records.deviceStatus(v) },
      { key: 'category', label: '類別',     type: 'ref', ref: 'options', list: '類別', optional: true, keep: true },
      { key: 'brand',    label: '品牌',     type: 'ref', ref: 'options', list: '品牌', optional: true, keep: true },
      // 機型從清單選，清單的順序就是總覽的順序（以前叫「型號」，是自己打的字）
      { key: 'model',    label: '機型',     was: ['型號'], type: 'ref', ref: 'options', list: '機型', optional: true, keep: true, caps: true },
      { key: 'serial',   label: '序號',     type: 'text', optional: true, caps: true, upper: true, section: '機器識別' },
      { key: 'board',    label: '主機板號碼', type: 'text', optional: true, caps: true, tight: true, clean: cleanBoard },
      // 有異動之後，位置＝最新一筆異動的新位置（見 records.js），表單上只顯示；那裡已經有別台機器時不能存（倉庫可以）
      // 新增時先放倉庫（剛買的機器）；連續新增時，倉庫才留著（客戶的位置一格一台）
      placeField('location', '位置', { optional: true, default: () => firstStock(), keep: v => Records.isStock(v.location), section: '放置與保管',
        lock: r => (Records.hasMoves(r.code) ? '要換位置請新增異動' : ''), note: v => Records.slotNote(v.location, v.code), check: v => Records.deviceSlotCheck(v) }),
      { key: 'keeper',   label: '保管人',   type: 'ref', ref: 'people', optional: true },
      { key: 'buyDate',  label: '購買日期', type: 'date', optional: true, keep: true, section: '購買與保固' },
      { key: 'price',    label: '購買金額', type: 'number', optional: true, keep: true },
      { key: 'vendor',   label: '購買廠商', type: 'ref', ref: 'vendors', optional: true, keep: true },
      { key: 'warranty', label: '保固到期', type: 'date', optional: true, keep: true },
      { key: 'link',     label: '連結',     type: 'url', optional: true, full: true, hint: '照片、說明書或雲端硬碟資料夾的網址', section: '其他' },
      { key: 'note',     label: '備註',     type: 'text', optional: true, full: true, multiline: true },
    ],
  },

  // 位置：擺一台機器的一格（「大華公司 3F」），同一格同時只放一台，新增時擋（見 records.js 的 slotCheck）；倉庫、維修中心勾「倉庫」，可以放好幾台（見 PLAN.md 第 4-3 節）
  //   編號（L0001）系統給的、不會變：設備、異動、合約存的都是編號，畫面上只顯示名稱
  //   改名時舊名字自動加一行到「以前的名字」（records.js 的 keepOldName）；搜尋時以前的名字也找得到
  locations: {
    title: '位置',
    unit: '個位置',
    noList: true,
    // 表單上：先選客戶（業務員跟著帶），再寫名稱、地址；倉庫很少新增，放在下面；停用、以前的名字只有編輯時有
    formOrder: ['code', 'customer', 'name', 'address', 'sales', 'note', 'stock', 'disabled', 'oldNames'],
    // 刪除：放著、放過設備的（設備、異動用到）擋下來，先刪設備；合約一起刪，寫了別的位置的只拿掉這一個
    target: { name: 'code', addAs: 'name', label: r => r.name || r.code, sub: r => Records.placeSub(r), also: r => r.oldNames,
      active: notDisabled, off: '停用', cascade: ['contracts'],
      removeHint: '要刪的話，先刪掉放過這裡的設備；不再使用的話，可以勾「停用」',
      cascadeHint: '不再使用的話，可以勾「停用」，合約會留著。' },
    unique: [['code'], ['name']],
    uniqueMsg: (dup, keys) => (keys[0] === 'name' ? `已經有「${dup.name}」了` : `編號 ${dup.code} 已經用過了`),
    describe: r => r.name,
    afterSave: (before, after) => Records.keepOldName(before, after),
    fields: [
      { key: 'code',     label: '編號',       type: 'text', auto: nextLocationCode, hidden: true },
      { key: 'name',     label: '名稱',       type: 'text', full: true, hint: '寫到分得出是哪一格，例如「大華公司 3F」' },
      { key: 'oldNames', label: '以前的名字', type: 'text', optional: true, full: true, multiline: true, hint: '改名時自動記下來', showIf: v => !!v.id },
      // 還放著兩台以上的不能取消（先撤到剩一台）
      { key: 'stock',    label: '倉庫',       type: 'flag', optional: true, hint: '倉庫、維修中心這類，可以放好幾台', check: v => Records.stockCheck(v) },
      // 客戶：存客戶名稱；兩個位置以上的客戶在位置頁合成一張卡片（見 places.js）；倉庫沒有這一格
      { key: 'customer', label: '客戶',       type: 'ref', ref: 'customers', optional: true, full: true, showIf: v => v.stock !== 'true' },
      // 負責的業務員：只列勾了業務員的人員；選了客戶時先帶客戶的主要業務員（自己改過的不蓋掉）；倉庫只有管理員看，不用填
      { key: 'sales',    label: '業務員',     type: 'ref', ref: 'people', optional: true, full: true, noAdd: true, showIf: v => v.stock !== 'true',
        only: () => p => !!p.sales, onlyNote: () => '沒有勾「業務員」，先到人員勾', check: v => Records.salesCheck(v),
        calc: v => (v.stock === 'true' ? '' : Records.customerSales(v.customer)) },
      { key: 'address',  label: '地址',       type: 'text', optional: true, full: true },
      // 還放著機器的不能停用（先撤機）
      { key: 'disabled', label: '停用',       type: 'flag', optional: true, hint: '不會出現在選單裡，已經用到的資料照常顯示',
        showIf: v => !!v.id, check: v => Records.disableCheck(v) },
      { key: 'note',     label: '備註',       type: 'text', optional: true, full: true, multiline: true },
    ],
  },

  // 客戶：位置歸到客戶底下（一間學校好幾個位置）；點了打開客戶詳情（見 detail.js 的 Customer）
  //   位置的「客戶」存客戶名稱（跟人員一樣，改名時位置跟著改）
  //   主要業務員：主要接洽的人，位置選了這個客戶時業務員先帶他；業務員看得到哪些機器還是照位置的業務員
  //   母公司：集團旗下各自有統編、地址的公司，只分一層（見 records.js 的 parentCheck）
  //   代號：自己填（例如會計系統的客戶代號），有填的話不能重複；客戶卡片、詳情寫在名稱前面，搜尋找得到
  //   簡稱：查詢、口頭上講的（台積電），有填的話不能重複；畫面上照樣寫名稱，詳情看得到；搜尋、選客戶的選單打簡稱找得到
  customers: {
    title: '客戶',
    unit: '個客戶',
    noList: true,
    // 表單上：公司資料、聯絡方式、其他（主要業務員是我們這邊的人，放在後面）
    formOrder: ['name', 'short', 'code', 'taxId', 'parent', 'contact', 'phone', 'fax', 'billAddress', 'payNote', 'shipAddress', 'sales', 'note'],
    target: { name: 'name', sub: r => [r.code && `代號 ${r.code}`, r.taxId && `統編 ${r.taxId}`, r.parent && `母公司 ${r.parent}`].filter(Boolean).join(' · '),
      also: r => r.short, removeHint: '先把用到它的位置改掉' },
    unique: [['name'], ['code'], ['short']],
    uniqueMsg: (dup, keys) => (keys[0] === 'code' ? `代號 ${dup.code} 已經用過了（${dup.name}）`
      : keys[0] === 'short' ? `簡稱「${dup.short}」已經用過了（${dup.name}）` : `已經有「${dup.name}」了`),
    describe: r => r.name,
    fields: [
      { key: 'name',        label: '名稱',       type: 'text', full: true, section: '公司資料' },
      { key: 'taxId',       label: '統一編號',   type: 'tel', optional: true },
      { key: 'sales',       label: '主要業務員', type: 'ref', ref: 'people', optional: true, full: true, noAdd: true, hint: '新增位置時業務員先帶他', section: '其他',
        only: () => p => !!p.sales, onlyNote: () => '沒有勾「業務員」，先到人員勾', check: v => Records.salesCheck(v, 'customers') },
      { key: 'parent',      label: '母公司',     type: 'ref', ref: 'customers', optional: true,
        only: v => Records.parentChoices(v), onlyNote: () => '已經有母公司的不能選（只分一層）', check: v => Records.parentCheck(v) },
      { key: 'billAddress', label: '帳單地址',   type: 'text', optional: true, full: true, hint: '帳單寄母公司的，填母公司的地址' },
      { key: 'shipAddress', label: '送貨地址',   type: 'text', optional: true, full: true },
      { key: 'contact',     label: '聯絡人',     type: 'text', optional: true, section: '聯絡方式' },
      { key: 'phone',       label: '電話',       type: 'tel', optional: true },
      { key: 'fax',         label: '傳真',       type: 'tel', optional: true },
      noteField(),
      // 後來加的欄：試算表上排在最後，表單上照 formOrder
      { key: 'code',        label: '代號',       type: 'text', optional: true, caps: true, upper: true, hint: '有填的話不能重複' },
      { key: 'payNote',     label: '付款備註',   type: 'text', optional: true, full: true, multiline: true },
      { key: 'short',       label: '簡稱',       type: 'text', optional: true, hint: '查詢用，有填的話不能重複' },
    ],
  },

  // ---------- 紀錄：每一筆的「設備」欄寫設備編號（計算見 records.js） ----------
  // 異動：位置歷程，設備目前的位置＝最新一筆的新位置
  //   類型在最上面（一整列），先選類型，下面的選單只列合得上的：安裝 倉庫 → 客戶、撤機 客戶 → 倉庫、移機 客戶 → 客戶，其他不限
  //   表單上的「原位置」是打位置找設備（存設備編號），選好後寫那天機器在哪裡；編輯時鎖住（選錯機器就刪掉重新新增）
  //     存的原位置（藏起來的 from）＝前一筆的新位置，存檔、刪除後自動接上（見 records.js 的 syncLocations）
  //   新位置的選單：空的位置在最上面，再來是倉庫，最後是已經放著機器的
  //   狀態：撤機先帶庫存、安裝先帶出租中，可以改（失火選報廢、故障選維修中）；存了最新一筆時設備的狀態跟著改
  moves: {
    title: '異動',
    // 表單上：類型一整列（手機上四個按鈕才不擠），再來日期、原位置、新位置；狀態跟著類型帶，放在新位置後面；試算表照下面欄位的順序
    formOrder: ['type', 'date', 'device', 'to', 'status'],
    once: true,
    period: recordMonth('date'),
    card: { title: r => Records.moveTitle(r), badge: 'type', grid: [] },
    // 電腦版的表格：日期、設備、類型、原位置 → 新位置、備註（第一行）；不分組（大多一天一筆），照日期排，新的在上面
    table: [
      { key: 'date' },
      { label: '設備', text: r => cellOf(r, '設備', 'moves'), main: true },
      { label: '類型', tag: true },
      { key: 'from', clip: true },
      { key: 'to', clip: true },
      { label: '備註', text: r => Records.firstLine(r.note), clip: true },
    ],
    tableFlat: true,
    note: r => Records.noteLine(r.note),
    describe: r => Records.describe('moves', r),
    search: ['device', 'note'],
    searchText: r => [Records.placeText(r.from), Records.placeText(r.to), Records.deviceText(r.device)].join(' '),
    searchHint: '搜尋位置',
    afterSave: (before, after) => [...Records.syncLocations(before ? [before] : []), ...Records.applyMoveStatus(before, after)],
    // 安裝、撤機存好後接著打開抄表
    next: r => Records.readingAfterMove(r),
    afterRemove: r => Records.syncLocations([r]),
    removeNote: r => Records.moveRemoveNote(r),
    warnAfter: r => Records.crowdNote(r),
    fields: [
      deviceField({ formLabel: '原位置', only: v => Records.moveDevices(v), onlyNote: v => Records.moveDevicesNote(v),
        check: v => Records.moveDeviceCheck(v), lock: () => '選錯機器的話，刪掉這筆重新新增',
        shown: v => Records.placeName(Records.placeBefore(v.device, v.date, v.id)) }),
      // 日期打錯（比最近一筆早、在今天之後）時提醒
      dateField('date', '日期', { note: v => Records.moveDateNote(v), noteLines: 2 }),
      { key: 'type', label: '類型', type: 'text', full: true, toggle: toggleOf(MOVE_TYPES), check: v => Records.moveTypeCheck(v) },
      placeField('from', '原位置', { optional: true, hidden: true, calc: v => Records.placeBefore(v.device, v.date, v.id) }),
      // 一格一台：新增時那天那裡已經有別台機器不能存，換機先撤再裝（同一天可以）；改舊的不擋，存完提醒；撤機、安裝時提醒合約
      // 撤機先帶第一個倉庫，選單只列倉庫，可以改成別的倉庫（維修中心）；切到別的類型時帶的清掉
      placeField('to', '新位置', { full: true, rank: () => Records.freeFirst(), only: v => Records.movePlaces(v),
        onlyNote: v => Records.movePlacesNote(v), check: v => Records.moveToCheck(v),
        calc: v => (String(v.type ?? '').trim() === '撤機' ? firstStock() : ''),
        calcOver: v => String(v.type ?? '').trim() === '撤機' && !Records.isStock(v.to),
        note: v => Records.moveToNote(v), noteLines: 2 }),
      { key: 'status', label: '狀態', type: 'ref', ref: 'statuses', optional: true,
        calc: v => Records.moveStatus(v), hint: '存檔後設備改成這個狀態' },
      // 撤機：機器回來時要核對哪些配件，寫在備註下面（沒有配件的不佔位置）
      { ...noteField(), note: v => Records.partsCheckNote(v), noteLines: 0 },
    ],
  },

  // 合約：綁位置、不綁機器（一次租三台是一份合約寫三個位置）；機器目前的合約＝它現在所在位置的合約，換機時不用改
  //   一個位置目前的合約：已經開始的裡面開始日最新的那一份（實際結束了的話沒有）；開始日空白照簽約日（見 records.js 的 contractStart）
  //   行政狀態：行政手動切換，報表照它分；時間的判斷照日期，例外：作廢不算目前的合約，合約完成過了到期日算結束，合約完成、退租、作廢、洽談中不提醒到期
  //   行政狀態和日期對不上的：合約頁、總覽的狀態異常（見 records.js 的 contractIssue）
  //   不簽約的客戶簽約日空白；紙本拿出去還沒簽回的只填拿走日，簽回來填了日期才算目前的合約
  //   紙本（拿走的人、拿走日、簽回日）和目前的合約分開算：機器先裝了、紙本還在外面時，開始日到了就算目前，同時繼續提醒還沒簽回
  //   重簽、續約、改條件都按「重新簽約」新增一份；修改只用來改打錯的，改了什麼記在合約修改紀錄（見 records.js）
  //   日期、數字、稅別、行政狀態、抄表週期、開發人、簽約人、拿走的人之外都是自由輸入的文字
  contracts: {
    title: '合約',
    once: true,
    // 表單上：位置與期間、內容與收費、抄表、行政四段；實際結束日只有編輯時有（新簽的合約還沒結束）
    formOrder: ['locations', 'signDate', 'years', 'startDate', 'endDate', 'earlyEnd', 'taxType', 'rent', 'content', 'billing', 'deposit', 'cycle', 'readDay',
      'adminStatus', 'developer', 'signer', 'taker', 'outDate', 'backDate'],
    period: { ...recordMonth('signDate'), date: r => Records.contractDate(r) },
    card: { title: r => Records.firstLine(r.content) || (r.rent ? `月租 ${U.fmtNum(r.rent)} 元` : '合約'), grid: [] },
    // 電腦版的表格：不分組，照到期日排（和卡片一樣）；到期日快到、過了橘字
    //   備註：狀態異常寫原因（橘字）；不然寫紙本還沒簽回、抄表
    table: [
      { label: '位置', text: r => cellOf(r, '位置', 'contracts'), main: true, clip: true },
      { label: '合約內容', text: r => Records.firstLine(r.content), clip: true },
      { key: 'rent', num: true },
      { label: '開始日', text: r => U.fmtDate(Records.contractDate(r)) },
      { label: '到期日', text: r => Records.endText(r) || '' },
      { label: '行政狀態', tag: true },
      { label: '備註', text: r => contractRemark(r), clip: true },
    ],
    tableFlat: true,
    status: r => Records.contractStatus(r),
    statusHead: true,
    note: r => Records.contractNote(r),
    describe: r => Records.describe('contracts', r),
    search: ['content', 'billing', 'developer', 'signer', 'taker'],
    searchText: r => Records.contractPlaces(r).map(Records.placeText).join(' '),
    searchHint: '搜尋位置、內容',
    copy: {
      label: '重新簽約',
      keys: ['locations', 'years', 'taxType', 'rent', 'content', 'billing', 'deposit', 'readDay', 'cycle', 'developer'],
      watch: ['locations', 'signDate', 'startDate', 'endDate', 'rent', 'billing'],
      note: '重新簽約、續約、改條件都按這裡，會新增一份；上面只用來改打錯的地方',
    },
    history: r => Records.contractHistory(r.id),
    afterSave: (before, after) => Records.logContract(before, after),
    afterRemove: r => Records.dropContractLog(r),
    fields: [
      placeField('locations', '位置', { many: true, full: true, placeholder: '選擇或搜尋，可以選好幾個', section: '位置與期間' }),
      // 不預設今天：補登舊合約忘了改日期，會變成這個位置目前的合約
      { key: 'signDate', label: '簽約日', type: 'date', optional: true,
        check: v => (v.signDate || v.startDate || v.outDate || v.adminStatus === '洽談中' ? '' : '簽約日、開始日、拿走日至少填一個') },
      // 填了年限時先帶開始日加幾年（自己改過的不蓋掉）
      { key: 'endDate', label: '到期日', type: 'date', optional: true, hint: '到期前 30 天開始提醒', calc: v => Records.contractEndFrom(v) },
      { key: 'earlyEnd', label: '實際結束日', type: 'date', optional: true, was: ['提前結束日'], hint: '工期結束、違約、解約時填', showIf: v => !!v.id },
      { key: 'content', label: '合約內容', type: 'text', optional: true, full: true, multiline: true },
      { key: 'billing', label: '計費方式', type: 'text', optional: true, full: true, multiline: true },
      { key: 'readDay', label: '抄表日期', type: 'text', optional: true, full: true },
      { key: 'cycle', label: '抄表週期', type: 'text', optional: true, full: true, toggle: toggleOf(READ_CYCLES), hint: '空白＝每月', section: '抄表' },
      // 後來加的欄：試算表上排在最後，表單上照 formOrder
      { key: 'startDate', label: '開始日', type: 'date', optional: true, hint: '空白＝簽約日' },
      { key: 'deposit', label: '押金', type: 'text', optional: true, full: true },
      // 填了拿走日時先帶第一個位置的業務員（自己改過的不蓋掉）；拿走的不一定是業務員，人員都可以選
      { key: 'taker', label: '拿走的人', type: 'ref', ref: 'people', optional: true, noAdd: true, calc: v => Records.contractTaker(v) },
      { key: 'outDate', label: '拿走日', type: 'date', optional: true },
      { key: 'backDate', label: '簽回日', type: 'date', optional: true,
        note: v => (v.backDate && !v.signDate && !v.startDate ? { text: '還要填簽約日或開始日', warn: true } : '') },
      { key: 'years', label: '年限', type: 'number', optional: true, hint: '填了先帶到期日' },
      { key: 'taxType', label: '稅別', type: 'text', optional: true, toggle: toggleOf(TAX_TYPES), select: true, section: '內容與收費' },
      { key: 'rent', label: '月租費', type: 'number', optional: true },
      // 新增時一定要選；舊合約留空也可以，合約頁寫「未填」
      { key: 'adminStatus', label: '行政狀態', type: 'text', optional: true, toggle: toggleOf(CONTRACT_STATUS), select: true, section: '行政',
        check: v => (v.id || v.adminStatus ? '' : '請選行政狀態'),
        note: v => (Records.needsEnd(v) ? { text: '還要填實際結束日', warn: true } : '') },
      // 開發人、簽約人：只列勾了業務員的人員（和位置的業務員一樣）
      { key: 'developer', label: '開發人', type: 'ref', ref: 'people', optional: true, noAdd: true, only: () => p => !!p.sales, onlyNote: () => '沒有勾「業務員」，先到人員勾',
        check: v => Records.salesCheck(v, 'contracts', 'developer') },
      { key: 'signer', label: '簽約人', type: 'ref', ref: 'people', optional: true, noAdd: true, only: () => p => !!p.sales, onlyNote: () => '沒有勾「業務員」，先到人員勾',
        check: v => Records.salesCheck(v, 'contracts', 'signer') },
    ],
  },

  // 合約修改紀錄：修改合約時自動記（在試算表裡改的，同步時記），編輯合約的表單最下面列出來；不用自己填
  //   合約寫合約的 id；改之前、改之後是畫面上看到的字（位置寫名稱、日期寫 2026/10/11）
  contractLog: {
    title: '合約修改紀錄',
    noList: true,
    fields: [
      { key: 'contract', label: '合約', type: 'text' },
      { key: 'date',     label: '日期', type: 'date' },
      { key: 'field',    label: '欄位', type: 'text' },
      { key: 'before',   label: '改之前', type: 'text', optional: true, multiline: true },
      { key: 'after',    label: '改之後', type: 'text', optional: true, multiline: true },
    ],
  },

  // 抄表：本期用量＝這次減上一次（保養、翻新填的張數一起排，依抄表日期）
  //   結算月份：是幾月的帳款，自己選（請假、放假、臨時去抄都有，不預設）；列表依結算月份分組
  //     空白不算帳：機器放到這個位置後第一次抄的是起點（下一次從它算起），其他的是順便抄（見 records.js 的 isStart）
  readings: {
    title: '抄表',
    warnAfter: r => Records.countWarn('readings', r),
    once: true,
    // 結算月份空白的（起點、順便抄）：照抄表日期排，標題寫「結算月份空白」
    period: { key: 'month', unit: 'month', label: '結算月份', then: 'date', fallback: 'date', emptyHead: '結算月份空白' },
    // 卡片：標題寫哪天抄（列表依結算月份分組），右上角裝機抄表、順便抄；下面黑白、彩色兩欄（使用量、計數器），最下面備註
    card: { title: r => (r.date ? `${U.fmtDate(r.date)} 抄` : '抄表'), grid: [], cols: r => Records.readingCols(r) },
    // 電腦版的表格：卡片上的都有；位置、設備是抄表那天的；使用量（比上次少、算不出來的和卡片一樣）、計數器分開排，數字靠右
    table: [
      { key: 'date' },
      { label: '位置', text: r => cellOf(r, '位置'), clip: true },
      { label: '設備', text: r => cellOf(r, '設備'), main: true },
      { label: '黑白用量', text: r => countOf(r, '黑白', 'use'), num: true },
      { label: '彩色用量', text: r => countOf(r, '彩色', 'use'), num: true },
      { label: '黑白計數器', text: r => countOf(r, '黑白', 'count'), num: true },
      { label: '彩色計數器', text: r => countOf(r, '彩色', 'count'), num: true },
      { label: '', tag: true },
      { label: '備註', text: r => Records.workLine(r), clip: true },
    ],
    status: r => Records.readingTag(r),
    note: r => Records.workLine(r),
    describe: r => Records.describe('readings', r),
    search: ['device', 'note'],
    searchText: r => Records.deviceText(r.device, r.date),
    searchHint: '搜尋位置',
    fields: [
      deviceField(),
      dateField('date', '抄表日期'),
      { key: 'month', label: '結算月份', type: 'month', optional: true, note: v => Records.monthNote(v) },
      countField('bw', '黑白張數', { optional: false }),
      countField('color', '彩色張數'),
      noteField(),
      byField(),
      reportField(),
    ],
  },

  // 保養：在哪裡換了哪個；一筆記一個項目（從保養項目清單選），同一趟換了好幾樣，用「儲存，再新增一筆」接著填（日期留著）
  //   計數器歸零也是一筆保養（從設備詳情登記，項目不在清單裡、不能改），張數填歸零前最後的，先帶好（見 records.js 的 resetLines）
  maintenance: {
    title: '保養',
    formTitle: r => (r && Records.isReset(r) ? '計數器歸零' : '保養'),
    removeNote: r => Records.resetRemoveNote(r),
    warnAfter: r => Records.countWarn('maintenance', r),
    period: recordMonth('date'),
    // 卡片：標題寫項目；下面黑白、彩色兩欄（使用量：上次換同一項到這次，計數器），跟抄表卡片一樣排；最下面備註
    card: { title: r => r.item || '保養', grid: [], cols: r => Records.workCols(r) },
    // 電腦版的表格：和抄表一樣，多一欄項目；使用量是上次換同一項到這次
    table: [
      { key: 'date' },
      { label: '位置', text: r => cellOf(r, '位置', 'maintenance'), clip: true },
      { label: '設備', text: r => cellOf(r, '設備', 'maintenance'), main: true },
      { key: 'item' },
      { label: '黑白用量', text: r => countOf(r, '黑白', 'use', Records.workCols), num: true },
      { label: '彩色用量', text: r => countOf(r, '彩色', 'use', Records.workCols), num: true },
      { label: '黑白計數器', text: r => countOf(r, '黑白', 'count', Records.workCols), num: true },
      { label: '彩色計數器', text: r => countOf(r, '彩色', 'count', Records.workCols), num: true },
      { label: '備註', text: r => Records.workLine(r), clip: true },
    ],
    note: r => Records.workLine(r),
    describe: r => Records.describe('maintenance', r),
    search: ['device', 'item', 'note'],
    searchText: r => Records.deviceText(r.device, r.date),
    searchHint: '搜尋位置或項目',
    fields: [
      deviceField(),
      dateField('date', '日期', { keep: true }),
      // 下面寫這台上次換這一項是哪天、到現在印了幾張（換得太快時提醒）
      { key: 'item', label: '項目', type: 'ref', ref: 'options', list: '保養項目', note: v => Records.itemNote(v), noteLines: 2,
        lock: r => (Records.isReset(r) ? '張數是歸零前最後的' : ''), check: v => Records.itemCheck(v) },
      // 張數下面只寫上次的（使用量看項目下面的，見 records.js 的 countNote）
      countField('bw', '黑白張數', { note: v => Records.countNote(v, 'bw', false), calc: v => Records.resetCount(v, 'bw') }),
      countField('color', '彩色張數', { note: v => Records.countNote(v, 'color', false), calc: v => Records.resetCount(v, 'color') }),
      noteField(),
      byField(),
      reportField(),
    ],
  },

  // 翻新：翻新項目自由輸入；工程師從人員選；序號先帶入設備現在的序號，不一樣時提醒（不會去改設備）
  refurbs: {
    title: '翻新',
    once: true,
    period: recordMonth('date'),
    card: { title: r => Records.firstLine(r.content) || '翻新', grid: [] },
    // 電腦版的表格：卡片上的都有（項目寫第一行）；機器來歷（國別、來源、入庫日）各一欄
    //   不分組：翻新大多一天一台，分組的話每一列都有小標題；照日期排，新的在上面
    table: [
      { key: 'date' },
      { label: '位置', text: r => cellOf(r, '位置', 'refurbs'), clip: true },
      { label: '設備', text: r => cellOf(r, '設備', 'refurbs'), main: true },
      { label: '翻新項目', text: r => Records.firstLine(r.content), clip: true },
      { key: 'engineer' },
      { label: '噴漆', text: r => (r.painted ? '有' : '') },
      { key: 'country' },
      { key: 'source' },
      { key: 'stockDate' },
    ],
    tableFlat: true,
    note: r => Records.refurbNote(r),
    describe: r => Records.describe('refurbs', r),
    search: ['device', 'content', 'engineer', 'serial', 'source', 'note'],
    searchText: r => Records.deviceText(r.device, r.date),
    searchHint: '搜尋位置或翻新項目',
    // 表單上：翻新（日期、工程師、項目、噴漆）、機器來歷（序號、國別、來源、入庫日）、其他
    formOrder: ['device', 'date', 'engineer', 'content', 'painted', 'serial', 'country', 'source', 'stockDate', 'note'],
    fields: [
      deviceField(),
      dateField('date', '翻新日期', { section: '翻新' }),
      { key: 'stockDate', label: '入庫日', type: 'date', optional: true },
      { key: 'engineer',  label: '工程師', type: 'ref', ref: 'people', optional: true },
      { key: 'serial',    label: '序號', type: 'text', optional: true, caps: true, upper: true, section: '機器來歷',
        calc: v => Records.device(v.device)?.serial || '', note: v => Records.serialNote(v) },
      { key: 'country',   label: '國別', type: 'text', optional: true, toggle: toggleOf(COUNTRIES) },
      { key: 'source',    label: '廠商或來源', was: ['原廠商'], type: 'text', optional: true },
      { key: 'painted',   label: '噴漆', type: 'flag', optional: true },
      { key: 'content',   label: '翻新項目', type: 'text', full: true, multiline: true },
      { ...noteField(), section: '其他' },
    ],
  },

  // 維修：修理筆記，一筆記一個機型的一個故障代碼怎麼修（前車之鑑）；不記哪一台、在哪裡、哪天
  //   故障代碼存大寫、去掉空格（sc 542 → SC542），才找得到；同一個機型、同一個代碼可以寫好幾筆（原因不同、修法不同）
  //   沒有代碼的（卡紙、異音）代碼欄寫「卡紙」「異音」
  //   打好機型、代碼，下面列已經寫過的修法（同機型的在前，見 records.js 的 faultNote）
  //   分兩次寫：發現時先存機型、代碼，修好後再補狀況、原因、處理方式；處理方式空著的卡片標「待補」，列表可以篩待補
  //   發生日期：新增時帶今天，可以改（補登以前的）；補處理方式時不變；選填（加這一欄之前寫的沒有日期）
  //   業務員整本看得到（只能看，見 apps-script/meter.gs 的 salesRows_）
  repairs: {
    title: '維修',
    order: (a, b) => Records.repairOrder(a, b),
    // 卡片：最上面一排灰字機型・發生日期（右邊待補）；標題只寫代碼；下面狀況最多兩行（狀況很長也不會撐開）；最下面處理方式的第一行
    card: { head: r => U.joinOnce([r.model, r.date && U.fmtDate(r.date)], ' · '), title: r => r.fault || '維修',
      sub: r => String(r.symptom ?? '').trim().split(/\s*\n\s*/).join(' '), subLines: 2, grid: [] },
    // 電腦版的表格：狀況、處理方式只寫一行（處理方式寫第一行），點進去看全部
    table: [
      { key: 'date' },
      { key: 'model' },
      { key: 'fault', main: true },
      { key: 'symptom', clip: true },
      { label: '處理方式', text: r => Records.repairNote(r), clip: true },
      { label: '', tag: true },
    ],
    status: r => (Records.repairTodo(r) ? { label: '待補', cls: 'orange' } : null),
    filter: { label: '待補', toggle: [{ value: '待補', label: '待補', tone: 'orange' }], of: r => (Records.repairTodo(r) ? '待補' : '') },
    note: r => Records.repairNote(r),
    describe: r => Records.describe('repairs', r),
    groups: [['model', '機型'], ['fault', '故障代碼']],
    search: ['model', 'fault', 'symptom', 'cause', 'fix', 'note'],
    searchHint: '搜尋機型、故障代碼、處理方式',
    fields: [
      // 機型、代碼都佔滿一排：代碼下面要列已經寫過的修法，半格太擠
      { key: 'model',   label: '機型',     type: 'ref', ref: 'options', list: '機型', full: true, keep: true, caps: true },
      dateField('date', '發生日期', { optional: true, keep: true }),
      { key: 'fault',   label: '故障代碼', type: 'text', full: true, caps: true, clean: v => cleanFault(v),
        hint: '沒有代碼的寫卡紙、異音這類', note: v => Records.faultNote(v), noteLines: 0 },
      { key: 'symptom', label: '狀況',     type: 'text', optional: true, full: true, multiline: true, hint: '看到什麼：卡紙、異音、印出來有黑線…' },
      { key: 'cause',   label: '原因',     type: 'text', optional: true, full: true },
      { key: 'fix',     label: '處理方式', type: 'text', optional: true, full: true, multiline: true, hint: '怎麼修好的、換了什麼零件；空著的列表上標「待補」' },
      noteField(),
    ],
  },

  // 手冊：原廠維修手冊的故障碼表（從 PDF 轉出來，貼進試算表的「手冊」分頁），不分機型、世代（幾份手冊的故障碼幾乎一樣）
  //   維修表單打好故障代碼時，先列手冊的說明、可能原因、處理方式，再列實戰的維修筆記（見 records.js 的 faultNote）
  //   原廠手冊有版權：只放在自己的試算表，不放進 GitHub；業務員看不到（總部程式不給這個分頁，App 的頁也藏起來）
  //   App 上只能看、不能新增、修改、刪除（readOnly，見 form.js）：要改到試算表上改
  manual: {
    title: '手冊',
    readOnly: true,
    order: (a, b) => Records.manualOrder(a, b),
    card: { title: r => r.code || '手冊', sub: r => r.desc || '', grid: [] },
    // 電腦版的表格：一個代碼一列，可能原因、處理方式寫第一行，點進去看全部
    table: [
      { key: 'code', main: true },
      { key: 'page', num: true },
      { key: 'desc', clip: true },
      { label: '可能原因', text: r => Records.firstLine(r.cause), clip: true },
      { label: '處理方式', text: r => Records.firstLine(r.fix), clip: true },
    ],
    note: r => Records.noteLine(r.fix),
    describe: r => U.joinOnce([r.code, r.desc], ' ') || '手冊',
    search: ['code', 'desc', 'cause', 'fix'],
    searchHint: '搜尋故障代碼、說明、處理方式',
    fields: [
      { key: 'code',  label: '故障代碼', type: 'text', caps: true, clean: v => cleanFault(v) },
      { key: 'page',  label: '頁數',     type: 'number', optional: true, hint: '手冊 PDF 的第幾頁' },
      { key: 'desc',  label: '說明',     type: 'text', optional: true, full: true },
      { key: 'cause', label: '可能原因', type: 'text', optional: true, full: true, multiline: true },
      { key: 'fix',   label: '處理方式', type: 'text', optional: true, full: true, multiline: true },
    ],
  },

  // 選配件：送紙匣、裝訂器…；拆除日期空白的是目前裝著的（碳粉這類耗材記在保養）
  parts: {
    title: '選配件',
    order: (a, b) => Records.partOrder(a, b),
    card: { title: 'name', grid: [] },
    status: r => (r.removeDate ? { label: '已拆除', cls: 'gray' } : null),
    note: r => Records.partNote(r),
    describe: r => Records.describe('parts', r),
    fields: [
      // 沒有日期：位置寫現在在哪裡
      deviceField({ shown: v => Records.placeName(Records.device(v.device)?.location) }),
      { key: 'name',        label: '名稱',     type: 'ref', ref: 'options', list: '選配件' },
      { key: 'serial',      label: '序號',     type: 'text', optional: true, caps: true, upper: true },
      // 不預設今天：補登以前裝的，會被記成今天才裝
      { key: 'installDate', label: '安裝日期', type: 'date', optional: true },
      { key: 'removeDate',  label: '拆除日期', type: 'date', optional: true },
      noteField(),
    ],
  },

  // 狀態：出租中、庫存…，可以自己加；顏色是列表上的標籤和篩選按鈕的顏色
  statuses: {
    title: '狀態',
    noList: true,
    target: { name: 'name', order: 'order', active: notDisabled, tone: r => toneOf(r.color),
      sub: r => (r.quiet ? '不用提醒' : ''), off: '停用', removeHint: '不再使用的話，可以勾「停用」' },
    unique: [['name']],
    uniqueMsg: dup => `已經有「${dup.name}」了`,
    seed: () => DEFAULT_STATUSES.map((s, i) => ({ id: `seed-s${i + 1}`, name: s.name, color: s.color, order: i + 1, quiet: !!s.quiet, disabled: false })),
    fields: [
      { key: 'name',     label: '名稱',     type: 'text' },
      // 順序在設定的清單拖拉排（存 1、2、3…），表單上不顯示
      { key: 'order',    label: '順序',     type: 'number', optional: true, hidden: true },
      { key: 'color',    label: '顏色',     type: 'text', full: true, default: '藍', suggest: COLORS.map(c => c.value),
        toggle: COLORS.map(c => ({ value: c.value, label: c.value, tone: c.tone, match: new RegExp(`^${c.value}$`) })) },
      { key: 'quiet',    label: '不用提醒', type: 'flag', optional: true, hint: '報廢、遺失這類：不提醒保固、保養' },
      { key: 'disabled', label: '停用',     type: 'flag', optional: true, hint: '不會出現在選單裡，已經用到的設備照常顯示', showIf: v => !!v.id },
    ],
  },

  // 只有名字的清單（類別、品牌、機型、保養項目、選配件）
  //   順序：可以排序的清單在清單頁拖拉排（存 1、2、3…），表單上不顯示；沒有順序的排在後面、依名字排
  options: {
    title: '選項',
    unit: '種機型', // 只有機型的世代會用到選項（世代清單寫「3 種機型」）
    formTitle: r => r?.list || '選項', // 「編輯保養項目」「新增機型」
    noList: true,
    formOrder: ['list', 'name', 'gen', 'life', 'pages'],
    target: { name: 'name', group: 'list', order: 'order', active: notDisabled, off: '停用', removeHint: '不再使用的話，可以勾「停用」' },
    unique: [['list', 'name']],
    uniqueMsg: dup => `${dup.list}清單裡已經有「${dup.name}」了`,
    seed: () => DEFAULT_OPTIONS.flatMap(o => o.names.map((name, i) => ({
      id: `seed-${o.id}${i + 1}`, list: o.list, name, order: i + 1, disabled: false, ...(o.extra?.[name] || {}),
    }))),
    fields: [
      // 屬於哪一份清單：都是從那份清單裡新增、編輯（或下拉選單的「＋ 新增」），表單上不顯示，免得以為是要選什麼
      { key: 'list',     label: '清單', type: 'text', full: true, hidden: true, suggest: OPTION_LISTS,
        toggle: OPTION_LISTS.map(v => ({ value: v, label: v, tone: '', match: new RegExp(`^${v}$`) })) },
      { key: 'name',     label: '名稱', type: 'text', full: true, clean: cleanOption },
      { key: 'order',    label: '順序', type: 'number', optional: true, hidden: true },
      { key: 'disabled', label: '停用', type: 'flag', optional: true, hint: '不會出現在選單裡，已經用到的設備照常顯示', showIf: v => !!v.id },
      // 只有機型有：從世代清單選，總覽依世代分組，汰舊換新時看得出舊的還有幾台；空白時照型號猜，猜不到的放「其他」
      //   fallback：空白時照型號猜的也算用到（世代清單的「幾種機型」、不在清單裡、改名時一起改）
      //   試算表上排在最後（後來加的欄），表單上在名稱下面（formOrder）
      { key: 'gen',      label: '世代', type: 'ref', ref: 'options', list: '世代', optional: true, full: true,
        fallback: r => (r.list === '機型' ? Records.guessGen(r.name) : ''),
        showIf: v => v.list === '機型', note: v => Records.genNote(v) },
      // 只有保養項目有：壽命幾張（有設定用設定的，空白時用這個客戶的平均）、算哪種張數（空白時照名稱，碳粉 C、M、Y 只算彩色）
      { key: 'life',     label: '壽命（張）', type: 'number', optional: true,
        showIf: v => v.list === '保養項目', hint: '空白時用這個客戶的平均' },
      { key: 'pages',    label: '算哪種張數', type: 'text', optional: true, toggle: toggleOf(PAGE_KINDS),
        showIf: v => v.list === '保養項目', note: v => Records.pagesNote(v) },
    ],
  },

  // 人員：設備的保管人、翻新的工程師從這裡選（抄表、保養、異動都是保管人做，不另外記）
  //   不放身分證、薪資等敏感資料；試算表上舊的「用途」欄 App 不讀，留著不動
  people: {
    title: '人員',
    noList: true,
    // 登入權限（只有總部能改，總部的程式也會擋，見 meter.gs 的 guardEdit_）：
    //   業務員（sales）：看自己負責的，新增抄表、保養；也決定會不會出現在業務員的選單裡
    //   管理員（edit，試算表上的標題是「改全部」）：看全部、改全部；自己也跑業務的兩個都勾
    // 可以登入的：存好之後表單下面有「複製邀請連結」（見 app.js 的 invite）
    action: { key: 'invite', label: '複製邀請連結', show: r => !!(canLogin(r) && String(r.email ?? '').trim() && stillHere(r)),
      note: r => `傳給${r.name}，用 ${r.email} 登入；這個 Gmail 要先加進 Google Cloud 的測試使用者` },
    describe: r => r.name,
    target: { name: 'name', active: stillHere, sub: r => U.joinOnce([r.jobTitle, r.dept, r.edit ? '管理員' : r.sales && '業務員'], ' · '), pickSub: r => r.dept,
      off: '已離職', removeHint: '不再使用的話，可以填「離職日」' },
    unique: [['code'], ['name']],
    uniqueMsg: (dup, keys) => (keys[0] === 'code'
      ? `員工編號 ${dup.code} 已經用過了（${dup.name}）`
      : `已經有「${dup.name}」了；同名的話可以寫成「${dup.name}（部門）」`),
    // 可以登入的人只有總部能刪
    removeBlock: r => (onlyHq() && canLogin(r) ? '可以登入的人只有總部能刪除' : ''),
    // 人員頁的卡片（見 people.js）：小字寫職稱、部門；標籤寫管理員、業務員，職稱、部門已經寫一樣的字就不加，才不會寫兩次
    card: { sub: r => U.joinOnce([r.jobTitle, r.dept], ' · '), tag: r => { const t = r.edit ? '管理員' : r.sales ? '業務員' : ''; return [r.jobTitle, r.dept].some(v => String(v ?? '').trim() === t) ? '' : t; } },
    // 表單上：基本資料、登入權限（後來加的一組，放在一起）、其他
    formOrder: ['name', 'code', 'jobTitle', 'dept', 'phone', 'email', 'joinDate', 'leaveDate', 'sales', 'edit', 'perms', 'all', 'note'],
    fields: [
      { key: 'name',      label: '姓名',     type: 'text', section: '基本資料' },
      { key: 'code',      label: '員工編號', type: 'text', optional: true, caps: true, upper: true, hint: '有填的話不能重複' },
      { key: 'jobTitle',  label: '職稱',     type: 'text', optional: true },
      { key: 'dept',      label: '部門',     type: 'text', optional: true },
      { key: 'phone',     label: '電話',     type: 'tel', optional: true },
      { key: 'email',     label: 'Email',    type: 'email', optional: true, hint: '用這個 Gmail 登入', hqOnly: canLogin,
        check: v => ((v.sales === 'true' || v.edit === 'true') && !String(v.email ?? '').trim() ? '要登入的人要填 Email' : '') },
      { key: 'sales',     label: '業務員',   type: 'flag', optional: true, hint: '看自己負責的客戶，負責哪些在位置上選', section: '登入權限', hqOnly: () => true },
      { key: 'perms',     label: '權限',     type: 'multi', choices: SALES_PERMS, optional: true, full: true, hint: '只能新增，不能改、不能刪', hqOnly: () => true,
        showIf: v => v.sales === 'true' && v.edit !== 'true', calc: v => (v.sales === 'true' ? SALES_PERMS.join('、') : '') },
      { key: 'all',       label: '看全部',   type: 'flag', optional: true, hint: '看得到所有的客戶，不只自己負責的', hqOnly: () => true,
        showIf: v => v.all === 'true' && v.sales === 'true' && v.edit !== 'true' }, // 以前勾過的才出現，不再給新的人勾
      // 管理員：用自己的 Gmail，看得到、改得到全部（見 sync.js 的 isEditor）；勾了就不用權限、看全部；表單上排在業務員下面
      //   試算表的標題照舊是「改全部」：改了標題，還沒重貼的總部程式會認不得
      { key: 'edit',      label: '改全部',   formLabel: '管理員', type: 'flag', optional: true, hint: '看全部、改全部', hqOnly: () => true },
      { key: 'joinDate',  label: '入職日',   type: 'date', optional: true },
      { key: 'leaveDate', label: '離職日',   type: 'date', optional: true, hqOnly: canLogin, hint: '這天以後不會出現在選單裡' },
      { key: 'note',      label: '備註',     type: 'text', optional: true, full: true, multiline: true, section: '其他' },
    ],
  },

  // 廠商：設備的購買廠商從這裡選；試算表上舊的「類型」欄 App 不讀，留著不動
  vendors: {
    title: '廠商',
    noList: true,
    target: { name: 'name', active: notDisabled, sub: r => [r.contact, r.phone].filter(Boolean).join(' · '),
      off: '停用', removeHint: '不再使用的話，可以勾「停用」' },
    unique: [['name']],
    uniqueMsg: dup => `已經有「${dup.name}」了`,
    // 表單上：停用放最後，只有編輯時有
    formOrder: ['name', 'contact', 'phone', 'address', 'note', 'disabled'],
    fields: [
      { key: 'name',     label: '名稱',   type: 'text' },
      { key: 'contact',  label: '聯絡人', type: 'text', optional: true },
      { key: 'phone',    label: '電話',   type: 'tel', optional: true },
      { key: 'address',  label: '地址',   type: 'text', optional: true, full: true },
      { key: 'disabled', label: '停用',   type: 'flag', optional: true, hint: '不會出現在選單裡，已經用到的設備照常顯示', showIf: v => !!v.id },
      { key: 'note',     label: '備註',   type: 'text', optional: true, full: true, multiline: true },
    ],
  },

  // 回收桶：刪掉的資料放在這裡 90 天，可以還原（見 trash.js）；一筆一列，內容是整筆資料的 JSON
  //   同一次刪的（設備連同紀錄、在試算表裡刪的一次同步發現的）同一組：組寫第一筆的 id
  //   刪除的人：登入的帳號（業務員寫姓名），在試算表裡刪的寫「試算表」；只存在這台的空白
  trash: {
    title: '回收桶',
    noList: true,
    fields: [
      { key: 'at',    label: '刪除時間', type: 'text' },
      { key: 'what',  label: '說明',     type: 'text', optional: true },
      { key: 'by',    label: '刪除的人', type: 'text', optional: true },
      { key: 'table', label: '表',       type: 'text' },
      { key: 'rid',   label: '原本的 id', type: 'text' },
      { key: 'group', label: '同一次',   type: 'text' },
      { key: 'data',  label: '內容',     type: 'text' },
    ],
  },
};
