/* 야토 트립 — 핵심 로직 (브라우저와 Node 테스트가 함께 쓰는 파일)
   · 외부 라이브러리 없음. localStorage 키는 yato.trip.v1 (기존 yato.memo.v1과 분리). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.YatoTripCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = 3; /* v2: seed-hotel 현금 보정, v3: 신세계면세점 구찌 선글라스 2종(삼카 10% 실부담) 시드 추가 */
  var STORAGE_KEY = 'yato.trip.v1';
  var DUTY_LIMIT_USD = 800;
  var TAX_RATE = 0.14; /* 초과분 자진신고 예상세금 참고치(14%) */

  var CATEGORIES = ['식비', '쇼핑', '교통', '병원', '숙박', '기타'];
  var CURRENCIES = ['JPY', 'KRW', 'USD'];
  var CURRENCY_UNIT = { JPY: '엔', KRW: '원', USD: '달러' };
  var CURRENCY_SYMBOL = { JPY: '¥', KRW: '₩', USD: '$' };
  var METHODS = ['card', 'cash', 'pay'];
  var METHOD_LABEL = { card: '카드', cash: '현금', pay: '페이' };
  var DEFAULT_RATES = { jpy100: 837, usd: 1400 };
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  var EXAMPLE = '로손 600엔 현금';

  /* ───────────────────────── 날짜 유틸 ───────────────────────── */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoOfDate(d) { return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }

  function parseISO(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    var y = +m[1], mo = +m[2], da = +m[3];
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
    var d = new Date(Date.UTC(y, mo - 1, da));
    if (d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return null;
    return d;
  }
  function isISO(s) { return !!parseISO(s); }
  function addDays(iso, n) { var d = parseISO(iso); if (!d) return iso; d.setUTCDate(d.getUTCDate() + n); return isoOfDate(d); }
  function daysBetween(a, b) { var A = parseISO(a), B = parseISO(b); if (!A || !B) return null; return Math.round((B - A) / 86400000); }
  function todayISO() {
    var d = new Date();
    return isoOfDate(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
  }
  function isoFromParts(y, mo, da) {
    if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= 31)) return null;
    var d = new Date(Date.UTC(y, mo - 1, da));
    if (d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return null;
    return isoOfDate(d);
  }
  function dateLabel(iso) {
    var d = parseISO(iso);
    if (!d) return '';
    return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 (' + WEEKDAYS[d.getUTCDay()] + ')';
  }
  function shortDateLabel(iso) {
    var d = parseISO(iso);
    if (!d) return '';
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
  }
  /* 여행 안에서 몇 일차인지 (1부터). 범위 밖이면 0 */
  function tripDayIndex(iso, trip) {
    if (!trip || !trip.start) return 0;
    var diff = daysBetween(trip.start, iso);
    if (diff === null || diff < 0) return 0;
    if (trip.end && daysBetween(iso, trip.end) < 0) return 0;
    return diff + 1;
  }

  /* ───────────────────────── 숫자·금액 표기 ───────────────────────── */
  function comma(n) {
    var neg = n < 0;
    var s = String(Math.round(Math.abs(Number(n) || 0)));
    s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + s;
  }
  function formatKRW(krw) { return comma(krw) + '원'; }
  function formatJPY(jpy) { return comma(jpy) + '엔'; }
  function formatUSD(usd) { return '$' + comma(usd); }
  function formatAmount(amount, currency) {
    var n = Number(amount) || 0;
    if (currency === 'KRW') return formatKRW(n);
    if (currency === 'USD') return formatUSD(n);
    return formatJPY(n);
  }
  function toKRW(amount, currency, rates) {
    var r = normalizeRates(rates);
    var n = Number(amount) || 0;
    if (currency === 'KRW') return n;
    if (currency === 'USD') return n * r.usd;
    return n * r.jpy100 / 100;
  }
  function toUSD(krw, rates) {
    var r = normalizeRates(rates);
    return (Number(krw) || 0) / (r.usd || 1);
  }
  function normalizeRates(r) {
    var out = { jpy100: DEFAULT_RATES.jpy100, usd: DEFAULT_RATES.usd };
    if (r && isFinite(r.jpy100) && r.jpy100 > 0) out.jpy100 = Number(r.jpy100);
    if (r && isFinite(r.usd) && r.usd > 0) out.usd = Number(r.usd);
    return out;
  }

  /* ───────────────────────── 텍스트 정규화 ───────────────────────── */
  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/，/g, ',')
      .replace(/．/g, '.')
      .replace(/\u00a0/g, ' ');
  }
  function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function maskSpans(text, spans) {
    var chars = text.split('');
    (spans || []).forEach(function (sp) {
      for (var i = sp[0]; i < sp[1] && i < chars.length; i++) chars[i] = ' ';
    });
    return chars.join('');
  }

  /* ───────────────────────── 날짜 인식 ───────────────────────── */
  function pickYear(mo, da, opts) {
    var trip = (opts && opts.trip) || {};
    if (trip.start && isISO(trip.start)) return isoFromParts(+trip.start.slice(0, 4), mo, da);
    var today = (opts && isISO(opts.today)) ? opts.today : todayISO();
    var y = +today.slice(0, 4);
    var iso = isoFromParts(y, mo, da);
    if (iso && daysBetween(today, iso) > 200) iso = isoFromParts(y - 1, mo, da);
    return iso;
  }

  function detectDate(text, opts) {
    opts = opts || {};
    var today = isISO(opts.today) ? opts.today : todayISO();
    var t = text;
    var m;

    /* 상대 날짜 */
    var rel = [[/(엊그제|그제)/, -2], [/(어제|어저께)/, -1], [/(오늘|금일)/, 0], [/(내일|명일)/, 1]];
    for (var i = 0; i < rel.length; i++) {
      m = rel[i][0].exec(t);
      if (m) return { date: addDays(today, rel[i][1]), explicit: true, kind: 'relative', spans: [[m.index, m.index + m[0].length]] };
    }

    /* 2026-12-01 / 2026.12.1 / 2026/12/1 */
    m = /(\d{4})\s*[-.\/]\s*(\d{1,2})\s*[-.\/]\s*(\d{1,2})/.exec(t);
    if (m) {
      var full = isoFromParts(+m[1], +m[2], +m[3]);
      if (full) return { date: full, explicit: true, kind: 'full', spans: [[m.index, m.index + m[0].length]] };
    }

    /* 12월 1일 (구간: 12월1일~12월3일) */
    m = /(\d{1,2})\s*월\s*(\d{1,2})\s*일?(?:\s*[~\-–]\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일?)?/.exec(t);
    if (m) {
      var d1 = pickYear(+m[1], +m[2], opts);
      if (d1) {
        var end1 = (m[3] && m[4]) ? pickYear(+m[3], +m[4], opts) : null;
        return { date: d1, end: end1, explicit: true, kind: 'korean', spans: [[m.index, m.index + m[0].length]] };
      }
    }

    /* 12/1 (구간: 12/1~12/3) */
    m = /(\d{1,2})\s*[\/.]\s*(\d{1,2})(?:\s*[~\-–]\s*(\d{1,2})\s*[\/.]\s*(\d{1,2}))?/.exec(t);
    if (m) {
      var after = t.slice(m.index + m[0].length);
      var before = t.slice(0, m.index);
      /* 1.5만 처럼 소수·수량에 붙은 경우는 날짜가 아님 */
      var isDecimal = /^\s*만/.test(after) || /[\d.]$/.test(before) || /^\s*(엔|원|달러|엔화|원화)/.test(after);
      if (!isDecimal) {
        var d2 = pickYear(+m[1], +m[2], opts);
        if (d2) {
          var end2 = (m[3] && m[4]) ? pickYear(+m[3], +m[4], opts) : null;
          return { date: d2, end: end2, explicit: true, kind: 'slash', spans: [[m.index, m.index + m[0].length]] };
        }
      }
    }

    return { date: today, explicit: false, kind: 'default', spans: [] };
  }

  /* ───────────────────────── 금액·통화 인식 ───────────────────────── */
  var NUM = '(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)';
  var SYMBOL_TO_CUR = { '¥': 'JPY', '￥': 'JPY', '$': 'USD', '₩': 'KRW' };

  function toNumber(s) { return parseFloat(String(s).replace(/,/g, '')) || 0; }

  function currencyFromUnit(unit) {
    var u = String(unit || '').toLowerCase();
    if (/^(엔|엔화|円|yen|jpy)$/.test(u)) return 'JPY';
    if (/^(원|원화|₩|krw)$/.test(u)) return 'KRW';
    if (/^(달러|불|\$|usd)$/.test(u)) return 'USD';
    return null;
  }

  function lastMatchIndex(text, re) {
    var m, idx = -1, r = new RegExp(re.source, re.flags.replace('g', '') + 'g');
    while ((m = r.exec(text)) !== null) { idx = m.index; if (m[0].length === 0) r.lastIndex++; }
    return idx;
  }

  /* 통화 단위 없이 숫자만 있을 때: 본문에 나온 통화 중 가장 뒤에 있는 것을 따른다 */
  function currencyHint(text) {
    var cands = [
      ['USD', lastMatchIndex(text, /(달러|불|\$|usd)/i)],
      ['KRW', lastMatchIndex(text, /(원|₩|krw)/i)],
      ['JPY', lastMatchIndex(text, /(엔|円|jpy|yen)/i)]
    ];
    var best = null;
    cands.forEach(function (c) { if (c[1] > -1 && (!best || c[1] >= best[1])) best = c; });
    return best ? best[0] : 'JPY';
  }

  function findAmount(text, opts) {
    opts = opts || {};
    var masked = maskSpans(text, opts.dateSpans || []);
    var m;

    /* 1) 기호가 앞에 오는 경우: ¥600 / $12 / ₩5,000 */
    m = /([¥￥$₩])\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/.exec(masked);
    if (m) {
      return { amount: toNumber(m[2]), currency: SYMBOL_TO_CUR[m[1]], start: m.index, end: m.index + m[0].length, matched: m[0] };
    }

    /* 2) 숫자 뒤에 단위: 600엔 / 25,000원 / 12달러 / 1200 JPY */
    m = new RegExp('(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s*(엔화|엔|円|yen|jpy|원화|원|₩|krw|달러|불|\\$|usd)', 'i').exec(masked);
    if (m) {
      var cur = currencyFromUnit(m[2]);
      if (cur) return { amount: toNumber(m[1]), currency: cur, start: m.index, end: m.index + m[0].length, matched: m[0] };
    }

    /* 3) 단위가 앞에 오는 경우: JPY 1200 / 1200 만엔 */
    m = /\b(JPY|KRW|USD)\b\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/i.exec(masked);
    if (m) {
      return { amount: toNumber(m[2]), currency: m[1].toUpperCase(), start: m.index, end: m.index + m[0].length, matched: m[0] };
    }

    /* 4) 만 단위: 1만엔 / 2.5만원 */
    m = new RegExp(NUM + '\\s*만\\s*(엔|원|달러|엔화|원화)?').exec(masked);
    if (m) {
      var unit = m[2] ? currencyFromUnit(m[2]) : null;
      return { amount: toNumber(m[1]) * 10000, currency: unit || currencyHint(masked), start: m.index, end: m.index + m[0].length, matched: m[0] };
    }

    /* 5) 단위 없는 숫자 — 마지막 숫자를 금액으로 (날짜·수량은 이미 가려짐) */
    var re = new RegExp('(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)', 'g');
    var best = null;
    while ((m = re.exec(masked)) !== null) best = m;
    if (best) {
      return { amount: toNumber(best[1]), currency: currencyHint(masked), start: best.index, end: best.index + best[0].length, matched: best[0] };
    }
    return null;
  }

  /* 금액으로 보면 안 되는 숫자(수량·횟수)는 미리 가린다 */
  function quantitySpans(text) {
    var spans = [];
    var re = /(\d+(?:\.\d+)?)\s*(박|일|개|명|인|잔|병|장|켤레|마리|시간|분|시|번|층|대|벌|팩|통|봉|세트|인분|호실|회|가지|살)/g;
    var m;
    while ((m = re.exec(text)) !== null) spans.push([m.index, m.index + m[0].length]);
    return spans;
  }

  /* ───────────────────────── 결제수단 인식 ───────────────────────── */
  var METHOD_RULES = [
    { method: 'pay', priority: 1, kw: ['네이버페이', '라인페이', '페이페이', '삼성페이', '애플페이', '구글페이', '간편결제', '위챗페이', '알리페이', '페이코', '쿠팡페이', '페이'] },
    { method: 'cash', priority: 2, kw: ['현금', '현찰', '캐시'] },
    { method: 'card', priority: 3, kw: ['트래블로그', '트래블월렛', '트래블', '카드', '신용', '체크'] }
  ];

  function detectMethod(text) {
    var best = null;
    METHOD_RULES.forEach(function (rule) {
      rule.kw.forEach(function (kw) {
        var i = text.indexOf(kw);
        if (i < 0) return;
        if (!best || i < best.index || (i === best.index && kw.length > best.matched.length) ||
            (i === best.index && kw.length === best.matched.length && rule.priority < best.priority)) {
          if (best && i === best.index && kw.length < best.matched.length) return;
          best = { method: rule.method, index: i, matched: kw };
        }
      });
    });
    return best;
  }

  /* ───────────────────────── 카테고리 인식 ───────────────────────── */
  var CATEGORY_RULES = [
    { category: '병원', priority: 1, kw: ['클리닉', '병원', '의원', '약국', '진료', '처방', '시술', '주사', '피부과', '치과', '안과', '한의원', '검진', '마운자로', '의료', '치료', '수액', '링거'] },
    { category: '숙박', priority: 2, kw: ['호텔', '숙소', '료칸', '게스트하우스', '에어비앤비', '민박', '여관', '숙박', '모텔', '캡슐', '도미토리', '리조트'] },
    { category: '교통', priority: 3, kw: ['라피트', '하루카', '난카이', '전철', '지하철', '메트로', '택시', '버스', '항공', '비행기', '진에어', '티웨이', '제주항공', '에어서울', '에어부산', '공항', '이코카', '스이카', '교통카드', '신칸센', '리무진', '셔틀', '렌터카', '주차', '기차', '열차', 'jr'] },
    { category: '쇼핑', priority: 4, kw: ['돈키호테', '돈키', '드럭스토어', '마츠모토', '마츠키요', '렌즈', '콘택트', '화장품', '코스메', '선물', '기념품', '쇼핑', '올리브영', '의류', '옷', '가방', '신발', '잡화', '굿즈', '캐릭터', '무인양품', '유니클로', '백화점', '파르코', '루프트', '다이소', '문구', '장난감', '향수', '스킨케어', '세럼', '마스크팩', '틴트', '파운데이션', '쿠션', '선크림'] },
    { category: '식비', priority: 5, kw: ['편의점', '로손', '패밀리마트', '세븐일레븐', '이온', '라멘', '라면', '우동', '소바', '스시', '초밥', '돈카츠', '돈까스', '야키니쿠', '이자카야', '오코노미야키', '타코야키', '규동', '덮밥', '카레', '식당', '레스토랑', '점심', '저녁', '아침', '조식', '중식', '석식', '야식', '카페', '커피', '스타벅스', '도넛', '베이커리', '빵', '디저트', '아이스크림', '맥주', '사케', '음료', '간식', '과자', '마트', '푸드', '치킨', '버거', '맥도날드', '식사', '교자', '덴푸라', '튀김', '고기', '밥'] }
  ];

  function detectCategory(text) {
    var best = null;
    CATEGORY_RULES.forEach(function (rule) {
      rule.kw.forEach(function (kw) {
        var i = text.indexOf(kw);
        if (i < 0) return;
        if (!best || i < best.index || (i === best.index && kw.length > best.length) ||
            (i === best.index && kw.length === best.length && rule.priority < best.priority)) {
          if (best && i === best.index && kw.length < best.length) return;
          best = { category: rule.category, index: i, length: kw.length };
        }
      });
    });
    if (/(\d+\s*박)/.test(text)) {
      var bi = text.search(/(\d+\s*박)/);
      if (!best || bi < best.index) best = { category: '숙박', index: bi, length: 2 };
    }
    return best ? best.category : '기타';
  }

  /* ───────────────────────── 구간(여행 전/현지) ───────────────────────── */
  var PRE_KEYWORDS = /(사전|여행\s*전|여행전|출발\s*전|예약|항공|비행기|숙소)/;
  var PRE_SPAN = /(사전|여행\s*전|여행전|출발\s*전)/g;

  function detectPhase(text, date, opts) {
    var trip = (opts && opts.trip) || {};
    if (date && trip.start && date >= trip.start && (!trip.end || date <= trip.end)) {
      return { phase: 'local', reason: 'trip-date' };
    }
    if (PRE_KEYWORDS.test(text)) return { phase: 'pre', reason: 'keyword' };
    if (date && trip.start && date < trip.start) return { phase: 'pre', reason: 'before-start' };
    return { phase: 'local', reason: 'default' };
  }

  /* ───────────────────────── 제목 뽑기 ───────────────────────── */
  function extractTitle(text, spans, fallback) {
    var t = maskSpans(text, spans).replace(/\s+/g, ' ').trim();
    t = t.replace(/^[\s,·\-–—\/|:]+/, '').replace(/[\s,·\-–—\/|:]+$/, '');
    t = t.replace(/(에서|에게|에|을|를)\s*$/, '').trim();
    t = t.replace(/^[\s,·\-–—\/|:]+/, '').trim();
    if (!t) t = fallback || '지출';
    return t.slice(0, 80);
  }

  /* ───────────────────────── 한 줄 입력 파싱 ───────────────────────── */
  function parseEntry(text, opts) {
    opts = opts || {};
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return { ok: false, error: 'empty' };

    var norm = normalize(raw).replace(/\s+/g, ' ').trim();
    var trip = opts.trip || {};
    var today = isISO(opts.today) ? opts.today : todayISO();

    var d = detectDate(norm, { today: today, trip: trip });
    var dateSpans = (d.spans || []).slice();
    var qSpans = quantitySpans(norm);
    var amt = findAmount(norm, { dateSpans: dateSpans.concat(qSpans) });
    if (!amt) return { ok: false, error: 'amount', text: norm };

    var method = detectMethod(norm);
    var category = detectCategory(norm);
    var phase = detectPhase(norm, d.date, { trip: trip });

    var strip = dateSpans.concat(qSpans, [[amt.start, amt.end]]);
    if (method) strip.push([method.index, method.index + method.matched.length]);
    var pm;
    var preRe = new RegExp(PRE_SPAN.source, 'g');
    while ((pm = preRe.exec(norm)) !== null) strip.push([pm.index, pm.index + pm[0].length]);

    var title = extractTitle(norm, strip, category === '기타' ? '지출' : category);

    return {
      ok: true,
      item: {
        title: title,
        amount: amt.amount,
        currency: amt.currency,
        method: method ? method.method : (METHODS.indexOf(opts.defaultMethod) >= 0 ? opts.defaultMethod : 'card'),
        methodDetected: !!method,
        category: category,
        date: d.date,
        dateExplicit: !!d.explicit,
        rangeEnd: d.end || null,
        phase: phase.phase,
        dutyFree: defaultDutyFree(category),
        raw: norm
      }
    };
  }

  function defaultDutyFree(category) { return category === '쇼핑' || category === '병원'; }

  /* ───────────────────────── 상태·항목 정리 ───────────────────────── */
  function newId() {
    return 'it-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function makeDefaultState() {
    var created = new Date().toISOString();
    return {
      v: VERSION,
      title: '2026 오사카 원정 (12/1~12/3)',
      tripStart: '2026-12-01',
      tripEnd: '2026-12-03',
      rates: { jpy100: DEFAULT_RATES.jpy100, usd: DEFAULT_RATES.usd },
      rateNote: '기본 환율',
      rateUpdatedAt: null,
      items: [
        {
          id: 'seed-flight', title: '진에어 인천↔간사이 항공권', amount: 320033, currency: 'KRW',
          method: 'card', category: '교통', date: '2026-11-25', phase: 'pre', dutyFree: false, createdAt: created
        },
        {
          id: 'seed-hotel', title: '난바 오리엔탈 호텔 2박', amount: 275049, currency: 'KRW',
          method: 'cash', category: '숙박', date: '2026-11-26', phase: 'pre', dutyFree: false, createdAt: created
        },
        {
          id: 'seed-sunglasses', title: '구찌 선글라스 2종 (신세계면세점·삼카10%)', amount: 504518, currency: 'KRW',
          method: 'card', category: '쇼핑', date: '2026-11-29', phase: 'pre', dutyFree: true, createdAt: created
        }
      ]
    };
  }

  function normalizeItem(it, fallbackDate) {
    if (!it || typeof it !== 'object') return null;
    var amount = Number(it.amount);
    if (!isFinite(amount) || amount < 0) amount = 0;
    var currency = CURRENCIES.indexOf(it.currency) >= 0 ? it.currency : 'JPY';
    var method = METHODS.indexOf(it.method) >= 0 ? it.method : 'card';
    var category = CATEGORIES.indexOf(it.category) >= 0 ? it.category : '기타';
    var date = isISO(it.date) ? it.date : (isISO(fallbackDate) ? fallbackDate : todayISO());
    var dutyFree = typeof it.dutyFree === 'boolean' ? it.dutyFree : defaultDutyFree(category);
    var title = String(it.title == null ? '' : it.title).trim().slice(0, 80);
    if (!title) title = category === '기타' ? '지출' : category;
    return {
      id: it.id ? String(it.id).slice(0, 60) : newId(),
      title: title,
      amount: amount,
      currency: currency,
      method: method,
      category: category,
      date: date,
      phase: it.phase === 'pre' ? 'pre' : (it.phase === 'local' ? 'local' : (date ? 'local' : 'local')),
      dutyFree: dutyFree,
      createdAt: it.createdAt ? String(it.createdAt) : new Date().toISOString()
    };
  }

  /* ───────────────────────── 저장 데이터 마이그레이션 ─────────────────────────
     v1 → v2: 기본 시드 'seed-hotel'(난바 오리엔탈 호텔 2박, 275,049원)이 '카드'로 저장된 경우
     '현금'(네이버페이 머니 결제)으로 1회 보정한다. v < 2 인 저장분에만 적용하므로
     이후 사용자가 직접 고친 값은 다시 건드리지 않는다. 원본 객체는 수정하지 않는다. */
  var SEED_HOTEL_ID = 'seed-hotel';
  var SEED_HOTEL_AMOUNT = 275049;
  var SEED_SUNGLASSES_ID = 'seed-sunglasses';

  function copyObj(o) {
    var c = {};
    for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) c[k] = o[k];
    return c;
  }

  function migrate(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
    var from = Number(obj.v);
    if (!isFinite(from)) from = 0;
    if (from >= VERSION) return obj;
    var out = copyObj(obj);
    out.v = VERSION;
    if (Array.isArray(obj.items)) {
      var items = obj.items.map(function (it) {
        if (from < 2 && it && typeof it === 'object' &&
            it.id === SEED_HOTEL_ID &&
            Number(it.amount) === SEED_HOTEL_AMOUNT &&
            it.method === 'card') {
          var fix = copyObj(it);
          fix.method = 'cash';
          return fix;
        }
        return it;
      });
      if (from < 3 && !items.some(function (it) { return it && it.id === SEED_SUNGLASSES_ID; })) {
        items.push({
          id: SEED_SUNGLASSES_ID,
          title: '구찌 선글라스 2종 (신세계면세점·삼카10%)',
          amount: 504518,
          currency: 'KRW',
          method: 'card',
          category: '쇼핑',
          date: '2026-11-29',
          phase: 'pre',
          dutyFree: true,
          createdAt: new Date().toISOString()
        });
      }
      out.items = items;
    }
    return out;
  }

  function validateState(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.items)) return null;
    var today = todayISO();
    var items = [];
    for (var i = 0; i < obj.items.length && i < 5000; i++) {
      var it = normalizeItem(obj.items[i], today);
      if (it) items.push(it);
    }
    var start = isISO(obj.tripStart) ? obj.tripStart : (isISO(obj.start) ? obj.start : '');
    var end = isISO(obj.tripEnd) ? obj.tripEnd : (isISO(obj.end) ? obj.end : '');
    return {
      v: VERSION,
      title: String(obj.title == null ? '' : obj.title).trim().slice(0, 80) || '여행 가계부',
      tripStart: start,
      tripEnd: end,
      rates: normalizeRates(obj.rates),
      rateNote: obj.rateNote ? String(obj.rateNote).slice(0, 60) : '',
      rateUpdatedAt: obj.rateUpdatedAt ? String(obj.rateUpdatedAt).slice(0, 40) : null,
      items: items
    };
  }

  /* ───────────────────────── 집계 ───────────────────────── */
  function isDutyFree(item) {
    if (typeof item.dutyFree === 'boolean') return item.dutyFree;
    return defaultDutyFree(item.category);
  }

  function computeSummary(state) {
    var rates = normalizeRates(state.rates);
    var items = Array.isArray(state.items) ? state.items : [];
    var out = {
      count: items.length, totalKRW: 0, preKRW: 0, localKRW: 0, preCount: 0, localCount: 0,
      cashKRW: 0, cardKRW: 0, payKRW: 0, jpyTotal: 0, usdTotal: 0,
      dutyFreeKRW: 0, dutyFreeUSD: 0, dutyFreeCount: 0,
      limitUSD: DUTY_LIMIT_USD, remainUSD: DUTY_LIMIT_USD, overUSD: 0, taxUSD: 0, taxKRW: 0,
      limitPct: 0, rates: rates, byCategory: {}
    };
    CATEGORIES.forEach(function (c) { out.byCategory[c] = { count: 0, krw: 0 }; });

    items.forEach(function (it) {
      var krw = toKRW(it.amount, it.currency, rates);
      out.totalKRW += krw;
      if (it.phase === 'pre') { out.preKRW += krw; out.preCount++; } else { out.localKRW += krw; out.localCount++; }
      if (it.method === 'cash') out.cashKRW += krw;
      else if (it.method === 'pay') out.payKRW += krw;
      else out.cardKRW += krw;
      if (it.currency === 'JPY') out.jpyTotal += Number(it.amount) || 0;
      if (it.currency === 'USD') out.usdTotal += Number(it.amount) || 0;
      var cat = out.byCategory[it.category] || (out.byCategory[it.category] = { count: 0, krw: 0 });
      cat.count++; cat.krw += krw;
      if (isDutyFree(it)) { out.dutyFreeKRW += krw; out.dutyFreeCount++; }
    });

    out.dutyFreeUSD = toUSD(out.dutyFreeKRW, rates);
    out.overUSD = Math.max(0, out.dutyFreeUSD - DUTY_LIMIT_USD);
    out.remainUSD = Math.max(0, DUTY_LIMIT_USD - out.dutyFreeUSD);
    out.limitPct = out.dutyFreeUSD / DUTY_LIMIT_USD * 100;
    out.taxUSD = out.overUSD * TAX_RATE;
    out.taxKRW = out.taxUSD * rates.usd;
    out.totalUSD = toUSD(out.totalKRW, rates);
    return out;
  }

  /* ───────────────────────── 그룹(날짜별) ───────────────────────── */
  function compareItems(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    var ca = a.createdAt || '', cb = b.createdAt || '';
    if (ca !== cb) return ca < cb ? -1 : 1;
    return 0;
  }

  function groupItems(items) {
    var pre = [], local = [];
    (items || []).forEach(function (it) { (it.phase === 'pre' ? pre : local).push(it); });
    pre.sort(compareItems); local.sort(compareItems);
    var groups = [];
    [['pre', pre], ['local', local]].forEach(function (pair) {
      var map = {}, order = [];
      pair[1].forEach(function (it) {
        if (!map[it.date]) { map[it.date] = { kind: pair[0], date: it.date, items: [] }; order.push(it.date); }
        map[it.date].items.push(it);
      });
      order.sort();
      order.forEach(function (d) { groups.push(map[d]); });
    });
    return groups;
  }

  /* ───────────────────────── 요약 텍스트(카톡·블로그용) ───────────────────────── */
  function summaryText(state) {
    var s = computeSummary(state);
    var lines = [];
    lines.push('💴 야토 트립 — ' + (state.title || '여행 가계부'));
    lines.push('');
    lines.push('총 지출 ' + formatKRW(s.totalKRW));
    lines.push('· 여행 전 ' + formatKRW(s.preKRW) + ' / 현지 ' + formatKRW(s.localKRW));
    lines.push('· 현금 ' + formatKRW(s.cashKRW) + ' · 카드 ' + formatKRW(s.cardKRW) + ' · 페이 ' + formatKRW(s.payKRW));
    lines.push('· 엔화 ' + formatJPY(s.jpyTotal) + ' (100엔 = ' + comma(s.rates.jpy100) + '원)');
    lines.push('· 면세 한도 $' + comma(s.dutyFreeUSD) + ' / $' + comma(DUTY_LIMIT_USD) + ' (' + Math.round(s.limitPct) + '%)');
    if (s.overUSD > 0) lines.push('  ↳ 초과 ' + formatUSD(s.overUSD) + ' · 자진신고 예상세금 약 ' + formatKRW(s.taxKRW) + '(14% 참고치)');
    lines.push('');

    groupItems(state.items).forEach(function (g) {
      var label = g.kind === 'pre' ? '여행 전 · ' + shortDateLabel(g.date) : shortDateLabel(g.date);
      var day = tripDayIndex(g.date, { start: state.tripStart, end: state.tripEnd });
      if (g.kind !== 'pre' && day) label += ' · ' + day + '일차';
      lines.push('[' + label + ']');
      g.items.forEach(function (it) {
        lines.push('· ' + it.title + ' — ' + formatAmount(it.amount, it.currency) +
          ' (' + it.category + ' · ' + METHOD_LABEL[it.method] + (isDutyFree(it) ? ' · 면세' : '') + ')');
      });
    });
    return lines.join('\n');
  }

  return {
    VERSION: VERSION,
    STORAGE_KEY: STORAGE_KEY,
    DUTY_LIMIT_USD: DUTY_LIMIT_USD,
    TAX_RATE: TAX_RATE,
    CATEGORIES: CATEGORIES,
    CURRENCIES: CURRENCIES,
    CURRENCY_UNIT: CURRENCY_UNIT,
    CURRENCY_SYMBOL: CURRENCY_SYMBOL,
    METHODS: METHODS,
    METHOD_LABEL: METHOD_LABEL,
    DEFAULT_RATES: DEFAULT_RATES,
    EXAMPLE: EXAMPLE,

    normalize: normalize,
    parseISO: parseISO,
    isISO: isISO,
    addDays: addDays,
    daysBetween: daysBetween,
    todayISO: todayISO,
    dateLabel: dateLabel,
    shortDateLabel: shortDateLabel,
    tripDayIndex: tripDayIndex,

    comma: comma,
    formatKRW: formatKRW,
    formatJPY: formatJPY,
    formatUSD: formatUSD,
    formatAmount: formatAmount,
    toKRW: toKRW,
    toUSD: toUSD,
    normalizeRates: normalizeRates,

    detectDate: detectDate,
    detectMethod: detectMethod,
    detectCategory: detectCategory,
    detectPhase: detectPhase,
    findAmount: findAmount,
    extractTitle: extractTitle,
    parseEntry: parseEntry,
    defaultDutyFree: defaultDutyFree,
    isDutyFree: isDutyFree,

    makeDefaultState: makeDefaultState,
    normalizeItem: normalizeItem,
    migrate: migrate,
    validateState: validateState,
    newId: newId,
    computeSummary: computeSummary,
    groupItems: groupItems,
    compareItems: compareItems,
    summaryText: summaryText
  };
});
