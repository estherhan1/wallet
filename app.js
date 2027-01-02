// 自動記帳核心：讀通知、去重複、對帳單、估回饋。不連網路，不存通知原文。
(function (root, make) { if (false) module.exports = make(); else root.Ledger = make(); })(globalThis, function () {
'use strict';
const DAY = 864e5, MIN = 6e4;
const DEC = { TWD: 0, JPY: 0, KRW: 0, VND: 0 };
const dec = c => (c in DEC ? DEC[c] : 2);
const round = (n, d) => { const p = 10 ** d; return Math.round((n + Math.sign(n) * 1e-9) * p) / p; };
const clean = s => String(s == null ? '' : s).normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
const half = s => clean(s).replace(/\s+/g, ' ').trim();
const lines = s => clean(s).replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();

// ---------- 去除個資 ----------
// 店名只留短文字；email、長數字、電話樣式都拿掉。
const KNOWN = /全家|全聯|高鐵|台鐵|馬可|丁丁|方塊|康是美|石二鍋|江蘇|高島屋|高記|洪瑞珍|施華洛|朱記|周氏|唐吉/;
const SUR = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴徐周葉蘇莊呂江何蕭羅高潘簡朱鍾彭游詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓馬阮董温溫唐藍蔣';
const PERSON = new RegExp(`^[${SUR}][\\u4e00-\\u9fff○ＯO*＊]{2}$`), ADDR = /(市|縣).{0,14}(區|鄉|鎮|市).{0,20}(路|街|巷|段|號)|[路街巷段].{0,8}\d+\s*(號|之)/;
// 像人名或地址的字不留。寧可少一個店名，也不存別人的名字。
const human = s => s.split(/[\s,，:：/]+/).filter(w => !(PERSON.test(w) && !KNOWN.test(w))).join(' ');
function cleanShop(s) {
  let x = half(s).replace(/(持卡人|收款人|收件人|戶名|姓名|暱稱|轉帳|轉給|寄送至?|地址|安全碼|確認碼|授權碼).*$/, ''); if (ADDR.test(x) || /^\d+\s.*\b(st|ave|rd|blvd|dr|ln|street|avenue|road|apt)\b/i.test(x)) return ''; x = x.replace(/[\u4e00-\u9fff○＊*]{2,3}(先生|小姐|女士)/g, ''); if ((x.match(/\d/g) || []).length > 7) x = x.replace(/\d/g, '');
  x = human(x).replace(/(?:\d[^\p{L}\d]{0,3}){6,}/gu, '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '').replace(/https?:\S+/gi, '')
    .replace(/[A-Z][12]\d{8}/g, '').replace(/[+(]?\d[\d\-() ]{5,}\d/g, '').replace(/[*xX●•]{2,}\s?\d*/g, '').replace(/\d{4,}/g, '')
    .replace(/^[\s\-–—:：,，.。()「」『』【】"'*#]+|[\s\-–—:：,，。.(「『【"'*#]+$/g, '').replace(/\s+/g, ' ');
  x = human(x).split(' ').filter(w => !/^[\d\-_.·\/]{4,}$/.test(w)).join(' ').trim(); if (/(先生|小姐|女士|君)$/.test(x) || /^(您|你|本行|貴客戶|卡友)/.test(x)) return '';
  return x.slice(0, 24).trim();
}
// 除錯用樣板：只留下固定用詞，其他字一律變成 □，數字變成 0。
const SAFE = ('信用卡 簽帳卡 金融卡 刷卡 消費 交易 授權 成功 失敗 未成功 取消 退款 退貨 退刷 加值 自動加值 儲值 餘額 額度 累計 可用 金額 新臺幣 新台幣 台幣 約 元 圓 分期 期 每期 通知 提醒 付款 支付 完成 商店 特店 店家 末四碼 末碼 卡號 尾號 時間 日期 於 在 您 的 已 預授權 預先 國外 海外 折合 手續費 點 回饋 帳戶 銀行 ' +
  'NT$ NTD TWD USD US$ JPY EUR KRW GBP HKD $ You Your made a an with card ending in at transaction purchase charge charged authorized approved declined refund credit pending of for on was has been from to the').split(' ').sort((a, b) => b.length - a.length);
function template(text) {
  const s = half(text); let out = '', i = 0;
  while (i < s.length) {
    const ch = s[i], w = SAFE.find(k => s.startsWith(k, i) && (!/^[A-Za-z]+$/.test(k) || (!/[A-Za-z]/.test(s[i - 1] || '') && !/[A-Za-z]/.test(s[i + k.length] || ''))));
    if (w) { out += w; i += w.length; } else if (/\d/.test(ch)) { out += '0'; i++; } else if (/[\s,.:/()\-*「」【】，。：；、]/.test(ch)) { out += ch; i++; } else { out += '□'; i++; }
  }
  return out.replace(/0{2,}/g, '00').replace(/□{2,}/g, '□□').slice(0, 160);
}

// ---------- 讀通知 ----------
const CUR = { 'JP¥': 'JPY', 'NT$': 'TWD', NTD: 'TWD', 'NTD$': 'TWD', TWD: 'TWD', 'TWD$': 'TWD', NT: 'TWD', '新臺幣': 'TWD', '新台幣': 'TWD', '台幣': 'TWD', '臺幣': 'TWD', 'US$': 'USD', USD: 'USD', 'USD$': 'USD', '美元': 'USD', '美金': 'USD', JPY: 'JPY', '¥': 'JPY', '日圓': 'JPY', '日元': 'JPY', '日幣': 'JPY', EUR: 'EUR', '€': 'EUR', '歐元': 'EUR', KRW: 'KRW', '₩': 'KRW', '韓元': 'KRW', '韓圜': 'KRW', '韓幣': 'KRW', GBP: 'GBP', '£': 'GBP', '英鎊': 'GBP', HKD: 'HKD', 'HK$': 'HKD', '港幣': 'HKD', SGD: 'SGD', 'S$': 'SGD', CNY: 'CNY', '人民幣': 'CNY', THB: 'THB', '泰銖': 'THB', AUD: 'AUD', 'A$': 'AUD', CAD: 'CAD', 'C$': 'CAD', VND: 'VND' };
const esc = s => s.replace(/[$]/g, '\\$&');
const CK = Object.keys(CUR).sort((a, b) => b.length - a.length).map(esc).join('|');
const NUM = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?';
const AMT = new RegExp(`(?<![A-Za-z])(${CK})\\s*[:：]?\\s*(-?)\\s*\\$?\\s*(${NUM})|(-?)\\$\\s?(${NUM})|(${NUM})\\s*(${CK}|元|圓|円)(?![A-Za-z])`, 'gi');
const R = {
  otp: /安全碼|確認碼|use code|code .{0,12}to confirm|to confirm (your|a)|身分驗證|身份驗證|進行驗證|交易驗證|3D ?驗證|驗證碼|動態密碼|認證碼|交易密碼|OTP|verification code|one[- ]time|security code|passcode/i,
  fail: /wasn'?t approved|not approved|未.{0,3}(授權|扣款|付款|刷卡)|(交易|卡片|刷卡).{0,6}(遭|被).{0,4}(拒|阻|擋)|blocked|purchase attempt|attempted (a )?(purchase|charge)|(交易|授權|刷卡|付款|支付|扣款|加值|消費|退款)[^。]{0,18}(失敗|未成功|未完成|遭拒|被拒|不成功)|未成功|未核准|拒絕交易|餘額不足|額度不足|declined|was not (approved|authorized|completed)|unsuccessful|(couldn'?t|could not|cannot|can'?t) be (completed|processed|authori[sz]ed)|(payment|purchase|transaction|charge) failed|\bdenied\b|\brejected\b|refused|not completed|無法(完成|處理|付款)|被?拒絕|已?遭拒|不允許/i,
  bill: /繳款|帳單\s*NT|請於.{0,16}繳|帳款|未繳|逾期|繳費截止|應繳|帳單(已|金額|通知|出)|電子帳單|自動扣繳.{0,12}(卡費|卡款|帳單|信用卡費)|扣繳(信用卡費|信用卡款|卡費)|卡費|最低應繳|statement (is|balance|ready)|payment (is )?due|minimum (payment|due)|autopay|payment (of .{1,16} )?(was |has been )?(received|posted|scheduled)|thank you for your payment|payment received/i,
  move: /payment sent|paid you|received money|sent you|轉帳|轉入|轉出|匯入|匯款|入帳通知|薪資|提款|提領|轉給|收到.{0,12}(轉|匯)|deposit|transfer|zelle|withdrawal/i,
  promo: /優惠|限時|抽獎|活動|登錄|滿額|立即(申辦|查看|領|登)|最高.{0,8}(回饋|%|折)|折扣碼|點數(入帳|即將|到期)|(獲得|贈送|領取).{0,10}(點|券|回饋|購物金)|回饋金?(已)?(入帳|撥)|limited time|\b(earn|get|enjoy|save|win|redeem)\b.{0,30}(back|off|bonus|points|offer|statement credit)|offer|% (cash ?)?back|bonus/i,
  login: /已出貨|出貨|送達|配送|登入|設定變更|功能已(開啟|關閉)|限額(已|調)|裝置|密碼(變更|修改)|new device|sign(ed)?[- ]?in|log(ged)?[- ]?in/i,
  refund: /退款|沖銷|負項交易|授權已取消|並退還|取消通知|退貨|退刷|刷退|退回|沖正|(交易|消費|訂單|付款).{0,4}(已)?取消|refund|return(ed)?\b.{0,20}(credit|purchase)|merchant credit|credit(ed)? (of|from|for|to your (card|account))|issued (you )?a (statement )?credit/i,
  topup: /added .{0,16}to apple cash|加值|儲值|\badded\b.{0,20}balance|we added|top[- ]?up|reload|autoload/i,
  pend: /(?:\bpending:|預授權|預先授權|預約授權|保留(款|額度)|圈存|押金|pre-?auth|authorization hold|temporary (hold|authorization)|\bhold\b|pending[^.]{0,20}(authorization|hold))/i,
  spend: /花了|花費|刷好了|扣掉|billed \$|used your card|card used|已繳|繳(款|費|納)(成功|完成)|posted to your|簽帳|訂閱費|was used|消費明細|刷了|付了|@|繳交|已扣繳|扣繳成功|消費|刷卡|授權|交易|付款|支付|扣款|感應|購物|買了|結帳|purchase|transaction|charge|spent|paid|payment|authorized|approved|used at|分期/i
};
// 廣告的口氣。單獨出現不算數，要沒有「已經刷了」的寫法才當廣告（看 DONE）
const AD = /開戶|新戶|新客|首[次刷筆綁儲]|核卡|辦卡|申辦|綁(定|卡)|推薦|邀(請|好友|你)|好友|(?<!發)[送賺搶抽]|好禮|贈|紅包|加碼|任\s*[\d一二三兩]+\s*筆|每筆|筆筆|滿\s*(額|NT|\$|\d|千|百)|享|領|拿|換\s*(NT|\$|\d)|[省折抵]\s*(NT|\$|\d)|[現再]折|折(扣|價|\s*\d)|省(下)?|回饋(?![^，。,!！\s]{0,5}卡)|優惠|特價|只要|月付|每期|起(?=[，。！!、\s]|$)|最低|最高|高達|低至|限(時|量|定|今)|僅限|名額|最後\s*[\d一二三兩]?\s*(天|日|倒數|機會)|倒數|今天就|即日起|即將|快(來|去|點(?!卡)|看|搶)|馬上|立(即|刻|馬)|點(擊|我|此|開)|活動|登錄|任務|達標|信貸|貸款|借款|年利率|利率|定存|基金|投資|保險|保費|申購|開賣|預購|優先購|週年慶|慶|方案|試算|分期(?=.{0,8}(零|0|利率|優惠|輕鬆|免))|可分|免(手續|年|交易|運|費|利)|購物金|簽到|集點|連續|coupon|offer|bonus|\bsplit your|\bborrow\b|\bloans?\b|\btake \$|\bapr\b|pay over time|no fees|\bpoints\b|\bearn\b|reward|refer|promo|\bdeal|limited|activate|enroll|apply|\bget \$|\bsave\b|when you|if you|you could|up to|\bwin\b|\bnew cardmember|statement credit|don.?t miss|last (day|chance)|expires?\b/i;
// 已經刷了的寫法：完成、通知，或「在哪裡 消費 多少」連在一起
const DONE = /(?<![滿內需月日筆次達可到享])(消費|交易|刷卡|付款|購物|支出|花費|簽帳|扣款)\s*(NT|TWD|USD|JPY|EUR|US|HKD|THB|港幣|\$|新[臺台]幣|(?=\d))\s*\$?\s*[\d,]*\d(\.\d+)?\s*元?(?![\d,.]*\s*元?\s*[，,]?\s*(即|就|再?送|享|可(?!分)|最高|贈|抽|以上|次|筆|天|個|張|件|起|現|折|省|領|拿|換|滿|以內|回饋\s*\d+%))|[一1]筆新?的?(消費|交易)|新(消費|交易)|剛剛|買了|結帳(成功|完成)|(付了|花了)\s*[A-Z]{3}|卡\s*[:：(（]?\s*\d{4}\b|[\u4e00-\u9fff]卡\d{4}|店家?名?稱?\s*[:：\/]|(金額|卡號|卡片|卡別)\s*[:：\/　]|posted to your|預授|圈存|保留額度|刷好了|扣掉|billed \$|used your card|card used|紅利可折|you just paid|\$[\d,.]+ spent|已核准|交易成立|已自|已繳|繳(款|費|納)(成功|完成)|(消費|刷卡|交易|付款|支付|扣款|感應|簽帳|授權)(已)?(成功|完成)(?!後|即|就|再|可|享|送|並|\s*[\d一二三兩]+\s*筆)|(消費|刷卡|交易|付款|支付|扣款|簽帳)(金額|店家|商店|特店|通知|時間|日期|明細)|已(經)?(於|在|從|用|以|由|付|扣|刷|支付|授權|完成(付款|交易|扣款|消費))|(?:NT\$?|\$|元)\s*[\d,]*\s*已(付|扣|支|授|完成)|(?<!到|可|可以|指定|只要)(於|在)[^，。！!?？\n]{1,30}?(消費|刷卡|付款|支付|扣款|刷了|花了|感應|用了|付了)(了)?\s*[:：]?\s*(NT|TWD|\$|新[臺台]幣|[臺台]幣|\d)|(刷了|付了|花了|扣了)\s*(NT|TWD|\$|\d)|本筆|這筆|此筆|末[四4]?碼|尾號|特店|you (made|paid|spent) (a )?\$|you made an? |\b(was|been) (charged|authorized|approved|used)\b|is approved for \$|(purchase|transaction|charge) of \$|\$[\d,.]+ (purchase|charge|transaction)?\s*(at|with|from|was)\b|ending in|charged \$/i;
// 金額前面若是這些字，就不是這筆消費的金額。
const NOT_BEFORE = /(滿|spend|再刷|再消費|享|送(?!禮)|贈|最高|超過|over|above|exceeds?|訂單金額|點數|餘額|(?<!保留)額度|累計|累積|本期|本月(?!訂閱)|合計已|可用|剩餘|回饋(?!卡)|折抵|折價|折扣|省下|手續費|每期|原價|點數|獲得|限額|現折|再折|折|原交易金額|前金額|扣除手續費|available|balance|limit|total this|remaining|so far|month[- ]to[- ]date|earned|cash ?back|discount|fee|賺得?|抽|拿|(?<!提)領|省|換|抵|月付|首刷|好禮|價值|只要|加碼|紅包|存滿|(?<!圈)存(?=\s*(NT|\$|\d))|\b(earn(ed)?|save|get|borrow|take)\b|bonus( of)?)[^\d$,，。;；!！]{0,10}$/i;
const NOT_AFTER = /^\s*(元)?\s*(街口幣|[PＰ]\s?幣|mo\s?幣|(?:OPEN|富邦|蝦|金|購物)\s?幣|LINE ?POINTS?|points?\b|點|紅包|刷卡金|回饋金?|現金回饋|禮券|好禮|抵用|(折價|優惠)券|以上|起(?=$|[，。！!\s])|的?(優惠|折扣|折價|購物金)|off|back|\/期|每期)/i;
const PREFER = /(消費|金額|刷卡|授權|交易|付款|支付|扣款|實付|共|退款|退貨|加值|儲值|purchase|transaction|charge|charged|spent|paid|payment|amount|refund|credit|of|for|authorized)[^\d]{0,14}$/i;
const REAL = /(實付|其中|抵用後|實際|實刷|退款金額|退回金額)[^\d]{0,14}$/;
const HAN = /[\u4e00-\u9fff]/, USB = /chase|amex|american express|capital one|discover|bank of america|bofa|wells fargo|\bciti|apple card|apple cash|venmo|us bank|schwab/i;
// LINE 和訊息裡有私人對話：只看官方帳號，其他一律不讀。
const CHAT = /^(line|messages?|訊息|messenger|whatsapp|telegram|instagram|wechat|微信|mail|郵件|gmail|outlook)$/i;
const OFFICIAL = /銀行|商銀|DBS|HSBC|CTBC|iCash|iPASS|信託|郵局|農會|聯邦|兆豐|華南|彰銀|元大|凱基|星展|滙豐|匯豐|渣打|新光|遠東|王道|將來|樂天|第一銀|合庫|信用卡|銀$|商銀|bank|LINE ?(Pay|錢包|POINTS)|街口|悠遊|台新|富邦|國泰|玉山|中信|永豐|richart|cube|chase|amex|capital one|discover|citi|^\+?[\d\- ]{3,8}$/i;
// sure：已經知道是哪種幣別的卡，單獨的 $ 就照那張卡，不用猜
function amounts(text, home, sure) {
  const out = []; let m; AMT.lastIndex = 0;
  while ((m = AMT.exec(text))) {
    let cur, n, neg = false;
    if (m[3]) { cur = CUR[m[1].toUpperCase()] || CUR[m[1]]; n = m[3]; neg = m[2] === '-'; }
    else if (m[5]) { cur = home; n = m[5]; neg = m[4] === '-'; }
    else { n = m[6]; const u = m[7]; cur = u === '元' || u === '圓' ? 'TWD' : u === '円' ? 'JPY' : CUR[u.toUpperCase()] || CUR[u]; }
    const v = Number(n.replace(/,/g, '')); if (!(v > 0) || !cur) continue;
    const before = text.slice(Math.max(0, m.index - 24), m.index), after = text.slice(AMT.lastIndex, AMT.lastIndex + 12);
    if (!sure && m[5] && /\.\d/.test(n) && home === 'TWD' && !/\.0+$/.test(n)) cur = 'USD';
    out.push({ bare: !!m[5], real: REAL.test(before), v: round(v, dec(cur)), cur, neg, at: m.index, end: AMT.lastIndex, bad: NOT_BEFORE.test(before) || NOT_AFTER.test(after), good: PREFER.test(before), conv: /(折合|約當|約合|約|approx|≈|equivalent)[^\d]{0,8}$/i.test(before) || /[(（]\s*(約)?[^\d]{0,5}$/.test(before) });
  }
  return out;
}
const STOP = '(?=\\s*(?:已|騎乘|乘車|保留|圈存|作為|預授權|消費|刷卡|交易|授權|付款|支付|扣款|感應|退款|退貨|退刷|分期|購物|進行|完成|成功|使用|的(?:消費|交易|訂單|款項)|加值|儲值|金額|時間|日期|卡號|末四碼|末碼|如有|若非|若有|餘額|可用|共(?=\\s*(?:NT|\\$|\\d))|(?:NT\\$|NTD|TWD|USD|US\\$|JPY|EUR|KRW|新臺幣|新台幣|\\$)\\s*:?\\s*\\$?\\d|[,，。;；!！｜|()（）\\n]|\\. |\\.$|$))';
const SHOP = [
  new RegExp(`(?:特店名稱|特約商店|商店名稱|消費店家|消費商店|消費地點|交易商店|商店|店家|商家|特店|店名|交易地點|地點|merchant|where|刷卡商家)\\s*[:：]\\s*(.{1,40}?)${STOP}`, 'i'),
  new RegExp(`(?:paid to\\s|(?:^|[\\s,，。;；(（/])(?:特店名稱|特約商店|商店名稱|消費店家|消費商店|消費地點|交易商店|商店|店家|商家|特店|店名|merchant|where|刷卡商家))\\s*(.{1,40}?)${STOP}`, 'i'),
  /(?:「|『|【)([^」』】]{1,30})(?:」|』|】)/,
  new RegExp(`(?:^|[^存現])(?:於|在|向|至|到|給|已為|@)\\s*(?!\\d{1,4}[/年月:-])(.{1,40}?)${STOP}`),
  /\b(?:at|with|from|to(?! [A-Z][a-z]+ [A-Z][a-z]+\b)|by)\s+(?!\d{1,2}:\d{2})((?!your\b|a\b|the card|card\b|visa\b|account\b|you\b)[A-Za-z0-9][^,;\n]{0,40}?)(?=\s+(?:on|for|with|was|has|is|using|in the amount|in\b|to your|totaling|of \$|- |\(|exceed|above|more than|via)|\s*[,;!(\n]|\.\s|\.?$|\s+(?:NT\$|US\$|\$|USD))/i,
  /\(([^()]{2,40})\)/
];
const NOTSHOP = /^(安全|驗證|帳號|dear|approved|特店名稱|備註|給|以$|pending$|@?gogo卡|將於|帳單中|由|日本$|泰國$|韓國$|美國$|華南$|土銀$|apple pay$|保費|report|交易|抵用|剛|約|已扣|預|其|含|刷|嗶|繳|取消|成功|紅利|原交易|原始|原信用卡|checkout|you |we |jkopay|DBS|星展|國泰世華$|中國信託$|台新銀|臺企銀|台企銀|彰銀|台新國際|網路|於|our |台新$|國泰$|玉山$|中信$|永豐$|富邦$|作為|住宿押金|末|尾|刷卡|付款|支付|分期|授權|扣款|退款|退貨|加值|感謝|折合|approx|自動|土銀|街口|分期|分\d|實付|paypay|末4|卡末|正卡|附卡|本次|本月|本期|非本人|若|如|請|其他|完成|成功|可|消費|帳戶|感應|正|了|是|與|和|貴|親愛|this|we|see|reply|text|view|tap|if|was|date|amount|the |卡號|信用卡|您|你|NT|\$|\d+$|\d{1,2}[:/]|今日|本日|昨日|線上|國外|海外|網路$|card|your|account|ending|通知|消費|交易|a |an )|銀行|卡$|卡片$|card$|通知$|錢包$|您|您好|回饋|餘額|額度|點$|VISA|Mastercard|JCB|payment|transaction|purchase|refund|alert|successful/i;
const CUT = new RegExp(`(?:剛刷了|刷卡|刷了|簽帳|付了|扣繳|繳交|消費|交易|授權|付款|支付|扣款|感應|退款|退貨|刷退|退回|分期|預授權|圈存|保留|乘車|騎乘|加值|金額|已將|已|卡號|末四碼|末碼|尾號|信用卡|元|issued|placed|requested|authorized|charged|refunded|has |was |for |on your|(?:${CK})\\s*:?\\s*\\$?\\s*\\d|\\$\\s?\\d)`, 'i');
const undate = t => t.replace(/\d{2,4}[\/年-]\d{1,2}[\/月-]\d{1,2}日?|\d{1,2}[\/月]\d{1,2}日?|\d{1,2}:\d{2}(:\d{2})?( ?[AP]M)?( ET| PT)?|(?<!\d)(0[1-9]|1[0-2])[0-3]\d\s+[0-2]\d[0-5]\d(?!\d)/gi, ' ').replace(/[^\S\n]+/g, ' ');
const okShop = s => s && !NOTSHOP.test(s) && !/^[\d,.\s]+$/.test(s) && !new RegExp(`^(?:${CK})?\\s*\\$?\\d[\\d,.]*\\s*(?:元)?$`, 'i').test(s);
function shopOf(text, plain) {
  const t = undate(text.replace(/備註.*$/, '')).replace(/(\d),(?=\d{3})/g, '$1');
  if (!plain) for (const re of SHOP) {
    const g = new RegExp(re.source, re.flags.replace('g', '') + 'g'); let m;
    while ((m = g.exec(t))) { const s = cleanShop(m[1]); if (okShop(s)) return s; g.lastIndex = m.index + 1; }
  }
  // 沒有固定句型時：找出不含金額、卡片、日期字眼的那一段
  for (const seg of t.split(/ \/ |[▸►:\n,，。;；!！｜|()（）「」『』【】]|\. |・|⏎/)) {
    const k = seg.search(CUT), s = cleanShop((k >= 0 ? seg.slice(0, k) : seg).replace(/^\s*(給|於|在|為|for|to|at)\s+/i, '').replace(/[^\p{L}\p{N}\p{M}\s.&'’*/+#\-:]/gu, ' '));
    if (s.length > 1 && okShop(s) && /\p{L}/u.test(s) && !/^(台北市|新北市|台中市|高雄市|台灣|東京都|taipei|tokyo)$/i.test(s)) return s;
  }
  return '';
}
const zh = z => { const D = '零一二三四五六七八九', i = z.indexOf('十'); const d = c => c === '兩' ? 2 : D.indexOf(c); return i < 0 ? d(z) : (i ? d(z[0]) : 1) * 10 + (z[i + 1] ? d(z[i + 1]) : 0); };
// ---------- 錢包通知是哪張卡 ----------
// 標題多半是卡名，有時標題是店名、內文才寫用哪張卡。只回傳你設定過的卡的代號，卡名原文不留。
const WALLET = /^(錢包|wallet|applewallet|applepay|comapplepassbook)$/;
const BANKS = [['玉山', 'esun', 'e.sun'], ['國泰', 'cathay'], ['中國信託', '中信', 'ctbc'], ['台新', 'taishin', 'richart'], ['富邦', 'fubon'], ['永豐', 'sinopac', 'dawho'], ['第一銀', '第一商', 'firstbank'], ['華南', 'huanan', 'hncb'], ['彰化', '彰銀', 'chb'], ['合作金庫', '合庫', 'tcb'], ['兆豐', 'megabank'], ['聯邦', 'ubot', 'unionbank'], ['星展', 'dbs'], ['滙豐', '匯豐', 'hsbc'], ['渣打', 'standardchartered'], ['凱基', 'kgi'], ['元大', 'yuanta'], ['遠東', '遠銀', 'feib'], ['新光', 'skbank'], ['樂天', 'rakuten'], ['將來', 'nextbank'], ['王道', 'obank'], ['連線', 'linebank'], ['臺灣銀', '台灣銀', '台銀', 'bankoftaiwan'], ['土地銀', '土銀', 'landbank'], ['台灣企銀', '臺灣企銀', '台企銀', '臺企銀'], ['上海商', '上海銀', 'scsb'], ['陽信', 'sunnybank'], ['台中銀', '臺中銀'], ['chase', 'jpmorgan'], ['amex', 'americanexpress', '美國運通'], ['bankofamerica', 'bofa'], ['citi', '花旗'], ['capitalone'], ['discover'], ['wellsfargo'], ['usbank'], ['applecard']];
const flat = s => half(s).toLowerCase().replace(/[\s\-_.·・|｜「」()（）]/g, ''), bankOf = s => BANKS.findIndex(b => b.some(k => s.includes(k.replace('.', ''))));
const core = s => { let x = flat(s); BANKS.forEach(b => b.forEach(k => { x = x.split(k.replace('.', '')).join(''); })); return x.replace(/國際|世華|商業|行動|信用卡|簽帳金融卡|金融卡|聯名卡|聯名|銀行|visa|mastercard|master|jcb|world|signature|infinite|platinum|御璽|白金|商務|鈦金|無限|晶緻|極緻|世界|台北|debit|credit|bank|card|卡/g, ''); };
const BARE = '只寫 $，幣別是猜的，選好卡就會改對';
const US_AT = BANKS.findIndex(b => b[0] === 'chase');
const TRANSIT = /^(悠遊卡|easycard|一卡通|ipass|愛金卡|icash|suica|pasmo|icoca|octopus|八達通|tmoney|clipper|ventra|omny)(卡|card)?$/;
const isDebit = s => /debit|金融卡|簽帳/i.test(s), isCredit = s => /信用卡|credit ?card/i.test(s);
// 銀行自己的通知：同一家有好幾張卡時，看有沒有寫卡名，或寫明是金融卡還是信用卡。分不出來就回空的。
function bankCard(text, own) {
  if (own.length < 2) return ''; const t = flat(text), named = own.filter(c => [c.name].concat(c.match || []).some(n => { const f = flat(n), k = core(n); return (f.length >= 3 && core(n).length >= 1 && bankOf(f) >= 0 && t.includes(f)) || (k.length >= 3 && t.includes(k)); })); if (named.length === 1) return named[0].id;
  const d = isDebit(text), r = isCredit(text); if (d === r || own.some(c => c.debit == null)) return ''; const k = own.filter(c => !!c.debit === d); return k.length === 1 ? k[0].id : '';
}
function cardFrom(text, cards) {
  const t = flat(text), tb = bankOf(t), tc = core(text); if (!t) return null; const hits = [];
  for (const c of cards || []) {
    if (c.kind) continue; let best = 0; for (const nm of [c.name].concat(c.match || [])) {
      const n = flat(nm), nc = core(nm), nb = bankOf(n) >= 0 ? bankOf(n) : bankOf(flat(c.app || '')); if (!n || (tb >= 0 && nb >= 0 && tb !== nb)) continue;
      const score = n === t ? 100 : (nc.length >= 2 || (nc && tb >= 0 && tb === nb)) && nc === tc ? 90 : nc.length >= 2 && tc.includes(nc) ? 50 + nc.length : tc.length >= 2 && nc.includes(tc) ? 40 + tc.length : tb >= 0 && tb === nb && (!tc || !nc) ? 10 : 0; best = Math.max(best, score);
    } if (best && ((isDebit(text) && c.debit === false) || (isCredit(text) && c.debit === true))) best -= 3; if (best) hits.push([best, c.id]);
  }
  hits.sort((a, b) => b[0] - a[0]); if (!hits.length || (hits[1] && hits[1][0] === hits[0][0])) return null; return { id: hits[0][1], sure: hits[0][0] > 10 };
}
const CARDISH = /信用卡|金融卡|銀行|visa|master ?card|\bcard\b|\bjcb\b|卡$/i, WITH = /(?:\bwith|\busing|使用|以|用)\s*「?([^」,，。\n]{2,40})/i;
function walletNote(title, body, cards) {
  const w = body.match(WITH), rest = body.replace(WITH, ' '), byBody = w && cardFrom(w[1], cards), byTitle = cardFrom(title, cards);
  const titleIsCard = byBody ? false : !!(byTitle && byTitle.sure) || CARDISH.test(title) || !!shopIn(rest); const hit = byBody || (titleIsCard ? byTitle : null);
  const s = shopIn(rest); return { hit, shop: s || (titleIsCard ? '' : cleanShop(title)) };
}
// 內文自己有沒有寫店名：金額、狀態字以外的第一段
function shopIn(body) {
  const m = body.match(/\b(?:at|from)\s+(.+?)(?=\s+for\b|\s*[:.,(]|$)/im); if (m && !/\brefund\b/i.test(m[1])) return cleanShop(m[1]);
  for (const ln of body.split('\n')) { const k = ln.search(CUT), s = cleanShop(k >= 0 ? ln.slice(0, k) : ln); if (s && /\p{L}/u.test(s) && !/^refund|退/i.test(s) && okShop(s)) return s; } return '';
}
// 入帳通知。只留金額和種類，匯款人和帳號都不留。薪水、獎學金、利息這種看得出來的直接算收入；其他先問，因為可能是自己轉給自己或朋友還錢。
const PAYIN = [['薪水', '薪資入帳', /薪資|薪水|薪轉|工資|獎金(?!活動)|payroll|salary|direct[- ]?dep(osit)?/i], ['獎學金', '獎學金入帳', /獎(助)?學金|助學金|scholarship|fellowship|stipend/i], ['其他收入', '利息或股利', /利息|股利|股息|interest (paid|payment|credited|earned)|dividend/i], ['其他收入', '退稅', /退稅|tax refund|irs treas/i]];
function payIn(text, list) {
  if (!/入帳|存入|轉入|匯入|收到.{0,16}(轉帳|匯款|款項)|撥款|deposit|sent you|paid you|received (money|a payment|\$)|you received|credited to your/i.test(text)) return null;
  if (/轉出|匯出|提款|提領|支出|扣款|扣帳|扣繳|已轉帳|轉帳(交易)?成功|轉給|約定轉入帳號|轉入(帳號|帳戶|銀行)|消費|刷卡|特店|商店|退貨|退刷|繳款|卡款|卡費|貸款|借款|撥貸|信貸|you sent|payment sent|you paid|withdraw|purchase|charged|security deposit|loan|payment (was |has been )?(received|posted)|thank you for your payment/i.test(text)) return null;
  if (/將於|預計|即將|設定(完成|成功)|未入帳|無法|失敗|優惠|活動|抽|登錄|回饋|點數|紅利|購物金|獲得|享|scheduled|will be|upcoming|on its way|requested|requests|set up|enroll|limit|offer|bonus|earn|pending/i.test(text)) return null;
  const a = list.filter(a => !a.bad).find(a => a.real) || list.find(a => !a.bad); if (!a || !(a.v > 0)) return null;
  const k = PAYIN.find(k => k[2].test(text)); return { kind: k ? 'income' : 'maybe', cat: k ? k[0] : '其他收入', shop: k ? k[1] : '有錢入帳', amt: a.v, cur: a.cur };
}
// 從帳戶轉出去或繳費：可能是花費，也可能是繳卡費或轉給自己，先問再算
function payOut(text, list) {
  if (!/轉出|匯出|轉帳(交易)?(結果|成功|完成)|已轉帳|轉帳通知|繳費|繳交|繳納|代繳|代扣|扣繳/.test(text) || !/轉出|匯出|已轉帳|轉帳(交易)?(成功|完成)|繳(費|交|納)|代繳|代扣|扣繳/.test(text)) return null;
  if (/信用卡|卡費|卡款|帳單|帳款|消費|刷卡|特店|商店|貸款|將於|預計|即將|預約|設定|無法|失敗|未(成功|完成|繳)|優惠|活動|登錄|回饋|點數|享|抽|提醒|到期|截止|請於|請儘|逾期|額度|交割|證券|驗證/.test(text)) return null;
  const a = list.filter(a => !a.bad).find(a => a.real) || list.find(a => !a.bad); if (!a || !(a.v > 0)) return null;
  const fee = !/轉出|匯出|已轉帳|轉帳(交易)?(成功|完成)/.test(text); return { kind: 'out', shop: fee ? '繳費' : '轉出', amt: a.v, cur: a.cur, ask: fee ? '要算花費嗎？繳信用卡費就不要算，會算兩次' : '要算花費嗎？轉給自己或繳卡費不要算' };
}
// 帳戶異動通知，例如「台幣帳戶金額異動~提台幣90元」：只說進出，沒說在哪裡花，所以都先問。領現金不記
const ACCT = /(帳戶|帳號|存款|活存|活儲|[臺台]幣|外幣|資金).{0,14}(異動|變動|往來|進出)|(異動|變動)(通知|金額|明細)/;
const MCUR = '(?:新?[臺台]幣|NT\\$?|NTD|TWD|US\\$|USD|美[元金]|JPY|日[圓幣元]|EUR|歐元|\\$)', MNUM = '(\\d[\\d,]*(?:\\.\\d+)?)', MOUT = '支出|提出|轉出|匯出|扣款|扣帳|扣繳|扣除|減少|扣|提|支', MIN_ = '存入|轉入|匯入|收入|入帳|增加|存|入';
const MOVED = new RegExp(`(${MOUT}|${MIN_})(?:金額|了)?\\s*[:：]?\\s*(?:(${MCUR})\\s*[:：]?\\s*\\$?\\s*${MNUM}|${MNUM}\\s*(元|圓|${MCUR}))`), SIGNED = new RegExp(`(?:異動|變動)(?:金額)?\\s*[:：~～]?\\s*(${MCUR})?\\s*([+\\-−])\\s*(${MCUR})?\\s*\\$?\\s*${MNUM}`);
const mcur = s => !s ? '' : /美|US/.test(s) ? 'USD' : /日|JPY/.test(s) ? 'JPY' : /歐|EUR/.test(s) ? 'EUR' : s === '$' || s === '元' || s === '圓' ? '' : 'TWD';
function moved(text) {
  if (!ACCT.test(text) || /消費|刷卡|特店|商店|刷退|退款|退貨|提款|提領|現金|ATM|信用卡|卡費|卡款|設定|啟用|開啟|關閉|門檻|預計|即將|將於|無法|失敗|未成功|未完成|優惠|活動|登錄|回饋|點數|抽|享|送/i.test(text)) return null;
  let out, cur, n; const m = MOVED.exec(text), s = m ? null : SIGNED.exec(text); if (m) { out = new RegExp(`^(${MOUT})$`).test(m[1]); cur = mcur(m[2] || m[5]); n = m[3] || m[4]; } else if (s) { out = s[2] !== '+'; cur = mcur(s[1] || s[3]); n = s[4]; } else return null;
  if (!cur) { if (/外幣/.test(text)) return null; cur = 'TWD'; } const v = Number(n.replace(/,/g, '')); if (!(v > 0)) return null; const amt = round(v, dec(cur));
  if (out) return { kind: 'out', acct: true, shop: '帳戶扣款', amt, cur, ask: '在哪裡花的？領現金、轉給自己或繳卡費就按不算' };
  const k = PAYIN.find(k => k[2].test(text)); return { kind: k ? 'income' : 'maybe', cat: k ? k[0] : '其他收入', shop: k ? k[1] : '有錢入帳', amt, cur };
}
// iOS 27 常常不給第三方 app 的名稱，只給代號（Bundle Identifier）。代號查自 App Store。
const BUNDLE = { 'com.chase': 'Chase', 'com.capitalone.enterprisemobilebanking': 'Capital One', 'com.discoverfinancial.mobile': 'Discover', 'com.fubon.aibank': 'Fubon+', 'tw.com.piapp.www': 'Pi 拍錢包', 'com.linepaytw.upay': 'LINE Pay', 'com.apple.passbook': 'Wallet', 'com.linebank.tw': 'LINE Bank', 'tw.com.taishinbank.richart': 'Richart', 'tw.com.taishinbank.mobile': '台新銀行', 'com.chinatrust.mobilebank': '中國信託', 'tw.com.esunbank.mobilebanking.release': '玉山銀行', 'tw.com.esunbank.app.esunwallet': '玉山 Wallet', 'com.jkos.jkos': '街口支付', 'tw.gov.post.mpost': '行動郵局', 'com.sinopac.dawho': '大戶DAWHO', 'tw.com.mma.xphone': '永豐行動銀行', 'jp.naver.line': 'LINE', 'com.apple.mobilesms': 'Messages' };
const appName = s => BUNDLE[half(s).trim().toLowerCase()] || half(s);
// app 名稱是空的時候：只收銀行和付款 app 的正式寫法，看起來像聊天的不讀
const FORMAL = /您|貴戶|本行|(消費|交易|刷卡|付款|扣款|入帳|簽帳|授權)(通知|成功|完成|金額)|末[四4二2兩]碼|ending in|your (card|account)|you made a|you paid|was (charged|approved|authorized)/i;
function parse(note, sources) {
  const title = half(note.title), body = lines(note.body); let app = appName(note.app);
  if (!app && sources && sources.strict && FORMAL.test(title + '\n' + body) && !/我|\b(I|I'm|my)\b/.test(title + '\n' + body)) {
    const t = (title + body).replace(/\s+/g, '').toLowerCase(), ks = []; sources.forEach(s => { if (s.type !== 'apple') s.match.forEach(k => { const w = k.replace(/\s+/g, '').toLowerCase(); if (w.length >= 4 || /銀行|街口|郵局/.test(w)) { const i = t.indexOf(w); if (i >= 0) ks.push([i, -w.length, k]); } }); });
    const hit = ks.sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]; if (hit) app = hit[2]; else sources = Object.assign(sources.slice(), { cards: sources.cards, strict: false });
  }
  const isWal = WALLET.test(flat(app)), walSrc = isWal ? (sources || []).find(s => s.type === 'apple') || null : null;
  const strict = !!(sources && sources.strict), tight = s => s.replace(/\s+/g, '').toLowerCase(), chat = CHAT.test(app) || !app;
  if (strict && !walSrc && !(sources || []).some(s => s.match.some(k => k.trim() && (tight(title) === tight(k) || (!chat && (s.type === 'apple' ? tight(app) === tight(k) : tight(app).includes(tight(k)))))))) return { kind: 'ignore', why: '不是你設定的來源，沒有讀' };
  const named = (sources || []).some(s => s.match.some(k => k.trim() && title.toLowerCase().includes(k.trim().toLowerCase()) && title.length <= k.trim().length + 8));
  if (CHAT.test(app) && !(named || (!(sources && sources.strict) && OFFICIAL.test(title)))) return { kind: 'ignore', why: '不是官方帳號，沒有讀' };
  const text = title + (title ? '。' : '') + body;
  const src = isWal ? walSrc : (strict && chat ? (sources || []).find(s => s.match.some(k => tight(title) === tight(k))) : null) || [app, title].reduce((r, w) => r || (sources || []).find(s => s.match.some(k => k.trim() && (s.type === 'apple' ? tight(w) === tight(k) : tight(w).includes(tight(k))))), null) || null;
  const wal = isWal || (src && src.type === 'apple') ? walletNote(title, body, sources && sources.cards) : null, wc = wal && wal.hit && (sources.cards || []).find(c => c.id === wal.hit.id), tb = wal ? bankOf(flat(title)) : -1;
  const sureCur = wc ? wc.cur : tb >= 0 ? (tb < US_AT ? 'TWD' : 'USD') : '';
  // 不知道是哪張卡時：有角分、美國店址或美國卡字樣才猜美元，其他當台幣，並請人看一下
  const guess = !wal || sureCur ? '' : USB.test(text) || /, [A-Z]{2}\b/.test(body) || /\$\s?[\d,]+\.(?!00)\d\d/.test(text) ? 'USD' : 'TWD';
  const home = sureCur || guess || (src && src.home) || (/taiwan/i.test(app) ? 'TWD' : USB.test(app + ' ' + text) || !HAN.test(title + body) ? 'USD' : 'TWD');
  const drop = why => ({ kind: 'ignore', why });
  if (/證券|securities|大戶投|投信/i.test(app)) return drop('證券通知');
  if (R.otp.test(text)) return drop('驗證碼');
  if (R.fail.test(text)) return drop('沒有成功的交易');
  if (wal && TRANSIT.test(flat(title)) && !(wal.hit && wal.hit.sure) && (shopIn(body) || /餘額|balance|→/i.test(body))) return drop('交通卡，不記');
  let list = amounts(body, home, !!wal); if (!list.some(a => !a.bad)) list = list.concat(amounts(title, home, !!wal));
  if (!list.length) return drop('沒有金額');
  const act = /(消費|刷卡|授權|交易|付款|支付|扣款|退款|退貨|退刷|加值|儲值|感應|購物)(金額|通知|成功|完成|已|共|了|:|：|\s|NT|\$|\d|新)|(purchase|transaction|charge|charged|spent|paid|authorized|approved|refund|credit)/i.test(text);
  if (R.login.test(text) && !act) return drop('登入通知');
  const isRefund = R.refund.test(text.replace(/(如需|若需|如欲|欲|如要|可|不可|無法)[^。\n]{0,8}(退款|退貨|退換貨)[^。\n]*/g, '')), isTop = R.topup.test(text);
  const got = src && src.type === 'bank' && !wal && !isTop && (!isRefund || /退稅|tax ref/i.test(text)) && (moved(text) || payIn(text, list) || (!isRefund && payOut(text, list))); if (got) return Object.assign({ card: '', sure: false, md: null, memo: '', inst: null, paidBy: null, tail: '', src: src.id, type: 'bank', app: src.name }, got);
  if (R.bill.test(text) && !isRefund && !(src && src.type === 'wallet' && /(繳(款|費|納)|付款)(成功|完成)|已繳/.test(text) && !/信用卡|卡費|卡款/.test(text)) && !/(卡|card).{0,24}(消費|授權|purchase|transaction)/i.test(text)) return drop('帳單或繳款');
  if (R.move.test(text) && !isTop && !isRefund && !/(消費|刷卡|purchase|特店|商店)/i.test(text)) return drop('轉帳');
  if (/limited[- ]time|amex offers|activate now|add to card|(when|after) you spend|spend \$|received.{0,16}daily cash|數量有限|現折/i.test(text) && !/(付款|消費|交易|刷卡|授權)(已)?(成功|完成)|was (charged|approved|authorized)|you made/i.test(text)) return drop('廣告');
  if (/可申請|邀請|即日起|即將到期|(已|您)獲得.{0,12}(點|回饋|購物金)|(點數?|回饋金?|購物金)(已)?入帳|到期.{0,12}點|點.{0,20}到期/.test(text) && !/(付款|消費|交易|刷卡|授權)(已)?(成功|完成)/.test(text)) return drop('廣告或點數');
  if (!wal && !(src && src.type === 'apple') && AD.test(text) && !DONE.test(text)) return drop('廣告');
  if (R.promo.test(text) && !DONE.test(text)) {
    // 真的消費通知也可能附一句優惠；要有明確完成的消費才留下。
    if (!/(您|你).{0,40}(已|於|在).{0,30}(消費|刷卡|付款|扣款|支付)|消費(金額|通知|成功|完成)|刷卡(金額|成功)|付款(完成|成功|金額)|已(扣款|付款|授權)|授權成功|you (made|paid|spent)|(was|been) (charged|authorized|approved)|(purchase|transaction) of|交易\s*(NT|\$|[A-Z]{3})|card purchase|\$[\d,.]+ at |完成.{0,6}(消費|交易|付款)|退款|refund/i.test(text)) return drop('廣告');
  }
  if (!isRefund && !isTop && !R.spend.test(text) && !R.pend.test(text) && !(src && src.type === 'apple') && !isWal) return list.some(a => !a.bad) ? { kind: 'unread', why: '看不出是不是消費', app: src ? src.id : app.slice(0, 20), template: template(text) } : drop('不是消費');
  let ok = list.filter(a => !a.bad); if (!ok.length && (R.promo.test(text) || (AD.test(text) && !DONE.test(text)) || /點|帳單|回饋|優惠|送/.test(text))) return drop('只有優惠或帳單金額');
  if (!ok.length) return { kind: 'unread', why: '讀不出是哪個金額', app: src ? src.id : app.slice(0, 20), template: template(text) };
  const orig = ok.filter(a => !a.conv); if (orig.length) ok = orig;
  const pick = ok.find(a => a.real) || ok.find(a => a.good) || ok[0];
  let kind = isRefund ? 'refund' : isTop ? 'topup' : R.pend.test(text) && !/authorization or purchase/i.test(text) ? 'pending' : 'spend';
  if (isTop && /於.{1,20}消費|消費(金額|成功)/.test(text) && !/自動加值/.test(text)) kind = 'spend';
  if (kind === 'spend' && pick.cur === 'TWD' && pick.v <= 1) kind = 'pending';
  let inst = null; const im = text.replace(/([二兩三四五六七八九十]{1,3})\s*期/g, (_, z) => (zh(z) || z) + '期').match(/分\s*(\d{1,2})\s*期|(\d{1,2})\s*期(?:零利率|分期|0利率)|(?<!第)(?<!\d)(\d{1,2})\s*期(?!限|間|末)|(\d{1,2})\s*(?:monthly )?instal?lments/i);
  if (im && /分期|分\s*\d+\s*期|分為|,\s*\d+\s*期|instal/i.test(text)) { inst = Number(im[1] || im[2] || im[3] || im[4]); if (!(inst > 1 && inst <= 60)) inst = null; }
  const paidBy = /from your .{0,24}(balance|bank account)|從[^,，。\n]{0,24}(帳戶|銀行)|退[^,，。\n]{0,10}(街口|LINE ?Pay|悠遊付|您的)?(帳戶|餘額)|(錢包|銀行帳戶|連結帳戶|帳戶)(直接)?(付款|扣款|支付)|(扣款|付款)來源\s*[:：]?\s*悠遊付錢包|(錢包|帳戶|街口|LINE Pay Money|iPASS MONEY|悠遊付|電支)?\s*(帳戶)?餘額(付款|支付|扣款|扣抵)|(付款方式|支付方式|扣款來源|付款來源)\s*[:：]?\s*[^,，。;；]{0,10}(餘額|帳戶|Money|銀行)|LINE Pay Money|iPASS MONEY|(街口|悠遊付|電支|銀行|連結)帳戶\s*(付款|支付|扣款|餘額)|(以|用|從|由)[^,，。]{0,10}(餘額|帳戶)(付款|支付|扣款|扣)/i.test(text) && !/(付款|支付)方式\s*[:：]?\s*[^,，。]{0,12}(信用卡|卡\b|VISA|Master|JCB)/i.test(text) ? 'balance' : /(付款方式|支付方式|付款卡|付款來源|扣款來源)\s*[:：]?\s*[^,，。;；]{0,14}(卡|VISA|Master|JCB)|信用卡(付款|支付)|(以|用)[^,，。]{0,14}(信用卡|卡)[^,，。]{0,8}(付款|支付|完成)/i.test(text) ? 'card' : /with (your|a) (credit|debit)? ?card|(付款|支付)(方式|工具)\s*[:：]?\s*[^,，。;；\n]{0,12}(銀行|信託|信用卡|卡)|信用卡|credit card/i.test(text) ? 'card' : src && src.type === 'easy' ? 'balance' : null;
  const memo = kind === 'topup' ? (/悠遊/.test(text) ? '悠遊卡' : /一卡通(?! ?money)|ipass(?! ?money)/i.test(text) ? '一卡通' : /愛金卡|icash(?! ?pay)/i.test(text) ? '愛金卡' : /自動加值|autoload/i.test(text) ? '交通卡' : '') : '';
  const tm = text.match(/(?:末四碼|末4碼|末碼|尾號|卡號|ending(?: in)?|\.{3}|…|\*{1,})\s*[:：(]?\s*[*xX●•\-\s]*(\d{2,5})(?!\d)/i);
  const dm = text.match(/(?:(20\d{2}|1[1-9]\d)[\/年.-])?(\d{1,2})[\/月-](\d{1,2})(?:日|(?=\s|,|，|於|在|$))/), md = dm && +dm[2] <= 12 && +dm[2] && +dm[3] <= 31 && +dm[3] ? [+dm[2], +dm[3]] : null;
  const bk = !wal && src && src.type === 'bank' ? bankCard(text, (sources.cards || []).filter(c => c.src === src.id && !c.kind)) : '';
  return { card: wal && wal.hit ? wal.hit.id : bk, sure: !!bk || !!(wal && wal.hit && wal.hit.sure), bare: !!(wal && !sureCur && pick.bare), kind, md, memo, amt: pick.v, cur: pick.cur, shop: wal ? wal.shop : shopOf(body) || shopOf(title, true), inst, paidBy, tail: tm ? tm[1].slice(-2) : '', from: tight(app).slice(0, 20), src: src ? src.id : '', type: src ? src.type : 'other', app: src ? src.name : app.slice(0, 20) };
}

// ---------- 帳本 ----------
const newBook = cfg => ({ v: 1, cfg, tx: [], unread: [], last: {}, seq: 0, checks: {}, log: { in: 0, ignored: 0, merged: 0 } });
const parts = (t, tz) => { const d = new Date(t + tz * 36e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const p2 = n => String(n).padStart(2, '0');
const dayOf = (t, tz) => { const p = parts(t, tz); return `${p.y}-${p2(p.m)}-${p2(p.d)}`; };
const dayNum = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY);
const numDay = n => new Date(n * DAY).toISOString().slice(0, 10);
const norm = s => half(s).toLowerCase().replace(/(股份)?有限公司|分公司|門市|台灣|臺灣|taiwan|\bco\.?,?|\bltd\.?|\binc\.?|連加\*?|街口(支付|電支)?[*＊-]?|line ?pay[*＊-]?|[\s\-_*.,'’&/()#:]/g, '');
function alike(a, b, names) {
  const x = norm(a), y = norm(b); if (!x || !y) return 0;
  const g = s => { for (const k in names || {}) if (names[k].some(n => s.includes(norm(n)))) return k; return ''; };
  if (x === y || (g(x) && g(x) === g(y))) return 1;
  if (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) return .9;
  const bi = s => { const r = new Set(); for (let i = 0; i < s.length - 1; i++) r.add(s.slice(i, i + 2)); return r; };
  const A = bi(x), B = bi(y); let n = 0; A.forEach(k => B.has(k) && n++); return A.size + B.size ? 2 * n / (A.size + B.size) : 0;
}
function rate(cfg, cur, day) { if (cur === 'TWD') return 1; const r = (cfg.rates || []).filter(x => x.cur === cur && x.day <= day).sort((a, b) => a.day < b.day ? 1 : -1)[0] || (cfg.rates || []).find(x => x.cur === cur); return r ? r.twd : null; }
function twd(book, x) { if (x.billed != null) return x.billed; const r = rate(book.cfg, x.cur, x.day); if (r == null) return null; const c = card(book, x.card); const fee = c && c.cur === 'TWD' && x.cur !== 'TWD' ? 1 + (c.fxFee || 0) : 1; return Math.round(x.amt * r * fee); }
const card = (book, id) => book.cfg.cards.find(c => c.id === id);
function whichCard(book, p) {
  if (p.card && card(book, p.card)) return p.card;
  if (p.paidBy === 'balance') { const w = book.cfg.cards.find(c => c.src === p.src && c.kind === 'wallet'); if (w) return w.id; }
  if (p.kind === 'topup') return '';
  const cs = book.cfg.cards.filter(c => c.src === p.src && c.kind !== 'wallet');
  if (cs.length === 1) return cs[0].id;
  if (cs.length > 1 && p.tail) { const h = cs.filter(c => c.tail && c.tail === p.tail); if (h.length === 1) return h[0].id; }
  return '';
}
const flag = (x, w) => { if (!x.why.includes(w)) x.why.push(w); };
const unflag = (x, w) => { x.why = x.why.filter(k => k !== w); };
const live = x => !x.gone && (x.kind === 'spend' || x.kind === 'refund' || x.kind === 'fee');
// 收到一則通知。t 是手機收到通知的時間（毫秒）。
const withCards = cfg => { const a = cfg.sources.slice(); a.cards = cfg.cards; return a; };
const add = (book, note) => addParsed(book, parse(note, withCards(book.cfg)), note.t);
const ASK = '是收入嗎？自己轉帳不算，朋友還的可以扣掉', ASK0 = '是收入嗎？自己轉帳、朋友還錢不算';
function addIncome(book, p, t) {
  const day = dayOf(t, book.cfg.tz), ins = book.tx.filter(x => x.kind === 'income' || x.kind === 'maybe'), same = x => x.cur === p.cur && Math.abs(x.amt - p.amt) < .005, auto = x => x.types.includes('bank');
  const again = ins.find(x => auto(x) && same(x) && x.src === p.src && Math.abs(x.t - t) <= 10 * MIN); if (again) { again.n++; if (again.kind === 'maybe' && p.kind === 'income' && !again.gone) { again.kind = 'income'; again.cat = p.cat; again.shop = p.shop; again.why = []; } book.log.merged++; return { did: 'merge', id: again.id, why: '同一筆入帳' }; }
  // 自己先記過、或設成固定的：同金額、差五天內，接到同一筆
  const hand = ins.find(x => !auto(x) && !x.gone && same(x) && Math.abs(dayNum(x.day) - dayNum(day)) <= (x.key ? 5 : 1)); if (hand) { hand.types.push('bank'); hand.src0 = hand.src; hand.src = p.src; hand.t = t; hand.day = day; book.log.merged++; return { did: 'merge', id: hand.id, why: '你已經記過這筆收入' }; }
  const x = { id: ++book.seq, t, day, amt: p.amt, cur: p.cur, shop: p.shop, card: '', cat: p.cat, kind: p.kind, src: p.src, types: ['bank'], memo: '', wallet: '', inst: null, billed: null, st: '', n: 1, why: [], gone: false, seen: [] };
  if (p.kind === 'maybe') flag(x, ASK); else if (ins.some(y => y.key && !y.gone && !auto(y) && y.day.slice(0, 7) === day.slice(0, 7) && y.cat === p.cat)) flag(x, `你設過固定的${p.cat}，看是不是同一筆`);
  if (rate(book.cfg, x.cur, x.day) == null) flag(x, '沒有匯率'); book.tx.push(x); return { did: 'add', id: x.id };
}
// 帳戶扣款和刷卡通知是不是同一筆錢：信用卡不會當場從帳戶扣，所以不算；銀行或 Apple Pay 要確定是同一家的金融卡
const fromAcct = (book, src, y) => { const c = card(book, y.card); if (c && c.debit === false) return false; return y.types.includes('wallet') || (!!c && c.debit === true && c.src === src); };
function addOut(book, p, t) {
  const day = dayOf(t, book.cfg.tz), same = x => x.cur === p.cur && Math.abs(x.amt - p.amt) < .005 && !x.gone, merge = (x, why) => { book.log.merged++; return { did: 'merge', id: x.id, why }; };
  const again = book.tx.find(x => x.ask && x.cur === p.cur && Math.abs(x.amt - p.amt) < .005 && x.src === p.src && Math.abs(x.t - t) <= 5 * MIN); if (again) { again.n++; return merge(again, '同一筆轉出'); }
  // 自己先記過、設成固定的，或付款 app 已經記了：接到同一筆
  const hand = book.tx.find(x => x.kind === 'spend' && same(x) && x.src === 'manual' && !x.go && !x.ask && !x.outOk && (!x.card || (card(book, x.card) || {}).kind === 'cash') && Math.abs(dayNum(x.day) - dayNum(day)) <= (x.key ? 5 : 1)); if (hand) { hand.outOk = true; return merge(hand, '你已經記過這筆'); }
  const pay = book.tx.find(x => (x.kind === 'spend' || x.kind === 'topup') && same(x) && !x.ask && (p.acct ? fromAcct(book, p.src, x) : x.types.includes('wallet') && !x.types.includes('bank')) && !x.outOk && Math.abs(x.t - t) <= 10 * MIN); if (pay) { if (p.acct) pay.outOk = true; return merge(pay, p.acct ? '這筆消費已經記了' : '付款 app 已經記了'); }
  const x = { id: ++book.seq, t, day, amt: p.amt, cur: p.cur, shop: p.shop, card: card(book, 'cash') ? 'cash' : '', kind: 'out', ask: p.ask, src: p.src, types: ['bank'], memo: '', wallet: '', inst: null, billed: null, st: '', n: 1, why: [p.ask], gone: false, seen: [] }; if (p.acct) x.acct = true;
  if (rate(book.cfg, x.cur, x.day) == null) flag(x, '沒有匯率'); book.tx.push(x); return { did: 'add', id: x.id };
}
// 手機上：通知一到就先 parse（只剩金額、店名、時間），原文當場丟掉；之後才進帳本。
// 帳戶扣款被真正的消費取代時，記住換成哪一筆，朋友還的錢才會跟著走
let swap = null;
function addParsed(book, p, t) { swap = null; const r = addNote(book, p, t); if (swap && r.id) swap.became = r.id; swap = null; return r; }
function addNote(book, p, t) {
  // 不管交通卡時，信用卡幫交通卡加值就是花掉的錢，算在那張信用卡上
  if (p.kind === 'topup' && p.memo && p.paidBy !== 'balance' && !card(book, 'easy')) p = Object.assign({}, p, { kind: 'spend', shop: p.memo + '加值' });
  const tz = book.cfg.tz; book.log.in++; if (p.src) book.last[p.src] = t;
  if (p.kind === 'ignore') { book.log.ignored++; return { did: 'ignore', why: p.why }; }
  if (p.kind === 'unread') { book.unread.push({ id: ++book.seq, day: dayOf(t, tz), app: p.app, template: p.template }); return { did: 'unread', why: p.why }; }
  if (p.kind === 'income' || p.kind === 'maybe') return addIncome(book, p, t); if (p.kind === 'out') return addOut(book, p, t);
  if (p.kind === 'spend' || (p.kind === 'topup' && p.type === 'wallet')) { const y = { card: whichCard(book, p), src: p.src, types: [p.type] }, o = book.tx.find(x => (x.kind === 'out' || (x.acct && x.kind === 'spend')) && !x.gone && x.cur === p.cur && Math.abs(x.amt - p.amt) < .005 && Math.abs(x.t - t) <= 10 * MIN && (x.acct ? fromAcct(book, x.src, y) : p.type === 'wallet')); if (o) { o.gone = true; swap = o; } }
  const near = (x, ms) => Math.abs(x.t - t) <= ms, same = x => x.cur === p.cur && Math.abs(x.amt - p.amt) < .005 && x.kind === p.kind && !x.gone;
  const shopOk = x => !x.shop || !p.shop || alike(x.shop, p.shop, book.cfg.names) >= .5;
  const cid = whichCard(book, p), pool = book.tx.filter(x => x.t > t - 3 * DAY && !x.st);
  // 同一家銀行有兩個 app（例如玉山銀行和玉山 Wallet）各送一則：五分鐘內同金額，只算一筆
  const two = p.type === 'bank' && p.from && !p.inst && pool.find(x => same(x) && x.src === p.src && x.from && !x.from.includes(p.from) && near(x, 5 * MIN) && !(cid && x.card && x.card !== cid) && (shopOk(x) || !HAN.test(x.shop) !== !HAN.test(p.shop)));
  if (two) { two.from.push(p.from); if (cid && !two.card) { two.card = cid; unflag(two, '不知道是哪張卡'); } if (p.shop && !two.shop) { two.shop = p.shop; unflag(two, '通知沒寫店名'); } (two.seen = two.seen || []).push(p.src + '|' + norm(p.shop)); book.log.merged++; return { did: 'merge', id: two.id, why: '同一家銀行的兩個 app 是同一筆' }; }
  // 同一個 app 重送：內容相同、一分半內 → 視為同一筆
  const again = pool.find(x => same(x) && near(x, 90e3) && (x.seen || []).includes(p.src + '|' + norm(p.shop)) && (!cid || x.card === cid));
  if (again && p.type !== 'apple') { again.n++; book.log.merged++; if (again.n === 2) flag(again, '收到兩則一樣的通知，只算一筆'); return { did: 'merge', id: again.id, why: '同一則重送' }; }
  // 兩則都知道是哪張卡、卻是不同張 → 不是同一筆。錢包卡名只對到銀行時，以銀行通知為準。
  const clash = x => !!(cid && x.card && x.card !== cid && !x.guess && !(p.card && !p.sure));
  // 錢包和銀行同一張卡、十分鐘內、同金額：店名一個中文一個英文也算同一筆
  const pair = x => (p.type === 'apple' && x.types.length === 1 && x.types[0] === 'bank') || (p.type === 'bank' && x.types.length === 1 && x.types[0] === 'apple');
  const bankSrc = id => (card(book, id) || {}).src;
  const sameCard = x => pair(x) && near(x, 10 * MIN) && ((!!cid && x.card === cid) || (!!cid && !x.card && x.src === bankSrc(cid)) || (!cid && !!x.card && p.src === bankSrc(x.card))), latin = s => !HAN.test(s || '');
  const oneShop = x => shopOk(x) || (sameCard(x) && latin(x.shop) !== latin(p.shop));
  // 自己先手動記了，之後才收到通知 → 接到同一筆，店名和分類照你寫的
  const hand = cid && p.kind === 'spend' && pool.find(x => x.types.length === 1 && x.types[0] === 'manual' && !x.key && same(x) && x.card === cid && Math.abs(dayNum(x.day) - dayNum(dayOf(t, tz))) <= 1);
  if (hand) { hand.types = [p.type]; hand.man = true; hand.t = t; hand.src = p.src; hand.seen = [p.src + '|' + norm(p.shop)]; if (!hand.shop) hand.shop = p.shop; hand.wallet = p.type === 'wallet' ? p.app : p.type === 'apple' ? 'Apple Pay' : ''; if (p.inst) hand.inst = p.inst; book.log.merged++; return { did: 'merge', id: hand.id, why: '你已經手動記過這筆' }; }
  // 銀行、LINE Pay／街口、Apple Pay 為同一筆各送一則 → 一對一合併
  if (p.paidBy !== 'balance' && p.kind !== 'topup') {
    const mate = pool.filter(x => same(x) && !x.types.includes(p.type) && (p.type !== 'wallet' || !x.wallet) && near(x, x.shop && p.shop && alike(x.shop, p.shop, book.cfg.names) >= .5 ? 12 * 60 * MIN : 10 * MIN) && !(card(book, x.card) || {}).kind && (x.types.concat(p.type).includes('wallet') || x.types.concat(p.type).includes('apple')) && (p.type !== 'apple' || oneShop(x)) && !clash(x))
      .sort((a, b) => (alike(b.shop, p.shop, book.cfg.names) - alike(a.shop, p.shop, book.cfg.names)) || Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (mate && (p.type !== 'wallet' || !mate.wallet)) {
      mate.shop0 = mate.shop; mate.types.push(p.type); (mate.seen = mate.seen || []).push(p.src + '|' + norm(p.shop)); book.log.merged++; if (cid && mate.guess && (!p.card || (p.sure && p.type === 'bank'))) { mate.card = cid; mate.guess = false; unflag(mate, '錢包只看得出銀行，看一下是不是這張卡'); } if (cid && !mate.card) { mate.guess = !!(p.card && !p.sure); if (mate.guess) flag(mate, '錢包只看得出銀行，看一下是不是這張卡'); mate.card = cid; unflag(mate, '不知道是哪張卡'); }
      if (p.type === 'bank') { mate.src = p.src; if (p.inst) mate.inst = p.inst; }
      if (p.type === 'wallet') { mate.wallet = p.app; if (p.shop) mate.shop = p.shop; } else { if (p.shop && !mate.shop) mate.shop = p.shop; if (p.type === 'apple' && !mate.wallet) mate.wallet = 'Apple Pay'; }
      if (mate.shop && p.shop && HAN.test(mate.shop0 || '') && HAN.test(p.shop) && !alike(mate.shop0, p.shop, book.cfg.names)) flag(mate, '兩則通知店名不同，當成同一筆');
      const TW = '半小時內有一筆一樣的，兩筆都先算', other = pool.find(y => y !== mate && same(y) && near(y, 30 * MIN) && y.card === mate.card && y.types.length > 1); if (mate.types.length > 1 && other) { unflag(mate, TW); unflag(other, TW); }   // 兩筆都各有兩家通知，確定是兩筆
      if (mate.shop) unflag(mate, '通知沒寫店名'); return { did: 'merge', id: mate.id, why: `和${p.type === 'bank' ? ` ${mate.wallet} ` : '銀行'}通知是同一筆` };
    }
  }
  // 外幣：錢包寫當地金額、銀行寫帳單金額。同一張卡、十分鐘內、換算差 6% 以內才算同一筆，金額以銀行為準。
  if (p.kind === 'spend' && (p.type === 'apple' || p.type === 'bank')) {
    const val = (a, c) => { const r = rate(book.cfg, c, dayOf(t, tz)); return r == null ? null : a * r; }, v = val(p.amt, p.cur);
    const h = v == null ? null : pool.find(y => y.kind === 'spend' && !y.gone && y.cur !== p.cur && sameCard(y) && val(y.amt, y.cur) != null && Math.abs(val(y.amt, y.cur) / v - 1) <= .06 && oneShop(y));
    if (h) { h.types.push(p.type); (h.seen = h.seen || []).push(p.src + '|' + norm(p.shop)); h.wallet = h.wallet || 'Apple Pay'; if (p.type === 'bank') { h.fx = h.cur; h.amt = p.amt; h.cur = p.cur; h.src = p.src; } else h.fx = p.cur; if (!h.shop) h.shop = p.shop; if (h.shop) unflag(h, '通知沒寫店名'); flag(h, '錢包和銀行寫的幣別不同，當成同一筆'); book.log.merged++; return { did: 'merge', id: h.id, why: '同一筆，幣別不同' }; }
  }
  if (p.kind === 'topup') { const h = pool.find(y => same(y) && !y.types.includes(p.type) && near(y, 10 * MIN)); if (h) { h.types.push(p.type); if (p.memo) h.memo = p.memo; book.log.merged++; return { did: 'merge', id: h.id, why: '同一次加值' }; } }
  let day0 = dayOf(t, tz); if (p.md) for (const y of [+day0.slice(0, 4), +day0.slice(0, 4) - 1]) { const d = `${y}-${p2(p.md[0])}-${p2(p.md[1])}`, g = dayNum(day0) - dayNum(d); if (g >= 0 && g <= 4) { day0 = d; break; } }
  if (p.kind === 'refund') { const dupR = book.tx.find(y => y.kind === 'refund' && !y.gone && !y.st && same(y) && (y.card === cid || !y.card || !cid) && dayNum(day0) - dayNum(y.day) <= 21 && alike(y.shop, p.shop, book.cfg.names) >= .8), n = book.tx.filter(y => y.kind === 'spend' && !y.gone && Math.abs(y.amt - p.amt) < .005 && (!cid || y.card === cid) && alike(y.shop, p.shop, book.cfg.names) >= .5).length; if (dupR && n < 2) { if (!dupR.card && cid) { dupR.card = cid; unflag(dupR, '不知道是哪張卡'); } flag(dupR, '收到兩次退款通知，只退一次'); book.log.merged++; return { did: 'merge', id: dupR.id, why: '同一筆退款' }; } }
  const x = { id: ++book.seq, t, day: day0, amt: p.kind === 'refund' ? p.amt : p.amt, cur: p.cur, shop: p.shop, card: cid, kind: p.kind, src: p.src, types: [p.type], memo: p.memo || '', wallet: p.type === 'wallet' ? p.app : p.type === 'apple' ? 'Apple Pay' : '', inst: p.kind === 'refund' ? null : p.inst, billed: null, st: '', n: 1, why: [], gone: false, seen: [p.src + '|' + norm(p.shop)] }; if (p.type === 'bank' && p.from) x.from = [p.from];
  if (p.card && !p.sure && cid) { x.guess = true; if (live(x)) flag(x, '錢包只看得出銀行，看一下是不是這張卡'); }
  if (!cid && live(x)) flag(x, '不知道是哪張卡');
  if (!p.shop && live(x)) flag(x, '通知沒寫店名');
  if (p.bare && !cid) { x.bare = true; flag(x, BARE); }
  if (x.kind === 'pending') flag(x, '預授權，還沒算進花費');
  const twin = pool.find(y => same(y) && live(y) && near(y, 30 * MIN) && y.types.includes(p.type) && norm(y.shop) === norm(x.shop) && y.card === x.card);
  if (twin) flag(x, '半小時內有一筆一樣的，兩筆都先算');
  // 預授權之後的正式金額
  if (x.kind === 'spend') { const h = pool.concat(book.tx.filter(y => y.t <= t - 3 * DAY && y.t > t - 14 * DAY)).find(y => (y.kind === 'pending' || y.hold) && !y.st && !y.gone && y.card === x.card && y.amt > 1 && y.shop && alike(y.shop, x.shop, book.cfg.names) >= .8); if (h) { h.gone = true; h.became = x.id; } }
  if (rate(book.cfg, x.cur, x.day) == null) flag(x, '沒有匯率');
  if (x.kind === 'refund' && !x.wallet) { const o = book.tx.filter(y => y.kind === 'spend' && !y.gone && y.card === x.card && y.wallet && y.amt >= x.amt && y.t < t && alike(y.shop, x.shop, book.cfg.names) >= .5).pop(); if (o) x.wallet = o.wallet; }
  book.tx.push(x); return { did: 'add', id: x.id };
}

// ---------- 帳單 ----------
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const shift = (y, m, k) => { const n = y * 12 + m - 1 + k; return [Math.floor(n / 12), n % 12 + 1]; };
function cycle(c, ym) { const y = +ym.slice(0, 4), m = +ym.slice(5, 7), [a, b] = shift(y, m, -1); const to = `${ym}-${p2(Math.min(c.close || 31, dim(y, m)))}`, pre = `${a}-${p2(b)}-${p2(Math.min(c.close || 31, dim(a, b)))}`; return { from: numDay(dayNum(pre) + 1), to, key: c.id + '|' + ym }; }
// 某張卡這一期帳單「應該」出現的項目（分期只算當期）
function due(book, c, ym) {
  const cy = cycle(c, ym), out = [];
  for (const x of book.tx) {
    if (x.card !== c.id || !live(x)) continue; const sign = x.kind === 'refund' ? -1 : 1, base = c.cur === 'TWD' ? twd(book, x) : x.cur === c.cur ? x.amt : null; if (base == null) continue;
    if (x.inst) { for (let k = 0; k < x.inst; k++) { const [y, m] = shift(+cycleOf(c, x.day).slice(0, 4), +cycleOf(c, x.day).slice(5, 7), k); if (`${y}-${p2(m)}` === ym && !(x.paid || []).includes(k + 1)) out.push({ x, k: k + 1, amt: instAmt(base, x.inst, k), est: false, edge: 99 }); } continue; }
    if (x.st ? x.st === cy.key : x.day >= cy.from && x.day <= cy.to) out.push({ x, amt: sign * base, est: x.cur !== c.cur, edge: dayNum(cy.to) - dayNum(x.day) });
  }
  return { cy, out, sum: round(out.reduce((s, o) => s + o.amt, 0), dec(c.cur)) };
}
function cycleOf(c, day) { const y = +day.slice(0, 4), m = +day.slice(5, 7), d = +day.slice(8, 10); if (d <= Math.min(c.close || 31, dim(y, m))) return `${y}-${p2(m)}`; const [a, b] = shift(y, m, 1); return `${a}-${p2(b)}`; }
const instAmt = (total, n, k) => { const each = Math.floor(total / n); return k === 0 ? total - each * (n - 1) : each; };
// 快速核對：只填帳單上的「本期新增消費」總額
function quick(book, cid, ym, total) {
  const c = card(book, cid), d = due(book, c, ym), diff = round(total - d.sum, dec(c.cur)), est = d.out.filter(o => o.est);
  const slack = est.reduce((s, o) => s + Math.abs(o.amt) * .05, 0); let hint = '';
  if (Math.abs(diff) < .005) return { state: 'same', diff, sum: d.sum, hint: '總額一樣' };
  const one = d.out.find(o => Math.abs(-o.amt - diff) < .005);
  const next = book.tx.filter(x => x.card === cid && live(x) && !x.inst && !x.st && dayNum(x.day) > dayNum(d.cy.to) && dayNum(x.day) <= dayNum(d.cy.to) + 1);
  if (Math.abs(diff) <= slack) hint = '差額可能只是外幣匯率，還是要看外幣那幾筆';
  else if (one && diff < 0) hint = `可能是「${one.x.shop || '沒寫店名'}」多算，或排到下一期`;
  else if (next.length && Math.abs(next.reduce((s, x) => s + twd(book, x), 0) - diff) < .005) hint = '可能是結帳隔天的消費提早入帳';
  else hint = diff > 0 ? '帳單比較多，可能有漏記' : '帳單比較少，可能有取消或重複';
  return { state: Math.abs(diff) <= slack ? 'fx' : 'diff', diff, sum: d.sum, hint };
}
const LATE = '接近結帳日，下期帳單再看';
// 逐筆核對。rows: {day, amt(帳單幣別，退款為負), shop, oc, oa, fee, k, n}
function reconcile(book, cid, ym, rows, force) {
  const c = card(book, cid), cy = cycle(c, ym), names = book.cfg.names, res = { matched: 0, fixed: [], missed: [], extra: [], fees: 0, late: [] };
  const old = book.tx.filter(x => x.card === cid && x.row && x.st), dup = rows.filter(r => !r.n && old.some(x => x.row === [r.day, r.amt, norm(r.shop)].join('|'))).length; if (dup && dup * 2 >= rows.filter(r => !r.n).length) return Object.assign(res, { stop: '這些明細已經對過了' });
  const lo = numDay(dayNum(cy.from) - 14), hi = numDay(dayNum(cy.to) + 1);
  const mine = book.tx.filter(x => !x.became && !x.st && (x.card === cid || x.card === '') && x.day >= lo && x.day <= hi && x.kind !== 'topup' && x.kind !== 'income' && x.kind !== 'maybe' && x.kind !== 'out' && !(x.inst && x.card === cid));
  if (!force && mine.length >= 6 && rows.length >= 6) { const am = mine.filter(x => !x.gone && x.card === cid), hit = rows.filter(r => { const i = am.findIndex(x => Math.abs((c.cur === 'TWD' ? twd(book, x) : x.amt) - Math.abs(r.amt)) < 1 || (alike(x.shop, r.shop, names) >= .5 && Math.abs(dayNum(x.day) - dayNum(r.day)) <= 3)); return i >= 0 && am.splice(i, 1); }).length; if (hit < Math.min(6, rows.length) * .34) return Object.assign(res, { stop: '這份明細和這張卡的紀錄幾乎對不起來，可能選錯卡。確定沒選錯，再按一次。', again: true }); }
  const inst = book.tx.filter(x => !x.gone && x.inst && x.card === cid), used = new Set(), left = [];
  const sgn = x => (x.kind === 'refund' ? -1 : 1);
  const cand = []; rows.forEach((r, i) => {
    if (r.fee || /自動加值|autoload/i.test(r.shop || '')) return;
    if (r.n) { const x = inst.filter(x => x.inst === r.n && !(x.paid || []).includes(r.k) && Math.abs(instAmt(twd(book, x), x.inst, r.k - 1) - r.amt) <= x.inst).sort((a, b) => alike(b.shop, r.shop, names) - alike(a.shop, r.shop, names))[0]; let y = x || inst.find(x => x.inst === r.n && !(x.paid || []).includes(r.k) && r.whole && Math.abs(x.amt - r.whole) <= r.whole * .15 && Math.abs(dayNum(x.day) - dayNum(r.day)) <= 4 && alike(x.shop, r.shop, names) >= .5);
      if (!y) { y = mine.find(x => !x.gone && !x.inst && x.kind === 'spend' && x.card === cid && alike(x.shop, r.shop, names) >= .5 && Math.abs(x.amt - (r.whole || r.amt * r.n)) <= r.n) || null; if (y) { y.inst = r.n; inst.push(y); } }
      if (y) { if (r.whole && y.amt !== r.whole) { res.fixed.push({ id: y.id, shop: y.shop, from: y.amt, to: r.whole }); y.amt = r.whole; } (y.paid = y.paid || []).push(r.k); y.why = []; r.hit = y.id; used.add(y.id); res.matched++; } return; }
    for (const x of mine) {
      if ((r.amt < 0) !== (x.kind === 'refund')) continue; const gap = dayNum(r.day) - dayNum(x.day); if (gap < -2 || gap > 14) continue;
      const s = alike(x.shop, r.shop, names), mineAmt = sgn(x) * (c.cur === 'TWD' ? twd(book, x) : x.cur === c.cur ? x.amt : twd(book, x) / (rate(book.cfg, c.cur, x.day) || 1)), oAmt = r.oa != null && r.oc === x.cur ? sgn(x) * x.amt : null;
      let sc = 0; const exact = (x.cur === c.cur && Math.abs(mineAmt - r.amt) < .005) || (oAmt != null && Math.abs(Math.abs(oAmt) - Math.abs(r.oa)) < .005), off = Math.abs(mineAmt - r.amt) / Math.max(1, Math.abs(r.amt));
      if (exact) sc = 100 - Math.abs(gap) * 3 + s * 30; else if (x.cur !== c.cur && off <= (Math.abs(gap) <= 3 ? .12 : .08)) sc = 60 - Math.abs(gap) * 3 + s * 30 - off * 100; else if (s >= .8 && (off <= .35 || x.kind === 'pending') && Math.abs(gap) <= 5) sc = 40 - Math.abs(gap) * 3 - Math.min(off, .4) * 40; else continue;
      if (exact && !s && x.shop && r.shop && Math.abs(gap) > 3) sc -= 40; if (x.kind === 'pending' && !(s >= .5)) continue; if (x.card === '') sc -= 8; if (x.gone) sc -= 50; if (sc > 20) cand.push([sc, i, x, exact]);
    }
  });
  cand.sort((a, b) => b[0] - a[0]);
  for (const [, i, x, exact] of cand) {
    const r = rows[i]; if (r.hit || used.has(x.id)) continue; r.hit = x.id; used.add(x.id); res.matched++;
    const was = twd(book, x); if (x.kind === 'pending') { x.kind = 'spend'; unflag(x, '預授權，還沒算進花費'); }
    x.row = [r.day, r.amt, norm(r.shop)].join('|'); x.card = cid; x.st = cy.key; x.why = []; x.gone = false; x.day = r.day; if (!x.shop) x.shop = cleanShop(r.shop);
    if (c.cur === 'TWD') x.billed = Math.abs(r.amt); else if (x.cur === c.cur) x.amt = Math.abs(r.amt); else { x.amt = Math.abs(r.amt); x.cur = c.cur; }
    if (!exact || was !== twd(book, x)) if (was !== twd(book, x)) res.fixed.push({ id: x.id, shop: x.shop, from: was, to: twd(book, x) });
  }
  for (const r of rows) {
    if (r.hit) continue;
    if (/自動加值|autoload/i.test(r.shop || '')) { const h = book.tx.find(y => y.kind === 'topup' && !y.gone && !y.st && y.amt === Math.abs(r.amt) && /悠遊/.test(y.shop + y.memo) && Math.abs(dayNum(y.day) - dayNum(r.day)) <= 3); if (h) { h.st = cy.key; continue; } }
    if (r.n && r.amt > 0) { // 漏了分期那筆通知：用每期金額推回總價
      const whole = r.whole || r.amt * r.n, q = +r.day.slice(0, 4) * 12 + +r.day.slice(5, 7) - 1 - (r.k > 1 && r.day >= cy.from ? r.k - 1 : 0), yy = Math.floor(q / 12), mm = q % 12 + 1, d0 = `${yy}-${p2(mm)}-${p2(Math.min(+r.day.slice(8), dim(yy, mm)))}`, x = { id: ++book.seq, t: dayNum(d0) * DAY + 4 * 36e5, day: d0, amt: whole, cur: c.cur, shop: cleanShop(r.shop), card: cid, kind: 'spend', src: c.src, types: ['statement'], wallet: '', inst: r.n, paid: [r.k], billed: null, st: '', n: 1, why: r.whole ? [] : ['分期總價是用每期金額推算'], gone: false };
      book.tx.push(x); res.missed.push({ id: x.id, shop: x.shop, amt: whole }); continue;
    }
    const refund = r.amt < 0, x = { id: ++book.seq, t: (dayNum(r.day) * DAY) + 4 * 36e5, day: r.day, amt: Math.abs(r.amt), cur: c.cur, shop: r.fee ? '國外交易手續費' : cleanShop(r.shop), card: cid, kind: refund ? 'refund' : r.fee ? 'fee' : 'spend', src: c.src, types: ['statement'], wallet: '', inst: null, billed: c.cur === 'TWD' ? Math.abs(r.amt) : null, st: cy.key, row: [r.day, r.amt, norm(r.shop)].join('|'), fx: r.oc, n: 1, why: [], gone: false };
    if (/自動加值|autoload/i.test(r.shop || '')) { if (card(book, 'easy')) x.kind = 'topup'; else x.memo = '交通卡'; }
    book.tx.push(x); if (r.fee) res.fees += Math.abs(r.amt); else if (x.kind !== 'topup') { res.missed.push({ id: x.id, shop: x.shop, amt: r.amt }); }
  }
  for (const x of mine) if (!used.has(x.id) && x.card === cid && live(x) && x.day <= cy.to && (x.day >= cy.from || x.why.includes(LATE))) { unflag(x, LATE); if (dayNum(cy.to) - dayNum(x.day) <= 3) { res.late.push(x.id); flag(x, LATE); } else { res.extra.push(x.id); flag(x, '帳單上找不到，可能取消或重複'); } }
  for (const x of inst) if (x.kind === 'spend' && !(x.paid || []).length && dayNum(cy.to) - dayNum(x.day) > 3) { res.extra.push(x.id); flag(x, '帳單上找不到，可能取消或重複'); }
  for (const k in book.bal || {}) { const [i, y] = k.split('|'), b = book.bal[k]; settle(book, i, y, b.open == null ? -1 : b.open, b.close == null ? -1 : b.close); }
  // 只有 LINE Pay／街口那則、晚很久才到的：同天同額且已經對上帳單的，當成同一筆
  for (const x of mine) if (!used.has(x.id) && !x.gone && x.card === '' && live(x)) { const o = book.tx.find(y => y.st === cy.key && y.id !== x.id && !y.types.includes('wallet') && y.kind === x.kind && Math.abs(y.amt - x.amt) < .005 && Math.abs(dayNum(y.day) - dayNum(x.day)) <= 1); if (o) { x.gone = true; x.became = o.id; o.types.push('wallet'); o.wallet = x.wallet; if (x.shop) o.shop = x.shop; } }
  const total = round(rows.reduce((s, r) => s + r.amt, 0), dec(c.cur)); book.checks[cy.key] = { total, matched: res.matched, missed: res.missed.length, extra: res.extra.length }; return res;
}

// 讀帳單文字（從銀行 app 複製、手機截圖辨識）或美國卡 CSV。讀不懂的行會列出來，不會默默丟掉。
function csvLine(l) { const o = []; let q = false, c = ''; for (let i = 0; i < l.length; i++) { const h = l[i]; if (h === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; } else if (h === ',' && !q) { o.push(c.trim()); c = ''; } else c += h; } o.push(c.trim()); return o; }
function fullDay(m, d, cy) { const y = +cy.to.slice(0, 4); for (const k of [y, y - 1]) { const s = `${k}-${p2(m)}-${p2(d)}`; if (s <= numDay(dayNum(cy.to) + 1)) return s; } return ''; }
function parseStatement(raw, c, ym) {
  const cy = cycle(c, ym), rows = [], odd = [], ls = lines(raw).split('\n').filter(Boolean), head = ls.length ? csvLine(ls[0]).map(h => h.toLowerCase()) : [];
  const iso = s => { let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/); if (m) return `${m[1]}-${p2(+m[2])}-${p2(+m[3])}`; m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${p2(+m[1])}-${p2(+m[2])}` : ''; };
  const n = s => Number(String(s).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
  const col = re => head.findIndex(h => re.test(h));
  if (head.length > 2 && col(/date/) >= 0 && col(/amount|debit/) >= 0) {
    const iD = col(/trans.*date/) >= 0 ? col(/trans.*date/) : col(/date/), iS = col(/description|merchant|payee/), iA = col(/^amount/), iDe = col(/debit/), iC = col(/credit/), iT = col(/^type/), body = ls.slice(1).map(csvLine);
    const typed = iT >= 0 && body.some(b => /sale/i.test(b[iT] || '')); const pay = b => /payment|autopay|pymt|directpay/i.test((iT >= 0 ? b[iT] : '') + ' ' + (b[iS] || '')) && n(b[iA]), pr = iA >= 0 && body.find(pay); const neg = pr ? n(pr[iA]) > 0 : typed ? body.some(b => /sale/i.test(b[iT]) && n(b[iA]) < 0) : iA >= 0 && body.filter(b => n(b[iA]) < 0).length > body.length / 2;
    body.forEach((b, i) => { const day = iso(b[iD] || ''), v = iA >= 0 ? n(b[iA]) * (neg ? -1 : 1) : (n(b[iDe] || 0) || 0) - Math.abs(n(b[iC] || 0) || 0); const what = (iT >= 0 ? b[iT] : '') + ' ' + (b[iS] || ''); if (!day || !isFinite(v) || !v) { odd.push(i + 2); return; } if (/payment|autopay|pymt|directpay/i.test(what) && v < 0) return; rows.push({ day, amt: v, shop: cleanShop(b[iS]), fee: /foreign transaction fee/i.test(what) || undefined }); });
    return { rows, odd, sum: round(rows.reduce((a, r) => a + r.amt, 0), dec(c.cur)) };
  }
  const D1 = '(?:(\\d{2,4})[/.-])?(\\d{1,2})[/.-](\\d{1,2})', re = new RegExp(`^${D1}\\s+(?:${D1}\\s+)?(.+?)\\s+(-?)\\s*(?:NT\\$|\\$)?(-?)(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)(-?)$`);
  ls.forEach((l0, i) => {
    let l = l0.replace(/^(\d{3}|20\d{2})(\d{2})(\d{2})(?=\s)/, '$1/$2/$3').replace(/^(\S+\s+)(\d{3}|20\d{2})(\d{2})(\d{2})(?=\s)/, '$1$2/$3/$4').replace(/^(\d{2})(\d{2})\s+(\d{2})(\d{2})(?=\s)/, '$1/$2 $3/$4').replace(/(-?[\d,]+)\s+([A-Z]{3})\s+([\d,]+(?:\.\d+)?)$/, (a, n, k, o) => (CUR[k] && k !== 'TWD' ? `${k} ${o} ${n}` : a));
    if (/^\d{6,}/.test(l)) { odd.push(i + 1); return; } const m = l.match(re); if (!m) { if (/\d{1,2}[/.-]\d{1,2}/.test(l) && /\d/.test(l.replace(/\d{1,4}[/.-]\d{1,2}([/.-]\d{1,2})?/g, ''))) odd.push(i + 1); return; }
    const yr = m[1] ? (+m[1] < 100 ? +m[1] + 2000 : +m[1] < 200 ? +m[1] + 1911 : +m[1]) : 0, day = yr ? `${yr}-${p2(+m[2])}-${p2(+m[3])}` : fullDay(+m[2], +m[3], cy); let shop = m[7], v = Number(m[10].replace(/,/g, '')); if (m[8] || m[9] || m[11]) v = -v;
    if (/^(信用卡)?(款)?(自動扣繳|扣繳|繳款|感謝您|上期|前期|本行自動|payment)|payment.*thank/i.test(shop) || (v < 0 && /繳款|扣繳|繳費/.test(shop))) return;
    if (!day || day > numDay(dayNum(cy.to) + 1) || (yr && day < numDay(dayNum(cy.to) - 1900)) || +m[2] > 12 || +m[3] > 31) { odd.push(i + 1); return; }
    const r = { day, amt: round(v, dec(c.cur)), shop: '' }, k = shop.match(/第?\s*(\d{1,2})\s*期?\s*[/／共]+\s*(\d{1,2})\s*期?/); if (/期/.test(shop) && k && +k[2] >= +k[1]) { r.k = +k[1]; r.n = +k[2]; shop = shop.replace(k[0], ' ').replace(/分期/g, ' '); }
    const w = shop.match(/總(?:價|金額)\s*([\d,]+)/); if (w) { r.whole = Number(w[1].replace(/,/g, '')); shop = shop.replace(w[0], ' '); }
    const o = shop.match(/\s([A-Z]{3})\s*([\d,]+(?:\.\d{1,2})?)\s*$/); if (o && CUR[o[1]] && o[1] !== 'TWD') { r.oc = o[1]; r.oa = Number(o[2].replace(/,/g, '')); shop = shop.slice(0, o.index); }
    if (/(國外|海外|跨國).{0,6}(手續費|服務費)|foreign transaction fee/i.test(shop)) r.fee = true; r.shop = cleanShop(shop) || '沒寫店名'; rows.push(r);
  });
  return { rows, odd, sum: round(rows.reduce((a, r) => a + r.amt, 0), dec(c.cur)) };
}

// ---------- 朋友還的錢 ----------
// 入帳那筆記 back（還的是哪一筆花費），從那筆花費扣掉，最多扣到 0，多的算收入。對帳和刷卡回饋不看這個，還是算刷的全額
const payTo = (at, id) => { let y = at.get(id); for (let k = 0; y && y.gone && y.became && k < 5; k++) y = at.get(y.became); return y && !y.gone && y.kind === 'spend' ? y : null; };
function backs(book) {
  const off = new Map(), used = new Map(), to = new Map(), xs = book.tx.filter(x => x.back && x.kind === 'income' && !x.gone); if (!xs.length) return { off, used, to }; const at = new Map(book.tx.map(x => [x.id, x]));
  for (const x of xs) { const y = payTo(at, x.back); if (!y) continue; const full = twd(book, y), v = twd(book, x); if (full == null || v == null) continue; const had = off.get(y.id) || 0, u = Math.max(0, Math.min(full - had, v)); off.set(y.id, had + u); used.set(x.id, u); to.set(x.id, y); }
  return { off, used, to };
}
// 自己真的花的：退款是負的，朋友還的扣掉
const net = (book, b) => { b = b || backs(book); return x => { const v = twd(book, x); return v == null ? null : x.kind === 'refund' ? -v : v - (b.off.get(x.id) || 0); }; };
// 入帳裡真的算收入的部分
const earned = (book, b) => { b = b || backs(book); return x => (x.kind === 'income' && !x.gone ? (twd(book, x) || 0) - (b.used.get(x.id) || 0) : 0); };
const BACKDAYS = [7, 60], fits = (x, y) => { const d = dayNum(x.day) - dayNum(y.day); return d >= -BACKDAYS[0] && d <= BACKDAYS[1]; };
// 這筆入帳可能是還哪一筆：前六十天的花費，日子近的在前面
function owes(book, x) { const b = backs(book), n = net(book, b), cur = b.to.get(x.id); return book.tx.filter(y => y.kind === 'spend' && !y.gone && !y.go && y.st !== 'bal' && ((cur && y.id === cur.id) || (fits(x, y) && n(y) > 0))).sort((p, q) => Math.abs(dayNum(x.day) - dayNum(p.day)) - Math.abs(dayNum(x.day) - dayNum(q.day)) || q.t - p.t).slice(0, 40); }
// 這筆花費可能收到哪些還款：薪水、獎學金、每月固定的不列
function paidBy(book, y) { const b = backs(book); return book.tx.filter(x => !x.gone && (x.kind === 'income' || x.kind === 'maybe') && (b.to.has(x.id) ? b.to.get(x.id).id === y.id : !x.key && catOf(book, x) === '其他收入' && fits(x, y))).sort((p, q) => Math.abs(dayNum(p.day) - dayNum(y.day)) - Math.abs(dayNum(q.day) - dayNum(y.day)) || q.t - p.t).slice(0, 12); }
function setBack(book, id, to) {
  const x = book.tx.find(x => x.id === id); if (!x || x.gone || (x.kind !== 'income' && x.kind !== 'maybe')) return; if (!to) { delete x.back; return; }
  const y = book.tx.find(y => y.id === to); if (!y || y.gone || y.kind !== 'spend') return; if (x.kind === 'maybe') { x.kind = 'income'; unflag(x, ASK); unflag(x, ASK0); } x.back = y.id;
}

// ---------- 合計 ----------
function month(book, ym, upto) {
  const rows = book.tx.filter(x => live(x) && x.day.slice(0, 7) === ym && (!upto || x.day <= upto)); const by = {}, own = net(book); let sum = 0, est = 0, noRate = 0;
  for (const x of rows) { const s = own(x); if (s == null) { noRate++; continue; } sum += s; if (x.cur !== 'TWD' && x.billed == null) est += s; const k = x.card || '?'; (by[k] = by[k] || { sum: 0, n: 0 }).sum += s; by[k].n++; }
  return { sum, est, by, n: rows.length, noRate, checks: book.tx.filter(x => !x.gone && x.day.slice(0, 7) === ym && (!upto || x.day <= upto) && x.why.length).length };
}
// 回饋估算：依「消費當天有效」的規則，先算加碼再套上限；退款會扣回
function reward(book, cid, ym) {
  // 規則可以有：min 單筆滿多少才算、skip 不給回饋的店、only 基本回饋只給哪些幣別、tiers 當月累積滿多少再加碼
  const c = card(book, cid), out = { est: 0, raw: 0, caps: [], stale: false, unset: false, none: !!(c && c.noReward && !(c.rewards || []).length) }; if (out.none) return out; const rs = (c && c.rewards) || []; if (!rs.length) { out.unset = true; return out; }
  const xs = book.tx.filter(x => x.card === cid && x.day.slice(0, 7) === ym && (x.kind === 'spend' || x.kind === 'refund') && !x.gone); let base = 0; const bonus = {}, tier = {};
  for (const x of xs) {
    const r = rs.find(r => r.from <= x.day && x.day <= r.to); if (!r) { out.stale = true; continue; } if (x.memo) continue; const v = twd(book, x); if (v == null) continue; const s = (x.kind === 'refund' ? -1 : 1) * v, foreign = x.cur !== c.cur || (x.fx && x.fx !== c.cur); if ((r.skip || []).some(n => alike(n, x.shop, book.cfg.names) >= .9)) continue; if (r.min && v < (foreign && r.minForeign ? r.minForeign : r.min)) continue; if (!r.only || r.only.includes(x.fx || x.cur)) base += s * r.base; if (r.tiers) { const k = 't' + rs.indexOf(r); (tier[k] = tier[k] || { r, v: 0 }).v += s; }
    (r.bonus || []).forEach((b, i) => { const hit = (x.web && /實體/.test(b.name)) ? false : (b.wallet && x.wallet === b.wallet) || (b.foreign && foreign) || (b.cur && foreign && (b.cur.includes(x.cur) || b.cur.includes(x.fx))) || (b.shops && b.shops.some(n => alike(n, x.shop, book.cfg.names) >= .9)); if (hit) { const k = rs.indexOf(r) + '|' + i; (bonus[k] = bonus[k] || { b, v: 0 }).v += s * b.rate; } });
    (r.bonus || []).forEach((b, i) => { const k = rs.indexOf(r) + '|' + i; bonus[k] = bonus[k] || { b, v: 0 }; });
  }
  out.est = base; for (const k in bonus) { const { b, v } = bonus[k], got = Math.max(0, Math.min(b.cap == null ? Infinity : b.cap, v)); out.est += got; if (b.cap != null) out.caps.push({ name: b.name, got: Math.round(got), cap: b.cap }); }
  for (const k in tier) { const { r, v } = tier[k], t = r.tiers.filter(t => v >= t.from).sort((a, b) => b.from - a.from)[0]; if (t) { const got = Math.max(0, Math.min(t.cap == null ? Infinity : t.cap, v * t.rate)); out.est += got; if (t.cap != null) out.caps.push({ name: t.name || '當月滿額加碼', got: Math.round(got), cap: t.cap }); } }
  out.raw = Math.max(0, out.est); out.est = Math.round(out.raw); return out;
}
// 悠遊卡：實際花掉的錢 = 期初餘額 + 加值 - 期末餘額
const topups = (book, src, ym) => book.tx.filter(x => x.kind === 'topup' && !x.gone && x.day.slice(0, 7) === ym && (src === 'easy' ? /悠遊/.test(x.shop + x.memo) || x.src === 'easy' : x.src === src)).reduce((s, x) => s + x.amt, 0);
function settle(book, id, ym, open, close) {
  const c = card(book, id), key = `${id}|${ym}|bal`; book.tx = book.tx.filter(x => x.key !== key); if (!(open >= 0 && close >= 0)) return null;
  const itemised = book.tx.filter(x => x.card === id && live(x) && x.day.slice(0, 7) === ym).reduce((s, x) => s + (x.kind === 'refund' ? -1 : 1) * x.amt, 0), v = Math.round(open + topups(book, c.src, ym) - close - itemised);
  const x = { id: ++book.seq, key, t: 0, day: `${ym}-01`, amt: Math.max(0, v), cur: 'TWD', shop: '用餘額推算的花費', card: id, kind: 'spend', src: c.src, types: ['balance'], wallet: '', inst: null, billed: null, st: 'bal', n: 1, why: v < 0 ? ['算出來是負的，可能漏了一次加值'] : [], gone: false }; if (v) book.tx.push(x); return v;
}
function decide(book, id, act, val) {
  const x = book.tx.find(x => x.id === id); if (!x) return;
  if (act === 'card' && x.bare) { const c = card(book, val); if (c) { x.cur = c.cur; x.bare = false; unflag(x, BARE); if (rate(book.cfg, x.cur, x.day) == null) flag(x, '沒有匯率'); } }
  if (act === 'ok') { if (x.kind === 'pending') { x.kind = 'spend'; x.hold = true; } if (x.kind === 'maybe') x.kind = 'income'; if (x.kind === 'out') x.kind = 'spend'; x.why = []; } else if (act === 'no') { x.gone = true; x.cut = Date.now(); } else if (act === 'back') { x.gone = false; delete x.cut; x.why = x.kind === 'maybe' ? [ASK] : x.kind === 'out' ? [x.ask] : []; }
  else if (act === 'card') { x.card = val; x.guess = false; unflag(x, '錢包只看得出銀行，看一下是不是這張卡'); unflag(x, '不知道是哪張卡'); } else if (act === 'shop') { x.shop = cleanShop(val); unflag(x, '通知沒寫店名'); }
}
// 刪掉的不留：十分鐘內還能復原，也避免同一則通知重送又跑回來；過了就整筆拿掉。每月固定的只記住「這個月刪過」，才不會又長出來
const GRACE = 10 * MIN, stale = (x, now) => x.gone && !(now - Math.max(x.t || 0, x.cut || 0) < GRACE);
const sweepable = (book, now) => book.tx.some(x => stale(x, now));
function sweep(book, now) {
  const out = book.tx.filter(x => stale(x, now)); if (!out.length) return 0; const ids = new Set((book.cfg.fixed || []).map(f => String(f.id))), ks = out.filter(x => x.key && /^fix\|/.test(x.key)).map(x => x.key);
  book.cfg.skip = [...new Set((book.cfg.skip || []).concat(ks))].filter(k => ids.has(k.split('|')[1])); if (!book.cfg.skip.length) delete book.cfg.skip; const at = new Map(book.tx.map(x => [x.id, x])), del = new Set(out.map(x => x.id)); for (const x of book.tx) if (del.has(x.back)) { const y = payTo(at, x.back); if (y) x.back = y.id; else delete x.back; } book.tx = book.tx.filter(x => !del.has(x.id)); return out.length;
}
// ---------- 一次匯入卡片清單 ----------
// 清單：{ cards: [{ name, app, close, cur, match, rewards, note }], rates: [] }。只加不刪；消費紀錄不動，你自己填過的欄位也不改。
const ISO = /^\d{4}-\d{2}-\d{2}$/, frac = n => typeof n === 'number' && n >= 0 && n <= 1;
function badRules(rs) {
  if (rs != null && !Array.isArray(rs)) return '回饋規則不完整';
  for (const r of rs || []) { if (!r || !ISO.test(r.from) || !ISO.test(r.to) || r.from > r.to || !frac(r.base) || !(r.only == null || (Array.isArray(r.only) && r.only.length && r.only.every(q => /^[A-Z]{3}$/.test(q))))) return '回饋規則不完整'; for (const b of r.bonus || []) if (!frac(b.rate) || !b.name || !(b.cap == null || b.cap >= 0) || !(b.wallet || b.foreign || (b.cur && b.cur.length) || (b.shops && b.shops.length))) return '加碼規則不完整'; for (const t of r.tiers || []) if (!frac(t.rate) || !(t.from >= 0) || !(t.cap == null || t.cap >= 0)) return '滿額規則不完整'; } return '';
}
// 換規則時，這個月以前的照舊規則，算過的回饋不會變；之前沒有規則的日子才用新的補
function mergeRules(old, neu, today) {
  const cut = today.slice(0, 8) + '01', prev = numDay(dayNum(cut) - 1), body = r => { const o = Object.assign({}, r); delete o.from; delete o.to; return JSON.stringify(o, Object.keys(o).sort().concat('name', 'wallet', 'foreign', 'cur', 'shops', 'rate', 'cap', 'from')); };
  let past = (old || []).filter(r => r.from < cut).map(r => Object.assign({}, r, { to: r.to < prev ? r.to : prev })); const end = past.reduce((m, r) => (r.to > m ? r.to : m), '');
  const fresh = (neu || []).filter(r => r.to > end).map(r => Object.assign(JSON.parse(JSON.stringify(r)), end && r.from <= end ? { from: numDay(dayNum(end) + 1) } : {}));
  for (const f of fresh) { const p = past.find(p => body(p) === body(f) && numDay(dayNum(p.to) + 1) === f.from); if (p) { f.from = p.from; past = past.filter(q => q !== p); } }
  return fresh.concat(past);
}
function readList(text) {
  let o = text; if (typeof o === 'string') { const i = o.indexOf('{'), j = o.lastIndexOf('}'); if (i < 0 || j < i) return { stop: '這不是卡片清單，請整段貼上。' }; try { o = JSON.parse(o.slice(i, j + 1)); } catch (e) { return { stop: '清單不完整，請整段重新複製。' }; } }
  if (!o || !Array.isArray(o.cards) || !o.cards.length || o.cards.length > 40) return { stop: '清單裡沒有卡片。' }; const seen = new Set(), out = [];
  for (let i = 0; i < o.cards.length; i++) {
    const c = o.cards[i] || {}, bad = m => ({ stop: `第 ${i + 1} 張：${m}。整份都沒有匯入。` }), name = half(c.name), app = half(c.app), match = (c.match || []).map(half).filter(Boolean);
    if (!name || !app) return bad('少了卡名或 app 名稱'); if ([name, app].concat(match).some(s => /\d{4}/.test(s))) return bad('看起來有卡號'); if (c.close != null && !(Number.isInteger(c.close) && c.close >= 1 && c.close <= 31)) return bad('結帳日要是 1 到 31，不知道可以不寫'); if (c.due != null && !(Number.isInteger(c.due) && c.due >= 1 && c.due <= 31)) return bad('繳款日要是 1 到 31，不知道可以不寫'); if (!['TWD', 'USD'].includes(c.cur)) return bad('幣別要是 TWD 或 USD'); if (seen.has(flat(name))) return bad('卡名重複'); seen.add(flat(name));
    const wrong = badRules(c.rewards); if (wrong) return bad(wrong);
    out.push({ name: name.slice(0, 24), app: app.slice(0, 160), match, close: c.close == null ? null : c.close, closeEst: c.close != null && !!c.closeEst, due: c.due == null ? null : c.due, dueEst: c.due != null && !!c.dueEst, debit: c.debit == null ? null : !!c.debit, noReward: !!c.noReward, cur: c.cur, fxFee: typeof c.fxFee === 'number' && c.fxFee >= 0 && c.fxFee < .1 ? c.fxFee : c.cur === 'TWD' ? .015 : 0, rewards: JSON.parse(JSON.stringify(c.rewards || [])), note: half(c.note).slice(0, 120) });
  }
  return { cards: out, rates: (o.rates || []).filter(r => /^[A-Z]{3}$/.test(r.cur) && ISO.test(r.day) && r.twd > 0) };
}
function importCards(book, text, now) {
  const l = readList(text); if (l.stop) return l; const today = dayOf(now, book.cfg.tz); const cs = book.cfg.cards, res = { added: [], filled: [], same: [] }, srcOf = (app, cur) => { const id = 's:' + app.toLowerCase(); if (!book.cfg.sources.some(s => s.id === id)) book.cfg.sources.unshift({ id, name: app, type: 'bank', match: app.split(/[、,，]/).map(s => s.trim()).filter(Boolean), home: cur }); return id; };
  l.cards.forEach((n, i) => {
    const own = cs.filter(c => !c.kind), old = own.find(c => c.list === flat(n.name)) || own.find(c => flat(c.name) === flat(n.name)) || (h => h && h.sure && !l.cards.some((m, j) => j !== i && flat(m.name) === flat(card(book, h.id).name)) ? card(book, h.id) : null)(cardFrom(n.name, own));
    if (!old) { cs.splice(own.length, 0, Object.assign({}, n, { match: Array.from(new Set([n.name].concat(n.match))), id: `c${now}-${i}`, src: srcOf(n.app, n.cur), tail: '', list: flat(n.name), listRules: n.rewards.length > 0 })); res.added.push(n.name); return; }
    let did = false; old.list = flat(n.name); const m = Array.from(new Set((old.match || []).concat(n.name, n.match))); if (m.length !== (old.match || []).length) { old.match = m; did = true; }
    const mr = mergeRules(old.rewards, n.rewards, today); if (n.rewards.length && (!(old.rewards || []).length || old.listRules) && JSON.stringify(old.rewards) !== JSON.stringify(mr)) { old.rewards = mr; old.listRules = true; old.note = n.note; did = true; } if (n.note && old.note !== n.note && (old.listRules || n.noReward)) { old.note = n.note; did = true; } if (!old.debit) for (const [q, e] of [['close', 'closeEst'], ['due', 'dueEst']]) if (n[q] != null && (old[q] == null || (old[e] && (old[q] !== n[q] || !n[e])))) { old[q] = n[q]; old[e] = n[e]; did = true; } if (n.debit != null && old.debit == null) { old.debit = n.debit; did = true; } if (n.noReward && !old.noReward && !(old.rewards || []).length) { old.noReward = true; old.note = n.note; did = true; } if (!old.app) { old.app = n.app; old.src = srcOf(n.app, n.cur); did = true; }
    (did ? res.filled : res.same).push(old.name);
  });
  l.rates.forEach(r => { if (!book.cfg.rates.some(x => x.cur === r.cur && x.day >= r.day)) book.cfg.rates.push({ cur: r.cur, day: r.day, twd: r.twd }); }); return res;
}
// 交通卡不用管：沒記過東西的舊「悠遊卡」拿掉，之前記成加值的改算花費
function dropTransit(book) {
  const c = card(book, 'easy'); if (!c || book.tx.some(x => x.card === 'easy' && !x.gone)) return false; book.cfg.cards = book.cfg.cards.filter(k => k !== c); book.cfg.sources = book.cfg.sources.filter(s => s.id !== 'easy');
  for (const k in book.bal || {}) if (k.startsWith('easy|')) delete book.bal[k]; book.tx.forEach(x => { if (x.kind === 'topup' && x.memo) { x.kind = 'spend'; x.shop = x.shop || x.memo + '加值'; if (!x.card) flag(x, '不知道是哪張卡'); } }); return true;
}
// ---------- 更新優惠 ----------
const line = rs => JSON.stringify((rs || []).slice().sort((a, b) => (a.from < b.from ? -1 : 1)));   // 只比內容，不比先後
// 更新檔：{ type:'offers', v:1, id, read, cards:[{ name, rewards, note, noReward }], offers:{ 卡名:[{k,t,r,d,...}] }, rates }。
// 只換回饋規則和優惠；紀錄、你自己設的回饋、以前月份的回饋都不動。有一處不對就整份不收。
function applyOffers(book, text, today, curRead) {
  let o = text; const no = stop => ({ stop: stop + '，什麼都沒有改。' });
  if (typeof o === 'string') { const i = o.indexOf('{'), j = o.lastIndexOf('}'); if (i < 0 || j < i) return no('這不是優惠更新檔'); if (o.length > 3e5) return no('內容太長'); try { o = JSON.parse(o.slice(i, j + 1)); } catch (e) { return no('更新檔不完整，請整段重新複製'); } }
  if (!o || o.type !== 'offers' || o.v !== 1) return no('這不是優惠更新檔'); if (!ISO.test(o.read) || typeof o.id !== 'string' || !ISO.test(o.id.slice(0, 10)) || o.id.length > 20) return no('更新檔沒有日期'); if (o.read > numDay(dayNum(today) + 1)) return no('更新檔的日期在未來');
  if (book.cfg.offId === o.id) return no('這份已經更新過了'); if (curRead && o.read < curRead) return no('這份比現在的優惠舊');
  if (!Array.isArray(o.cards) || !o.cards.length || o.cards.length > 40 || !o.offers || typeof o.offers !== 'object' || Array.isArray(o.offers)) return no('更新檔裡沒有卡片');
  const str = (s, n) => typeof s === 'string' && s.length <= n && !/https?:|www\.|[<>]|\d{8,}/i.test(s), names = new Set();
  for (const c of o.cards) { if (!c || !str(c.name, 24) || !half(c.name) || names.has(flat(c.name))) return no('卡名有問題'); names.add(flat(c.name)); const w = badRules(c.rewards) || (c.note != null && !str(c.note, 160) ? '說明有問題' : ''); if (w) return no(`${half(c.name)}：${w}`); }
  const offers = {}; for (const k in o.offers) {
    if (!names.has(flat(k)) || !Array.isArray(o.offers[k]) || o.offers[k].length > 60) return no('優惠的卡名對不起來'); offers[k] = [];
    for (const x of o.offers[k]) { if (!x || !['r', 'o', 'f'].includes(x.k) || !str(x.t, 60) || !x.t || !str(x.r, 60) || !str(x.d, 300) || !str(x.s, 24) || ['c', 'n'].some(q => x[q] != null && !str(x[q], 300)) || ['a', 'z'].some(q => x[q] != null && !ISO.test(x[q])) || (x.a && x.z && x.a > x.z) || badTerm(x.m)) return no(`${half(k)} 有一個優惠寫得不完整`); const y = {}; ['k', 't', 'r', 'd', 'c', 'n', 'a', 'z', 's', 'u', 'g', 'm'].forEach(q => { if (x[q] != null) y[q] = x[q]; }); offers[k].push(y); }
  }
  const rates = (o.rates || []).filter(r => r && /^[A-Z]{3}$/.test(r.cur) && ISO.test(r.day) && r.twd > 0), res = { changed: [], same: [], own: [], missing: [], extra: { read: o.read, cards: offers } }, plan = [];
  for (const n of o.cards) { const c = book.cfg.cards.find(c => !c.kind && c.list === flat(n.name)); if (!c) { res.missing.push(half(n.name)); continue; } if (c.listRules === false && (c.rewards || []).length) { res.own.push(c.name); continue; } const m = mergeRules(c.rewards, n.rewards, today); (line(m) === line(c.rewards) ? res.same : res.changed).push(c.name); plan.push([c, m, n]); }
  if (!plan.length && !res.own.length) return no('你的卡都不在這份更新裡');
  for (const [c, m, n] of plan) { c.rewards = m; c.listRules = m.length > 0 || c.listRules; if (n.note != null) c.note = half(n.note).slice(0, 160); c.noReward = !!n.noReward && !m.length; }
  rates.forEach(r => { if (!book.cfg.rates.some(x => x.cur === r.cur && x.day >= r.day)) book.cfg.rates.push({ cur: r.cur, day: r.day, twd: r.twd }); });
  book.cfg.offId = o.id; book.cfg.offAt = today; return res;
}
// 接下來幾天要繳的信用卡：只看繳款日，不知道應繳多少
function dues(book, today, days) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7), on = (a, b, d) => `${a}-${p2(b)}-${p2(Math.min(d, dim(a, b)))}`;
  return book.cfg.cards.filter(c => !c.kind && !c.debit && c.due).map(c => { let day = on(y, m, c.due); if (day < today) { const [a, b] = shift(y, m, 1); day = on(a, b, c.due); } return { id: c.id, day, est: !!c.dueEst, left: dayNum(day) - dayNum(today) }; }).filter(d => d.left <= days).sort((a, b) => a.left - b.left);
}
// ---------- 刷哪張最划算 ----------
// 優惠的 m：add 再加幾成、to 補到幾成（含基本）、flat 固定折多少元、fee 外幣手續費；條件有 shops、cats、cur、wallet、dow（星期幾，可以好幾天）、min 單筆滿多少台幣、store 只限實體店、direct 只限直接刷；shops 和 cats 都有就中一個算；cap 上限（帳單幣別）；no 不用登錄
// sum 可以和同一張卡其他 sum 的加在一起；reach 活動期間累積滿多少台幣才有；per 上限算多久（bill 每期帳單、month 每月、season 每季）；pool 名字一樣的共用一個上限
function badTerm(m) {
  if (m == null) return false; if (typeof m !== 'object' || Array.isArray(m)) return true; const list = a => a == null || (Array.isArray(a) && a.length > 0 && a.length <= 40 && a.every(q => typeof q === 'string' && q.length <= 24 && !/[<>]/.test(q))), num = n => n == null || (typeof n === 'number' && n >= 0);
  return ![m.add, m.to, m.flat, m.fee].some(n => n > 0) || ![m.add, m.to, m.fee].every(n => n == null || frac(n)) || !num(m.flat) || !num(m.min) || !num(m.cap) || !list(m.shops) || !list(m.cats) || !list(m.cur) || !(typeof m.wallet === 'string' ? m.wallet.length <= 24 && !/[<>]/.test(m.wallet) : list(m.wallet)) || !num(m.reach) || !(m.per == null || ['bill', 'month', 'season'].includes(m.per)) || !(m.pool == null || (typeof m.pool === 'string' && m.pool.length <= 24)) || !(m.dow == null || [].concat(m.dow).every(d => Number.isInteger(d) && d >= 0 && d <= 6));
}
const onKey = (c, o) => c.list + '|' + o.t + '|' + (o.z || '');
// q：{ shop, cat, amt, cur, via（'' 直接刷、LINE Pay、街口、Pi 拍錢包）, web 網購 }。offers 是 { 卡名: [...] }。金額都換成台幣比。
function rank(book, q, offers, today) {
  const cur = q.cur || 'TWD', amt = Number(q.amt), r0 = rate(book.cfg, cur, today); if (!(amt > 0)) return { stop: '金額要大於 0。' }; if (r0 == null) return { stop: `還沒有 ${cur} 的匯率，先到「我的卡」最下面填。` };
  const x = { shop: q.shop || '', kind: 'spend' }, cat = q.cat || catOf(book, x), value = amt * r0, ym = today.slice(0, 7), dow = new Date(dayNum(today) * DAY).getUTCDay(), byList = {}; for (const k in offers || {}) byList[flat(k)] = offers[k]; const text = flat(q.shop || '');
  const rows = book.cfg.cards.filter(c => !c.kind).map(c => {
    const os = (byList[c.list] || []).filter(o => (!o.a || o.a <= today) && (!o.z || o.z >= today)), foreign = cur !== c.cur, usd = c.cur === 'TWD' ? 1 : rate(book.cfg, c.cur, today) || 1;
    const t = { id: -1, card: c.id, kind: 'spend', day: today, amt, cur, shop: x.shop, wallet: q.via || '', memo: '', billed: null, gone: false, web: !!q.web, types: [], why: [] }, before = reward(book, c.id, ym); book.tx.push(t); let after; try { after = reward(book, c.id, ym); } finally { book.tx.splice(book.tx.indexOf(t), 1); }
    const rule = (c.rewards || []).find(r => r.from <= today && today <= r.to), known = after.none || !!rule, auto = Math.max(0, after.raw - before.raw), feeRate = !foreign ? 0 : Math.max(c.fxFee || 0, ...os.filter(o => o.m && o.m.fee).map(o => o.m.fee)), fee = value * feeRate, row = { id: c.id, name: c.name, auto, fee, feeRate, known, on: [], more: [], also: [], net: 0, skip: !!rule && !auto };
    const mine = book.tx.filter(y => y.card === c.id && !y.gone && (y.kind === 'spend' || y.kind === 'refund') && !y.memo), isOn = o => !!o.m.no || !!(book.cfg.on || {})[onKey(c, o)];
    // 這個優惠中不中：店、分類、幣別、星期幾、單筆門檻、實體店。付款方式另外看
    const fits = (m, e) => { const inShop = m.shops && m.shops.some(n => alike(n, e.shop, book.cfg.names) >= .9), inCat = m.cats && m.cats.includes(e.cat); return !(((m.shops || m.cats) && !inShop && !inCat) || (m.direct && e.via && e.via !== 'Apple Pay') || (m.cur && !m.cur.includes(e.cur)) || (m.dow != null && ![].concat(m.dow).includes(e.dow)) || (m.min && e.v < m.min) || (m.store && e.web)); };
    const past = y => ({ shop: y.shop, cat: '', cur: y.fx || y.cur, via: y.wallet || '', web: !!y.web, v: (y.billed == null && y.cur !== 'TWD' ? y.amt * (rate(book.cfg, y.cur, y.day) || 0) : twd(book, y)) || 0, dow: new Date(dayNum(y.day) * DAY).getUTCDay() }), sign = y => (y.kind === 'refund' ? -1 : 1);
    // 這個上限到今天用掉多少：只看帳本裡有的，共用上限的一起算
    const usedOf = o => { const m = o.m; if (!m.per || m.cap == null || !isOn(o)) return 0; const q = Math.floor((+ym.slice(5) - 1) / 3) * 3 + 1, span = m.per === 'bill' ? cycle(c, cycleOf(c, today)) : { from: m.per === 'month' ? ym + '-01' : `${ym.slice(0, 5)}${p2(q)}-01`, to: today }, group = m.pool ? os.filter(z => z.m && z.m.pool === m.pool && isOn(z)) : [o]; let sum = 0;
      for (const y of mine) { if (y.day < span.from || y.day > today) continue; const e = past(y); e.cat = catOf(book, y); const z = group.find(z => (!z.a || z.a <= y.day) && fits(z.m, e) && (!z.m.wallet || [].concat(z.m.wallet).includes(e.via))); if (z) sum += sign(y) * (z.m.flat ? z.m.flat * usd : Math.floor(e.v * (z.m.add || Math.max(0, z.m.to - (rule ? rule.base : 0))))); } return Math.max(0, sum); };
    for (const o of os) {
      const m = o.m; if (!m || m.fee) { if (o.k === 'o' && !m && text.length >= 2 && flat(o.t + ' ' + o.d).includes(text)) row.also.push(o); continue; }
      if (!fits(m, { shop: x.shop, cat, cur, via: q.via || '', web: !!q.web, v: value, dow })) continue;
      const cap = m.cap == null ? Infinity : m.cap * usd, full = m.flat ? m.flat * usd : m.add ? value * m.add : Math.max(0, value * m.to - auto); if (!(Math.min(cap, full) > .5)) continue;
      const used = Math.min(cap, usedOf(o)), plus = Math.min(cap - used, full);
      const ws = [].concat(m.wallet || []), need = ws.length && !ws.includes(q.via || '') ? ws.join('或') : '', item = { t: o.t, n: o.n || '', c: o.c || '', plus, wallet: need, key: onKey(c, o), u: !!o.u }, on = !need && isOn(o); item.ticked = !!(book.cfg.on || {})[item.key]; item.no = !!m.no; item.sum = !!m.sum;
      if (m.per && m.cap != null) { item.per = m.per; item.used = used; item.left = cap - used; }
      if (m.reach) { const have = Math.max(0, mine.reduce((s, y) => { const e = past(y); return (!o.a || y.day >= o.a) && (!o.z || y.day <= o.z) && (!m.cur || m.cur.includes(e.cur)) && !(m.store && e.web) ? s + sign(y) * e.v : s; }, 0)); item.reach = { need: m.reach, have, met: have + value >= m.reach }; }
      (on ? row.on : row.more).push(item);
    }
    // 寫明可以疊加的才加在一起，其他的只算最高的那個，才不會高估。門檻還沒滿的先不算，另外寫滿了會是多少
    const best = xs => { const s = xs.filter(i => i.sum).reduce((t, i) => t + i.plus, 0); return Math.max(s, 0, ...xs.filter(i => !i.sum).map(i => i.plus)); }, sure = i => !i.reach || i.reach.met;
    row.on.sort((a, b) => b.plus - a.plus); row.more.sort((a, b) => b.plus - a.plus); row.got = best(row.on.filter(sure)); row.net = auto + row.got - fee; row.later = auto + best(row.on) - fee; row.wait = row.later > row.net + .5 ? row.on.find(i => !sure(i)).reach : null; row.pct = row.net / value; return row;
  });
  rows.sort((a, b) => (b.known - a.known) || b.net - a.net); return { rows, cat, value };
}
// ---------- 一般記帳本：手動、收入、分類、預算、固定支出 ----------
const CATS = ['餐飲', '日用', '購物', '交通', '旅遊', '娛樂訂閱', '帳單', '學習', '醫療', '其他'], INCS = ['薪水', '獎學金', '零用錢', '其他收入'];
const GUESS = [['醫療', /診所|醫院|藥局|藥房|牙醫|pharmacy|clinic|dental|hospital/i], ['旅遊', /hotel|飯店|酒店|旅店|旅館|民宿|hostel|airbnb|booking|agoda|trip\.com|klook|kkday|expedia|airlines?\b|\bair\b|航空/i], ['餐飲', /uber ?\*? ?eats|foodpanda|doordash|咖啡|coffee|caf[eé]|星巴克|starbucks|路易莎|louisa|麥當勞|mcdonald|肯德基|\bkfc\b|摩斯|漢堡|burger|pizza|披薩|壽司|sushi|餐|飯|麵(?!包機)|鍋|茶|飲|食堂|燒肉|燒烤|便當|小吃|早午|甜點|蛋糕|bakery|bistro|\bbar\b|diner|restaurant|kitchen|grill|taco|chipotle|panda express|subway|dunkin|八方雲集|鼎泰豐|清心|嵐|金色三麥|小館/i], ['日用', /7-?eleven|統一超商|全家|family ?mart|萊爾富|ok超商|全聯|px ?mart|家樂福|carrefour|costco|好市多|美聯社|大潤發|屈臣氏|watsons|康是美|寶雅|trader joe|\btarget\b|walmart|whole foods|safeway|kroger|\bcvs\b|walgreens|lawson|超市|超商|便利商店/i], ['交通', /\buber\b|\blyft\b|高鐵|台鐵|臺鐵|捷運|metro|\bmrt\b|悠遊卡|一卡通|愛金卡|交通卡|計程車|taxi|車隊|gogoro|wemo|irent|youbike|停車|parking|加油|中油|chevron|\bshell\b|客運|公車|railway|suica|pasmo/i], ['娛樂訂閱', /netflix|spotify|youtube|disney|apple\.com|itunes|icloud|steam|nintendo|playstation|電影|影城|威秀|ktv|錢櫃|好樂迪|openai|chatgpt|claude|anthropic|google|\bhbo\b|kkbox|ticket|訂閱/i], ['帳單', /電信|遠傳|台灣大哥大|水費|電費|台電|瓦斯|房租|租金|保險|保費|insurance|手續費|\brent\b/i], ['學習', /書店|誠品|博客來|金石堂|\bbooks?\b|文具|影印|coursera|udemy|大學|university|學費/i], ['購物', /uniqlo|優衣庫|無印|muji|\bzara\b|h&m|\bgu\b|nike|adidas|momo|蝦皮|shopee|pchome|amazon|淘寶|taobao|酷澎|coupang|ikea|宜得利|燦坤|3c|百貨|sogo|三越|bic camera|唐吉|store|outlet/i]];
function catOf(book, x) { if (x.cat) return x.cat; if (x.kind === 'income' || x.kind === 'maybe') return '其他收入'; const own = x.shop && (book.cfg.shopCat || {})[norm(x.shop)]; if (own) return own; const s = half((x.shop || '') + ' ' + (x.memo || '')); const g = GUESS.find(g => g[1].test(s)); return g ? g[0] : '其他'; }
// 改一筆的分類，同一家店以後也照這樣
function setCat(book, id, cat) { const x = book.tx.find(x => x.id === id); if (!x || !(x.kind === 'income' || x.kind === 'maybe' ? INCS : CATS).includes(cat)) return; if (cat === catOf(book, x)) return; x.cat = cat; if (x.shop && x.kind !== 'income' && x.kind !== 'maybe') { const m = book.cfg.shopCat = book.cfg.shopCat || {}; m[norm(x.shop)] = cat; } }
function cash(book) { if (card(book, 'cash')) return false; book.cfg.cards.push({ id: 'cash', name: '現金或轉帳', src: 'manual', cur: 'TWD', close: 31, kind: 'cash' }); return true; }
const word = s => half(s).replace(/\d{8,}/g, '').slice(0, 24);
function addManual(book, m, now) {
  const today = dayOf(now, book.cfg.tz), inc = m.kind === 'income', cur = /^[A-Z]{3}$/.test(m.cur || '') ? m.cur : 'TWD', amt = round(Number(m.amt), dec(cur));
  if (!(amt > 0) || amt > 1e9) return { stop: '金額要大於 0。' }; if (!ISO.test(m.day || '') || !isFinite(dayNum(m.day)) || numDay(dayNum(m.day)) !== m.day) return { stop: '日期不對。' }; if (m.day > today && !m.key) return { stop: '日期不能是以後。' };
  cash(book); const cid = inc ? '' : card(book, m.card) ? m.card : 'cash', x = { id: ++book.seq, t: m.day === today ? now : (dayNum(m.day) * DAY) + (12 - book.cfg.tz) * 36e5, day: m.day, amt, cur, shop: word(m.shop), card: cid, kind: inc ? 'income' : 'spend', src: 'manual', types: ['manual'], memo: '', wallet: '', inst: null, billed: null, st: '', n: 1, why: [], gone: false, seen: [] };
  if (m.key) x.key = m.key; if ((inc ? INCS : CATS).includes(m.cat)) x.cat = m.cat;
  if (!inc && cid !== 'cash' && book.tx.some(y => live(y) && y.card === cid && y.cur === cur && Math.abs(y.amt - amt) < .005 && y.day === x.day)) flag(x, '同一天有一筆一樣金額的，看一下是不是重複');
  if (!inc && rate(book.cfg, cur, x.day) == null) flag(x, '沒有匯率'); book.tx.push(x); return { id: x.id };
}
// 手動記的可以改金額和日期；自動記的只能改店名、卡和分類
function editManual(book, id, m, now) { const x = book.tx.find(x => x.id === id); if (!x || x.src !== 'manual') return { stop: '這筆是自動記的，金額和日期不能改。' }; const amt = round(Number(m.amt), dec(x.cur)); if (!(amt > 0)) return { stop: '金額要大於 0。' }; if (!ISO.test(m.day || '') || m.day > dayOf(now, book.cfg.tz)) return { stop: '日期不對。' }; x.amt = amt; x.day = m.day; return { id }; }
// 固定支出和收入：每個月到那一天自己記一筆。你刪掉的那個月不會再補回來。
function runFixed(book, now) {
  const today = dayOf(now, book.cfg.tz), had = k => (book.cfg.skip || []).includes(k) || book.tx.some(x => x.key === k); let n = 0;
  for (const f of book.cfg.fixed || []) { let y = +f.from.slice(0, 4), m = +f.from.slice(5, 7); for (let k = 0; k < 24; k++) { const ym = `${y}-${p2(m)}`; if (ym > today.slice(0, 7)) break; const day = `${ym}-${p2(Math.min(f.dom, dim(y, m)))}`, key = `fix|${f.id}|${ym}`; const paid = day <= today && !had(key) && book.tx.find(x => (f.kind === 'income' ? x.kind === 'income' && !x.back : x.ask && (x.kind === 'out' || x.kind === 'spend')) && !x.key && !x.gone && x.types.includes('bank') && x.cur === 'TWD' && Math.abs(x.amt - f.amt) < .005 && Math.abs(dayNum(x.day) - dayNum(day)) <= 5); if (paid) { paid.key = key; paid.shop = f.name; paid.cat = f.cat; if (paid.kind === 'out') { paid.kind = 'spend'; paid.outOk = true; paid.why = []; } } else if (day <= today && !had(key)) { if (addManual(book, { kind: f.kind, amt: f.amt, cur: 'TWD', shop: f.name, cat: f.cat, card: 'cash', day, key }, now).id) n++; } [y, m] = shift(y, m, 1); } }
  return n;
}
function addFixed(book, f, now) { const amt = Math.round(Number(f.amt)), dom = Number(f.dom), name = word(f.name); if (!name) return { stop: '請寫名稱，例如 房租。' }; if (!(amt > 0)) return { stop: '金額要大於 0。' }; if (!(Number.isInteger(dom) && dom >= 1 && dom <= 31)) return { stop: '日期要是 1 到 31。' }; const inc = f.kind === 'income'; (book.cfg.fixed = book.cfg.fixed || []).push({ id: ++book.seq, name, amt, dom, kind: inc ? 'income' : 'spend', cat: (inc ? INCS : CATS).includes(f.cat) ? f.cat : inc ? '其他收入' : '帳單', from: dayOf(now, book.cfg.tz).slice(0, 7) }); runFixed(book, now); return {}; }
function byCat(book, ym) { const o = {}, own = net(book); for (const x of book.tx) { if (!live(x) || x.day.slice(0, 7) !== ym) continue; const v = own(x); if (v == null) continue; const k = catOf(book, x); (o[k] = o[k] || { sum: 0, n: 0 }).sum += v; o[k].n++; } return o; }
const income = (book, ym) => { const f = earned(book); return book.tx.filter(x => x.day.slice(0, 7) === ym).reduce((s, x) => s + f(x), 0); };
function trend(book, ym, n) { const out = []; for (let k = n - 1; k >= 0; k--) { const [y, m] = shift(+ym.slice(0, 4), +ym.slice(5, 7), -k), q = `${y}-${p2(m)}`; out.push({ ym: q, sum: month(book, q).sum, inc: income(book, q) }); } return out; }
// 上班通勤：按一次記當天的車錢，一天一筆，再按同一個就取消。路線和票價在 cfg.go，x.go 是幾趟。
// x.go = 3 是另一種車錢（cfg.go.more），自己算一筆，可以和來回或單程同一天
const goOf = (book, day, more) => book.tx.find(x => x.go && !x.gone && x.day === day && (x.go === 3) === !!more);
function setGo(book, day, n, now) {
  const g = book.cfg.go, m = n === 3, w = m ? g && g.more : g, o = goOf(book, day, m); if (!w || !(w.fare > 0) || !(n === 1 || n === 2 || m)) return { stop: '先填票價。' };
  if (o) { book.tx = book.tx.filter(x => x !== o); if (o.go === n) return { did: 'off' }; }
  const r = addManual(book, { kind: 'spend', amt: m ? w.fare : g.fare * n, cur: 'TWD', shop: m ? '通勤' + (w.name || '短程') : n === 2 ? '通勤來回' : '通勤單程', cat: '交通', day }, now); if (r.stop) return r; book.tx.find(x => x.id === r.id).go = n; return { did: 'on', id: r.id };
}
// 訂閱：同一家店、差不多的金額、每個月差不多同一天。常見的訂閱第一次扣就認得，其他的要看到三次。
const SUBS = /netflix|spotify|youtube ?(premium|music)|disney ?(\+|plus)|icloud|apple\.com\/bill|chatgpt|openai|claude\.ai|anthropic|notion|canva|adobe|google ?(one|storage)|kkbox|kktv|friday影音|patreon|github|dropbox|nintendo ?switch ?online|playstation ?plus|crunchyroll|動畫瘋|duolingo/i;
const near3 = (a, b) => Math.abs(a - b) <= Math.max(a, b) * .03;
function subs(book, today) {
  const no = book.cfg.nosub || {}, from = numDay(dayNum(today) - 400), gs = new Map(), out = [], who = s => (SUBS.exec(s) || [norm(s)])[0].toLowerCase();
  book.tx.filter(x => !x.gone && x.kind === 'spend' && x.shop && !x.key && !x.go && !x.inst && x.day >= from && x.day <= today).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.t - b.t)).forEach(x => { const k = who(x.shop) + '|' + x.cur; if (gs.has(k)) gs.get(k).push(x); else gs.set(k, [x]); });
  for (const [id, g] of gs) { const left = g.slice(); while (left.length) {
    const ch = [left.pop()]; let step = 0;
    for (;;) { const h = ch[0], c = left.filter(x => { const d = dayNum(h.day) - dayNum(x.day); return d >= 26 && d <= 35; }), e = c.find(x => near3(x.amt, h.amt)) || (step < 2 && c.find(x => x.amt / h.amt > .6 && x.amt / h.amt < 1.6)); if (!e) break; if (!near3(e.amt, h.amt)) step++; ch.unshift(e); left.splice(left.indexOf(e), 1); }
    const last = ch[ch.length - 1], first = ch[0], known = SUBS.test(last.shop), extra = g.filter(x => !ch.includes(x) && x.day >= first.day && ch.some(y => near3(x.amt, y.amt))).length;
    if (!known && (ch.length < 3 || extra || ch.length <= step + 1)) continue; if (no[id] || dayNum(today) - dayNum(last.day) > 40) continue;
    const y = +last.day.slice(0, 4), m = +last.day.slice(5, 7), [a, b] = shift(y, m, 1), dom = Math.max(...ch.map(x => +x.day.slice(8))), prev = ch.length > 1 ? ch[ch.length - 2] : null, up = prev && last.amt > prev.amt && !near3(last.amt, prev.amt) ? round(last.amt - prev.amt, dec(last.cur)) : 0;
    out.push({ id, shop: last.shop, amt: last.amt, cur: last.cur, twd: twd(book, last), card: last.card, n: ch.length, next: `${a}-${p2(b)}-${p2(Math.min(dom, dim(a, b)))}`, up, tx: last.id });
  } }
  return out.sort((a, b) => (b.twd || 0) - (a.twd || 0));
}
// 這個月之前，從月初就有紀錄的月份才能拿來比
function fullMonths(book, ym, n) { const d = book.tx.filter(x => live(x) && !x.key).reduce((m, x) => (!m || x.day < m ? x.day : m), ''), out = []; if (!d) return out; for (let i = 1; i <= n; i++) { const [y, m] = shift(+ym.slice(0, 4), +ym.slice(5, 7), -i), q = `${y}-${p2(m)}`; if (d <= q + '-03') out.push(q); } return out; }
// 花太快：有設預算就和預算比，沒有就和前三個月的同一天比。固定支出（房租那種）不算，月初五天內不說。
function pace(book, today) {
  const ym = today.slice(0, 7), d = +today.slice(8), n = dim(+ym.slice(0, 4), +ym.slice(5, 7)); if (d < 5) return null;
  const own = net(book), sum = q => book.tx.filter(x => live(x) && !x.key && x.day.slice(0, 7) === q && +x.day.slice(8) <= d).reduce((s, x) => s + (own(x) || 0), 0), now = sum(ym), total = ((book.cfg.budget || {}).total) || 0;
  let base; if (total) { const fix = book.tx.filter(x => live(x) && x.key && x.day.slice(0, 7) === ym).reduce((s, x) => s + (own(x) || 0), 0); base = Math.max(0, total - fix) * d / n; } else { const ms = fullMonths(book, ym, 3); if (!ms.length) return null; base = ms.reduce((s, q) => s + sum(q), 0) / ms.length; }
  const more = Math.round(now - base); return base > 0 && now > base * 1.2 && more >= 500 ? { more, pct: Math.round(more / base * 100), by: total ? 'budget' : 'avg' } : null;
}
// 通知裡的那一句，一天最多說一次
function paceNote(book, today, hide) { const p = pace(book, today); if (!p || book.paced === today) return ''; book.paced = today; return (p.by === 'budget' ? '花得比預算快' : '這個月花得比平常快') + (hide ? '' : `，多了 NT$${p.more.toLocaleString('en-US')}`); }
function recap(book, ym) {
  const m = month(book, ym), pm = fullMonths(book, ym, 1)[0] || '', cs = byCat(book, ym), ps = pm ? byCat(book, pm) : {}, shops = [], own = net(book); let big = null;
  for (const x of book.tx) { if (!live(x) || x.day.slice(0, 7) !== ym) continue; const v = own(x); if (v == null) continue; if (x.kind === 'spend' && !x.key && (!big || v > big.v)) big = { v, id: x.id, shop: x.shop, day: x.day }; if (!x.shop || x.key) continue; let g = shops.find(g => norm(g.shop) === norm(x.shop) || alike(g.shop, x.shop, book.cfg.names) >= .8); if (!g) shops.push(g = { shop: x.shop, sum: 0, n: 0 }); g.sum += v; if (x.kind === 'spend') g.n++; }
  return { sum: m.sum, n: m.n, pm, prev: pm ? month(book, pm).sum : 0, big, shops: shops.filter(g => g.sum > 0).sort((a, b) => b.sum - a.sum).slice(0, 5), cats: Object.keys(Object.assign({}, cs, ps)).map(k => ({ k, sum: (cs[k] || { sum: 0 }).sum, d: pm ? (cs[k] || { sum: 0 }).sum - (ps[k] || { sum: 0 }).sum : null })).sort((a, b) => b.sum - a.sum) };
}
// 旅行：日期內的花費自己算進去，固定支出不算。x.trip 是你自己改的：編號＝算這趟，0＝不算
const tripOf = (book, x) => { const ts = book.cfg.trips || []; if (x.trip != null) return ts.some(t => t.id === x.trip) ? x.trip : 0; if (x.key || !live(x)) return 0; const t = ts.find(t => x.day >= t.from && x.day <= t.to); return t ? t.id : 0; };
function addTrip(book, f) { const name = word(f.name); if (!name) return { stop: '請寫名稱。' }; if (!ISO.test(f.from || '') || !ISO.test(f.to || '') || f.from > f.to) return { stop: '日期不對，回來要在出發之後。' }; if (dayNum(f.to) - dayNum(f.from) > 180) return { stop: '一趟最長半年。' }; const ts = book.cfg.trips = book.cfg.trips || [], hit = ts.find(t => t.id !== f.id && f.from <= t.to && f.to >= t.from); if (hit) return { stop: `和「${hit.name}」的日期重疊。` }; const o = ts.find(t => t.id === f.id); if (o) { o.name = name; o.from = f.from; o.to = f.to; return { id: o.id }; } const id = ++book.seq; ts.push({ id, name, from: f.from, to: f.to }); return { id }; }
function delTrip(book, id) { book.cfg.trips = (book.cfg.trips || []).filter(t => t.id !== id); book.tx.forEach(x => { if (x.trip === id) delete x.trip; }); }
function tripSum(book, id) { const cats = {}, own = net(book); let sum = 0, n = 0, noRate = 0; for (const x of book.tx) { if (!live(x) || tripOf(book, x) !== id) continue; const v = own(x); if (v == null) { noRate++; continue; } sum += v; n++; const k = catOf(book, x); cats[k] = (cats[k] || 0) + v; } return { sum, n, noRate, cats }; }
// 匯出：給試算表用。開頭是 = + - @ 的字前面加 '，試算表才不會當成公式
function toCSV(book) {
  const q = s => { s = String(s == null ? '' : s); if (/^[=+\-@\t]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }, T = { spend: '花費', fee: '手續費', refund: '退款', topup: '加值', income: '收入', maybe: '入帳，還沒確認', out: '轉出，還沒確認', pending: '預授權' }, b = backs(book), all = x => { const v = twd(book, x); return v == null ? null : x.kind === 'refund' ? -v : b.used.has(x.id) ? -b.used.get(x.id) : v; };
  return [['日期', '類型', '店名', '分類', '金額', '幣別', '台幣', '卡片', '用什麼付', '旅行']].concat(book.tx.filter(x => !x.gone).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id)).map(x => [x.day, b.used.has(x.id) ? '朋友還的' : T[x.kind] || x.kind, x.shop || x.memo, x.kind === 'topup' ? '' : catOf(book, x), x.kind === 'refund' ? -x.amt : x.amt, x.cur, all(x), (card(book, x.card) || {}).name || '', x.wallet, ((book.cfg.trips || []).find(t => t.id === tripOf(book, x)) || {}).name || ''])).map(r => r.map(q).join(',')).join('\n');
}
// 備份還原：整本換掉，所以只收這支程式自己做的備份
function readBackup(text) { const s = String(text), i = s.indexOf('{'), j = s.lastIndexOf('}'); let b = null; try { b = JSON.parse(s.slice(i, j + 1)); } catch (e) { return { stop: '這不是備份，或是沒有複製完整。' }; } if (!b || b.v !== 1 || !Array.isArray(b.tx) || !b.cfg || !Array.isArray(b.cfg.cards) || !Array.isArray(b.cfg.sources) || !Array.isArray(b.cfg.rates) || !Array.isArray(b.unread) || !b.last || !b.checks || !b.log || !b.cfg.names || b.tx.some(x => !x || typeof x.id !== 'number' || !ISO.test(x.day) || !(x.amt >= 0) || !Array.isArray(x.why) || !Array.isArray(x.types))) return { stop: '這不是自動記帳的備份。' }; b.cfg.names = b.cfg.names || {}; return { book: b }; }
return { backs, net, earned, owes, paidBy, setBack, sweep, sweepable, goOf, setGo, subs, pace, paceNote, recap, tripOf, addTrip, delTrip, tripSum, dues, rank, onKey, mergeRules, applyOffers, CATS, INCS, catOf, setCat, cash, addManual, editManual, runFixed, addFixed, byCat, income, trend, toCSV, readBackup, flat, dropTransit, appName, cardFrom, withCards, importCards, readList, parse, template, cleanShop, amounts, newBook, add, month, reward, quick, reconcile, cycle, cycleOf, due, twd, card, live, settle, topups, decide, addParsed, parseStatement, alike, dayOf, dayNum, numDay, rate, round, dec };
});

// 畫面。trial=true 是假資料試用版；手機版把 host 換成 Scriptable。
function startLedger(L, book, opt) {
  const $ = s => document.querySelector(s), root = $('#app'), host = opt.host || {}, trial = !!opt.trial;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const nt = n => Math.round(n).toLocaleString('en-US'), money = (n, c) => (c === 'TWD' ? 'NT$' + nt(n) : c + ' ' + n.toLocaleString('en-US', { minimumFractionDigits: L.dec(c), maximumFractionDigits: L.dec(c) }));
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`, today = () => opt.today || L.dayOf(Date.now(), book.cfg.tz);
  const S = { fold: {}, see: 'card', kard: '', offw: 'on', list: '', listMsg: '', tab: 'now', ym: today().slice(0, 7), q: '', only: '', open: 0, sc: '', sym: '', text: null, total: '', res: null, tried: [], undo: null, wipe: false, edit: null, msg: '', cat: '', form: null, bud: false, fix: null, back: null, note: '', pick: null, trip: 0, tf: null };
  const live = trial ? false : true; if (live) L.cash(book);
  const cards = () => book.cfg.cards, card = id => cards().find(c => c.id === id), name = id => (card(id) || { name: '還不知道是哪張' }).name, opts = (xs, v) => xs.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join(''), col = id => { const i = cards().findIndex(c => c.id === id); return i < 0 ? 'var(--c0)' : `var(--c${i % 6 + 1})`; };
  const shiftYm = (ym, k) => { const q = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + k; return `${Math.floor(q / 12)}-${String(q % 12 + 1).padStart(2, '0')}`; };
  const save = () => { if (host.save) host.save(book); };
  const val = x => L.twd(book, x);
  const how = x => [x.src === 'manual' ? (x.key ? '固定' : '手動') : '', x.wallet, x.inst ? `${x.inst} 期` : '', x.cur !== 'TWD' ? (x.billed == null ? '約 ' : '') + money(x.amt, x.cur) : '', x.kind === 'refund' ? '退款' : x.kind === 'topup' ? '不算花費' : x.kind === 'pending' ? '預授權，沒算' : x.kind === 'maybe' || x.kind === 'out' ? '待確認，沒算' : '', x.st && x.st !== 'bal' ? '✓ 對帳' : ''].filter(Boolean).join(' · ');
  const checks = () => book.tx.filter(x => !x.gone && x.why.length && x.day.slice(0, 7) === S.ym);

  const DOODLE = `<svg class="doodle" viewBox="0 0 150 130" aria-hidden="true"><g class="l" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 121c22-3 44 2 66-1 20-2 41 3 61 0" stroke="#c9b79c"/><path d="M53 104c-1 6-2 11-1 15-3 1-6 1-9 1M91 104c0 6 1 11 0 15 4 1 7 1 10 0"/><path d="M27 57c-3 16-4 30 1 41 8 9 79 10 89 0 5-12 4-27 1-42-8-7-82-8-91 1z" fill="#ee8168"/><path d="M27 57c4 17 21 27 46 27 24 0 41-10 45-28-9-7-81-8-91 1z" fill="#f7a68b"/><path d="M36 53c2-19 17-30 37-30s34 11 36 30"/><circle cx="73" cy="84" r="6" fill="#f6cf62"/><path d="M25 72c-8 2-13 7-15 14M119 71c7-1 12-6 15-14"/><circle cx="135" cy="46" r="10" fill="#f6cf62"/><path d="M135 41v10"/><path d="M58 97c4 4 26 5 31-1" stroke="#2f2a28"/><path d="M40 90h7M101 90h7" stroke="#d65c4b"/></g><circle cx="56" cy="89" r="2.6" fill="#2f2a28"/><circle cx="91" cy="89" r="2.6" fill="#2f2a28"/><path d="M12 36l4 5 6-2-3 5 4 5-6-1-3 5-2-6-6-2 6-3z" fill="#7fb7c9" class="l" stroke-width="2" stroke-linejoin="round"/></svg>`;

  // 手繪小圖示。只當輔助，旁邊或給螢幕報讀的地方都有字。
  const I = {
    now: '<path class="r" d="M4 9.500c5-2 11-2 16 0 1 3.5 1 7 0 10-5 1.5-11 1.5-16 0-1-3-1-6.5 0-10z"/><path d="M8 8.500c0-5.5 8-5.5 8 0"/><circle class="a" cx="12" cy="14" r="1.8"/>',
    list: '<path class="w" d="M5 3.500c5 .5 9 .5 14 0v17l-2.5-1.5-2.3 1.5-2.2-1.5-2.2 1.5-2.3-1.500L5 20.500z"/><path d="M9 8.500h6M9 12.500h6"/>',
    bill: '<path class="w" d="M6 3.500h8.500L19 8v12.500H6z"/><path d="M9 14l2.2 2.200L15.5 11"/>', cards: '<path class="u" d="M3 6.500c6-1 12-1 18 0v11c-6 1-12 1-18 0z"/><path d="M3 10.500h18M6.5 14.500h4"/>',
    safe: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle class="a" cx="16" cy="7" r="2.6"/><circle class="a" cx="8" cy="17" r="2.6"/>', try: '<path class="a" d="M13 3L5 13.500h6L10 21l8-11h-6z"/>',
    '餐飲': '<path class="r" d="M3 11.500h18c0 5-4 8-9 8s-9-3-9-8z"/><path d="M9 8c-1.3-1.5 1.3-2.5 0-4.500M14.5 8c-1.3-1.5 1.3-2.5 0-4.5"/>', '日用': '<path class="a" d="M3.5 10h17l-2 10h-13z"/><path d="M8 10l3-6M16 10l-3-6M10 14v3M14 14v3"/>',
    '購物': '<path class="u" d="M5 8h14l1 12.500H4z"/><path d="M8.5 11V8c0-5.5 7-5.5 7 0v3"/>', '交通': '<path class="a" d="M5 5c5-1.2 9-1.2 14 0v12H5z"/><path d="M5 11.500h14M8 20v-3M16 20v-3M8.5 14.300h.1M15.5 14.300h.1"/>',
    '旅遊': '<path class="u" d="M3 12.500L21 4l-5.5 16-4-6z"/><path d="M11.5 14L21 4"/>', '娛樂訂閱': '<path class="r" d="M3.5 5h17v12h-17z"/><path class="w" d="M10 8.300l5 2.7-5 2.700z"/><path d="M9 20.500h6"/>',
    '帳單': '<path class="a" d="M13 3L5 13.500h6L10 21l8-11h-6z"/>', '學習': '<path class="u" d="M3.5 5.500c3-1.2 6-1 8.5 1 2.5-2 5.5-2.2 8.5-1v13c-3-1.2-6-1-8.5 1-2.5-2-5.5-2.2-8.5-1z"/><path d="M12 6.500v13"/>',
    '醫療': '<path class="r" d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"/>', '其他': '<circle class="w" cx="12" cy="12" r="8.5"/><path d="M8 12h.1M12 12h.1M16 12h.1"/>', '收入': '<circle class="a" cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>', '加值': '<path class="u" d="M3 6.500c6-1 12-1 18 0v11c-6 1-12 1-18 0z"/><path d="M12 9v6M9 12h6"/>',
    coin: '<circle class="a" cx="12" cy="12" r="8.5"/><path d="M14.5 9.200c-1.5-1.5-5-1.2-5 .8 0 2.3 5 1.5 5 3.9 0 2.2-3.7 2.3-5.2.7M12 7v10"/>', ok: '<path d="M4.5 13l5 5L19.5 6.5"/>', no: '<path d="M6 6l12 12M18 6L6 18"/>', edit: '<path class="a" d="M4 20l1.2-5L16 4.200l3.8 3.800L9 18.800z"/>',
    bell: '<path class="a" d="M5.5 17c1.5-2.5 0-9.5 6.5-10 6.5.5 5 7.5 6.5 10z"/><path d="M12 7V4.500M10 20c1 1.2 3 1.2 4 0"/>', copy: '<path class="w" d="M8 8h12v12.500H8z"/><path d="M16 8V3.500H4V16h4"/>', trash: '<path class="w" d="M6.5 7.500l1 13h9l1-13"/><path d="M4 7.500h16M9.5 7V4h5v3"/>', lock: '<path class="a" d="M5.5 11h13v9.500h-13z"/><path d="M8 11V8c0-5.5 8-5.5 8 0v3"/>',
    cal: '<path class="w" d="M4 6h16v14.500H4z"/><path d="M4 10.500h16M8 3.500V7M16 3.500V7"/>', sync: '<path d="M4.5 12a7.5 7.5 0 0113-5l2 2M19.5 12a7.5 7.5 0 01-13 5l-2-2M19.5 4v5h-5M4.5 20v-5h5"/>', what: '<circle class="w" cx="12" cy="12" r="8.5"/><path d="M9.5 9.700c.3-3 5.2-2.7 5 .2-.1 1.8-2.5 1.9-2.5 3.800M12 16.800h.1"/>', eye: '<path class="w" d="M2.5 12c5-7.5 14-7.5 19 0-5 7.5-14 7.5-19 0z"/><circle class="u" cx="12" cy="12" r="3"/>', down: '<path d="M6 9.500l6 5.5 6-5.5"/>'
  };
  const ic = (n, c) => `<svg class="ic${c ? ' ' + c : ''}" viewBox="0 0 24 24" aria-hidden="true">${I[n] || I['其他']}</svg>`, vh = s => `<span class="vh">${esc(s)}</span>`, tool = (a, i, label, x) => `<button class="b sq" data-a="${a}" aria-label="${esc(label)}" ${x || ''}>${ic(i)}</button>`;
  // 收合區塊。seen 記住畫面上現在是開還是關，按一下就反過來
  const seen = {}, isOpen = (k, d) => (seen[k] = S.fold[k] == null ? !!d : S.fold[k]);
  const fold = (k, i, t, side, body, d) => { const o = isOpen(k, d); return `<section class="fold"><button class="fh" data-a="fold" data-v="${esc(k)}" aria-expanded="${o}">${ic(i)}<b>${esc(t)}</b><span class="side">${side || ''}</span>${ic('down', 'dn')}</button>${o ? `<div class="fb">${body()}</div>` : ''}</section>`; };
  const more = (k, head, body) => { const o = isOpen(k); return `<div class="mo"><button class="mh" data-a="fold" data-v="${esc(k)}" aria-expanded="${o}">${head}${ic('down', 'dn')}</button>${o ? `<div class="mb">${body}</div>` : ''}</div>`; };
  const days31 = (v, none) => `<option value="">${none}</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${Number(v) === i + 1 ? 'selected' : ''}>${i + 1} 日</option>`).join('')}`;
  const WHY = { '不知道是哪張卡': '哪張卡？', '通知沒寫店名': '沒店名', '收到兩則一樣的通知，只算一筆': '收到兩則，只算一筆', '收到兩次退款通知，只退一次': '兩次退款通知，只退一次', '錢包和銀行寫的幣別不同，當成同一筆': '幣別不同，當成一筆', '兩則通知店名不同，當成同一筆': '店名不同，當成一筆', '錢包只看得出銀行，看一下是不是這張卡': '是這張卡嗎？', '半小時內有一筆一樣的，兩筆都先算': '可能重複，先都算', '同一天有一筆一樣金額的，看一下是不是重複': '是不是重複？', '帳單上找不到，可能取消或重複': '帳單上沒有', '沒有匯率': '沒有匯率，沒算', '預授權，還沒算進花費': '預授權，沒算', '是收入嗎？自己轉帳、朋友還錢不算': '是收入嗎？自己轉的不算', '是收入嗎？自己轉帳不算，朋友還的可以扣掉': '是收入嗎？自己轉的不算', '要算花費嗎？繳信用卡費就不要算，會算兩次': '要算嗎？卡費不要算', '要算花費嗎？轉給自己或繳卡費不要算': '要算嗎？轉給自己、卡費不要算', '只寫 $，幣別是猜的，選好卡就會改對': '幣別是猜的，選卡就會改' }, why = w => WHY[w] || w;
  const catIc = x => x.kind === 'income' || x.kind === 'maybe' ? '收入' : x.kind === 'topup' ? '加值' : L.catOf(book, x), isInc = x => x.kind === 'income' || x.kind === 'maybe';

  function hero() {
    const cur = S.ym === today().slice(0, 7), m = L.month(book, S.ym), pm = shiftYm(S.ym, -1), day = today().slice(8), prev = L.month(book, pm, cur ? `${pm}-${day}` : undefined), d = m.sum - prev.sum, has = prev.n > 0;
    return `<header class="hero"><div class="in"><div class="top"><h1>自動記帳</h1><div class="mon"><button class="b i" data-a="prev" aria-label="上個月">‹</button><span>${+S.ym.slice(0, 4)} 年 ${+S.ym.slice(5)} 月</span><button class="b i" data-a="next" aria-label="下個月" ${cur ? 'disabled' : ''}>›</button></div></div>
      <div class="big${m.sum >= 1e5 ? ' long' : ''}"><small>NT$</small>${nt(m.sum)}</div><p class="chips">${has ? `<span>比上月${vh(cur ? '同一天' : '')} ${d >= 0 ? '+' : '−'}NT$${nt(Math.abs(d))}</span>` : ''}${live && cur && L.pace(book, today()) ? `<span class="bad">${L.pace(book, today()).by === 'budget' ? '花得比預算快' : '花得比平常快'}</span>` : ''}${m.est ? `<span>外幣約 NT$${nt(m.est)}</span>` : ''}${m.noRate ? `<span class="bad">${m.noRate} 筆沒匯率，沒算</span>` : ''}</p></div>${DOODLE}</header>`;
  }
  const tabs = () => [['now', '本月'], ['list', '明細'], ['bill', '對帳'], ...(trial ? [['try', '試刷'], ['safe', '資料']] : [['cards', '卡片'], ['safe', '設定']])];
  const nav = () => `<nav><div class="in" role="tablist">${tabs().map(([k, n]) => `<button role="tab" id="tab-${k}" data-a="tab" data-v="${k}" aria-selected="${S.tab === k}">${ic(k)}${n}</button>`).join('')}</div></nav>`;

  const oweOpts = (x, none) => { const to = L.backs(book).to.get(x.id); return `<option value="0">${none}</option>${L.owes(book, x).map(y => `<option value="${y.id}" ${to && to.id === y.id ? 'selected' : ''}>${md(y.day)} ${esc(y.shop || L.catOf(book, y))} ${money(y.amt, y.cur)}</option>`).join('')}`; };
  function checkRow(x) {
    const need = x.why.includes('不知道是哪張卡');
    return `<div class="row"><div class="r1"><b class="nm">${ic(catIc(x))}${esc(x.shop || '沒寫店名')}</b><b>${money(x.amt, x.cur)}</b></div><div class="sub">${[md(x.day), x.card && x.card !== 'cash' ? esc(name(x.card)) : '', ...x.why.filter(w => !(need && w === '不知道是哪張卡')).map(w => esc(why(w)))].filter(Boolean).join(' · ')}</div>${x.acct && x.kind === 'out' ? `<input class="where" id="ws${x.id}" maxlength="24" aria-label="店名或用途" placeholder="店名或用途，可以先空著">` : ''}<div class="acts${need ? ' line' : ''}">${need ? `<select data-a="setcard" data-id="${x.id}" id="sc${x.id}" aria-label="選卡"><option value="">哪張卡？</option>${cards().filter(c => !c.kind).map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>${tool('no', 'no', '不算', `data-id="${x.id}"`)}` : `<button class="b" data-a="ok" data-id="${x.id}">${ic('ok')}${x.kind === 'pending' || x.kind === 'out' ? '算花費' : x.kind === 'maybe' ? '是收入' : '沒問題'}</button><button class="b" data-a="no" data-id="${x.id}">${ic('no')}${x.kind === 'maybe' ? '不是' : '不算'}</button>`}</div>${x.kind === 'maybe' && L.owes(book, x).length ? `<select class="where" data-a="setback" data-id="${x.id}" id="sb${x.id}" aria-label="朋友還的，從哪筆扣">${oweOpts(x, '朋友還的？選從哪筆扣')}</select>` : ''}</div>`;
  }
  const SEE = { card: '各張卡', cat: '分類', back: '回饋', six: '近六個月', rec: '月回顧' };
  function now() {
    const m = L.month(book, S.ym), ch = checks(), un = book.unread.length, all = !!S.fold.chk || ch.length <= 3;
    const easy = card('easy'), bal = (book.bal || {})[`easy|${S.ym}`] || (trial && S.ym === '2026-12' ? { open: 312, close: 268 } : {}), tops = easy ? L.topups(book, 'easy', S.ym) : 0;
    return `${ch.length || un ? `<div class="chk" id="chk"><h2>${ch.length ? `${ch.length} 筆要看一下` : '有通知讀不懂'}</h2>${(all ? ch : ch.slice(0, 2)).map(checkRow).join('')}${all ? '' : `<button class="b wide" data-a="fold" data-v="chk">再看 ${ch.length - 2} 筆</button>`}${un ? `<button class="b wide" data-a="seeun">${ic('what')}${un} 則讀不懂</button>` : ''}</div>` : ''}
    ${live && !S.pick ? `<button class="ask" data-a="popen">${ic('cards')}<b>刷哪張最划算？</b><span aria-hidden="true">›</span></button>` : ''}${live && S.ym === today().slice(0, 7) ? goRow() : ''}${live ? lastMonth() + budget(m) : ''}
    <section class="spend"><label class="vh" for="see">看什麼</label><select id="see" class="see" data-a="see">${Object.keys(SEE).map(k => `<option value="${k}" ${S.see === k ? 'selected' : ''}>${SEE[k]}</option>`).join('')}</select>${{ card: byCards, cat: byCats, back: byBack, six, rec: recapView }[S.see](m)}</section>
    ${live ? subsView() + fixed() + trips() : ''}
    ${easy ? `<section><h2>悠遊卡用餘額推算</h2><p>填月初和月底的餘額，就算得出這個月花多少。自動加值 NT$${nt(tops)} 不會重複算。</p><div class="f"><label>月初餘額<input id="b-open" ${trial ? 'readonly' : ''} inputmode="numeric" value="${bal.open ?? ''}"></label><label>月底餘額<input id="b-close" ${trial ? 'readonly' : ''} inputmode="numeric" value="${bal.close ?? ''}"></label></div><button class="b p" data-a="settle">算出來</button></section>` : ''}
    ${health()}`;
  }
  // 通勤：來回或單程按一下，再按一次取消
  function goRow() {
    const g = book.cfg.go, m = g && g.more, d = today(), o = L.goOf(book, d), q = L.goOf(book, d, true), bs = !g ? [] : (g.fare > 0 ? [[2, '來回', g.fare * 2, o && o.go === 2], [1, '單程', g.fare, o && o.go === 1]] : []).concat(m && m.fare > 0 ? [[3, m.name || '短程', m.fare, q]] : []); if (!bs.length) return '';
    return `<section class="go"><div class="r1 mid"><b class="nm">${ic('交通')}今天通勤</b><span class="sub">${o || q ? '記好了，再按一次取消' : esc(g.name)}</span></div><div class="seg" role="group" aria-label="今天通勤">${bs.map(([n, t, a, on]) => `<button data-a="go" data-v="${n}" aria-pressed="${!!on}">${esc(t)} <span class="nb">NT$${nt(a)}</span></button>`).join('')}</div></section>`;
  }
  function health() {
    const o = opt.last, short = s => s.name.split(/[、,，]/)[0], got = book.cfg.sources.map(s => [short(s), book.last[s.id]]).filter(x => x[1]).sort((a, b) => b[1] - a[1]), none = book.cfg.sources.filter(s => !book.last[s.id]).map(short), ago = t => { const n = L.dayNum(today()) - L.dayNum(L.dayOf(t, book.cfg.tz)); return n <= 0 ? '今天' : n + ' 天前'; };
    if (trial && !o) return ''; const line = x => `<div class="row"><div class="r1"><span class="${x.ok ? '' : 'bad'}">${esc(x.text)}</span></div><div class="sub">${clock(x.t)}</div></div>`;
    return fold('run', 'bell', '自動記帳', o ? `<span class="${o.ok ? 'good' : 'bad'}">${o.ok ? '●' : '▲'} ${clock(o.t)}</span>` : '<span class="bad">還沒收到</span>', () => `${o ? `<h3>Google 最近收到</h3>${line(o)}${(o.prev || []).map(line).join('')}` : '<p>在捷徑按一次 ▶，半分鐘內這裡會出現。</p>'}<h3 class="gap">記過的 app</h3>${got.length ? got.map(([n, t]) => `<div class="r1 thin"><span>${esc(n)}</span><b>${ago(t)}</b></div>`).join('') : '<p class="sub">都還沒有。</p>'}${none.length ? `<p class="sub">還沒收到：${none.map(esc).join('、')}</p>` : ''}`, !o || !o.ok);
  }
  const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0), bar = (w, label, over) => `<span class="bar${over ? ' over' : ''}" role="img" aria-label="${esc(label)}"><i style="width:${w}%"></i></span>`;
  function byCards(m) {
    const ks = Object.keys(m.by).sort((a, b) => m.by[b].sum - m.by[a].sum), max = Math.max(1, ...ks.map(k => m.by[k].sum));
    return (ks.length ? ks.map(k => `<button class="row pick" style="--k:${col(k)}" data-a="seecard" data-v="${k === '?' ? '' : esc(k)}"><span class="r1"><b class="nm">${face(card(k))}${esc(name(k))}</b><b>NT$${nt(m.by[k].sum)}</b></span>${bar(Math.max(1, pct(m.by[k].sum, max)), `${name(k)} ${m.by[k].n} 筆`)}</button>`).join('') : '<p class="sub">這個月還沒有紀錄。</p>') + (book.tx.some(x => L.live(x) && x.inst && x.day.slice(0, 7) === S.ym) ? '<p class="sub">分期全額算在買的那個月。</p>' : '');
  }
  function byBack(m) {
    let rw = 0; const own = cards().filter(c => !c.kind), used = own.filter(c => m.by[c.id]).map(c => { const r = L.reward(book, c.id, S.ym); rw += r.est; return [c, r]; });
    return `<div class="r1 total"><span>約</span><b>NT$${nt(rw)}</b></div>${used.map(([c, r]) => `<div class="row"><div class="r1"><b class="nm">${face(c)}${esc(c.name)}</b><b>${r.none ? '沒有' : r.unset ? '沒設定' : 'NT$' + nt(r.est)}</b></div>${r.caps.map(k => `<div class="r1 sub"><span>${esc(k.name)}</span><span>${k.got >= k.cap ? '用完了' : `${k.got} / ${k.cap}`}</span></div>${bar(k.cap ? k.got / k.cap * 100 : 0, `${k.name}上限用了 ${k.got} / ${k.cap}`)}`).join('')}${r.stale && !r.none ? '<div class="sub bad">有消費在規則期限外，沒算</div>' : ''}</div>`).join('') || '<p class="sub">這個月還沒刷卡。</p>'}<p class="sub">估算，以銀行為準。</p>`;
  }
  function budget(m) {
    const b = book.cfg.budget || {}, by = b.by || {}, cur = S.ym === today().slice(0, 7), left = (b.total || 0) - m.sum, last = +new Date(Date.UTC(+S.ym.slice(0, 4), +S.ym.slice(5), 0)).toISOString().slice(8, 10), days = last - +today().slice(8) + 1, inc = L.income(book, S.ym), cs = L.byCat(book, S.ym);
    if (S.bud) return `<section><h2>每月預算</h2><label>全部<input id="g-total" inputmode="numeric" value="${b.total || ''}" placeholder="15000"></label><details ${Object.keys(by).length ? 'open' : ''}><summary>各分類上限</summary><div class="f">${L.CATS.map((c, i) => `<label class="il">${ic(c)}<span>${c}</span><input id="g-${i}" inputmode="numeric" value="${by[c] || ''}"></label>`).join('')}</div></details><p class="bad" role="alert">${esc(S.msg)}</p><div class="acts"><button class="b p" data-a="gsave">存</button><button class="b" data-a="gclose">取消</button></div></section>`;
    const has = b.total || Object.keys(by).length, line = c => { const u = (cs[c] || { sum: 0 }).sum, x = by[c], over = u > x; return `<div class="row"><div class="r1"><b class="nm">${ic(c)}${c}</b><b class="${over ? 'bad' : ''}">${over ? '超過' : '還剩'} NT$${nt(Math.abs(x - u))}</b></div>${bar(pct(u, x), `${c}用了 ${Math.round(u / x * 100)}%`, over)}</div>`; };
    const stat = inc ? `<div class="stat"><div><span>收入</span><b>NT$${nt(inc)}</b></div><div><span>結餘</span><b class="${inc >= m.sum ? '' : 'bad'}">${inc >= m.sum ? '' : '−'}NT$${nt(Math.abs(inc - m.sum))}</b></div></div>` : '';
    if (!has) return `${stat ? `<section>${stat}</section>` : ''}<button class="ask" data-a="gopen">${ic('coin')}<b>設每月預算</b><span aria-hidden="true">›</span></button>`;
    return `<section>${b.total ? `<div class="r1 mid"><b class="left ${left < 0 ? 'bad' : ''}">${left < 0 ? '超過' : '還剩'} NT$${nt(Math.abs(left))}</b>${tool('gopen', 'edit', '改預算')}</div>${bar(pct(m.sum, b.total), `預算用了 ${Math.round(m.sum / b.total * 100)}%`, left < 0)}<div class="r1 sub"><span>${cur && left > 0 ? `每天 NT$${nt(Math.floor(left / days))} · 剩 ${days} 天` : ''}</span><span>上限 ${nt(b.total)}</span></div>` : `<div class="r1 mid"><b>分類預算</b>${tool('gopen', 'edit', '改預算')}</div>`}${L.CATS.filter(c => by[c]).map(line).join('')}${stat}</section>`;
  }
  function byCats() {
    const cs = L.byCat(book, S.ym), ks = Object.keys(cs).sort((a, b) => cs[b].sum - cs[a].sum), max = Math.max(1, ...ks.map(k => cs[k].sum));
    return ks.length ? ks.map(k => `<button class="row pick cat" data-a="seecat" data-v="${esc(k)}"><span class="r1"><b class="nm">${ic(k)}${esc(k)}</b><b>NT$${nt(cs[k].sum)}</b></span>${bar(Math.max(1, pct(cs[k].sum, max)), `${k} ${cs[k].n} 筆`)}</button>`).join('') : '<p class="sub">這個月還沒有紀錄。</p>';
  }
  function six() {
    const ts = L.trend(book, S.ym, 6), max = Math.max(1, ...ts.map(t => t.sum)), k = n => (n >= 1e4 ? L.round(n / 1e4, 1) + '萬' : nt(n)), past = ts.slice(0, -1).filter(t => t.sum > 0), avg = past.length ? past.reduce((s, t) => s + t.sum, 0) / past.length : 0;
    return `<div class="cols" role="img" aria-label="${ts.map(t => `${+t.ym.slice(5)} 月 NT$${nt(t.sum)}`).join('，')}">${ts.map(t => `<div class="${t.ym === S.ym ? 'me' : ''}"><small>${t.sum > 0 ? k(t.sum) : '0'}</small><i style="height:${Math.max(2, pct(t.sum, max) * 1.1)}px"></i><span>${+t.ym.slice(5)}月</span></div>`).join('')}</div>${avg ? `<p class="sub">前幾個月平均 NT$${nt(avg)}</p>` : ''}`;
  }
  function fixed() {
    const fs = book.cfg.fixed || [], f = S.fix; if (f) return `<section><h2>每月固定</h2><div class="f"><label>種類<select id="x-kind" data-a="xkind"><option value="spend">支出</option><option value="income" ${f.kind === 'income' ? 'selected' : ''}>收入</option></select></label><label>名稱<input id="x-name" maxlength="24" value="${esc(f.name || '')}" placeholder="房租"></label><label>金額 NT$<input id="x-amt" inputmode="numeric" value="${esc(f.amt || '')}"></label><label>每月<select id="x-dom">${days31(f.dom, '選日期')}</select></label><label>分類<select id="x-cat">${opts(f.kind === 'income' ? L.INCS : L.CATS, f.cat || '帳單')}</select></label></div><p class="sub">刷卡的訂閱不用設，會自己記。</p><p class="bad" role="alert">${esc(S.msg)}</p><div class="acts"><button class="b p" data-a="xsave">存</button><button class="b" data-a="xclose">取消</button></div></section>`;
    return fold('fix', 'sync', '每月固定', fs.length ? `${fs.length} 筆` : '', () => `${fs.length ? fs.map(f => `<div class="row"><div class="r1 mid"><span class="nm">${ic(f.kind === 'income' ? '收入' : f.cat)}<span><b>${esc(f.name)}</b><br><span class="sub">${f.dom} 日</span></span></span><span class="nm"><b>${f.kind === 'income' ? '+' : ''}NT$${nt(f.amt)}</b>${tool('xdel', 'trash', '停掉 ' + f.name, `data-id="${f.id}"`)}</span></div></div>`).join('') : '<p class="sub">房租、薪水這種，設一次就會自己記。</p>'}<button class="b" data-a="xopen">＋ 加一筆</button>`);
  }
  const diff = d => `<span class="${d > 0 ? 'bad' : 'good'}">${d > 0 ? '多' : '少'} NT$${nt(Math.abs(d))}</span>`;
  function lastMonth() { const pm = shiftYm(today().slice(0, 7), -1); return S.ym === today().slice(0, 7) && +today().slice(8) <= 7 && L.month(book, pm).n ? `<button class="ask" data-a="orec" data-v="${pm}">${ic('list')}<b>看 ${+pm.slice(5)} 月回顧</b><span aria-hidden="true">›</span></button>` : ''; }
  function recapView() {
    const r = L.recap(book, S.ym), M = q => `${+q.slice(5)} 月`; if (!r.n) return '<p class="sub">這個月還沒有紀錄。</p>'; const part = S.ym === today().slice(0, 7);
    return `<div class="r1 total"><span>${r.n} 筆</span><b>NT$${nt(r.sum)}</b></div>${r.pm && !part ? `<p>比 ${M(r.pm)}${Math.abs(r.sum - r.prev) < 1 ? '差不多' : diff(r.sum - r.prev)}</p>` : `<p class="sub">${part ? '這個月還沒過完，月底再看和上個月的差別。' : '上個月紀錄不完整，沒有比。'}</p>`}${r.shops.length ? `<h3 class="gap">花最多的店</h3>${r.shops.map((g, i) => `<div class="r1 thin"><span>${i + 1}. ${esc(g.shop)} <span class="sub">${g.n} 次</span></span><b>NT$${nt(g.sum)}</b></div>`).join('')}` : ''}<h3 class="gap">分類</h3>${r.cats.map(k => `<div class="r1 thin"><span class="nm">${ic(k.k)}${esc(k.k)}</span><span>${!part && k.d != null && Math.abs(k.d) >= 1 ? `<span class="sub">${diff(k.d)}</span> ` : ''}<b>NT$${nt(k.sum)}</b></span></div>`).join('')}${r.big ? `<h3 class="gap">最大一筆</h3><div class="r1 thin"><span>${md(r.big.day)} ${esc(r.big.shop || '沒寫店名')}</span><b>NT$${nt(r.big.v)}</b></div>` : ''}`;
  }
  function subsView() {
    const ss = L.subs(book, today()), sum = ss.reduce((s, x) => s + (x.twd || 0), 0), up = ss.filter(x => x.up).length;
    return fold('sub', '娛樂訂閱', '訂閱', ss.length ? `${up ? `<b class="bad">${up} 個漲價</b> ` : ''}每月 NT$${nt(sum)}` : '', () => `${ss.length ? ss.map(x => `<div class="row"><div class="r1 mid"><span><b>${esc(x.shop)}</b><br><span class="sub">${x.next < today() ? '這幾天會扣' : `下次約 ${md(x.next)}`}${x.card && x.card !== 'cash' ? ' · ' + esc(name(x.card)) : ''}</span>${x.up ? `<br><b class="tag no">漲了 ${money(x.up, x.cur)}</b>` : ''}</span><span class="nm"><b>${money(x.amt, x.cur)}</b>${tool('nosub', 'no', x.shop + ' 不是訂閱', `data-v="${esc(x.id)}"`)}</span></div></div>`).join('') : '<p class="sub">還沒看到。</p>'}<p class="sub">常見的訂閱扣一次就認得，其他的要連續三個月。</p>${Object.keys(book.cfg.nosub || {}).length ? '<button class="b" data-a="resub">把按掉的放回來</button>' : ''}`);
  }
  function trips() {
    const f = S.tf, ts = (book.cfg.trips || []).slice().sort((a, b) => (a.from < b.from ? 1 : -1)); if (f) return `<section><h2>${f.id ? '改旅行' : '加一趟旅行'}</h2><div class="f"><label>名稱<input id="t-name" maxlength="24" value="${esc(f.name || '')}" placeholder="東京"></label><label>出發<input id="t-from" type="date" value="${esc(f.from || '')}"></label><label>回來<input id="t-to" type="date" value="${esc(f.to || '')}"></label></div><p class="bad" role="alert">${esc(S.msg)}</p><div class="acts"><button class="b p" data-a="tsave">存</button><button class="b" data-a="tclose">取消</button>${f.id ? `<button class="b" data-a="tdel">${ic('trash')}刪掉</button>` : ''}</div></section>`;
    return fold('trip', '旅遊', '旅行', ts.length ? `${ts.length} 趟` : '', () => `${ts.map(t => { const r = L.tripSum(book, t.id); return `<div class="row"><div class="r1 mid"><button class="lk" data-a="tsee" data-id="${t.id}"><b>${esc(t.name)}</b><br><span class="sub">${md(t.from)} 到 ${md(t.to)} · ${r.n} 筆</span></button><span class="nm"><b>NT$${nt(r.sum)}</b>${tool('tedit', 'edit', '改 ' + t.name, `data-id="${t.id}"`)}</span></div></div>`; }).join('')}<p class="sub">這幾天花的會自己算進去。機票、住宿先付的，到明細點那筆，選這趟。</p><button class="b" data-a="topen">＋ 加一趟</button>`);
  }
  const WHERE = [['TWD', '台灣'], ['JPY', '日本'], ['KRW', '韓國'], ['THB', '泰國'], ['USD', '美國'], ['EUR', '歐洲']], VIA = [['', '刷卡或 Apple Pay'], ['LINE Pay', 'LINE Pay'], ['街口', '街口'], ['Pi 拍錢包', 'Pi 拍錢包']], pair = (xs, v) => xs.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('');
  const PER = { bill: '這期', month: '這個月', season: '這一季' };
  function picker() {
    const q = S.pick, r = q.go ? L.rank(book, Object.assign({}, q, { amt: num(q.amt) || (q.amt ? 0 : Math.round(1000 / (L.rate(book.cfg, q.cur, today()) || 1))) }), X.cards, today()) : null;
    const plus = i => `<div class="sub plus">${i.ticked || i.no ? '' : `<b class="tag">${todo(i.n)}</b>`}${esc(i.t)}${i.wallet ? `，改用${esc(i.wallet)}付` : ''} <b>+NT$${nt(i.plus)}</b>${i.u ? '<b class="tag no">沒確認</b>' : ''}${i.reach ? `<br>${i.reach.met ? '門檻滿了' : `要累積滿 NT$${nt(i.reach.need)}，還差 NT$${nt(i.reach.need - i.reach.have)}`}` : ''}${i.c ? `<br>上限${esc(i.c.replace(/^上限/, ''))}` : ''}${i.used >= 1 ? `<br>${i.left < 1 ? `<b class="bad">${PER[i.per]}用完了</b>` : `${PER[i.per]}大約還剩 NT$${nt(i.left)}`}` : ''}</div>${i.no || i.wallet ? '' : `<label class="chkbox"><input type="checkbox" data-a="ticked" data-v="${esc(i.key)}" ${i.ticked ? 'checked' : ''}> 已${/切換/.test(i.n) && !/登錄/.test(i.n) ? '切換' : '登錄或開通'}</label>`}`;
    const row = (w, i) => `<div class="row"><div class="r1"><b class="nm">${face(card(w.id))}${esc(w.name)}</b><b class="${w.net < 0 ? 'bad' : ''}">${!w.known ? '規則過期' : `${w.net < 0 ? '−' : '+'}NT$${nt(Math.abs(w.net))}`}</b></div>${w.known ? `<div class="sub">${[w.auto >= .5 ? `平常 ${nt(w.auto)}` : '沒有平常回饋', w.got >= .5 ? `${w.on.every(o => o.no) ? '加碼' : '已登錄'} ${nt(w.got)}` : '', w.fee >= .5 ? `手續費 −${nt(w.fee)}` : ''].filter(Boolean).join(' · ')}</div>${w.wait ? `<div class="sub"><b>累積滿 NT$${nt(w.wait.need)} 後是 ${w.later < 0 ? '−' : '+'}NT$${nt(Math.abs(w.later))}</b></div>` : ''}` : ''}${w.auto >= .5 && /要/.test((card(w.id).note || '').split('。')[0]) ? `<div class="sub">${esc(card(w.id).note.split('。')[0].replace(/,/g, '，'))}</div>` : ''}${w.on.filter(o => !o.no).concat(w.more).slice(0, 3).map(plus).join('')}${w.also.length ? more('also' + w.id, '<span class="sub">也可以看</span>', w.also.slice(0, 2).map(o => `<div class="sub">${esc(o.t)} ${esc(o.r)}${o.n ? '，' + esc(o.n) : ''}</div>`).join('')) : ''}</div>`;
    let out = ''; if (r && r.stop) out = `<p class="bad" role="alert">${esc(r.stop)}</p>`; else if (r) { const best = r.rows.filter(w => w.known), a = best[0], tie = best.filter(w => a && Math.abs(w.net - a.net) < .5), top = w => w.net + Math.max(0, w.more[0] ? w.more[0].plus - w.got : 0), rest = q.all ? [] : best.slice(3).filter(w => a && w.more[0] && top(w) > a.net + .5).sort((x, y) => top(y) - top(x)).slice(0, 2); out = `<div aria-live="polite" class="picked"><h3>${!a || a.net < .5 ? '刷哪張都差不多' : tie.length > 1 ? (tie.length > 3 ? `這 ${tie.length} 張一樣好` : `${tie.map(w => esc(w.name)).join('、')} 一樣好`) : `刷 ${esc(a.name)}`}</h3><p class="sub nm">${ic(r.cat)}${esc(r.cat)}${q.amt ? '' : ' · 用 NT$1,000 算'}</p>${r.rows.slice(0, q.all ? 99 : 3).map(row).join('')}${rest.length ? `<h3 class="alt">登錄後更划算</h3>${rest.map(w => row(w, 9)).join('')}` : ''}<button class="b" data-a="pall">${q.all ? '只看前三張' : `看全部 ${r.rows.length} 張`}</button>${more('pwhat', '<span class="sub">怎麼算的</span>', '<p class="sub">要登錄的，勾了才算進排名；寫明能疊加的會加在一起。門檻和上限用掉多少，是照帳本裡的紀錄估的，帳本沒記到的不會算。Discover 不是每家店都收。</p>')}</div>`; }
    return `<section class="form"><div class="r1 mid"><h2>刷哪張最划算</h2>${tool('pclose', 'no', '關掉')}</div><div class="f"><label>店名<input id="p-shop" maxlength="24" value="${esc(q.shop || '')}" placeholder="星巴克"></label><label>金額<input id="p-amt" inputmode="decimal" value="${esc(q.amt || '')}" placeholder="可空著"></label><label>地點<select id="p-cur">${pair(WHERE, q.cur)}</select></label><label>付款<select id="p-via">${pair(VIA, q.via)}</select></label><label>分類<select id="p-cat"><option value="">自動</option>${opts(L.CATS, q.cat)}</select></label><label class="chkbox"><input type="checkbox" id="p-web" ${q.web ? 'checked' : ''}> 網購</label></div><button class="b p wide" data-a="pgo">比比看</button>${out}</section>`;
  }
  function form() {
    const f = S.form, inc = f.kind === 'income'; return `<section class="form"><div class="r1 mid"><h2>記一筆</h2>${tool('fclose', 'no', '取消')}</div><div class="seg" role="group" aria-label="花費或收入"><button data-a="fkind" data-v="spend" aria-pressed="${!inc}">花費</button><button data-a="fkind" data-v="income" aria-pressed="${inc}">收入</button></div><div class="f amt"><label>金額<input id="f-amt" inputmode="decimal" value="${esc(f.amt || '')}" placeholder="0"></label><label>幣別<select id="f-cur">${opts(['TWD', 'USD', 'JPY', 'KRW', 'EUR'], f.cur || 'TWD')}</select></label></div><div class="cg" role="group" aria-label="分類，不選就看店名猜">${(inc ? L.INCS : L.CATS).map(c => `<button data-a="fcat" data-v="${c}" aria-pressed="${f.cat === c}">${ic(inc ? '收入' : c)}<span>${c}</span></button>`).join('')}</div><div class="f"><label>${inc ? '說明' : '店名'}<input id="f-shop" maxlength="24" value="${esc(f.shop || '')}" placeholder="可空著"></label>${inc ? '' : `<label>付款<select id="f-card" data-a="fcard">${cards().filter(c => c.kind === 'cash').concat(cards().filter(c => c.kind !== 'cash')).map(c => `<option value="${esc(c.id)}" ${f.card === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`}<label>日期<input id="f-day" type="date" max="${today()}" value="${esc(f.day || today())}"></label></div>${f.auto ? `<p class="sub" role="status">${f.auto}</p>` : ''}<p class="bad" role="alert">${esc(S.msg)}</p><button class="b p wide" data-a="fsave">記下來</button></section>`;
  }
  function list() {
    const q = S.q.trim().toLowerCase(), tp = (book.cfg.trips || []).find(t => t.id === S.trip), xs = book.tx.filter(x => (tp ? L.live(x) && L.tripOf(book, x) === tp.id : x.day.slice(0, 7) === S.ym) && !x.gone && (!S.only || x.card === S.only) && (!S.cat || (x.kind !== 'topup' && L.catOf(book, x) === S.cat)) && (!q || (x.shop + ' ' + x.wallet + ' ' + (isInc(x) ? '收入' : name(x.card))).toLowerCase().includes(q))).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.t - a.t)), days = {}, B = L.backs(book), own = L.net(book, B), got = L.earned(book, B); xs.forEach(x => (days[x.day] = days[x.day] || []).push(x));
    const th = tp && L.tripSum(book, tp.id); return `${tp ? `<div class="res trip"><div class="r1 mid"><b class="nm">${ic('旅遊')}${esc(tp.name)}</b><span class="nm"><b>NT$${nt(th.sum)}</b>${tool('toff', 'no', '看回整個月')}</span></div>${Object.keys(th.cats).sort((a, b) => th.cats[b] - th.cats[a]).map(k => `<div class="r1 thin"><span class="nm">${ic(k)}${esc(k)}</span><span>NT$${nt(th.cats[k])}</span></div>`).join('')}${th.noRate ? `<p class="sub bad">${th.noRate} 筆沒匯率，沒算</p>` : ''}</div>` : ''}<div class="flt"><input id="q" data-a="q" value="${esc(S.q)}" placeholder="找店名" aria-label="找店名"><select id="only" data-a="only" aria-label="哪張卡"><option value="">所有卡片</option>${cards().map(c => `<option value="${esc(c.id)}" ${S.only === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><select id="cat" data-a="cat" aria-label="分類"><option value="">所有分類</option>${opts(L.CATS.concat(live ? L.INCS : []), S.cat)}</select></div>
    ${xs.length ? Object.keys(days).map(d => { const out = days[d].filter(L.live), sum = out.reduce((s, x) => s + (own(x) || 0), 0), inn = days[d].reduce((s, x) => s + got(x), 0); return `<div class="day"><span>${md(d)}</span><span class="io">${out.length || !inn ? `<span><small>花</small> ${sum < 0 ? '−' : ''}NT$${nt(Math.abs(sum))}</span>` : ''}${inn ? `<span><small>收</small> NT$${nt(inn)}</span>` : ''}</span></div>` + days[d].map(x => { const inc = isInc(x), off = inc ? x.kind === 'maybe' : !L.live(x), paid = B.off.get(x.id), to = B.to.get(x.id), v = paid ? own(x) : val(x); return `<button class="tx ${off ? 'no' : ''}${to ? 'paid' : ''}" data-a="open" data-id="${x.id}" aria-expanded="${S.open === x.id}">${ic(catIc(x))}<span>${vh(inc ? '收入' : L.catOf(book, x))}${esc(x.shop || (x.kind === 'topup' ? (x.memo || '錢包') + '加值' : inc ? L.catOf(book, x) : '沒寫店名'))}<br><span class="sub">${esc([to ? `朋友還的，從${to.shop || L.catOf(book, to)}扣掉了${got(x) > 0 ? `，多的 NT$${nt(got(x))} 算收入` : ''}` : inc ? (x.kind === 'maybe' ? '入帳' : L.catOf(book, x)) : name(x.card), how(x), paid ? `付 NT$${nt(val(x))}，朋友還 NT$${nt(paid)}` : ''].filter(Boolean).join(' · '))}</span></span><b>${x.kind === 'refund' ? '−' : inc ? '+' : ''}${v == null ? money(x.amt, x.cur) : 'NT$' + nt(v)}</b></button>${S.open === x.id ? edit(x) : ''}`; }).join(''); }).join('') : '<p class="sub">沒有紀錄。</p>'}`;
  }
  const edit = x => { const inc = isInc(x), own = x.src === 'manual' && !x.st, owe = inc && L.owes(book, x).length, by = x.kind === 'spend' ? L.paidBy(book, x) : [], to = L.backs(book).to; return `<div class="res" style="margin:8px 0"><div class="f"><label>${inc ? '說明' : '店名'}<input id="e-shop" ${trial ? 'readonly' : ''} value="${esc(x.shop)}" maxlength="24"></label>${x.kind === 'topup' ? '' : `<label>分類${!inc && x.shop ? '（會記住這家店）' : ''}<select id="e-cat">${opts(inc ? L.INCS : L.CATS, L.catOf(book, x))}</select></label>`}${inc ? '' : `<label>卡片<select id="e-card"><option value="">還不知道</option>${cards().map(c => `<option value="${esc(c.id)}" ${x.card === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`}${own ? `<label>金額 ${esc(x.cur)}<input id="e-amt" inputmode="decimal" value="${x.amt}"></label><label>日期<input id="e-day" type="date" max="${today()}" value="${x.day}"></label>` : ''}${L.live(x) && (book.cfg.trips || []).length ? `<label>旅行<select id="e-trip"><option value="0">不算</option>${book.cfg.trips.map(t => `<option value="${t.id}" ${L.tripOf(book, x) === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}${owe ? `<label class="all">朋友還的，從哪筆扣<select id="e-back">${oweOpts(x, '不是朋友還的')}</select></label>` : ''}</div>${by.length ? `<fieldset class="by"><legend>朋友還的，勾了就扣掉</legend>${by.map(p => `<label><input type="checkbox" data-by="${p.id}" ${to.has(p.id) ? 'checked' : ''}><span>${md(p.day)} ${esc(p.shop || '入帳')}</span><b>+${money(p.amt, p.cur)}</b></label>`).join('')}</fieldset>` : ''}<p class="bad" role="alert">${esc(S.msg)}</p><div class="acts"><button class="b p" data-a="put" data-id="${x.id}">存</button><button class="b" data-a="no" data-id="${x.id}" data-v="del">${ic('trash')}刪掉</button></div></div>`; };
  const clock = t => `${md(L.dayOf(t, book.cfg.tz))} ${new Date(t + book.cfg.tz * 36e5).toISOString().slice(11, 16)}`;
  function bill() {
    const all = cards().filter(c => !c.kind), cs = all.filter(c => c.close || c.debit); if (!all.length) return '<p>先到「卡片」加一張卡。</p>'; if (!cs.length) return '<p>到「卡片」填結帳日，就能對帳。</p>'; if (!cs.some(c => c.id === S.sc)) S.sc = cs[0].id; const c = card(S.sc); if (!S.sym) { S.sym = L.cycleOf(c, today()); if (L.cycle(c, S.sym).to >= today()) S.sym = shiftYm(S.sym, -1); }
    const cy = L.cycle(c, S.sym), d = L.due(book, c, S.sym), demo = trial && c.id === 'sora' && S.sym === '2026-12'; if (S.text == null) S.text = demo ? opt.STATEMENT : ''; if (demo && S.total === '') S.total = String(opt.TOTAL);
    const u = c.cur === 'TWD' ? 'NT$' : c.cur + ' ', r = S.res, done = book.checks[cy.key];
    return `<section><div class="flt two2"><select id="b-card" data-a="bcard" aria-label="哪張卡">${cs.map(k => `<option value="${esc(k.id)}" ${k.id === c.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select><select id="b-ym" data-a="bym" aria-label="哪一期">${[0, 1, 2, 3].map(k => shiftYm(L.cycleOf(c, today()), -k)).map(y => `<option value="${y}" ${y === S.sym ? 'selected' : ''}>${+y.slice(5)} 月帳單</option>`).join('')}</select></div>
      <div class="r1 total"><span>${md(cy.from)} 到 ${md(cy.to)}</span><b>${u}${d.sum.toLocaleString('en-US')}</b></div>${c.closeEst ? `<div class="res slim"><span>結帳日約 ${c.close} 日，對嗎？</span><span class="acts"><button class="b" data-a="okclose" data-v="${esc(c.id)}">${ic('ok')}對</button><button class="b" data-a="fixclose" data-v="${esc(c.id)}">${ic('edit')}改</button></span></div>` : ''}<textarea id="b-text" aria-label="帳單明細" placeholder="貼上帳單明細" ${trial ? 'readonly' : 'data-a="btext"'} spellcheck="false">${esc(S.text)}</textarea><label class="gap">帳單合計<input id="b-total" ${trial ? 'readonly' : 'data-a="btotal"'} inputmode="decimal" value="${esc(S.total)}"></label><button class="b p wide" data-a="match" ${S.text.trim() && !done ? '' : 'disabled'}>對帳</button>${more('bhow', `${ic('what')}<span>怎麼貼</span>`, '<ul><li>銀行 app：複製帳單明細</li><li>截圖：選取裡面的文字</li><li>美國卡：下載 CSV</li></ul><p class="sub">漏記的會補上，外幣換成實際金額，找不到的請你看。</p>')}</section>
      <div aria-live="polite">${r ? result(r, u) : done ? `<div class="res nm">${ic('ok')}<span>對過了：對上 ${done.matched} 筆，補 ${done.missed} 筆</span></div>` : trial && !demo ? '<p class="sub">假帳單只準備了晴空卡 12 月這一期。</p>' : ''}</div>`;
  }
  function result(r, u) {
    if (r.stop) return `<div class="res"><h3 class="bad">數字不對</h3><p>${esc(r.stop)}</p></div>`; const li = a => `<ul>${a.map(x => `<li>${x}</li>`).join('')}</ul>`, box = (n, t) => `<div><span>${t}</span><b>${n}</b></div>`;
    return `<div class="res"><div class="stat">${box(r.matched, '對上')}${box(r.missed.length, '補上')}${box(r.fixed.length, '改金額')}${box(r.extra.length, '找不到')}</div>${r.missed.length ? `<h3 class="gap">補上</h3>${li(r.missed.map(x => `${esc(x.shop || '沒寫店名')} ${u}${x.amt.toLocaleString('en-US')}`))}` : ''}${r.fixed.length ? `<h3 class="gap">改成帳單金額</h3>${li(r.fixed.map(x => `${esc(x.shop)} NT$${nt(x.from)} → NT$${nt(x.to)}`))}` : ''}${r.fees ? `<p>手續費 ${u}${r.fees}，算進花費</p>` : ''}${r.extra.length ? '<p>找不到的放在「本月」，請你看。</p>' : ''}${r.late.length ? `<p>${r.late.length} 筆接近結帳日，下期再看</p>` : ''}<p class="sub">本月 NT$${nt(r.before)} → NT$${nt(r.after)}</p></div>`;
  }
  const tryTab = () => `<div class="two"><section><h2>按一下，假裝剛刷卡</h2><div class="stack">${opt.TRY.map((x, i) => `<button class="b" style="text-align:left" data-a="try" data-v="${i}">${esc(x[0])}<br><span class="sub">${esc(x[1])}</span></button>`).join('')}</div></section><section aria-live="polite"><h2>結果</h2>${S.tried.length ? S.tried.map(t => `<div class="row"><b>${esc(t.head)}</b>${t.lines.map(l => `<div class="sub">${esc(l)}</div>`).join('')}</div>`).join('') : '<p class="sub">還沒按。</p>'}</section></div>`;
  const PRIV = () => `<dl><dt class="nm">${ic('ok')}會存到 Google 試算表</dt><dd>時間、金額、店名、分類、卡片暱稱、付款方式、app 名稱，還有你的設定：結帳日、回饋規則、預算、固定收支。</dd><dt class="nm">${ic('no')}不存</dt><dd>通知原文、姓名、電話、地址、卡號、餘額、密碼、驗證碼、匯款人和帳號。店名像人名也不留，但少見的名字可能漏掉，看到就改掉。</dd><dt class="nm">${ic('what')}會經過</dt><dd>捷徑把通知原文加密傳到 Google，程式讀完就丟。所以原文會經過 Google 的電腦，不會留在試算表。</dd><dt class="nm">${ic('eye')}誰看得到</dt><dd>能登入你 Google 帳號的人、你分享試算表的人，還有配對過的手機。Claude 看不到。</dd></dl>`;
  const safe = () => trial ? `<section><h2>這個試用頁不收真資料</h2><p>通知、帳單和餘額都不能輸入，按的東西不會存。</p></section>${fold('priv', 'lock', '真的用的時候', '', PRIV, true)}` : `${fold('ping', 'now', '這支手機', '已配對', () => `<p class="sub">鑰匙只在這支手機。拿到這支手機又能解鎖的人，看得到也改得了帳本。</p><button class="b" data-a="bye">${S.nk ? '再按一次就取消' : '取消配對'}</button><p class="sub">手機掉了，用電腦打開帳本，到設定移除它。</p>`)}
    ${fold('un', 'what', '讀不懂的通知', book.unread.length ? `<b class="bad">${book.unread.length}</b>` : '沒有', () => `<p class="sub">線上版不留內容，只記是哪天、哪個 app。請自己補一筆。</p>${book.unread.slice(-20).map(u => `<div class="row"><div class="sub">${md(u.day)} · ${esc(u.app)}</div><div class="acts"><button class="b" data-a="forget" data-id="${u.id}">${ic('trash')}刪掉</button></div></div>`).join('')}`, book.unread.length)}
    ${fold('bak', 'copy', '備份和匯出', '', () => `<div class="acts"><button class="b" data-a="csv">${ic('list')}試算表</button><button class="b" data-a="bak">${ic('copy')}備份</button><button class="b" data-a="res">${ic('sync')}還原</button></div>${S.back != null ? `<div class="res gap"><label for="z-text">貼上備份，會換掉現在這本</label><textarea id="z-text" rows="4">${esc(S.back)}</textarea><button class="b p" data-a="resgo">還原</button></div>` : ''}<p role="status" class="sub">${esc(S.note)}</p><p class="sub">裡面有你全部的消費，不要貼給別人或 Claude。</p>`)}
    ${fold('priv', 'lock', '隱私', '在你的 Google 試算表', PRIV)}
`;
  // 卡面圖和優惠：用清單裡的卡名找，不寫進帳本
  let X = {}, OFF = {}; const FACE = {}, setX = x => { X = x || {}; OFF = {}; for (const k in X.cards || {}) OFF[L.flat(k)] = X.cards[k]; }; setX(opt.extra); for (const k in opt.faces || {}) FACE[L.flat(k)] = opt.faces[k];
  const face = (c, big) => { const f = c && FACE[c.list]; return f && /^data:image\/webp;base64,[\w+/=]+$/.test(f.src) ? `<span class="face${big ? ' big' : ''}"><img src="${f.src}" width="${+f.w}" height="${+f.h}" alt="${big ? esc(c.name) + ' 卡面' : ''}"></span>` : big ? `<span class="face big none" style="--k:${col(c.id)}" aria-hidden="true"></span>` : ''; };
  const left = o => o.z ? L.dayNum(o.z) - L.dayNum(today()) : 1e6, st = o => o.z && o.z < today() ? 'end' : o.a && o.a > today() ? 'soon' : 'on', ymd = d => d.replace(/-/g, '/');
  const when = o => st(o) === 'end' ? `${ymd(o.z)} 結束了` : st(o) === 'soon' ? `${ymd(o.a)} 開始${o.z ? `，到 ${ymd(o.z)}` : ''}` : o.z ? `到 ${ymd(o.z)}` : '沒有寫期限';
  const todo = n => /切換/.test(n || '') && !/登錄/.test(n) ? '要切換' : '要登錄';
  const soonEnd = o => st(o) === 'on' && left(o) <= 14 ? `<b class="tag no">${left(o) ? `剩 ${left(o)} 天` : '最後一天'}</b>` : '';
  const deal = (c, o, i) => more(`o|${c.id}|${o.k}|${o.t}|${i}`, `<span class="grow"><b>${esc(o.t)}</b> ${o.g && st(o) !== 'end' ? `<b class="tag">${todo(o.n)}</b>` : ''}${o.u ? '<b class="tag no">沒確認</b>' : ''}${soonEnd(o)}${st(o) === 'end' && o.k === 'r' ? '<b class="tag no">過期</b>' : ''}</span><b class="rate${st(o) === 'end' ? ' cut' : ''}">${esc(o.r)}</b>`, `<div class="sub">${[o.d, o.n].filter(Boolean).map(esc).join('。')}。</div>${o.c ? `<div class="sub">上限：${esc(o.c)}</div>` : ''}<div class="sub">${when(o)}${st(o) === 'end' && o.k === 'r' ? '，要重查' : ''} · 來源：${esc(o.s)}</div>`);
  const byEnd = (a, b) => (a.z || '9') < (b.z || '9') ? -1 : 1;
  function perks(c) {
    const xs = OFF[c.list]; if (!xs) return ''; const own = c.listRules === false && (c.rewards || []).length, r0 = (c.rewards || [])[0], rs = xs.filter(o => o.k === 'r'), of = xs.filter(o => o.k === 'o'), g = k => of.filter(o => st(o) === k), G = { on: g('on').sort(byEnd), soon: g('soon').sort((a, b) => a.a < b.a ? -1 : 1), end: g('end').sort(byEnd) }, fee = xs.filter(o => o.k === 'f' && st(o) === 'on'), N = { on: '進行中', soon: '還沒開始', end: '已結束' }, ks = Object.keys(G).filter(k => G[k].length), w = ks.includes(S.offw) ? S.offw : ks[0];
    return `<h3 class="gap">回饋</h3>${own ? `<div class="r1 thin"><span>你自己設的</span><b class="rate">${L.round(r0.base * 100, 3)}%</b></div>` : rs.map((o, i) => deal(c, o, i)).join('')}${fee.map((o, i) => deal(c, o, i)).join('')}${of.length ? `<div class="r1 mid gap"><h3>優惠</h3><select id="offw" class="auto" data-a="offw" aria-label="看哪些優惠">${ks.map(k => `<option value="${k}" ${k === w ? 'selected' : ''}>${N[k]} ${G[k].length}</option>`).join('')}</select></div>${G[w].map((o, i) => deal(c, o, i)).join('')}` : ''}`;
  }
  function cardsTab() {
    const e = S.edit; if (e) { const r = (e.rewards || [])[0] || {}, b = (r.bonus || [])[0] || {}; return `<section><h2>${e.isNew ? '加一張卡' : esc(e.name)}</h2>
      <div class="f"><label>暱稱（別寫卡號）<input id="k-name" maxlength="24" value="${esc(e.name)}"></label><label>通知的 app（多個用、分開）<input id="k-app" maxlength="160" value="${esc(e.app || '')}" placeholder="銀行 app 名稱"></label><label>幣別<select id="k-cur"><option value="TWD" ${e.cur === 'TWD' ? 'selected' : ''}>台幣</option><option value="USD" ${e.cur === 'USD' ? 'selected' : ''}>美元</option></select></label><label>結帳日<select id="k-close">${days31(e.close, '不知道')}</select></label><label>繳款日<select id="k-due">${days31(e.due, '沒有或不知道')}</select></label><label>末兩碼（同銀行兩張才填）<input id="k-tail" maxlength="2" inputmode="numeric" value="${esc(e.tail || '')}"></label></div>
      <details ${e.isNew ? '' : r.base != null ? 'open' : ''}><summary>回饋</summary><div class="f"><label>基本 %<input id="k-base" inputmode="decimal" value="${r.base != null ? L.round(r.base * 100, 3) : ''}"></label><label>開始<input id="k-from" type="date" value="${r.from || ''}"></label><label>到期<input id="k-to" type="date" value="${r.to || ''}"></label><label>加碼通路<select id="k-way"><option value="">沒有</option>${['LINE Pay', '街口', 'Apple Pay', '國外'].map(w => `<option ${(b.foreign ? '國外' : b.wallet) === w ? 'selected' : ''}>${w}</option>`).join('')}</select></label><label>加碼 %<input id="k-rate" inputmode="decimal" value="${b.rate != null ? L.round(b.rate * 100, 3) : ''}"></label><label>每月上限（元）<input id="k-cap" inputmode="numeric" value="${b.cap ?? ''}"></label></div>
      ${(r.bonus || []).length > 1 || (e.rewards || []).length > 1 ? '<p class="sub">這裡只看得到第一條加碼，其他的會留著。</p>' : ''}${e.note ? `<p class="sub">${esc(e.note)}</p>` : ''}</details><p class="bad" role="alert">${esc(S.msg)}</p><div class="acts"><button class="b p" data-a="ksave">存</button><button class="b" data-a="kcancel">取消</button></div></section>`; }
    const own = cards().filter(c => !c.kind), c = own.find(c => c.id === S.kard) || own[0];
    return `<section>${c ? `<div class="strip" role="group" aria-label="選一張卡">${own.map(k => `<button data-a="kpick" data-v="${esc(k.id)}" aria-pressed="${k === c}" aria-label="${esc(k.name)}">${face(k, true)}</button>`).join('')}</div><select id="kard" data-a="kard" aria-label="選一張卡">${own.map(k => `<option value="${esc(k.id)}" ${k === c ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
      <div class="kard"><div class="r1 mid"><p class="chips"><span>${c.cur === 'TWD' ? '台幣' : c.cur === 'USD' ? '美元' : esc(c.cur)}</span>${c.debit ? '<span>金融卡</span>' : `<span>結帳 ${c.close ? `${c.closeEst ? '約 ' : ''}${c.close} 日` : '沒填'}</span>${c.due ? `<span>繳款 ${c.dueEst ? '約 ' : ''}${c.due} 日</span>` : ''}`}</p>${tool('kedit', 'edit', '修改 ' + c.name, `data-v="${esc(c.id)}"`)}</div>${perks(c)}</div>` : '<p class="sub">還沒有卡。</p>'}<button class="b gap" data-a="knew">＋ 加一張卡</button></section>
      ${trial ? '' : `${S.listMsg ? `<p role="status" class="res">${esc(S.listMsg)}</p>` : ''}${fold('upd', 'sync', '更新優惠', X.read ? `${md(X.read)} 查的` : '', () => `<label for="l-text">貼上 Claude 給你的更新</label><textarea id="l-text" rows="4">${esc(S.list)}</textarea><button class="b p" data-a="listin">更新</button><p class="sub">只換優惠和回饋規則，紀錄不動。登錄要你自己去銀行做。</p>`)}`}
      ${fold('fx', 'coin', '匯率', '', () => `<div class="f">${['USD', 'JPY', 'KRW', 'EUR'].map(k => { const r = book.cfg.rates.filter(x => x.cur === k).slice(-1)[0]; return `<label>1 ${k} = NT$${r ? `（${md(r.day)}）` : ''}<input id="r-${k}" inputmode="decimal" value="${r ? r.twd : ''}"></label>`; }).join('')}</div><button class="b" data-a="rates">存</button><p class="sub">先用來估，對過帳單就改成實際金額。</p>`)}${book.cfg.go ? fold('gof', '交通', '通勤', `單程 NT$${nt(book.cfg.go.fare || 0)}`, () => `<div class="f"><label>路線<input id="g-name" maxlength="24" value="${esc(book.cfg.go.name)}"></label><label>單程票價<input id="g-fare" inputmode="numeric" value="${book.cfg.go.fare || ''}"></label><label>另一種叫什麼<input id="g-mname" maxlength="6" value="${esc((book.cfg.go.more || {}).name || '短程')}"></label><label>另一種票價<input id="g-mfare" inputmode="numeric" value="${(book.cfg.go.more || {}).fare || ''}"></label></div><button class="b" data-a="gosave">存</button><p class="sub">改了只影響之後記的。票價清空，那個按鈕就會收起來。</p>`) : ''}`;
  }
  const views = { now, list, bill, try: tryTab, safe, cards: cardsTab };
  function draw(keep) {
    if (S.gone) { root.innerHTML = '<main class="in"><h2>全部刪掉了</h2><p>關掉這一頁就好。試算表的版本記錄裡可能還有舊的，要刪乾淨就把整份試算表刪掉。</p></main>'; return; }
    const a = document.activeElement && document.activeElement.id, pos = a && document.activeElement.selectionStart;
    root.innerHTML = hero() + nav() + `<main class="in" role="tabpanel">${S.undo && book.tx.some(x => x.id === S.undo.id) ? `<div class="res undo"><div class="r1"><span>${esc(S.undo.text)}</span><button class="b" data-a="undo">復原</button></div></div>` : ''}${S.form ? form() : S.pick && S.tab === 'now' ? picker() : views[S.tab]()}</main>${live && !S.form && !S.pick && !S.edit && !S.bud && !S.fix && !S.tf && (S.tab === 'now' || S.tab === 'list') ? '<button class="fab" data-a="fopen" aria-label="記一筆">＋</button>' : ''}`;
    { const z = $('.strip'), k = z && z.querySelector('[aria-pressed=true]'); if (k) z.scrollLeft = k.offsetLeft - z.offsetLeft - (z.clientWidth - k.offsetWidth) / 2; }
    if (keep && a && document.getElementById(a)) { const e = document.getElementById(a); e.focus(); try { e.setSelectionRange(pos, pos); } catch (x) { } }
  }
  const v = id => ($('#' + id) || {}).value || '', num = s => { const n = Number(String(s).replace(/,/g, '').trim()); return String(s).trim() !== '' && isFinite(n) ? n : null; };
  const acts = {
    fold(e) { S.fold[e.v] = e.v === 'chk' ? true : !seen[e.v]; if (e.v === 'del') S.wipe = false; }, seeun() { S.tab = 'safe'; S.fold.un = true; acts.jump('[data-v=un]'); }, seecard(e) { S.undo = null; S.trip = 0; S.only = e.v; S.cat = ''; S.q = ''; S.tab = 'list'; acts.top(); }, fcat(e) { acts.keep(); S.form.cat = S.form.cat === e.v ? '' : e.v; }, kpick(e) { S.kard = e.v; },
    jump(e) { setTimeout(() => { const n = document.querySelector(typeof e === 'string' ? e : '#chk'); if (n) n.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, 0); },
    prev() { S.trip = 0; S.ym = shiftYm(S.ym, -1); }, next() { S.trip = 0; if (S.ym < today().slice(0, 7)) S.ym = shiftYm(S.ym, 1); }, tab(e) { S.tab = e.v; S.trip = 0; S.tf = null; S.undo = null; S.wipe = false; S.msg = ''; S.form = null; S.pick = null; S.bud = false; S.fix = null; S.back = null; S.note = ''; S.listMsg = ''; S.open = 0; if (S.tab !== 'list') S.cat = ''; },
    ok(e) { const w = document.getElementById('ws' + e.id); if (w && w.value.trim()) L.decide(book, e.id, 'shop', w.value); L.decide(book, e.id, 'ok'); save(); }, no(e) { const x = book.tx.find(x => x.id === e.id); L.decide(book, e.id, 'no'); S.undo = { id: e.id, text: `「${x.shop || '沒寫店名'}」${e.v === 'del' ? '刪掉了' : '不算了'}` }; clearTimeout(S.undoT); const u = S.undo; S.undoT = setTimeout(() => { if (S.undo !== u) return; S.undo = null; const el = document.querySelector('.undo'); if (el) el.remove(); }, 12000); S.open = 0; save(); }, back(e) { L.decide(book, e.id, 'back'); save(); }, undo() { L.decide(book, S.undo.id, 'back'); S.undo = null; save(); },
    open(e) { S.open = S.open === e.id ? 0 : e.id; S.msg = ''; },
    put(e) {
      const x = book.tx.find(x => x.id === e.id); S.msg = ''; if ($('#e-amt')) { const r = L.editManual(book, e.id, { amt: num(v('e-amt')), day: v('e-day') }, Date.now()); if (r.stop) { S.msg = r.stop; return; } }
      if (x.src === 'manual') { x.shop = v('e-shop').trim().replace(/\d{8,}/g, ''); } else L.decide(book, e.id, 'shop', v('e-shop')); if ($('#e-card') && v('e-card') !== x.card) L.decide(book, e.id, 'card', v('e-card')); if ($('#e-trip') && +v('e-trip') !== L.tripOf(book, x)) x.trip = +v('e-trip'); if ($('#e-cat')) L.setCat(book, e.id, v('e-cat')); if ($('#e-back')) { const to = +v('e-back'), was = L.backs(book).to.get(e.id); if (to !== (was ? was.id : 0)) L.setBack(book, e.id, to); }
      const by = L.backs(book).to; root.querySelectorAll('[data-by]').forEach(i => { const id = +i.dataset.by; if (i.checked !== by.has(id)) L.setBack(book, id, i.checked ? e.id : 0); }); S.open = 0; save();
    },
    orec(e) { S.ym = e.v; S.see = 'rec'; acts.jump('.spend'); }, nosub(e) { (book.cfg.nosub = book.cfg.nosub || {})[e.v] = true; save(); }, resub() { delete book.cfg.nosub; save(); },
    tkeep() { if (S.tf && $('#t-name')) Object.assign(S.tf, { name: v('t-name'), from: v('t-from'), to: v('t-to') }); }, topen() { S.tf = {}; S.msg = ''; }, tedit(e) { S.tf = Object.assign({}, book.cfg.trips.find(t => t.id === e.id)); S.msg = ''; }, tclose() { S.tf = null; S.msg = ''; }, tsave() { acts.tkeep(); const r = L.addTrip(book, S.tf); if (r.stop) { S.msg = r.stop; return; } S.tf = null; S.msg = ''; S.fold.trip = true; save(); }, tdel() { L.delTrip(book, S.tf.id); S.tf = null; S.msg = ''; save(); },
    tsee(e) { S.trip = e.id; S.only = S.cat = S.q = ''; S.undo = null; S.tab = 'list'; acts.top(); }, toff() { S.trip = 0; },
    popen() { S.pick = { shop: '', amt: '', cur: 'TWD', via: '', cat: '', web: false }; S.undo = null; acts.top(); }, pclose() { S.pick = null; }, pkeep() { Object.assign(S.pick, { shop: v('p-shop').trim(), amt: v('p-amt').trim(), cur: v('p-cur'), via: v('p-via'), cat: v('p-cat'), web: !!($('#p-web') || {}).checked }); },
    pgo() { acts.pkeep(); S.pick.go = true; S.pick.all = false; acts.jump('.picked'); }, pall() { acts.pkeep(); S.pick.all = !S.pick.all; }, ticked(e, on) { acts.pkeep(); const m = book.cfg.on = book.cfg.on || {}; if (on) m[e.v] = true; else delete m[e.v]; save(); },
    top() { setTimeout(() => window.scrollTo(0, 0), 0); },
    keep() { if (S.form) Object.assign(S.form, { amt: v('f-amt'), cur: v('f-cur'), shop: v('f-shop'), day: v('f-day') }, $('#f-card') ? { card: v('f-card') } : {}); if (S.fix) Object.assign(S.fix, { name: v('x-name'), amt: v('x-amt'), dom: v('x-dom'), cat: v('x-cat') }); },
    fopen() { S.form = { kind: 'spend' }; S.msg = ''; S.undo = null; acts.top(); }, fclose() { S.form = null; S.msg = ''; }, fkind(e) { acts.keep(); S.form.kind = e.v; S.form.cat = ''; S.msg = ''; },
    fsave() { acts.keep(); const f = S.form, r = L.addManual(book, Object.assign({}, f, { amt: num(f.amt) || 0 }), Date.now()); if (r.stop) { S.msg = r.stop; return; } S.form = null; S.msg = ''; S.ym = f.day.slice(0, 7); const x = book.tx.find(x => x.id === r.id); S.undo = { id: r.id, text: `記好了：${x.shop || L.catOf(book, x)} ${money(x.amt, x.cur)}` }; save(); },
    seecat(e) { S.undo = null; S.trip = 0; S.cat = e.v; S.only = ''; S.q = ''; S.tab = 'list'; acts.top(); },
    gopen() { S.bud = true; S.msg = ''; }, gclose() { S.bud = false; S.msg = ''; }, gsave() { const all = [v('g-total')].concat(L.CATS.map((c, i) => v('g-' + i))), ns = all.map(s => (s.trim() === '' ? 0 : num(s))); if (ns.some(n => n == null || n < 0)) { S.msg = '只能填數字。'; return; } const by = {}; L.CATS.forEach((c, i) => { if (ns[i + 1] > 0) by[c] = Math.round(ns[i + 1]); }); book.cfg.budget = { total: Math.round(ns[0]), by }; S.bud = false; S.msg = ''; save(); },
    xopen() { S.fix = { kind: 'spend' }; S.msg = ''; }, xclose() { S.fix = null; S.msg = ''; }, xsave() { acts.keep(); const r = L.addFixed(book, Object.assign({}, S.fix, { amt: num(S.fix.amt) || 0, dom: num(S.fix.dom) || 0 }), Date.now()); if (r.stop) { S.msg = r.stop; return; } S.fix = null; S.msg = ''; save(); }, xdel(e) { book.cfg.fixed = (book.cfg.fixed || []).filter(f => f.id !== e.id); save(); },
    csv() { if (host.copy) host.copy(L.toCSV(book)); S.note = '複製好了，去試算表貼上。'; }, bak() { if (host.copy) host.copy(JSON.stringify(book)); S.note = '備份複製好了，記得貼到安全的地方。'; }, res() { S.back = S.back == null ? '' : null; S.note = ''; },
    resgo() { S.back = v('z-text'); const r = L.readBackup(S.back); if (r.stop) { S.note = r.stop + '現在這本沒有動。'; return; } for (const k in book) delete book[k]; Object.assign(book, r.book); L.cash(book); S.back = null; S.note = `還原好了，一共 ${book.tx.length} 筆。`; save(); },
    settle() { const o = num(v('b-open')), c = num(v('b-close')); book.bal = book.bal || {}; book.bal[`easy|${S.ym}`] = { open: o, close: c }; L.settle(book, 'easy', S.ym, o == null ? -1 : o, c == null ? -1 : c); save(); },
    match() {
      const c = card(S.sc), force = S.res && S.res.again, p = L.parseStatement(S.text, c, S.sym), total = num(S.total); S.res = null;
      if (!p.rows.length) S.res = { stop: '讀不出任何一筆。每一行要有日期、店名和金額。' }; else if (p.odd.length) S.res = { stop: `第 ${p.odd.slice(0, 5).join('、')} 行讀不懂，改好再試一次。` }; else if (total == null) S.res = { stop: '請填帳單上印的合計，才知道有沒有貼漏。' }; else if (Math.abs(total - p.sum) > .005) S.res = { stop: `明細加起來是 ${p.sum.toLocaleString('en-US')}，和你填的 ${total.toLocaleString('en-US')} 不一樣，可能漏貼或認錯字。` };
      else { const before = L.month(book, S.ym).sum, r = L.reconcile(book, c.id, S.sym, p.rows, force); r.before = before; r.after = L.month(book, S.ym).sum; S.res = r; if (!trial && !r.stop) { S.text = ''; S.total = ''; } save(); }
    },
    try(e) { const x = opt.TRY[e.v], before = L.month(book, S.ym).sum, lines = [], t0 = Date.parse(today() + 'T09:00:00+08:00') + (S.tried.length + 1) * 36e5 / 2; let n = 0; x[2].forEach((m, i) => { const r = L.add(book, { t: t0 + i * 3000, app: m[0], title: m[1], body: m[2] }); lines.push(`${m[0]}：${m[2].replace(/\n/g, ' ')}`, '→ ' + ({ add: (book.tx.find(q => q.id === r.id) || {}).kind === 'topup' ? '記成加值，不算花費' : '記一筆', merge: '合併，' + r.why, ignore: '不記，' + r.why, unread: '請你確認' })[r.did]); if (r.did === 'add') n++; }); const d = L.month(book, S.ym).sum - before; S.tried.unshift({ head: `${x[0]}：合計${d ? '多 NT$' + nt(d) : '不變'}`, lines }); },
    copy(e) { const u = book.unread.find(u => u.id === e.id); if (u && host.copy) host.copy(u.template); }, forget(e) { book.unread = book.unread.filter(u => u.id !== e.id); save(); },
    bye() { if (!S.nk) { S.nk = true; return; } S.nk = false; host.bye(); },
    wipe() { if (!S.wipe) { S.wipe = true; return; } S.gone = true; if (host.wipe) host.wipe(); },
    listin() {
      S.list = v('l-text'); if (/"type"\s*:\s*"offers"/.test(S.list)) { const r = L.applyOffers(book, S.list, today(), X.read); if (r.stop) { S.listMsg = r.stop; return; } setX(r.extra); if (host.offers) host.offers(r.extra); S.listMsg = `更新好了，優惠是 ${ymd(X.read)} 查的。${r.changed.length ? `${r.changed.length} 張的回饋規則有變` : '回饋規則沒有變'}${r.own.length ? `，${r.own.length} 張是你自己設的，沒有動` : ''}。`; }
      else { const r = L.importCards(book, S.list, Date.now()); if (r.stop) { S.listMsg = r.stop; return; } S.listMsg = book.cfg.listMsg = `加了 ${r.added.length} 張，補上 ${r.filled.length} 張，沒變 ${r.same.length} 張`; } S.list = ''; S.fold.upd = false; save();
    },
    knew() { S.edit = { isNew: true, name: '', cur: 'TWD' }; S.msg = ''; }, kedit(e) { S.edit = JSON.parse(JSON.stringify(card(e.v))); S.msg = ''; }, kcancel() { S.edit = null; S.msg = ''; },
    okclose(e) { card(e.v).closeEst = false; save(); }, fixclose(e) { S.tab = 'cards'; S.kard = e.v; acts.kedit(e); },
    ksave() {
      const e = S.edit, nm = v('k-name').trim(), app = v('k-app').trim(), close = num(v('k-close')), dd = num(v('k-due')), base = num(v('k-base')), from = v('k-from'), to = v('k-to'), way = v('k-way'), rt = num(v('k-rate')), cap = num(v('k-cap')), tail = v('k-tail').replace(/\D/g, '');
      const draft = Object.assign(e, { name: nm, app, close, due: dd, cur: v('k-cur'), tail }), bad = m => { S.msg = m; };
      if (!nm || !app) return bad('暱稱和 app 名稱都要填。'); if (/\d{4}/.test(nm + app)) return bad('請不要寫卡號。'); if (close != null && !(Number.isInteger(close) && close >= 1 && close <= 31)) return bad('結帳日要是 1 到 31。'); if (dd != null && !(Number.isInteger(dd) && dd >= 1 && dd <= 31)) return bad('繳款日要是 1 到 31。'); if (base != null && (!from || !to || from > to)) return bad('有填回饋的話，請填規則的開始和到期日。');
      const srcId = 's:' + app.toLowerCase(); if (!book.cfg.sources.some(s => s.id === srcId)) book.cfg.sources.unshift({ id: srcId, name: app, type: 'bank', match: app.split(/[、,，]/).map(s => s.trim()).filter(Boolean), home: draft.cur });
      const old = e.isNew ? null : card(e.id), r0 = ((old && old.rewards) || [])[0], b0 = r0 && (r0.bonus || [])[0], pc = n => n == null ? null : L.round(n * 100, 3), way0 = !b0 ? '' : b0.foreign ? '國外' : ['LINE Pay', '街口', 'Apple Pay'].includes(b0.wallet) ? b0.wallet : '';
      const sameBonus = way === way0 && (way0 === '' || (rt === pc(b0.rate) && cap === (b0.cap ?? null))), sameRule = r0 ? base === pc(r0.base) && from === r0.from && to === r0.to && sameBonus : base == null;
      const first = !sameBonus ? (way && rt != null ? [Object.assign({ name: way + ' 加碼', rate: rt / 100, cap }, way === '國外' ? { foreign: true } : { wallet: way })] : []) : b0 ? [b0] : [], more = !r0 ? [] : way0 === '' && b0 && !sameBonus ? r0.bonus : (r0.bonus || []).slice(1);
      const rewards = sameRule ? (old && old.rewards) || [] : base == null ? [] : [{ from, to, base: base / 100, bonus: first.concat(more) }].concat(((old && old.rewards) || []).slice(1));
      const k = Object.assign({}, old || {}, { id: e.isNew ? 'c' + Date.now() : e.id, name: nm, app, src: srcId, cur: draft.cur, close, closeEst: !!(old && old.closeEst && old.close === close), due: dd, dueEst: !!(old && old.dueEst && old.due === dd), tail, fxFee: old && old.cur === draft.cur && old.fxFee != null ? old.fxFee : draft.cur === 'TWD' ? .015 : 0, rewards }); if (!sameRule) k.listRules = false; if (rewards.length) k.noReward = false;
      const i = cards().findIndex(c => c.id === k.id); if (i < 0) cards().splice(cards().filter(c => !c.kind).length, 0, k); else cards()[i] = k; S.kard = k.id; S.edit = null; S.msg = ''; save();
    },
    go(e) { const r = L.setGo(book, today(), +e.v, Date.now()); if (!r.stop) save(); }, gosave() { const f = k => Math.max(0, Math.round(num(v(k)) || 0)); book.cfg.go = { name: v('g-name').trim().slice(0, 24), fare: f('g-fare'), more: { name: v('g-mname').trim().slice(0, 6) || '短程', fare: f('g-mfare') } }; save(); },
    rates() { ['USD', 'JPY', 'KRW', 'EUR'].forEach(k => { const n = num(v('r-' + k)), l = book.cfg.rates.filter(x => x.cur === k).slice(-1)[0]; if (n > 0 && (!l || l.twd !== n)) { book.cfg.rates = book.cfg.rates.filter(x => !(x.cur === k && x.day === today())); book.cfg.rates.push({ cur: k, day: today(), twd: n }); } }); save(); }
  };
  root.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || !acts[b.dataset.a] || b.tagName === 'SELECT' || b.tagName === 'INPUT') return; acts[b.dataset.a]({ id: +b.dataset.id, v: b.dataset.v }); draw(true); });
  root.addEventListener('change', e => { const a = e.target.dataset.a; if (a === 'fcard') { const o = card(S.form.card) || { cur: 'TWD' }; acts.keep(); const f = S.form, c = card(f.card) || { cur: 'TWD' }; f.auto = ''; if (c.cur !== 'TWD' && f.cur === 'TWD') { f.cur = c.cur; f.auto = `幣別換成${c.cur === 'USD' ? '美金' : c.cur}了`; } else if (c.cur === 'TWD' && o.cur !== 'TWD' && f.cur === o.cur) { f.cur = 'TWD'; f.auto = '幣別換回台幣了'; } } else if (a === 'setcard') { L.decide(book, +e.target.dataset.id, 'card', e.target.value); save(); } else if (a === 'setback') { L.setBack(book, +e.target.dataset.id, +e.target.value); save(); } else if (a === 'pmode') { book.cfg.ping = e.target.value; S.pingMsg = ''; save(); } else if (a === 'see') S.see = e.target.value; else if (a === 'kard') S.kard = e.target.value; else if (a === 'offw') S.offw = e.target.value; else if (a === 'only') S.only = e.target.value; else if (a === 'cat') S.cat = e.target.value; else if (a === 'ticked') acts.ticked({ v: e.target.dataset.v }, e.target.checked); else if (a === 'xkind') { acts.keep(); S.fix.kind = e.target.value; S.fix.cat = ''; } else if (a === 'bcard') { S.sc = e.target.value; S.sym = ''; S.text = null; S.total = ''; S.res = null; } else if (a === 'bym') { S.sym = e.target.value; S.text = null; S.total = ''; S.res = null; } else return; draw(true); });
  root.addEventListener('input', e => { const a = e.target.dataset.a; if (a === 'q') { S.q = e.target.value; draw(true); } else if (a === 'btext') { S.text = e.target.value; const m = $('[data-a=match]'); if (m) m.disabled = !S.text.trim(); } else if (a === 'btotal') S.total = e.target.value; });
  root.addEventListener('keydown', e => { if (e.target.getAttribute('role') !== 'tab' || !/Arrow(Left|Right)/.test(e.key)) return; const ks = tabs().map(t => t[0]), i = (ks.indexOf(S.tab) + (e.key === 'ArrowRight' ? 1 : ks.length - 1)) % ks.length; S.tab = ks[i]; draw(); $('#tab-' + ks[i]).focus(); });
  draw(); return { redraw: () => draw(true), S, art: (x, f) => { setX(x); for (const k in f) FACE[L.flat(k)] = f[k]; } };
}

// 小錢包和 Google 試算表之間：每台裝置一把鑰匙，只存在這台
const KEEP = 'wallet-device', home = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const saved = () => { try { const o = JSON.parse(localStorage.getItem(KEEP)); return o && /^[\w-]{40,120}$/.test(o.to) && /^[0-9a-f]{64}$/.test(o.k) ? o : null; } catch (e) { return null; } };
const drop = () => { try { localStorage.removeItem(KEEP); localStorage.removeItem('wallet-art'); } catch (e) { } };
async function ask(to, body) { const c = new AbortController(), t = setTimeout(() => c.abort(), 45000); try { const r = await fetch(`https://script.google.com/macros/s/${to}/exec`, { method: 'POST', body, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: c.signal }); return JSON.parse(await r.text()); } finally { clearTimeout(t); } }
const OPS = { apiOpen: () => ({ op: 'open' }), apiPeek: (rev, nid) => ({ op: 'peek', rev, nid }), apiSave: (text, rev) => ({ op: 'save', text, rev }), apiOffers: text => ({ op: 'offers', text }), art: () => ({ op: 'art' }), bye: () => ({ op: 'bye' }) };
window.CALL = async (f, ...a) => { const d = saved(); if (!d || !OPS[f]) throw Error('還沒配對'); const r = await ask(d.to, `D1.${d.k}\n${JSON.stringify(OPS[f](...a))}`); if (r.e === 'no') { drop(); gate('這支手機的配對取消了，要再用就重新配對。'); throw Error('配對取消了'); } if (r.e) throw Error('Google 那邊沒有成功，等一下再試'); return typeof r.ok === 'object' && f !== 'art' ? JSON.stringify(r.ok) : r.ok; };
const CALLS = { go: null };
window.BYE = async () => { try { await CALLS.go('bye'); } catch (e) { } drop(); location.reload(); };
function gate(msg) {
  const el = document.getElementById('app'), bar = document.getElementById('bar'); gone = true; wait = null; bar.remove();
  el.innerHTML = `<main class="gate"><img src="apple-touch-icon.png" alt=""><h1>小錢包</h1><section>${home ? `<ol><li>用這支手機的 Safari 打開帳本，到「設定」的「桌面的小錢包」。</li><li>按「做一個配對碼」，再按「複製配對碼」。</li><li>回來這裡貼上。</li></ol><form id="pf"><label for="pc">配對碼</label><input id="pc" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"><button class="b p wide" id="pb">配對</button></form>` : '<p>先放到桌面，再從桌面打開。</p><ol><li>按分享。</li><li>選「加入主畫面」。</li><li>從桌面點小錢包。</li></ol>'}<p class="bad" role="alert" id="pm"></p></section></main>`;
  const m = document.getElementById('pm'); m.textContent = msg || ''; if (!home) return;
  document.getElementById('pf').addEventListener('submit', async e => {
    e.preventDefault(); const i = document.getElementById('pc'), b = document.getElementById('pb'), x = /^W1\.([\w-]{40,120})\.([0-9a-f]{64})$/.exec(i.value.trim()); m.textContent = ''; if (!x) { m.textContent = '這不是配對碼，請再複製一次。'; return; }
    b.disabled = true; b.textContent = '配對中'; let r = null; try { r = await ask(x[1], 'P1.' + x[2]); } catch (e) { } b.disabled = false; b.textContent = '配對';
    if (!r) { m.textContent = '連不到 Google，等一下再試。'; return; } i.value = ''; if (r.e === 'full') { m.textContent = '已經有五台，先到帳本移除一台。'; return; } if (!r.ok || !/^[0-9a-f]{64}$/.test(r.ok.k)) { m.textContent = '配對碼過期或用過了，請做一個新的。'; return; }
    try { localStorage.setItem(KEEP, JSON.stringify({ to: x[1], k: r.ok.k })); } catch (e) { m.textContent = '這支手機不讓我存鑰匙，沒辦法配對。'; return; } location.reload();
  });
}
let EXTRA = { cards: {}, read: '' }, FACES = {};

const call = window.CALL ? (f, ...a) => CALLS.go(f, ...a) : ((f, ...a) => new Promise((y, n) => google.script.run.withSuccessHandler(y).withFailureHandler(n)[f](...a)));
const box = document.getElementById('app'), bar = document.getElementById('bar'); let hide = 0;
const say = (t, bad) => { clearTimeout(hide); bar.textContent = t; bar.className = bad ? 'bad' : ''; bar.hidden = !t; if (t && !bad) hide = setTimeout(() => { bar.hidden = true; }, 2500); };
const copy = t => { const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) { } a.remove(); if (!ok && navigator.clipboard) navigator.clipboard.writeText(t).catch(() => say('瀏覽器不讓我複製', true)); };
let book, rev = 0, app, wait = null, busy = false, gone = false; const opt = {};
const put = r => { if (r.log) { opt.last = r.log[0] ? Object.assign({}, r.log[0], { prev: r.log.slice(1) }) : null; } if (r.key) opt.key = r.key; if (r.devs) opt.devs = r.devs; if (r.rev) rev = r.rev; };
const adopt = nb => { for (const k in book) delete book[k]; Object.assign(book, nb); };
const idle = () => { const S = app.S, a = document.activeElement; return !busy && !wait && !S.form && !S.edit && !S.bud && !S.fix && !S.tf && !S.pick && !S.open && S.back == null && !S.text && ![...document.querySelectorAll('.where')].some(i => i.value.trim()) && !(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)); };
// 一次只送一份，後面改的等前一份回來再送
async function flush() {
  if (busy || !wait || gone) return; busy = true; const t = wait; wait = null; say('存檔中');
  try {
    const r = JSON.parse(await call('apiSave', t, rev)); if (r.stale) { wait = null; put(r); adopt(r.book); app.S.open = 0; app.redraw(); say('別的裝置剛改過，已換成最新的，剛才那一步請再做一次', true); }
    else { put(r); if (r.book && !wait) { adopt(r.book); if (!app.S.form && !app.S.edit) app.redraw(); } say('存好了'); }
  } catch (e) { wait = wait || t; say('沒存到，30 秒後再試。先不要關掉這頁', true); }
  busy = false; if (wait && !bar.classList.contains('bad')) flush();
}
// 偶爾一次沒連到不吵你，自己再試；連三次都不行才說，連上了就把字收掉
let lost = 0, looking = false; const LOST = () => navigator.onLine === false ? '現在沒有網路，連上會自己更新' : '連不到 Google，會自己再試';
async function peek() {
  if (gone || document.hidden) return; if (wait) { flush(); return; } if (busy || looking) return; looking = true;
  try { const n = book.nid || 0, r = JSON.parse(await call('apiPeek', rev, n)); if (lost > 2 && !busy && !wait) say(''); lost = 0; if (idle()) { put(r); if (!r.same) adopt(r.book); app.redraw(); } }
  catch (e) { if (!document.hidden && !gone) { lost++; if (lost > 2) { if (!busy && !wait) say(LOST(), true); } else setTimeout(peek, 3000 * lost); } }
  looking = false;
}
opt.host = { save: b => { wait = JSON.stringify(b); flush(); }, copy, offers: x => { call('apiOffers', JSON.stringify(x)).catch(() => say('優惠沒存到', true)); }, wipe: () => { gone = true; call('apiWipe').then(() => say('刪掉了')).catch(() => say('沒刪成功，請重新整理再試', true)); }, pair: () => call('apiPair').then(c => { opt.pair = c; app.S.devMsg = '做好了，十分鐘內有效。'; app.redraw(); }).catch(e => say(String(e && e.message || e).slice(0, 60), true)), unpair: id => call('apiUnpair', id).then(t => { opt.devs = JSON.parse(t); app.redraw(); say('移除了'); }).catch(() => say('沒移除成功，請再試', true)), bye: () => { if (window.BYE) window.BYE(); }, key: () => call('apiKey').then(k => { opt.key = k; app.redraw(); }).catch(() => say('沒換成功', true)) };
window.addEventListener('beforeunload', e => { if (busy || wait) e.preventDefault(); });
const start = async () => { try { const r = JSON.parse(await call('apiOpen')); put(r); book = r.book; opt.extra = r.extra && r.extra.cards && r.extra.read >= EXTRA.read ? r.extra : EXTRA; opt.faces = FACES; app = startLedger(Ledger, book, opt); setInterval(peek, 30000); document.addEventListener('visibilitychange', peek); } catch (e) { box.innerHTML = '<main class="in"><h2>打不開帳本</h2><p id="why"></p></main>'; document.getElementById('why').textContent = String(e && e.message || e).slice(0, 200); } };
if (typeof CALLS === 'undefined') start();

(async () => {
  try { localStorage.removeItem('wallet-entry'); } catch (e) { } if (!home || !saved()) { gate(); return; }
  box.innerHTML = '<main class="gate"><img src="apple-touch-icon.png" alt=""><p>打開帳本中</p></main>';
  // 卡面和優惠存在這支手機，先用舊的畫，背後再看有沒有新的；帳本每次都重新拿，不存
  const ART = 'wallet-art', use = a => { if (a && a.extra && a.extra.cards && a.faces) { EXTRA = a.extra; FACES = a.faces; return true; } return false; }; let had = false; try { had = use(JSON.parse(localStorage.getItem(ART))); } catch (e) { }
  const real = window.CALL, first = real('apiOpen'); first.catch(() => { }); window.CALL = null; let once = true; CALLS.go = (f, ...a) => { if (f === 'apiOpen' && once) { once = false; return first; } return real(f, ...a); };
  // 卡面沒拿到就再試兩次；拿到時帳本已經打開，就補畫上去
  const show = a => { if (!use(a)) return false; try { localStorage.setItem(ART, JSON.stringify(a)); } catch (e) { } if (app) { app.art(EXTRA, FACES); if (!app.S.form && !app.S.edit) app.redraw(); } return true; };
  const nap = ms => new Promise(r => setTimeout(r, ms)), get = async () => { for (const ms of [0, 3000, 15000]) { if (ms) await nap(ms); if (!saved()) return; try { if (show(await real('art'))) return; } catch (e) { } } };
  const art = get(); if (!had) await Promise.race([art, nap(6000)]); if (saved()) start();
})();
