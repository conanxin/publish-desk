// 阅读数据：认出后台的一份数据，对上台账里的稿子，算哪篇、哪类读的人多。只有判断，不碰界面，也不写台账。
import { cleanURL, sameURL } from './marks.js';

const nfkc = v => String(v ?? '').normalize('NFKC');
const DAY = 864e5;
const dayNo = s => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
};
const dayOf = n => new Date(n * DAY).toISOString().slice(0, 10);

/* ---------- 数字、日期、网址 ---------- */
const UNIT = { 千: 1e3, k: 1e3, 万: 1e4, w: 1e4, m: 1e6, 亿: 1e8 };
export function numOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = nfkc(v)
    .replace(/[,\s]/g, '')
    .match(/^[^\d-]*(\d+(?:\.\d+)?)(千|k|万|w|m|亿)?\+?(%)?/i);
  return m ? (Number(m[1]) * (UNIT[m[2]?.toLowerCase()] || 1)) / (m[3] ? 100 : 1) : null;
}
const count = v => {
  const n = numOf(v);
  return n == null ? null : Math.round(n);
};
const ratio = v => {
  const n = numOf(v);
  return n == null ? null : Math.round((n > 1 ? n / 100 : n) * 1000) / 1000;
};
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function dateOf(v, today) {
  const make = (y, m, d) => {
    const x = new Date(Date.UTC(y, m - 1, d));
    return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : '';
  };
  // 没写年份的，取不晚于今天的那一年
  const near = (m, d) => {
    const y = Number(today.slice(0, 4)),
      x = make(y, m, d);
    return x && dayNo(x) > dayNo(today) + 1 ? make(y - 1, m, d) : x;
  };
  if (typeof v === 'number') {
    if (v > 19e6 && v < 21e6) v = String(Math.floor(v));
    else return v > 3e4 && v < 8e4 ? dayOf(Math.floor(v) - 25569) : ''; // Excel 里的日期是个天数
  }
  const s = nfkc(v).trim().toLowerCase();
  let m = s.match(/(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/) || s.match(/^(20\d\d)([01]\d)([0-3]\d)(?!\d)/);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (m) return near(+m[1], +m[2]);
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  m = s.match(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?(?!\\d)`));
  if (m) return m[3] ? make(+m[3], MON.indexOf(m[1]) + 1, +m[2]) : near(MON.indexOf(m[1]) + 1, +m[2]);
  m = s.match(new RegExp(`\\b(\\d{1,2})\\s+${mon}(?:,?\\s+(20\\d\\d))?`));
  if (m) return m[3] ? make(+m[3], MON.indexOf(m[2]) + 1, +m[1]) : near(MON.indexOf(m[2]) + 1, +m[1]);
  m = s.match(/^(\d{1,2})[-/](\d{1,2})(?!\d)/);
  if (m) return near(+m[1], +m[2]);
  const n = /今天|刚刚|小时前|分钟前|today|just now|(hour|minute)s? ago/.test(s)
    ? 0
    : /昨天|yesterday/.test(s)
      ? 1
      : /前天/.test(s)
        ? 2
        : Number(s.match(/(\d+)\s*(?:天前|days? ago)/)?.[1] ?? NaN);
  if (Number.isFinite(n)) return dayOf(dayNo(today) - n);
  const w = s.match(/(?:周|星期)([一二三四五六日天])/)?.[1];
  if (!w) return '';
  const at = '日一二三四五六'.indexOf(w === '天' ? '日' : w),
    now = new Date(dayNo(today) * DAY).getUTCDay();
  return dayOf(dayNo(today) - ((now - at + 7) % 7));
}
const mp = u => {
  try {
    const x = new URL(u);
    return /(^|\.)mp\.weixin\.qq\.com$/.test(x.hostname) && x.searchParams.get('mid') ? x.searchParams : null;
  } catch {
    return null;
  }
};
// 后台给的公众号网址带一串追踪用的参数，只留认得出文章的几个
export function linkOf(u) {
  const q = mp(u);
  if (!q) return /^https?:\/\//i.test(u || '') ? cleanURL(u) : '';
  return (
    'https://mp.weixin.qq.com/s?' +
    ['__biz', 'mid', 'idx', 'sn']
      .filter(k => q.get(k))
      .map(k => `${k}=${q.get(k)}`)
      .join('&')
  );
}
export function sameLink(a, b) {
  if (!a || !b) return false;
  const x = mp(a),
    y = mp(b);
  if (x && y) return ['mid', 'idx'].every(k => (x.get(k) || '1') === (y.get(k) || '1')) && x.get('__biz') === y.get('__biz');
  return !x && !y && sameURL(a) === sameURL(b);
}

/* ---------- 认列：哪一列是标题、日期、阅读 ---------- */
// 排在前面的写法先用。同一份里有人数也有次数的，用人数
const COLS = {
  t: [/^(内容|文章|图文|作品|推文)?标题$/, /^(title|story|stories|post|posts|headline)$/, /^(内容|文章|图文|作品|推文)(名称)?$/],
  d: [
    /^(发表|发布|群发|推送|发文)(时间|日期)$/,
    /^(published|publishdate|publisheddate|publishedat|postdate|datepublished)$/,
    /^(日期|时间|date)$/,
  ],
  read: [
    /^(总|累计)?阅读人数$/,
    /^(总|累计)?阅读(次数|数|量)$/,
    /^阅读$/,
    /^(total|lifetime|unique)?views$/,
    /^(浏览|播放)(人数|次数|量|数)?$/,
  ],
  deep: [/^(total|lifetime)?reads$/],
  done: [/^阅读完成率$/, /^(完读|读完|完成)率$/, /^readratio$/],
  share: [/^(总|累计)?分享人数$/, /^(总|累计)?(分享|转发)(次数|数|量)?$/, /^(shares|restacks)$/],
  like: [
    /^收藏(人数|次数|数|量)?$/,
    /^(点赞|喜欢|赞)(人数|次数|数|量)?$/,
    /^(推荐|在看)(人数|次数|数|量)?$/,
    /^(likes|claps|clappers|fans)$/,
  ],
  fans: [/^(阅读后)?(新增)?关注(人数|数|量)?$/, /^涨粉(数|量)?$/, /^(new|free)?(subscribers|subscriptions|followers)$/, /^signups$/],
  url: [/^(内容|文章|图文)?(url|链接|网址|地址)$/, /^(link|permalink)$/],
  way: [/^(传播|流量|阅读)?(渠道|来源)$/, /^channel$/],
};
const headOf = s =>
  nfkc(s)
    .replace(/[([【].*?[)\]】]/g, '')
    .replace(/[\s_:/·.-]+/g, '')
    .toLowerCase();
export function colsOf(row) {
  const h = row.map(headOf),
    at = {};
  for (const [k, l] of Object.entries(COLS))
    for (const re of l) {
      const i = h.findIndex(x => re.test(x));
      if (i >= 0) {
        at[k] = i;
        break;
      }
    }
  return at.t != null && (at.read != null || at.deep != null) ? at : null;
}
// 网页上的表，题目那一格常常连着“5 min read · Dec 24, 2026 · View story”
const TAIL = /\s*(?:·\s*)?\d+\s*(?:min read|分钟阅读)[\s\S]*$/i,
  STAMP = /[\s·]+((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:, 20\d\d)?)[\s·]*$/i;
export function takeRows(rows, at, today) {
  const all = at.way != null && rows.some(r => /^(全部|合计|总计|all|total)$/i.test(nfkc(r[at.way]).trim())),
    out = [],
    by = new Map();
  let sum = 0;
  for (const r of rows) {
    const cell = k => (at[k] == null ? '' : (r[at[k]] ?? '')),
      raw = String(cell('t')).replace(/\s+/g, ' ').trim(),
      head = raw.replace(TAIL, '').trim() || raw,
      stamp = at.d == null && head.match(STAMP)?.[1], // 有的把日期写在阅读时长前面
      t = (stamp && head.replace(STAMP, '').trim()) || head;
    if (!t || /^(合计|总计|全部|total)$/i.test(t)) continue;
    if (all && !/^(全部|合计|总计|all|total)$/i.test(nfkc(cell('way')).trim())) continue;
    const deep = count(cell('deep')),
      read = count(cell('read')) ?? deep;
    if (read == null) continue;
    const url = linkOf(cell('url') || r.href || ''),
      x = {
        t,
        d: dateOf(cell('d'), today) || (raw === t ? '' : dateOf(stamp || raw.slice(t.length), today)),
        url,
        read,
        done:
          at.done != null
            ? ratio(cell('done'))
            : deep != null && at.read != null && read
              ? Math.min(1, Math.round((deep / read) * 1000) / 1000)
              : null,
        share: count(cell('share')),
        like: count(cell('like')),
        fans: count(cell('fans')),
      },
      k = url || key(t) + (at.d == null ? '' : x.d),
      old = by.get(k);
    // 按天、按渠道的明细，同一篇有好多行，加在一起
    if (old) {
      sum++;
      for (const n of ['read', 'share', 'like', 'fans']) if (x[n] != null) old[n] = (old[n] || 0) + x[n];
      old.done = null;
    } else {
      by.set(k, x);
      out.push(x);
    }
  }
  return { items: out, sum };
}
export function readTable(rows, today) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const at = colsOf(rows[i]);
    if (!at) continue;
    const { items, sum } = takeRows(rows.slice(i + 1), at, today);
    if (!items.length) continue;
    return { k: whose(rows[i], items), items, sum, by: nfkc(rows[i][at.read ?? at.deep]).trim() };
  }
  return null;
}
// 是哪个平台的
export function whose(heads, items) {
  const h = heads.map(headOf).join(' '),
    u = items.map(x => x.url).join(' ');
  if (/mp\.weixin\.qq\.com/.test(u)) return 'gz';
  if (/substack\.com/.test(u)) return 'ss';
  if (/medium\.com/.test(u)) return 'md';
  if (/openrate|opened|recipients|restacks|signups|打开率/.test(h)) return 'ss';
  if (/presentations|earnings|\bstor(y|ies)\b|claps|\breads\b/.test(h)) return 'md';
  return /送达|群发|关注|在看|阅读人数|内容标题|图文/.test(h) ? 'gz' : '';
}

/* ---------- 表头认不出，或者只有文字和截图：请 Claude 看 ---------- */
export const headPrompt = rows => `下面是一份表格的前几行，从内容发布平台的后台导出来的。每一格前面的方括号里是第几列。说出哪一列是什么。

${rows
  .slice(0, 8)
  .map((r, i) => `第 ${i + 1} 行　` + r.map((c, n) => `[${n + 1}]${String(c).slice(0, 40)}`).join(' '))
  .join('\n')}

按下面的样子回，等号后面写列号，没有的写 0，别的话不要写：
平台=公众号、Medium 或 Substack
表头=第几行
标题=
发表日期=
阅读=
读完率=
分享=
收藏或点赞=
新增关注=
网址=

有几列都像阅读的，选总的阅读人数。`;
const WHO = { 公众号: 'gz', medium: 'md', substack: 'ss' };
const whoOf = s => WHO[(nfkc(s).match(/公众号|medium|substack/i)?.[0] || '').toLowerCase()] || '';
export function readHead(text, rows, today) {
  const got = n => String(text || '').match(new RegExp(`^\\s*${n}\\s*=\\s*(.*)$`, 'm'))?.[1] || '',
    at = {};
  for (const [k, n] of [
    ['t', '标题'],
    ['d', '发表日期'],
    ['read', '阅读'],
    ['done', '读完率'],
    ['share', '分享'],
    ['like', '收藏或点赞'],
    ['fans', '新增关注'],
    ['url', '网址'],
  ]) {
    const i = parseInt(got(n).replace(/[^\d]/g, ''));
    if (i > 0) at[k] = i - 1;
  }
  if (at.t == null || at.read == null) return null;
  const head = parseInt(got('表头').replace(/[^\d]/g, '')) || 0,
    { items, sum } = takeRows(rows.slice(head), at, today);
  return items.length
    ? { k: whoOf(got('平台')) || whose(rows[head - 1] || [], items), items, sum, by: nfkc(rows[head - 1]?.[at.read]).trim() }
    : null;
}
export const listPrompt = what => `${what}

这是内容发布平台后台的一份文章列表，每篇带着阅读数这类数字。每一篇抄成一行，用“｜”隔开，没有的写 -：
标题｜发表日期｜阅读｜读完率｜分享｜收藏或点赞｜新增关注

最前面先写一行平台，比如：平台｜公众号。只有三种：公众号、Medium、Substack。
- 标题照抄，不翻译，不缩短。
- 数字照抄。1.2万、1.2K 也照抄，不换算，不估计。看不清就写 -。
- 阅读：公众号写阅读人数，没有人数就写次数；Medium 和 Substack 写 Views。Medium 的 Reads 写在“读完率”那一格，前面加 R，比如 R45。
- 同一篇只写一次。菜单、按钮、合计不写。

只回这些行。`;
// 从文字里认的，每个数都要在原文里找得到，找不到就不要
export function readList(text, today, source) {
  const has =
    source == null
      ? () => true
      : (
          s => v =>
            !/\d/.test(v) || s.includes(nfkc(v).replace(/[,\s]/g, '').replace(/^R/i, ''))
        )(nfkc(source).replace(/[,\s]/g, ''));
  let k = '',
    lost = 0;
  const items = [],
    seen = new Set();
  for (const l of String(text || '').split('\n')) {
    const c = l.split(/\s*[|｜]\s*/).map(v => v.trim());
    if (c[0] === '平台') {
      k ||= whoOf(c[1]);
      continue;
    }
    if (c.length < 3 || !c[0] || /^(标题|-+)$/.test(c[0])) continue;
    const say = i => {
        const v = c[i] || '';
        if (!has(v)) {
          lost++;
          return '';
        }
        return v;
      },
      read = count(say(2)),
      done = say(3);
    if (read == null || seen.has(key(c[0]) + c[1])) continue;
    seen.add(key(c[0]) + c[1]);
    items.push({
      t: c[0],
      d: dateOf(c[1], today),
      url: '',
      read,
      done: /^R/i.test(done)
        ? read
          ? Math.min(1, Math.round((count(done.slice(1)) / read) * 1000) / 1000)
          : null
        : /\d/.test(done)
          ? ratio(done)
          : null,
      share: count(say(4)),
      like: count(say(5)),
      fans: count(say(6)),
    });
  }
  return items.length ? { k, items, sum: 0, lost } : null;
}

/* ---------- 对上台账 ---------- */
// 台账里的名字是简称，发表时的题目常常另起，先比网址，再比名字，剩下的请 Claude 配
export const key = s =>
  (
    nfkc(s)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || []
  ).join('');
const GENERIC =
  /访谈|专访|对谈|书评|影评|博文|演讲|讲座|三讲|文章|随笔|评论|全译|译文|书单|两封信|两篇|\d{4}\s*年?|[A-Z]\d{2,4}|本书|组电影|部电视|质疑/g;
// 同一个名字、同一个标题要比很多回，算过的留着
const memo = fn => {
  const m = new Map();
  return s => {
    if (!m.has(s)) {
      if (m.size > 6000) m.clear();
      m.set(s, fn(s));
    }
    return m.get(s);
  };
};
const parts = memo(name => {
  const core = [...name.matchAll(/《([^》]+)》/g)].map(m => key(m[1])).sort((a, b) => b.length - a.length)[0] || '',
    who = name
      .replace(/《[^》]*》/g, ' ')
      .replace(GENERIC, ' ')
      .split(/[\s、，,()（）“”]+/)
      .flatMap(w => [w, w.includes('·') ? w.split('·').pop() : '']) // 题目里常常只写姓
      .map(key)
      .filter(w => w.length > 1 && !/^\d+$/.test(w));
  // 书名号里太短，或者后面跟着“访谈”“书评”，多半是刊名，不能单凭它认
  const trust = (core.length > 5 ? 1 : core.length > 2 ? 0.6 : 0) * (/》[^《》]*(访谈|专访|对谈|书评|影评)/.test(name) ? 0.5 : 1);
  return { core, who, trust };
});
const pairsOf = memo(s => {
  const m = new Map();
  for (let i = 0; i + 1 < s.length; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1);
  return m;
});
function dice(a, b) {
  const x = pairsOf(a),
    y = pairsOf(b);
  let n = 0;
  for (const [k, v] of x) n += Math.min(v, y.get(k) || 0);
  return a.length > 1 && b.length > 1 ? (2 * n) / (a.length + b.length - 2) : 0;
}
const keyOf = memo(s => key(s));
export function alike(title, name) {
  const t = keyOf(title),
    { core, who, trust } = parts(name);
  let n = 0;
  if (core) n = t.includes(core) ? trust : t.length > 4 && core.includes(t) ? 0.95 : dice(t, core) * 0.9 * trust;
  else n = dice(t, keyOf(name)) * 0.9;
  const hit = who.filter(w => t.includes(w));
  return n + (hit.length ? (Math.max(...hit.map(w => w.length)) > 2 ? 0.5 : 0.35) : 0);
}
// rows：[{id, name, date, link}]，只比这个平台的
export function match(items, rows) {
  for (const x of items) {
    const l = rows.find(r => sameLink(r.link, x.url));
    if (l) {
      Object.assign(x, { row: l.id, how: 'url' });
      continue;
    }
    const s = rows
      .map(r => ({
        r,
        n: alike(x.t, r.name) + (r.date && x.d ? (Math.abs(dayNo(r.date) - dayNo(x.d)) < 2 ? 0.3 : -0.3) : 0),
      }))
      .sort((a, b) => b.n - a.n);
    if (!s.length || s[0].n < 0.5) continue;
    if (s[1] && s[0].n - s[1].n < 0.12) continue;
    Object.assign(x, { row: s[0].r.id, how: s[0].n >= 0.85 ? 'name' : 'guess' });
  }
  return items;
}
export const matchPrompt = (
  items,
  rows,
) => `左边是发布平台后台里的文章标题，右边是台账里的稿件名。台账里的名字是简称，常常和发表时的标题不一样。
说的是同一篇的，配成一对。拿不准的不要写。一篇稿子分几次发的，几个标题可以配同一个稿件。

后台的标题：
${items.map((x, i) => `${i + 1}　${x.t}${x.d ? `（${x.d}）` : ''}`).join('\n')}

台账里的稿件：
${rows.map((r, i) => `A${i + 1}　${[r.name, r.topic, r.kind].filter(Boolean).join('｜')}`).join('\n')}

一对写一行，只写编号，比如：3=A12。一对也没有就写“没有”。`;
export function readMatch(text, items, rows) {
  let n = 0;
  for (const [, a, b] of String(text || '').matchAll(/(\d+)\s*=\s*A\s*(\d+)/gi)) {
    const x = items[a - 1],
      r = rows[b - 1];
    if (!x || !r) continue;
    Object.assign(x, { row: r.id, how: 'guess' });
    n++;
  }
  return n;
}

/* ---------- 哪篇、哪类读的人多 ---------- */
// 发出去不满七天的，数字还在长，不拿来比
export const RIPE = 7;
export const ripe = x => !x.d || !x.at || dayNo(x.at) - dayNo(x.d) >= RIPE;
const mid = l => {
  const s = [...l].sort((a, b) => a - b),
    h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
// 台账里没有的那些，合成一个平常值
export function usual(items, at) {
  const l = items.filter(x => ripe({ ...x, at }) && (!x.d || dayNo(at) - dayNo(x.d) <= 400));
  return l.length >= 8 ? { v: Math.round(mid(l.map(x => x.read))), n: l.length } : null;
}
/* list：每条 {k, row, d, at, read}，base 为真的是平常值。rows：台账的行。
   返回 base：每个平台平常多少人读；of：每篇在每个平台多少人读，是平常的几倍；groups：每类是平常的几倍 */
export function gauge(list, rows) {
  const base = {},
    of = new Map(),
    groups = {};
  for (const k of ['gz', 'md', 'ss']) {
    const mine = list.filter(x => x.k === k && !x.base && x.row),
      full = mine.filter(ripe),
      kept = list.filter(x => x.k === k && x.base).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    if (!mine.length && !kept) continue;
    const own = full.length >= 5 ? Math.round(mid(full.map(x => x.read))) : 0;
    const v = full.length < 12 && kept ? kept.read : own;
    base[k] = {
      v,
      n: full.length,
      from: v && full.length < 12 && kept ? 'old' : 'own',
      at: mine.concat(kept || []).reduce((m, x) => (x.at > m ? x.at : m), ''),
    };
    const by = new Map();
    for (const x of mine) by.set(x.row, [...(by.get(x.row) || []), x]);
    for (const [id, l] of by) {
      const done = l.filter(ripe),
        use = done.length ? done : l,
        read = Math.round(use.reduce((n, x) => n + x.read, 0) / use.length); // 分几次发的，取平均
      of.set(id, { ...of.get(id), [k]: { read, n: l.length, young: !done.length, x: done.length && v ? read / v : null } });
    }
    groups[k] = [];
    if (v)
      for (const col of ['体裁', '主题']) {
        const g = new Map();
        for (const r of rows) {
          const o = of.get(r.id)?.[k];
          if (o?.x != null && r.p[col]) g.set(r.p[col], [...(g.get(r.p[col]) || []), o.x]);
        }
        for (const [name, l] of g) if (l.length >= 3) groups[k].push({ col, name, n: l.length, x: mid(l) });
      }
    groups[k].sort((a, b) => b.x - a.x);
  }
  return { base, of, groups };
}
export const times = x => (x >= 1.25 ? `是平常的 ${x.toFixed(1)} 倍` : x > 0.8 ? '和平常差不多' : `只有平常的 ${Math.round(x * 100)}%`);
const push = (x, most) => Math.max(-most, Math.min(most, most * Math.log2(Math.max(x, 0.01))));
/* 排草案用的一项，满分 15，没有数据的都算 7。
   别的平台上读的人多，加分；同一类在这个平台上读的人多，也加分 */
export function pull(g, r, k) {
  let n = 7;
  const o = g?.of.get(r.id) || {},
    xs = Object.entries(o).filter(([p, v]) => p !== k && v.x != null);
  if (xs.length) n += push(Math.max(...xs.map(([, v]) => v.x)), 5);
  const l = (g?.groups[k] || []).filter(q => r.p[q.col] === q.name);
  if (l.length) n += push(mid(l.map(q => q.x)), 3);
  return Math.max(0, Math.min(15, n));
}
