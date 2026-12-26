// 规划：哪篇适合发到哪里，一周怎么排。这里只有判断和排法，不碰界面，也不写台账。
import config from './config.js';

const C = config.plan || {};
const COL = {
  gz: ['公众号状态', 'date:公众号日期:start'],
  md: ['Medium 状态', 'date:Medium 日期:start'],
  ss: ['Substack 状态', 'date:Substack 日期:start'],
};
const st = (r, k) => r.p[COL[k][0]] || '';
const dt = (r, k) => (r.p[COL[k][1]] || '').slice(0, 10);

/* ---------- 日子 ---------- */
const DAY = 864e5;
const num = s => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
};
export const add = (s, n) => new Date((num(s) + n) * DAY).toISOString().slice(0, 10);
export const daysOf = week => Array.from({ length: 7 }, (_, i) => add(week, i));
// 有日子的稿子：哪天最合适，往前、往后各能差几天
const SEASON = { 圣诞: ['12-24', 14, 1], 年底: ['12-28', 18, 8], 新年: ['01-01', 5, 14] };
export function gap(season, d) {
  const s = SEASON[season];
  if (!s) return 0;
  for (const y of [-1, 0, 1]) {
    const n = num(d) - num(`${Number(d.slice(0, 4)) + y}-${s[0]}`);
    if (n >= -s[1] && n <= s[2]) return n;
  }
  return null; // 今年赶不上了，等下一次
}

/* ---------- 适合发到哪里 ---------- */
const LEVEL = { 适合: 3, 可以: 2, 不急: 1 };
const plain = c =>
  c
    .replace(/<br\s*\/?>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~|<>$^])/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
// Notion 的表格有两种写法：一行一行的竖线，或者 <tr><td>
function tableRows(content) {
  const s = String(content || ''),
    out = [];
  for (const [, tr] of s.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g))
    out.push([...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]));
  for (const l of s.split('\n'))
    if (/^\s*\|.*\|\s*$/.test(l) && !/^[\s|:-]+$/.test(l))
      out.push(
        l
          .trim()
          .slice(1, -1)
          .split(/(?<!\\)\|/),
      );
  return out;
}
// 规划页里的“补发建议”表：表头有“稿件”和“Medium”，一行一篇，排在前面的先发
export function readFits(content) {
  const out = new Map();
  let at = null;
  for (const row of tableRows(content)) {
    const t = row.map(plain);
    if (t.includes('稿件') && t.includes('Medium')) {
      at = Object.fromEntries(t.map((n, i) => [n, i]));
      continue;
    }
    if (!at || !t[at['稿件']]) continue;
    const cell = n => (at[n] == null ? '' : t[at[n]] || ''),
      raw = row[at['稿件']],
      f = {
        md: LEVEL[cell('Medium')] ?? (/^(不发|不放|发过了|)$/.test(cell('Medium')) ? 0 : 1), // “先拆开”这类带条件的，先放一放
        mdText: cell('Medium'),
        ss: /短评|适合|可以/.test(cell('Substack')) ? 2 : 0,
        ssText: cell('Substack'),
        why: cell('为什么'),
        text: cell('正文在哪'),
        old: (row[at['以前发过']] || '').match(/https?:\/\/[^\s<>"|)\]]+/)?.[0] || '',
        rank: out.size,
      };
    const id = raw
      .replace(/-/g, '')
      .match(/[0-9a-f]{32}/i)?.[0]
      .toLowerCase();
    out.set(id || '名：' + t[at['稿件']], f);
  }
  return out;
}
// 表里没有的稿子，按主题和体裁定
export function fitOf(r, fits) {
  const f = fits?.get(r.id) || fits?.get('名：' + r.p['稿件']);
  if (f) return f;
  const [md, ss, why] = C.topics?.[r.p['主题']] || C.kinds?.[r.p['体裁']] || [2, 0, ''];
  return { md, ss, why, mdText: ['不发', '不急', '可以', '适合'][md], text: '', old: '', rank: 1e6 - (r.p['序号'] || 0), rule: true };
}

/* ---------- 一周怎么排 ---------- */
const LIVE = ['要发', '已发布'];
function board({ rows, fits, week, no = [], pull, text }) {
  const all = daysOf(week),
    out = [], // 草案：{ k, d, id }
    row = new Map(rows.map(r => [r.id, r])),
    seen = new Map(), // 每篇适合哪里，只算一次
    on = new Map(), // 哪个平台哪一天，有哪些主题
    book = (k, d, r) => on.set(k + d, [...(on.get(k + d) || []), r.p['主题'] || '']);
  for (const r of rows) for (const k of Object.keys(COL)) if (dt(r, k) && LIVE.includes(st(r, k))) book(k, dt(r, k), r);
  const live = new Set(on.keys()); // 台账里已经有的
  const fit = r => seen.get(r.id) || seen.set(r.id, fitOf(r, fits)).get(r.id),
    level = (r, k) => (k === 'gz' ? 3 : fit(r)[k]),
    held = (k, d) => live.has(k + d),
    topicsOn = (k, d) => on.get(k + d) || [],
    put = v => {
      out.push({ k: v.k, d: v.d, id: v.id });
      book(v.k, v.d, row.get(v.id));
    };
  // 能不能排：定稿了，这个平台还没动过，也不在存档里。公众号只排哪儿都没发过的新稿
  const can = (r, k) =>
    r.p['稿件状态'] === '已定稿' &&
    !st(r, k) &&
    (k !== 'gz' || (!['Medium', '小红书', '自有网站'].includes(r.p['主平台'] || '') && !['md', 'ss'].some(o => st(r, o) === '已发布')));
  // 公众号先发，别的平台至少晚一天。图文和主平台就是 Medium 的除外
  const after = (r, k, d) => {
    if (k === 'gz') return true;
    const g = st(r, 'gz'),
      gd = dt(r, 'gz');
    if (LIVE.includes(g)) return gd ? d > gd : g === '已发布';
    return g === '不发' || r.p['主平台'] === 'Medium' || (fit(r).md === 3 && fit(r).rule);
  };
  // 同一主题不在相邻两天，也不在同一天
  const clash = (r, k, d) => !!r.p['主题'] && [-1, 0, 1].some(n => topicsOn(k, add(d, n)).includes(r.p['主题']));
  const fits1 = (r, k, d) => can(r, k) && level(r, k) >= 2 && gap(r.p['时效'], d) != null && after(r, k, d) && !clash(r, k, d);
  // 时效 25，平台匹配 25，正文在手 20，主题间隔 15，读的人多不多 15。没有阅读数据时，最后一项都算 7
  // 查过了没有正文的倒扣，别的都排不上了才轮到它
  const inHand = r => {
    const at = text?.(r);
    return at === 'none' ? -60 : r.p['排版文件在哪'] === '台账' ? 20 : at || fit(r).text ? 16 : r.p['译稿页'] ? 8 : 2;
  };
  const score = (r, k, d) => {
    const s = r.p['时效'],
      same = all.some(x => topicsOn(k, x).includes(r.p['主题']));
    return (
      (SEASON[s] ? 25 - Math.min(10, Math.abs(gap(s, d))) : s === '近期' ? 18 : 8) +
      (level(r, k) === 3 ? 25 : 12) +
      inHand(r) +
      (same ? 5 : 15) +
      (pull ? pull(r, k) : 7)
    );
  };
  const left = k => rows.filter(r => !no.includes(k + r.id) && !out.some(v => v.k === k && v.id === r.id));
  const best = (k, d) =>
    left(k)
      .filter(r => fits1(r, k, d))
      .map(r => ({ r, n: score(r, k, d) }))
      .sort((a, b) => b.n - a.n || fit(a.r).rank - fit(b.r).rank)[0];
  return { all, out, row, can, held, left, best, fits1, put };
}
/* 一周的草案。pins 是你改过的，照留；no 是换掉的；off 是不排的那几天 */
export function draft(x) {
  const b = board(x),
    { all, out } = b,
    off = x.off || [];
  for (const p of x.pins || []) {
    const r = b.row.get(p.id);
    if (
      r &&
      b.can(r, p.k) &&
      all.includes(p.d) &&
      p.d > x.today &&
      !b.held(p.k, p.d) &&
      !out.some(v => v.k === p.k && (v.d === p.d || v.id === p.id))
    )
      b.put(p);
  }
  for (const k of ['gz', 'md', 'ss']) {
    const used = all.filter(d => b.held(k, d)).length + out.filter(v => v.k === k).length,
      free = all
        .filter(
          (d, i) =>
            (C.days?.[k] || [1, 2, 3, 4, 5, 6, 7]).includes(i + 1) &&
            d > x.today &&
            !b.held(k, d) &&
            !off.includes(k + d) &&
            !out.some(v => v.k === k && v.d === d),
        )
        .slice(0, Math.max(0, (C.per?.[k] || 0) - used));
    const put = (d, r) => {
      free.splice(free.indexOf(d), 1);
      b.put({ k, d, id: r.id });
    };
    // 有日子的先占离那天最近的空位，错过就要等一年
    const dated = b
      .left(k)
      .filter(r => SEASON[r.p['时效']])
      .sort((p, q) => fitOf(q, x.fits)[k] - fitOf(p, x.fits)[k] || fitOf(p, x.fits).rank - fitOf(q, x.fits).rank);
    for (const r of dated) {
      const d = free
        .filter(v => b.fits1(r, k, v))
        .sort((p, q) => Math.abs(gap(r.p['时效'], p)) - Math.abs(gap(r.p['时效'], q)) || (p < q ? -1 : 1))[0];
      if (d) put(d, r);
    }
    // 剩下的空位，分数高的先来
    while (free.length) {
      const l = free
        .map(d => ({ d, ...b.best(k, d) }))
        .filter(v => v.r)
        .sort((p, q) => q.n - p.n || (p.d < q.d ? -1 : 1));
      if (!l.length) break;
      put(l[0].d, l[0].r);
    }
  }
  return out.sort((p, q) => (p.d === q.d ? 0 : p.d < q.d ? -1 : 1));
}
// 换一篇：别的都不动，这个空位上还有谁
export function other(x, items, i) {
  const { k, d, id } = items[i],
    b = board({ ...x, no: [...(x.no || []), k + id] });
  items.forEach((v, n) => n !== i && b.put(v));
  return b.best(k, d)?.r.id || null;
}
// 这一周还能挪到哪几天
export function openDays(x, items, i) {
  const b = board(x),
    { k, d } = items[i];
  return b.all.filter(v => v === d || (v > x.today && !b.held(k, v) && !items.some(o => o.k === k && o.d === v)));
}
