import config from './config.js';
import {
  convert,
  pack,
  unpack,
  takePair,
  fromPage,
  filesIn,
  textsIn,
  topOf,
  linksIn,
  fromMd,
  readLinks,
  isArticle,
  sameURL,
  unnest,
  cleanURL,
  esc,
  titleOf,
} from './marks.js';
import { compose, isNew, isOurs, layoutOf, srcText, viewText, zhText } from './page.js';
import { digestPrompt, live, readDigest, sameText } from './translate.js';
import * as P from './pics.js';
import { numbers, split } from './pager.js';
import { draft as draftOf, fitOf, openDays, other as nextFor, readFits } from './plan.js';
import { setup as setupReaders } from './readers.js';
import { isSheet } from './sheet.js';
import { setup } from './work.js';

/* ---------- 台账的列和平台 ---------- */
const { ledger: DS, layout: RULES, topics: TOPICS, kinds: KINDS } = config;
const PLATS = [
  {
    k: 'gz',
    n: '公众号',
    m: '公',
    st: '公众号状态',
    dt: 'date:公众号日期:start',
    ln: '公众号链接',
    open: config.open.gz,
    where: '公众号后台',
    parts: [
      ['title', '标题'],
      ['body', '正文'],
      ['digest', '摘要'],
      ['cover', '封面'],
      ['url', '原文链接'],
    ],
  },
  {
    k: 'md',
    n: 'Medium',
    m: 'M',
    st: 'Medium 状态',
    dt: 'date:Medium 日期:start',
    ln: 'Medium 链接',
    open: config.open.md,
    where: 'Medium 写作页',
    parts: [
      ['full', '全文'],
      ['title', '标题'],
      ['digest', '副标题'],
      ['body', '正文'],
    ],
  },
  {
    k: 'ss',
    n: 'Substack',
    m: 'S',
    st: 'Substack 状态',
    dt: 'date:Substack 日期:start',
    ln: 'Substack 链接',
    open: config.open.ss,
    where: 'Substack 后台',
    parts: [
      ['title', '标题'],
      ['digest', '副标题'],
      ['body', '正文'],
    ],
  },
];
for (const p of PLATS) {
  const latin = /^[A-Z]/.test(p.n) ? ' ' : '';
  p.s = p.n + latin;
  p.go = '打开' + latin + p.where;
}
const PL = Object.fromEntries(PLATS.map(p => [p.k, p]));
const STATES = ['收件', '已解读', '翻译中', '待校', '已定稿', '存档'];

/* ---------- 小工具 ---------- */
const $ = id => document.getElementById(id);
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('desk:' + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      v == null ? localStorage.removeItem('desk:' + k) : localStorage.setItem('desk:' + k, JSON.stringify(v));
      return true;
    } catch {
      return false;
    }
  }, // 存不了就只留在这次打开里
};
const prefs = Object.assign(
  {
    tab: 'hand',
    plat: 'gz',
    sel: null,
    tune: false,
    unfold: false,
    heads: true,
    notes: true,
    captions: true,
    origin: true,
    ai: { gz: false, md: true, ss: false },
    aiText: '本文借助 AI 翻译，经人工校订。',
  },
  store.get('prefs', {}),
);
const keep = () => store.set('prefs', prefs);
const S = {
  rows: [],
  q: '',
  cat: '', // 补发里看哪一类
  topic: '', // 全部和存档里只看哪个主题
  show: '', // 列表翻到有这一篇的那一页
  week: 0,
  docs: new Map(),
  copied: new Set(),
  undo: [],
  saving: 0,
  saves: new Map(),
  unsaved: new Map(),
  stale: new Set(),
  at: null,
  fail: '',
  loading: true,
  linking: true,
};
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const toDate = s => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const dayText = s => {
  const d = toDate(s);
  return `${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + ' 年 '}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
};
const gapTo = s => (/^[A-Z]/.test(s) ? ' ' : '') + s; // 西文名字前面空一格
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const hex = s =>
  String(s)
    .replace(/-/g, '')
    .match(/[0-9a-f]{32}/i)?.[0]
    .toLowerCase() || '';
const pageURL = r => 'https://app.notion.com/p/' + r.id;
const web = u => /^https?:\/\//i.test(u || '');
const rowOf = id => S.rows.find(r => r.id === id);
const cur = () => rowOf(prefs.sel);
const nameOf = r => r.p['稿件'] || '没有名字的稿子';
const stored = r => r?.p['稿件状态'] === '存档';
const quoted = r => {
  const n = nameOf(r);
  return /《/.test(n) ? n : `《${n}》`;
};
const stOf = (r, k) => r.p[PL[k].st] || '';
const dateOf = (r, k) => (r.p[PL[k].dt] || '').slice(0, 10);
const doneOn = r => PLATS.filter(p => stOf(r, p.k) === '已发布');
const planOn = r => PLATS.filter(p => stOf(r, p.k) === '要发');
const needs = r => r.p['还差什么'] || [];

// 换内容时留住正在用的输入框
function put(el, html) {
  if (el._html === html) return;
  const a = document.activeElement,
    id = a && el.contains(a) ? a.id : '',
    half = id && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value !== a.defaultValue ? [a.value, a.selectionStart, a.selectionEnd] : null;
  el._html = html;
  el.innerHTML = html;
  const b = id && $(id);
  if (!b) return;
  b.focus({ preventScroll: true });
  if (!half) return;
  // 正在写的那一格，写到一半的字和光标都留着
  b.value = half[0];
  try {
    b.setSelectionRange(half[1], half[2]);
  } catch {
    /* 日期这类格子没有光标 */
  }
}
let toastTimer;
function toast(text, todo) {
  // todo：撤销用的函数，或者 {label, run}、{label, href}
  clearTimeout(toastTimer);
  const t = $('toast'),
    a = typeof todo === 'function' ? { label: '撤销', run: todo } : todo;
  t.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }));
  if (a)
    t.append(
      a.href
        ? Object.assign(document.createElement('a'), {
            className: 'b',
            href: a.href,
            target: '_blank',
            rel: 'noopener',
            textContent: a.label,
          })
        : Object.assign(document.createElement('button'), {
            type: 'button',
            textContent: a.label,
            onclick: () => {
              t.hidden = true;
              a.run();
            },
          }),
    );
  t.hidden = false;
  toastTimer = setTimeout(
    () => {
      t.hidden = true;
    },
    a ? 11000 : Math.min(11000, Math.max(5200, text.length * 150)), // 话长的多留一会儿
  );
}

/* ---------- 和 Notion 往来 ---------- */
let mcp = null;
const raw = (server, tool, input) => (mcp ? mcp.callTool(server, tool, input) : Promise.reject({ code: 'not_granted' }));
async function call(tool, input) {
  const r = await raw('Notion', tool, input),
    key = {
      'notion-query-data-sources': 'results',
      'notion-create-pages': 'pages',
      'notion-fetch': 'text',
      'notion-create-attachment': 'markdown_source',
    }[tool];
  const read = v => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return { text: v };
    }
  };
  const all = [r?.payload, r?.structuredContent, ...(r?.content || []).map(b => b.text)].filter(v => v != null).map(read);
  return all.find(v => v?.[key] != null) ?? all[0];
}
function explain(e) {
  const c = e?.code;
  if (['needs_reauth', 'server_not_connected', 'server_not_found', 'selection_required'].includes(c))
    return 'Notion 没连上。到 Claude 设置里的连接器重新连接，再点刷新。';
  if (['not_in_manifest', 'consent_required', 'approval_required', 'cancelled'].includes(c))
    return '这次没有允许页面用 Notion。再点一次会重新问你。';
  if (['not_granted', 'capability_disabled', 'capability_removed', 'held_export', 'blocked_by_policy'].includes(c))
    return '这里用不了 Notion。在 Claude 里打开这个页面再试。';
  if (c === 'response_too_large') return '内容太长，Notion 没能一次给完。';
  const m = String(e?.message || '');
  if (/usage_limit|usage limit|allowance/i.test(m)) {
    const min = m.match(/about (\d+) minutes?/)?.[1];
    return `Notion 每小时能查的次数用完了，${min ? `大约 ${min} 分钟后` : '过一会儿'}再点刷新。`;
  }
  if (['server_unavailable', 'rate_limited'].includes(c)) return 'Notion 暂时没有回应，过一会儿再点。';
  return '原因：' + String(e?.message || e || '不清楚').slice(0, 140);
}
function toRow(x) {
  const p = Object.fromEntries(Object.entries(x).filter(([k, v]) => k !== 'url' && v !== '' && v != null));
  if (typeof p['还差什么'] === 'string')
    try {
      p['还差什么'] = JSON.parse(p['还差什么'] || '[]');
    } catch {
      p['还差什么'] = [];
    }
  if (p['稿件状态'] === '搁置') p['稿件状态'] = '存档'; // 早先叫搁置
  return { id: hex(x.url), p };
}
const LEDGER = 'notion-query-data-sources';
const listOf = r => {
  if (!Array.isArray(r?.results)) throw { message: 'Notion 返回的内容认不出来' };
  return r.results;
};
// 从不加筛选的视图里读整张表，次数不限
async function rowsIn(view) {
  const rows = [];
  let next;
  for (let i = 0; i < 40; i++) {
    const r = await call(LEDGER, {
      data: { mode: 'view', view_url: view, page_size: 100, ...(next ? { start_cursor: next } : {}) },
    });
    rows.push(...listOf(r));
    next = r.has_more && r.next_cursor;
    if (!next) break;
  }
  return rows;
}
const viaView = async () => (await rowsIn(config.view)).map(toRow);
// 没有那个视图时按行查询，一次一百行，拿序号往下接
async function viaRows() {
  const rows = [],
    ask = filters => ({
      data: {
        mode: 'rows',
        data_source_url: 'collection://' + DS,
        limit: 100,
        sort: [{ property: '序号', direction: 'descending' }],
        ...(filters
          ? {
              filter: {
                type: 'group',
                operator: 'and',
                filters: [{ type: 'property', property: '序号', propertyType: 'number', ...filters }],
              },
            }
          : {}),
      },
    });
  let last = null;
  for (let i = 0; i < 40; i++) {
    const r = await call(LEDGER, ask(last == null ? null : { operator: 'number_less_than', value: { type: 'exact', value: last } })),
      got = listOf(r).map(toRow),
      nums = got.map(x => x.p['序号']).filter(Number.isFinite);
    rows.push(...got);
    if (!r.has_more || !nums.length) break;
    last = Math.min(...nums);
  }
  if (last != null) rows.push(...listOf(await call(LEDGER, ask({ operator: 'is_empty' }))).map(toRow));
  return rows;
}
async function load() {
  if (!mcp) return;
  if (!hex(DS)) {
    S.loading = false;
    S.fail = '还没有接上台账。先在 config.js 里填好你自己的台账 ID。';
    hint(S.fail);
    return draw();
  }
  S.loading = true;
  S.fail = '';
  drawSync();
  const slow = setTimeout(() => {
    if (S.loading) hint('第一次打开会问你要不要让这个页面用 Notion，点允许就能读到台账。');
  }, 2500);
  try {
    // 视图读不成，多半是它被删了，换按行查询。没连上、没允许的，换了也一样
    const rows = config.view
      ? await viaView().catch(e => (e?.code && e.code !== 'tool_error' ? Promise.reject(e) : viaRows()))
      : await viaRows();
    S.rows = [...new Map(rows.filter(x => x.id && !(x.p['备注'] || '').startsWith(GONE)).map(x => [x.id, x])).values()];
    S.at = new Date();
    hint('');
    loadFits().then(() => setTimeout(scout, 2500));
    nums.load();
  } catch (e) {
    S.fail = explain(e);
    hint(S.fail);
  }
  clearTimeout(slow);
  S.loading = false;
  draw();
}
const apply = (row, props) => {
  for (const [k, v] of Object.entries(props)) v == null ? delete row.p[k] : (row.p[k] = v);
};
let chain = Promise.resolve();
const remember = u => {
  S.undo = [...S.undo.slice(-19), u];
};
function write(row, props, label, undoing, back) {
  const before = Object.fromEntries(Object.keys(props).map(k => [k, row.p[k] ?? null]));
  apply(row, props);
  S.saving++;
  draw();
  const job = chain.then(() => call('notion-update-page', { page_id: row.id, command: 'update_properties', properties: props }));
  chain = job.catch(() => {});
  return job
    .then(
      () => {
        if (!undoing) remember({ id: row.id, before, label, back });
        if (undoing !== 'quiet') toast(label, undoing ? null : undo);
        return true;
      },
      e => {
        apply(row, before);
        toast('没有写进台账。' + explain(e));
        return false;
      },
    )
    .finally(() => {
      S.saving--;
      draw();
    });
}
// Notion 说太快了，就等一会儿再来
async function again(fn) {
  for (let i = 0; ; i++)
    try {
      return await fn();
    } catch (e) {
      if (i > 2 || !['rate_limited', 'server_unavailable'].includes(e?.code)) throw e;
      await new Promise(ok => setTimeout(ok, 1500 * (i + 1)));
    }
}
// 一次写好多行，两行两行地写。出了错就停下，返回那个错
async function each(list, fn) {
  let i = 0,
    bad = null;
  const lane = async () => {
    while (!bad && i < list.length) {
      const v = list[i++];
      await again(() => fn(v)).catch(e => {
        bad ||= e;
      });
    }
  };
  await Promise.all([lane(), lane()]);
  return bad;
}
async function fill(list, tick) {
  const many = [];
  S.saving++;
  const fail = await each(list, async ({ row, props }) => {
    await call('notion-update-page', { page_id: row.id, command: 'update_properties', properties: props });
    many.push({ id: row.id, before: Object.fromEntries(Object.keys(props).map(k => [k, row.p[k] ?? null])) });
    apply(row, props);
    tick();
  });
  S.saving--;
  return { many, fail };
}
function undo() {
  const u = S.undo.pop();
  if (!u) return;
  if (u.gone) return restore(u);
  if (u.many) {
    for (const v of u.many) if (rowOf(v.id)) write(rowOf(v.id), v.before, '', 'quiet');
    if (u.then) u.then();
    draw();
    return toast('已撤销：' + u.label);
  }
  const row = rowOf(u.id);
  if (!row) return draw();
  write(row, u.before, '已撤销：' + u.label, true);
  if (u.back) goto(u.id);
}

/* ---------- 删除：进 Notion 的回收站，点撤销就找回来 ---------- */
// 页面没有权限真删时，在备注里写一句，发布台从此不显示这一行
const GONE = '已从发布台删除';
const hide = row =>
  call('notion-update-page', {
    page_id: row.id,
    command: 'update_properties',
    properties: { 备注: GONE + (row.p['备注'] ? '。' + row.p['备注'] : '') },
  }).then(
    () => true,
    () => false,
  );
async function remove(row) {
  const at = S.rows.indexOf(row);
  if (at < 0) return;
  const l = [...document.querySelectorAll('#items .it')].map(b => b.dataset.id),
    i = l.indexOf(row.id),
    next = i >= 0 ? l[i + 1] || l[i - 1] : '',
    mine = prefs.sel === row.id;
  work.halt(row.id, true);
  due.delete(row.id);
  S.stale.delete(row.id);
  if (frameFor === row.id) {
    pull();
    draftOut(row.id);
  }
  S.rows.splice(at, 1);
  if (mine) goto(next || null, !next);
  S.saving++;
  draw();
  const job = chain.then(() => S.saves.get(row.id)).then(() => call('notion-delete-pages', { page_ids: [row.id], user_confirmed: true }));
  chain = job.catch(() => {});
  try {
    await job;
    remember({ gone: row, label: '删掉' + quoted(row) });
    toast(`${quoted(row)}删掉了，在 Notion 的回收站里。`, undo);
  } catch (e) {
    if (['blocked_by_policy', 'not_in_manifest'].includes(e?.code) && (await hide(row))) {
      remember({ gone: row, soft: 1, label: '删掉' + quoted(row) });
      toast(`${quoted(row)}从发布台拿掉了。这里没有权限动 Notion，那一行还在台账里。`, undo);
      return;
    }
    S.rows.splice(Math.min(at, S.rows.length), 0, row);
    if (mine) goto(row.id);
    toast(
      '没有删成。' +
        (['approval_required', 'cancelled', 'not_in_manifest', 'consent_required'].includes(e?.code) ? '这次没有允许删除。' : explain(e)),
      { label: '到 Notion 里删', href: pageURL(row) },
    );
  } finally {
    S.saving--;
    draw();
  }
}
async function restore(u) {
  S.saving++;
  drawSync();
  try {
    await (u.soft
      ? call('notion-update-page', { page_id: u.gone.id, command: 'update_properties', properties: { 备注: u.gone.p['备注'] ?? null } })
      : call('notion-restore-pages', { page_ids: [u.gone.id] }));
    S.rows.push(u.gone);
    goto(u.gone.id);
    toast(quoted(u.gone) + '找回来了。');
  } catch (e) {
    remember(u);
    toast('没有找回来。' + explain(e), { label: '到 Notion 里恢复', href: pageURL(u.gone) });
  } finally {
    S.saving--;
    draw();
  }
}

/* ---------- 改动自动存进台账 ---------- */
const due = new Map(); // 哪一篇，最后一次改动是什么时候
const touch = id => {
  if (id && id !== LOOSE) due.set(id, Date.now());
};
const dirty = id => !!(S.docs.get(id)?.dirty || work.changed(id));
const away = id => prefs.sel !== id || document.hidden; // 人已经不在这一篇上
setInterval(() => {
  if (!mcp || S.saves.size) return;
  for (const id of S.stale) if (away(id) && !due.has(id)) due.set(id, 0); // 人走了，把能读的那几节也补上
  for (const [id, t] of due) {
    const row = rowOf(id),
      old = S.stale.has(id) && away(id);
    if (!row || (!dirty(id) && !old)) {
      due.delete(id);
      continue;
    }
    const wait = !t ? 0 : S.unsaved.has(id) ? 60000 : prefs.sel !== id ? 1500 : (S.docs.get(id)?.text.length || 0) > 9000 ? 20000 : 7000; // 长稿每存一次都要整页重写，隔久一点
    if (S.jobs.has(id) || S.busy.has(id) || Date.now() - t < wait) continue;
    due.set(id, Date.now());
    saveText(row, true, away(id));
    return;
  }
}, 1000);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) for (const id of due.keys()) due.set(id, 0);
}); // 切走的时候马上存

const act = {};
const work = setup({
  $,
  put,
  esc,
  toast,
  store,
  prefs,
  keep,
  S,
  rowOf,
  docId: () => docId(),
  call,
  raw,
  write,
  explain,
  nameOf,
  touch,
  inLine: (i, f) => inLine(i, f),
  pageBody: i => pageBody(i),
  setText: (i, t) => setText(i, t),
  addPics: f => addPics(f),
  drawFigs: () => drawFigs(),
  blankDoc: () => blankDoc(),
  pull: () => pull(),
  reset: (i, w) => reset(i, w),
  draftOut: i => draftOut(i),
  draw: () => draw(),
  drawDraft: () => drawDraft(),
  drawList: () => drawList(),
  drawSaid: () => drawSaid(),
  saveText: (r, q, f) => saveText(r, q, f),
  fromFile: (f, t, i) => fromFile(f, t, i),
  goto: i => goto(i),
  recopy: (i, ...k) => recopy(i, ...k),
  sentLine: r => sentLine(r),
  takeText: (t, id = docId()) => {
    const { doc, note } = readAny(t),
      r = rowOf(id);
    if (!doc.title && r) doc.title = nameOf(r);
    doc.url ||= r?.p['原文链接'] || '';
    take(id, doc, note);
  },
});
Object.assign(act, work.act);
const nums = setupReaders({
  $,
  put,
  esc,
  S,
  PLATS,
  PL,
  call,
  toast,
  hex,
  rowOf,
  nameOf,
  stOf,
  dateOf,
  dayText,
  today,
  work,
  explain,
  remember,
  undo,
  rowsIn,
  again,
  each,
  fill,
  now: () => prefs.sel,
  draw: () => draw(),
});
Object.assign(act, nums.act);

/* ---------- 画：顶上和列表 ---------- */
let hintTimer;
const hint = (s, fade) => {
  clearTimeout(hintTimer);
  $('hint').textContent = s;
  if (fade)
    hintTimer = setTimeout(() => {
      $('hint').textContent = '';
    }, 7000);
};
const mark = (r, p) => {
  const s = stOf(r, p.k),
    c = { 已发布: 'done', 要发: 'plan', 不发: 'skip' }[s] || 'none',
    d = dateOf(r, p.k);
  return `<span class="mk ${c}" title="${p.n}：${s || '还没发'}${d ? '，' + dayText(d) : ''}">${p.m}</span>`;
};
function drawSync() {
  const d = new Date();
  $('day').textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${WD[d.getDay()]}`;
  $('sync').textContent = S.linking
    ? '正在连接台账'
    : !mcp
      ? '没有连上台账'
      : S.saving
        ? '正在写进台账'
        : S.loading
          ? '正在读台账'
          : S.fail
            ? '台账没读到'
            : `台账 ${S.rows.length} 篇，${pad(S.at.getHours())}:${pad(S.at.getMinutes())} 读取`;
  $('undo').hidden = !S.undo.length;
  $('undo').title = S.undo.length ? '撤销：' + S.undo[S.undo.length - 1].label : '';
  $('refresh').disabled = S.loading;
  $('collect').disabled = $('later').disabled = $('pickNew').disabled = !mcp || S.loading;
  const w = waiting();
  $('links').placeholder = w ? '把这一篇的原文拖进来，或者贴新的链接' : '贴链接、贴全文，或把 PDF、长截图拖进来';
}
// 排好了日子、还没到的，现在不用处理。先不摆到“手上”，到那天再拿出来
const aheadOn = r => planOn(r).length > 0 && planOn(r).every(p => (dateOf(r, p.k) || '') > today());
function groupOf(r) {
  if (stored(r)) return '';
  if (needs(r).length) return 'need';
  const s = r.p['稿件状态'] || '',
    plan = planOn(r).length;
  if (!plan && (doneOn(r).length || PLATS.every(p => stOf(r, p.k) === '不发'))) return '';
  if (s === '已定稿' && aheadOn(r)) return 'ahead'; // 还没译完、没看完的照样在手上
  return { 已定稿: 'ready', 待校: 'proof', 已解读: 'pick' }[s] || 'wait';
}
const once = r => !stored(r) && doneOn(r).length === 1 && !planOn(r).length && PLATS.some(p => !stOf(r, p.k));
// 补发：按适不适合 Medium 分开。已经发过 Medium 的，单列在后面
const ONCE = [
  { n: '适合发 Medium', k: 'md', is: f => f.md === 3 },
  { n: '可以发 Medium', k: 'md', is: f => f.md === 2 },
  { n: '先放一放', k: 'md', is: f => f.md === 1 },
  { n: '写短评', k: 'ss', is: f => f.ss > 1, tip: '每篇挑几条写成短评，发到 Substack' },
  { n: '不用再发', k: '', is: () => true },
  { n: '只发过 Medium', k: 'gz', is: () => false },
];
const onceOf = r => (stOf(r, 'md') ? '只发过 Medium' : ONCE.find(g => g.is(fit(r))).n);
const GROUPS = [
  ['ready', '可以发了'],
  ['proof', '等你对读'],
  ['pick', '读过了，等你决定'],
  ['wait', '在读和在译的'],
  ['need', '发过了，还要补'],
];
const TABS = [
  ['hand', '手上', r => !['', 'ahead'].includes(groupOf(r))],
  ['week', '排期'],
  ['once', '补发', once],
  ['store', '存档', stored],
  ['all', '全部', () => true],
];
// 排到以后，那一篇会离开“手上”，先说一声
const hold = (r, d) => (r.p['稿件状态'] === '已定稿' && d > today() ? '，先收进“排期”，到那天再摆出来' : '');
// 收完一篇，接着看哪一篇：同一组的先来，到日子的最先。排在以后的不拿出来
function nextOf(id) {
  const at = groupOf(rowOf(id)),
    order = [at, ...GROUPS.map(g => g[0])].filter(k => k && !['need', 'ahead'].includes(k)),
    late = r => dueOn(r).length > 0,
    rows = [...S.rows].sort((a, b) => late(b) - late(a) || (b.p['序号'] || 0) - (a.p['序号'] || 0));
  for (const k of order) {
    const r = rows.find(v => v.id !== id && groupOf(v) === k);
    if (r) return r.id;
  }
  return '';
}
function monday(n = S.week) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + n * 7);
  return d;
}
function weekOf() {
  const from = monday(),
    days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(from);
      d.setDate(d.getDate() + i);
      return { d, k: iso(d), l: [] };
    }),
    by = Object.fromEntries(days.map(x => [x.k, x]));
  for (const r of S.rows)
    for (const p of PLATS) {
      const s = stOf(r, p.k),
        d = dateOf(r, p.k);
      if (by[d] && (s === '已发布' || s === '要发')) by[d].l.push([r, p, s]);
    }
  return days;
}

/* ---------- 规划：草案只留在这里，点了确认才写进台账 ---------- */
const plans = store.get('plans', {}); // 每周改过什么：留下的 pins、换掉的 no、不排的 off、定好的 shut
S.fits = new Map();
S.fitState = '';
S.texts = new Map(Object.entries(store.get('texts', {}))); // 旧稿的正文查到在哪：file、page，或者 none
const FIND = 2; // 找正文的规则改过一次，数字就加一，以前查到的不算，重新查
if (store.get('textsBy', 0) !== FIND) {
  S.texts.clear();
  store.set('texts', {});
  store.set('textsBy', FIND);
}
if (Date.now() - store.get('textsAt', 0) > 7 * 864e5) {
  // 没查到的，过七天忘掉再查一次，说不定已经补上了
  for (const [k, v] of S.texts) if (v === 'none') S.texts.delete(k);
  store.set('textsAt', Date.now());
}
S.known = new Map(S.texts); // 排草案用的那一份。正看着草案时不换，见 drawList
async function loadFits() {
  if (!hex(config.plan?.page)) return;
  S.fitState ||= 'wait';
  try {
    const m = readFits(await pageBody(hex(config.plan.page)));
    if (!m.size) throw { message: '那一页里没有认出“补发建议”的表' };
    S.fits = m;
    S.fitState = 'ok';
  } catch (e) {
    S.fitState = 'bad';
    S.fitFail = explain(e);
  }
  draw();
}
const fit = r => fitOf(r, S.fits);
const badFit = () => (S.fits.size ? '这次没有读到补发建议，用的是上次读到的。' : '没有读到补发建议，先按体裁和主题分的。');
// 几句话接成一段，每句都收住
const lines = (...l) =>
  l
    .filter(Boolean)
    .map(t => t.replace(/[。！？]?$/, m => m || '。'))
    .join('');
const planX = w => ({ rows: S.rows, fits: S.fits, week: w, today: today(), pull: nums.pull, text: r => bodyAt(r, S.known), ...plans[w] });
// 这一周过了星期三就不再排，从下一周排起。前一周没定下来，后一周先不排
function planAt(n) {
  const w = iso(monday(n));
  if (n < 0 || S.fitState === 'wait' || !S.rows.length || plans[w]?.shut) return [];
  if (n === 0 && (new Date().getDay() + 6) % 7 > 2) return [];
  for (let i = 1; i < n; i++) {
    const v = iso(monday(i));
    if (!plans[v]?.shut && draftOf(planX(v)).length) return [];
  }
  return draftOf(planX(w));
}
const planNow = () => [0, 1].find(n => planAt(n).length);
function savePlan(w, v) {
  for (const k of Object.keys(plans)) if (k < iso(monday(0))) delete plans[k];
  v ? (plans[w] = v) : delete plans[w];
  store.set('plans', plans);
}
const planLine = () => {
  const n = planNow(),
    early = n && [1, 2, 3, 4].includes(new Date().getDay()) && S.rows.some(r => planOn(r).length); // 这一周的还没发完，下一周的到星期五再说
  return n == null || early
    ? ''
    : `<button type="button" class="fold" data-act="plan">${n ? '下周' : '这一周'}的草案 ${planAt(n).length} 篇，等你看　去看看</button>`;
};
// 排好了日子的不占“手上”的地方，留一行字，点了到“排期”里看
const aheadDays = () =>
  S.rows
    .filter(r => groupOf(r) === 'ahead')
    .map(planDay)
    .sort();
const aheadLine = () => {
  const l = aheadDays();
  return l.length
    ? `<button type="button" class="fold" data-act="ahead">排好了日子 ${l.length} 篇，最近 ${dayText(l[0]).replace(/^.*年 /, '')}　看看</button>`
    : '';
};
// 旧稿的正文在哪里：台账里、译稿页里，还是要人拿文件来
const bodyAt = (r, m = S.texts) =>
  r.p['排版文件在哪'] === '台账' || S.docs.has(r.id) ? 'here' : web(r.p['译稿页']) ? m.get(r.id) : 'none';
const whereOf = o => (o.files.some(f => f.web) ? 'file' : o.texts.length || o.files.length ? 'page' : 'none');
const BODY = { file: '译稿页里附着排版文件', page: '译稿页里有全文' };
const bodyText = r => (bodyAt(r) === 'none' ? lostText(r) + `，发的时候要你把${fileAt(r) ? '它' : '译稿'}拖进来` : BODY[bodyAt(r)]);
// 先看这一页，这一页没有译稿，再看它链接到的“全译”页
async function oldPage(r, id = hex(r.p['译稿页']), deep = true) {
  const x = await call('notion-fetch', { id }),
    body = contentOf(x?.text),
    name = String(x?.title || ''),
    title = titleOf(name),
    top = topOf(body),
    o = {
      title,
      top,
      part: !!(x?.truncated || x?.metadata?.truncated),
      files: filesIn(body),
      texts: textsIn(body, name),
      home: [hex(String(x?.text || '').match(/<parent-page url="([^"]+)"/)?.[1]), x?.path].filter(Boolean), // 上一层是哪一页
    };
  if (deep && !o.files.length && !o.texts.length)
    for (const l of linksIn(x?.text, name).filter(v => v.id !== id)) {
      const n = await oldPage(r, l.id, false).catch(() => null);
      if (l.ask && !n?.home.some(h => o.home.includes(h))) continue; // 不是同一个项目下的，不拿它的
      if (n?.files.length || n?.texts.length) return { ...n, title: n.title || title, top: top.title || top.digest ? top : n.top }; // 题目在译文那一页上
    }
  return o;
}
const found = (id, o) => {
  S.texts.set(id, whereOf(o));
  store.set('texts', Object.fromEntries(S.texts));
};
const peeking = new Set();
// 查一篇的正文在哪。没读成就不写，打开那一篇时再查
async function look(r) {
  if (peeking.has(r.id)) return true;
  peeking.add(r.id);
  try {
    found(r.id, await oldPage(r));
    return true;
  } catch {
    return false;
  }
}
async function peek(l) {
  for (const r of l) if (mcp && r && !bodyAt(r) && !peeking.has(r.id) && (await look(r))) drawList();
}
// 趁空把值得补发的旧稿查一遍，查过的记住。草案先挑正文取得到的，到那天就不用到处找文件
async function scout() {
  if (S.scouting || !mcp) return;
  S.scouting = true;
  const l = S.rows.filter(r => once(r) && !stOf(r, 'md') && fit(r).md > 1 && !bodyAt(r));
  l.sort((a, b) => fit(b).md - fit(a).md || fit(a).rank - fit(b).rank);
  let bad = 0;
  for (const r of l.slice(0, 40)) {
    bad = (await look(r)) ? 0 : bad + 1;
    if (bad > 1) break; // 连着两篇读不成，多半是 Notion 忙，下次打开再查
    await new Promise(ok => setTimeout(ok, 350));
  }
  S.scouting = false;
  if (l.length) drawList();
}
// “补发”里正看着的这一页，也顺手查
let browsing;
const browse = l => {
  clearTimeout(browsing);
  if (l.length) browsing = setTimeout(() => peek(l), 900);
};
// 译稿页里没有正文的，说清排版文件记在哪里
const fileAt = r => {
  const w = r.p['排版文件在哪'] || '';
  return w && !/没有|Notion|台账/.test(w) ? `排版文件在${/^[A-Z]/.test(w) ? ' ' : ''}${w}` : '';
};
const lostText = r => ['没找到正文', fileAt(r)].filter(Boolean).join('，');
function draftHTML(v, i, x, plan) {
  const r = rowOf(v.id),
    p = PL[v.k],
    days = openDays(x, plan, i);
  return `<li class="dft"><button type="button" class="it" data-act="pick" data-id="${r.id}" data-k="${v.k}" aria-current="${r.id === prefs.sel}"><span class="nm">${esc(nameOf(r))}</span><span class="ms"><span class="mk draft" title="草案：发到${/^[A-Z]/.test(p.n) ? ' ' : ''}${p.n}">${p.m}</span></span><span class="on1 all">${esc(lines(fit(r).why, nums.why(r, v.k), bodyText(r)))}</span></button><div class="dops"><button type="button" class="quiet" data-act="replan" data-i="${i}" data-w="other">换一篇</button><select id="move-${i}" data-move="${i}" aria-label="改到哪天">${days.map(d => `<option value="${d}"${d === v.d ? ' selected' : ''}>${WD[toDate(d).getDay()]} ${toDate(d).getDate()} 日</option>`).join('')}</select><button type="button" class="quiet" data-act="replan" data-i="${i}" data-w="off">不排</button></div></li>`;
}
function weekHTML() {
  const days = weekOf(),
    a = days[0].d,
    z = days[6].d,
    w = days[0].k,
    x = planX(w),
    plan = planAt(S.week),
    due = days.reduce((n, v) => n + v.l.filter(q => q[2] === '要发').length, 0);
  if (plan.length) peek(plan.map(v => rowOf(v.id)));
  const by = Object.fromEntries(PLATS.map(p => [p.k, plan.filter(v => v.k === p.k).length])),
    many = PLATS.filter(p => by[p.k])
      .map(p => `${p.s}${by[p.k]} 篇`)
      .join('，');
  return (
    `<div class="wk"><b>${a.getMonth() + 1} 月 ${a.getDate()} 日至 ${z.getMonth() + 1} 月 ${z.getDate()} 日</b><button type="button" class="quiet" data-act="week" data-n="-1">上一周</button><button type="button" class="quiet" data-act="week" data-n="1">下一周</button></div>` +
    (plan.length
      ? `<p class="none"${by.gz ? '' : ' title="公众号留给当天的新稿"'}><b>草案：${many}。</b>还没写进台账。${S.fitState === 'bad' ? badFit() : ''}</p>`
      : '') +
    days
      .filter(v => v.l.length || v.k === today() || plan.some(q => q.d === v.k))
      .map(
        v =>
          `<h3${v.k === today() ? ' class="now"' : ''}>${WD[v.d.getDay()]} ${v.d.getMonth() + 1} 月 ${v.d.getDate()} 日${v.k === today() ? '，今天' : ''}</h3>${
            v.l.length || plan.some(q => q.d === v.k)
              ? `<ul>${v.l.map(([r, p, s]) => `<li><button type="button" class="it" data-act="pick" data-id="${r.id}" data-k="${p.k}" aria-current="${r.id === prefs.sel}"><span class="nm">${esc(nameOf(r))}</span><span class="ms">${mark(r, p)}</span>${s === '要发' ? `<span class="sb">${v.k < today() ? '过了日子，还没发' : '要发'}</span>` : ''}</button></li>`).join('')}${plan.map((q, i) => (q.d === v.k ? draftHTML(q, i, x, plan) : '')).join('')}</ul>`
              : '<p class="none">还没有记发布。</p>'
          }`,
      )
      .join('') +
    (plan.length
      ? `<div class="lead settle"><button type="button" class="go" data-act="settle"${S.saving ? ' disabled' : ''}>就这么排，写进台账</button>${plans[w] ? '<button type="button" class="quiet" data-act="replan" data-w="reset">重新排</button>' : ''}</div>`
      : (days.some(v => v.l.length) || S.week === 0 ? '' : `<p class="none">这一周没有记录${S.week > 0 ? '，也没有排' : ''}。</p>`) +
        (due ? `<p class="none">排了 ${due} 篇。点开那一篇，在“改天发”里能改日子。</p>` : '') +
        (planNow() == null || planNow() === S.week ? '' : planLine())) +
    nums.block()
  );
}
// 到日子、还没发的。今天的先来，再是过了日子的
const dueOn = r => planOn(r).filter(p => (dateOf(r, p.k) || '9') <= today());
const dueNow = () =>
  S.rows
    .filter(r => !stored(r) && dueOn(r).length)
    .sort((a, b) => (planDay(b) === today()) - (planDay(a) === today()) || (planDay(a) < planDay(b) ? -1 : 1))[0];
const whenText = d => (d === today() ? '今天要发' : d < today() ? `原定 ${dayText(d)}，还没发` : `${dayText(d)}要发`);
const planDay = r =>
  planOn(r)
    .map(p => dateOf(r, p.k))
    .filter(Boolean)
    .sort()[0];
// 列表里的一行。k 是补发里要发到的平台：那里的印章都一样，不摆，地方让给理由
function item(r, k) {
  const again = typeof k === 'string',
    plan = planDay(r),
    run = work.lineOf(r.id),
    miss = !run && work.missOf(r.id),
    s = r.p['稿件状态'],
    read = !run && !miss && (s === '已解读' || stored(r)),
    lost = k && bodyAt(r) === 'none', // 不用再发的不说
    dots = l => l.filter(Boolean).join(' · '),
    sub =
      run ||
      (miss
        ? '没取到原文'
        : again
          ? ''
          : dots([
              ['收件', '翻译中'].includes(s) && s,
              read && s === '已解读' && r.p['值不值得译'],
              needs(r).join('、'),
              plan && whenText(plan),
              r.p['主题'],
              r.p['体裁'],
            ])),
    why = again ? fit(r).why || '' : '',
    more = again
      ? [dots([needs(r).join('、'), !why.includes(r.p['体裁']) && r.p['体裁'], nums.brief(r)]), why].filter(Boolean).join('　') // 理由里说过体裁的，不再写一遍
      : read && r.p['一句话'];
  return `<li><button type="button" class="it row" id="it-${r.id}" data-act="pick" data-id="${r.id}"${k ? ` data-k="${k}"` : ''} aria-current="${r.id === prefs.sel}"><span class="nm">${esc(nameOf(r))}</span>${sub || !again ? `<span class="sb${miss ? ' bad' : ''}">${esc(sub)}</span>` : ''}${again ? '' : `<span class="ms">${PLATS.map(p => mark(r, p)).join('')}</span>`}${more || lost ? `<span class="on1${again ? ' why' : ''}">${lost ? '<b>没找到正文</b>　' : ''}${esc(more)}</span>` : ''}</button></li>`;
}
const group = (head, l, k) => `<section>${head}<ul>${l.map(r => item(r, k)).join('')}</ul></section>`;
function drawList() {
  put(
    $('tabs'),
    TABS.map(
      ([k, n, f]) =>
        `<button type="button" id="tab-${k}" data-act="tab" data-k="${k}" aria-pressed="${prefs.tab === k}">${n} <small>${k === 'week' ? S.rows.reduce((m, r) => m + planOn(r).length, 0) : S.rows.filter(f).length}</small></button>`,
    ).join(''),
  );
  const q = S.q.trim().toLowerCase(),
    tab = TABS.find(t => t[0] === prefs.tab) || TABS[0];
  // 正看着草案时，后来查到的先不拿来换它，离开再回来才换
  const spot = prefs.tab === 'week' && !q ? 'w' + S.week : '';
  if (!spot || spot !== S.spot) S.known = new Map(S.texts);
  S.spot = spot;
  const hit = r =>
    !q ||
    [nameOf(r), r.p['主题'], r.p['体裁'], r.p['备注'], r.p['原文链接'], r.p['稿件状态'], r.p['一句话']].join(' ').toLowerCase().includes(q);
  let rows = S.rows.filter(r => (q ? true : tab[2]?.(r)) && hit(r)).sort((a, b) => (b.p['序号'] || 0) - (a.p['序号'] || 0));
  // 补发分几类，一次看一类
  const kinds = q || prefs.tab !== 'once' ? [] : ONCE.map(c => ({ ...c, l: rows.filter(r => onceOf(r) === c.n) })).filter(c => c.l.length);
  const cat = kinds.find(c => c.n === S.cat) || kinds.find(c => c.l.some(r => r.id === prefs.sel)) || kinds[0];
  put(
    $('cats'),
    kinds
      .map(
        (c, i) =>
          `<button type="button" id="cat-${i}" data-act="cat" data-k="${c.n}" aria-pressed="${c === cat}"${c.tip ? ` title="${c.tip}"` : ''}>${c.n} <small>${c.l.length}</small></button>`,
      )
      .join(''),
  );
  $('cats').hidden = !kinds.length;
  // 全部和存档，可以只看一个主题
  const many =
    !q && ['all', 'store'].includes(prefs.tab)
      ? [...TOPICS, ''].map(t => [t, rows.filter(r => (r.p['主题'] || '') === t).length]).filter(t => t[0] && t[1])
      : [];
  if (!many.some(t => t[0] === S.topic)) S.topic = '';
  put(
    $('topicOf'),
    `<option value="">全部主题</option>${many.map(([t, n]) => `<option value="${t}"${t === S.topic ? ' selected' : ''}>${t}　${n}</option>`).join('')}`,
  );
  $('topicOf').hidden = many.length < 2 || rows.length < 13; // 一眼看得完的，不用挑
  if (S.topic) rows = rows.filter(r => r.p['主题'] === S.topic);
  let h = '';
  if (!S.rows.length)
    h = `<div class="empty">${S.linking ? '正在连接你的 Notion 台账。' : mcp ? (S.loading ? '正在读台账。' : esc(S.fail || '台账里还没有稿子，在上面贴一个链接开始。')) : '这个页面要在 Claude 里打开，才能读写你的 Notion 台账。右边的排版现在就能用。'}</div>`;
  else if (prefs.tab === 'week' && !q) h = weekHTML();
  else if (!rows.length)
    h = q
      ? `<div class="empty">没有找到“${esc(S.q.trim())}”。</div>`
      : (prefs.tab === 'hand' ? planLine() + aheadLine() : '') +
        `<div class="empty">${{ store: '还没有存档的稿子。读完不想译、译完不想发的，点“存档”就到这里。', once: '没有等着补发的稿子。' }[prefs.tab] || '手上没有要处理的稿子。在上面贴一个链接，或者拖一份 PDF、截图进来。'}</div>`;
  else if (cat) {
    h =
      (S.fitState === 'bad' ? `<p class="none">${badFit()}${esc(S.fitFail)}</p>` : '') +
      group(
        '',
        [...cat.l].sort((x, y) => fit(x).rank - fit(y).rank),
        cat.k,
      );
  } else if (prefs.tab === 'hand' && !q)
    h =
      planLine() +
      GROUPS.map(([k, n]) => {
        const g = rows.filter(r => groupOf(r) === k);
        if (!g.length) return '';
        if (k === 'ready') g.sort((x, y) => ((planDay(x) || '9') < (planDay(y) || '9') ? -1 : 1));
        if (k !== 'need') return group(`<h3>${n} ${g.length}</h3>`, g);
        const on = prefs.unfold || g.some(r => r.id === prefs.sel),
          bar = `<button type="button" class="fold" data-act="fold" aria-expanded="${on}">${n} ${g.length}　${on ? '收起' : '展开'}</button>`;
        return on ? group(bar, g) : `<section data-u>${bar}</section>`;
      }).join('') +
      (aheadLine() && `<section data-u>${aheadLine()}</section>`);
  else h = group(q ? `<h3>找到 ${rows.length} 篇</h3>` : prefs.tab === 'store' ? '<h3>不发的都在这里，随时能拿回来</h3>' : '', rows);
  $('items').classList.toggle('duo', !!q || ['once', 'store', 'all'].includes(prefs.tab));
  put($('items'), h);
  fitList();
}

/* ---------- 翻页：先全排开量一遍，再一屏一页地摆 ---------- */
const WIDE = matchMedia('(min-width:1021px)'), // 列表和稿签并排
  TOUCH = matchMedia('(pointer:coarse)');
const PG = { at: 0, tops: [], pages: [], html: null, size: '' }; // tops：每一页的第一篇
let view = [innerWidth, innerHeight];
function fitList() {
  const box = $('items'),
    nav = $('pager'),
    list = $('list'),
    main = list.parentElement,
    units = [...box.querySelectorAll('section > ul > li, section[data-u]')],
    idOf = i => units[i]?.querySelector('.it')?.dataset.id || '',
    pageOf = id => (id ? PG.pages.findIndex(p => p.rows.some(i => idOf(i) === id)) : -1);
  const rect = el => el.getBoundingClientRect(),
    // 列表离页面顶上多远。提示写成两行时不算多出来的那一行，免得跟着跳
    from = rect(main).top + scrollY + parseFloat(getComputedStyle(main).paddingTop) - Math.max(0, $('hint').offsetHeight - 24);
  document.documentElement.style.setProperty('--lt', Math.round(from) + 'px');
  if (!units.length) {
    nav.hidden = true;
    box.style.minHeight = '';
    list.classList.add('scrolls');
    PG.html = null;
    S.show = '';
    return;
  }
  if (!box.clientWidth) {
    PG.html = null; // 窄屏正看着稿子，列表没有摆出来，回来再量
    return;
  }
  // 宽度看列表的外框：里头的宽度，有没有滚动条不一样
  const size = [...view, list.offsetWidth, Math.round(from)].join(),
    sized = PG.size !== size;
  if (sized || PG.html !== box._html) {
    const was = list.scrollTop;
    list.classList.add('sizing');
    for (const el of box.querySelectorAll('section,li')) el.hidden = false;
    box.style.minHeight = '';
    const first = rect(box.querySelector('section')).top,
      top = from - 3 + first - rect(list).top, // 3 是列表四周让给焦点框的边
      bar = TOUCH.matches ? 54 : 44, // 翻页的那一行
      least = 300, // 窗口再矮，也至少放四五篇
      room = Math.max(least, view[1] - top - 13),
      heads = new Map();
    const rows = units.map(el => {
      const s = el.closest('section'),
        ul = s.querySelector('ul'),
        r = rect(el);
      if (!heads.has(s)) heads.set(s, ul ? rect(s).height - rect(ul).height : 0);
      return { s, y: Math.round(r.top), h: r.height, head: heads.get(s) };
    });
    const whole = split(rows, room);
    PG.pages = whole.length > 1 ? split(rows, Math.max(least, room - bar)) : whole;
    const tall = Math.max(...PG.pages.map(p => p.h)),
      paged = PG.pages.length > 1;
    // 最后一页短一些，翻页的钮也不挪地方
    if (paged) box.style.minHeight = Math.ceil(first - rect(box).top + tall) + 'px';
    // 窗口太矮，四五篇也放不下的时候，才在列表里头滚
    list.classList.toggle('scrolls', tall + (paged ? bar : 0) > view[1] - top);
    if (sized) PG.at = Math.max(PG.at && pageOf(PG.tops[PG.at]), 0); // 窗口大小变了，原来那一页的第一篇还在眼前
    PG.tops = PG.pages.map(p => idOf(p.rows[0]));
    PG.html = box._html;
    PG.size = size;
    list.classList.remove('sizing');
    list.scrollTop = was;
  }
  const n = PG.pages.length,
    shown = pageOf(S.show);
  S.show = '';
  PG.at = Math.min(shown < 0 ? PG.at : shown, n - 1);
  const on = new Set(PG.pages[PG.at].rows);
  units.forEach((el, i) => {
    el.hidden = !on.has(i);
  });
  for (const s of box.querySelectorAll('section:not([data-u])')) s.hidden = !s.querySelector('li:not([hidden])');
  const btn = (i, id, name, text, more = '') =>
    `<button type="button" id="pg-${id}" data-act="turn" data-n="${i}" aria-label="${name}"${more}>${text}</button>`;
  put(
    nav,
    n < 2
      ? ''
      : btn(PG.at - 1, 'prev', '上一页', '<i></i>', PG.at ? '' : ' disabled') +
          numbers(n, PG.at)
            .map(i => (i < 0 ? '<span>…</span>' : btn(i, i, `第 ${i + 1} 页`, i + 1, i === PG.at ? ' aria-current="page"' : '')))
            .join('') +
          btn(PG.at + 1, 'next', '下一页', '<i class="r"></i>', PG.at < n - 1 ? '' : ' disabled'),
  );
  nav.hidden = n < 2;
  browse(
    prefs.tab === 'once' && !S.q.trim()
      ? PG.pages[PG.at].rows.map(i => rowOf(idOf(i))).filter(r => r && !bodyAt(r) && onceOf(r) !== '不用再发')
      : [],
  );
}
addEventListener('resize', () => {
  // 手机上地址栏一收、键盘一弹，高度就变，不跟着重排
  if (TOUCH.matches && innerWidth === view[0]) return;
  view = [innerWidth, innerHeight];
  fitList();
});
// 列表收起又摆出来、上面那一格被拉高，都再量一次
let lastBox = '';
const remeasure = new ResizeObserver(() => {
  const w = $('tabs').clientWidth,
    v = w + ' ' + $('add').offsetHeight;
  if (v === lastBox) return;
  lastBox = v;
  if (w) fitList();
});
for (const k of ['tabs', 'add']) remeasure.observe($(k));

/* ---------- 画：稿签 ---------- */
const pick = (id, list, v, none) =>
  `<select id="${id}"><option value="">${none}</option>${list.map(x => `<option${x === v ? ' selected' : ''}>${x}</option>`).join('')}</select>`;
function sentLine(r) {
  if (!r) return '';
  const d = doneOn(r),
    p = planOn(r)[0];
  if (stored(r)) return d.length ? '发过，也存档了' : '存档了';
  if (d.length) return d.map(x => x.n).join('、') + ' 发过了';
  return p ? `${p.n} ${dateOf(r, p.k) ? dayText(dateOf(r, p.k)) + '发' : '要发'}` : '还没发';
}
// 发过一个平台的旧稿，写明还适合发到哪里
function adviceOf(r) {
  if (stored(r) || stOf(r, 'md') === '已发布' || !doneOn(r).length || S.fitState === 'wait') return '';
  const f = fit(r),
    n = nums.why(r, 'md');
  if (!f.why && !n) return '';
  return `<p class="sug"><b>${f.md ? `Medium：${esc(f.mdText)}` : f.ss > 1 ? 'Substack：写短评' : '不用再发'}</b><span>${esc(lines(f.why, n))}</span>${web(f.old) ? `<a href="${esc(f.old)}" target="_blank" rel="noopener">看旧稿</a>` : ''}</p>`;
}
function drawHead() {
  const r = cur(),
    id = docId(),
    p = work.pairOf(id),
    doc = docNow();
  if (!r) {
    put($('head'), `<h2>${doc ? '没有记进台账的稿子' : S.rows.length ? '在左边挑一篇，或者在上面放进新的' : '从读到发，三步'}</h2>`);
    return;
  }
  const src = r.p['原文链接'],
    page = r.p['译稿页'],
    busy = S.jobs.has(id),
    btn = (a, t, on = true) => (on ? `<button type="button" data-act="${a}">${t}</button>` : '');
  put(
    $('head'),
    `<div class="line"><textarea id="name" rows="1" aria-label="稿件名字">${esc(nameOf(r))}</textarea>
    <div class="acts"><button type="button" class="quiet del" data-act="del">删除</button><details class="more" id="more"><summary class="b quiet">更多</summary><div class="menu">
      <label>主题${pick('topic', TOPICS, r.p['主题'], '空着')}</label><label>体裁${pick('kind', KINDS, r.p['体裁'], '空着')}</label><label>状态${pick('state', STATES, r.p['稿件状态'], '空着')}</label>${work.tier()}<hr>
      ${btn('reread', p?.view ? '重新解读' : '补一份解读', p && !busy)}${btn('review', '换个模型再对读一遍', p && !busy && Object.keys(p.zh).length)}${btn('lay', '重拟标题、摘要和小标题', p && doc && !busy)}${btn('resrc', p ? '换一份原文，从头来' : '放进原文，从头来', !busy && (p || !work.fresh(r)))}${btn('swap', '换一份排版文件', doc)}${btn('read', '从台账重新读这篇')}${btn('prompt', '复制翻译指令，到对话里译')}${btn('big', '放大看', p || doc)}<hr>
      <a class="b" href="${pageURL(r)}" target="_blank" rel="noopener">在 Notion 打开这一行</a>${web(page) ? `<a class="b" href="${esc(page)}" target="_blank" rel="noopener">打开译稿页</a>` : ''}</div></details></div></div>
  <div class="facts">${web(src) ? `<a href="${esc(src)}" target="_blank" rel="noopener">原文 ${esc(new URL(src).hostname.replace(/^www\./, ''))}</a>` : '<input id="src" type="url" placeholder="贴原文链接，没有就空着" aria-label="原文链接">'}${[
    r.p['主题'],
    r.p['体裁'],
    r.p['备注'],
  ]
    .filter(Boolean)
    .map(t => `<span>${esc(t)}</span>`)
    .join(
      '',
    )}${stored(r) ? '<span class="chip">存档</span><button type="button" data-act="unstore">拿回手上</button>' : ''}<span id="said" role="status"></span></div>
  ${adviceOf(r)}${needs(r)
    .map(
      n =>
        `<div class="need"><span>${esc(n)}</span><button type="button" data-act="need" data-k="${esc(n)}" data-ok="1">补好了</button><button type="button" class="quiet" data-act="need" data-k="${esc(n)}">不用补</button></div>`,
    )
    .join('')}`,
  );
  const t = $('name');
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 2 + 'px';
  drawSaid();
}
function draw() {
  drawSync();
  drawList();
  drawHead();
  work.drawNav(docId());
  if (!$('lay').hidden) drawSheet();
}

/* ---------- 发布这一步：平台、逐项复制、记发布 ---------- */
let conv = null;
const sizeOf = t => {
  const s = t
    .replace(/^\[(配图|编辑提示|分隔|出处|栏目|信息|书名说明|题注)\].*$/gm, '')
    .replace(/^\[[^\]\s]{1,6}\]\s?|^## |^> /gm, '')
    .replace(/\]\([^)]*\)/g, '');
  return (s.match(/[\u3400-\u9fff]|[A-Za-z0-9][A-Za-z0-9.,'’-]*/g) || []).length;
}; // 汉字一个算一个，西文一个词算一个
const coverOf = doc => {
  const l = [doc?.cover?.src, ...P.figures(doc?.text).map(f => doc.art.get(f.no)?.src)];
  return l.find(u => /^data:/.test(u || '')) || '';
};
function drawSheet() {
  const r = cur(),
    id = docId(),
    doc = docNow(),
    p = PL[prefs.plat],
    shelf = stored(r);
  $('plats').hidden = shelf || (!r && !doc);
  if (shelf) {
    const sent = doneOn(r)
      .map(x => x.n)
      .join('、');
    put(
      $('sheet'),
      `<div class="shelf"><p><b>${sent ? `${sent} 发过，别的不发了` : '存档了，没有发布'}</b><span>${[work.pairOf(id)?.view && '解读', work.pairOf(id) && '原文', doc && '译文和排版', doc && P.figures(doc.text).length && '配图'].filter(Boolean).join('、') || '这一行'}都在 Notion 里，换电脑也能看。</span></p><a class="b" href="${pageURL(r)}" target="_blank" rel="noopener">在 Notion 里看</a><button type="button" data-act="unstore">拿回来发布</button></div>`,
    );
    put($('tools'), '');
    drawSaid();
    return;
  }
  put(
    $('plats'),
    PLATS.map(q => {
      const s = r ? stOf(r, q.k) : '',
        d = r ? dateOf(r, q.k) : '';
      return `<button type="button" data-act="plat" data-k="${q.k}" aria-pressed="${prefs.plat === q.k}">${r ? mark(r, q) : `<span class="mk none">${q.m}</span>`}<span><b>${q.n}</b><small>${s === '已发布' ? (d ? dayText(d) + '发布' : '发过了') + (r && nums.readOf(r, q.k) ? `，${nums.readOf(r, q.k).read.toLocaleString()} 人读` : '') : s === '要发' ? (d ? dayText(d) + '要发' : '要发') : s === '不发' ? '不发' : '还没发'}</small></span></button>`;
    }).join(''),
  );
  const key = k => `${id}:${p.k}:${k}`,
    main = [
      ...(p.k === 'md' ? p.parts.filter(x => x[0] === 'full') : p.parts),
      ...(p.k !== 'gz' && doc?.cover?.src ? [['cover', '封面']] : []),
    ],
    rest = p.k === 'md' ? p.parts.filter(x => x[0] !== 'full') : [];
  const next = main.find(
      ([k]) => k !== 'cover' && !S.copied.has(key(k)) && (k === 'full' || doc?.[k === 'body' ? 'text' : k]?.trim()),
    )?.[0],
    done = r && stOf(r, p.k) === '已发布';
  const pics = doc ? (doc.text.match(/^\[配图\]/gm) || []).length : 0,
    gap = pics ? P.figures(doc.text).filter(f => P.isGone(work.keyOf(id, f)) && !/^data:/.test(doc.art.get(f.no)?.src || '')).length : 0,
    dig = doc?.digest.trim().length || 0;
  const lack =
    !doc || dig
      ? ''
      : S.digging.has(id)
        ? `<small>正在拟${p.k === 'gz' ? '摘要' : '副标题'}</small>`
        : work.ready()
          ? `<button type="button" class="quiet" data-act="digest">请 Claude 拟一段${p.k === 'gz' ? '摘要' : '副标题'}</button>`
          : '';
  const cell = k =>
    k === 'title'
      ? `<textarea id="t-title" rows="1" aria-label="标题">${esc(doc.title)}</textarea>${work.titlesOf(id, doc.title).length ? '<button type="button" class="quiet" data-act="alts">换一个</button>' : ''}${
          S.alts === id
            ? `<div class="alts">${work
                .titlesOf(id, doc.title)
                .map(t => `<button type="button" data-act="title" data-t="${esc(t)}">${esc(t)}</button>`)
                .join('')}</div>`
            : ''
        }`
      : k === 'digest'
        ? `<textarea id="t-digest" rows="2" aria-label="摘要">${esc(doc.digest)}</textarea>${lack || `<small${p.k === 'gz' && dig > 120 ? ' class="bad"' : ''}>${dig}${p.k === 'gz' ? '/120' : ''} 字</small>`}`
        : k === 'url'
          ? web(doc.url)
            ? `<span>${esc(doc.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70))}${doc.url.length > 84 ? '…' : ''}</span>`
            : '<small>没有链接，这一项空着</small>'
          : `<span>${sizeOf(doc.text).toLocaleString()} 字${pics ? `，${pics} 张配图` : ''}${gap ? `，其中 ${gap} 张还空着` : ''}${k === 'full' ? (dig ? '，带标题和副标题' : '，带标题，还没有副标题') : ''}</span>${k === 'full' ? (dig ? `<small class="dg">${esc(doc.digest)}</small>` : lack) : ''}`;
  const cover = !doc ? '' : p.k === 'gz' ? coverOf(doc) : doc.cover?.src || '';
  const line = ([k, n]) =>
    k === 'cover'
      ? `<li><b>${n}</b><div>${cover ? `<img class="th" data-cover="${cover.length}" alt=""><small>${doc.cover ? '你选的封面' : '用第一张配图'}，${{ gz: '上传后在后台裁', md: '粘贴带不过去，存下来传到副标题下面' }[p.k] || '粘贴带不过去，存下来再上传'}</small>` : '<small>没有配图，封面要自己找一张</small>'}</div><button type="button" data-act="figsave" data-no="cover"${cover ? '' : ' disabled'}>存到电脑</button></li>`
      : `<li><b>${n}</b><div>${cell(k)}</div>${copyBtn(k, S.copied.has(key(k)) ? '复制过了' : '复制')}</li>`;
  const copyBtn = (k, t) =>
    `<button type="button" data-act="copy" data-k="${k}" class="${S.copied.has(key(k)) ? 'ok' : next === k && !done ? 'go' : ''}"${(k === 'url' ? web(doc.url) : k === 'title' || k === 'digest' ? doc[k].trim() : doc.text.trim()) ? '' : ' disabled'}>${t}</button>`;
  const list = doc
    ? `<ol class="copy">${main.map(line).join('')}</ol>${rest.length ? `<details class="other"${S.parts === id ? ' open' : ''}><summary>改标题和副标题，或者分开复制</summary><ol class="copy">${rest.map(line).join('')}</ol></details>` : ''}`
    : '';
  const s = r ? stOf(r, p.k) : '',
    d = r ? dateOf(r, p.k) : '',
    l = r?.p[p.ln] || '',
    when = `<input type="date" id="d-${p.k}" value="${d}" aria-label="${p.s}${s === '已发布' ? '发布日期' : '打算发的日期'}">`,
    link = `<input type="url" id="l-${p.k}" value="${esc(l)}" placeholder="${s === '已发布' ? '贴文章链接，不记得可以空着' : '发好了？直接贴文章链接'}" aria-label="${p.s}文章链接">`;
  const rec = !r
    ? `<a class="b" href="${p.open}" target="_blank" rel="noopener">${p.go}</a><span>没有挑稿件，发布记不进台账</span>`
    : s === '已发布'
      ? `<span>已发布</span>${when}${link}${web(l) ? `<a class="b" href="${esc(l)}" target="_blank" rel="noopener">打开文章</a>` : ''}<button type="button" class="quiet" data-act="clear" data-k="${p.k}">撤回这条记录</button>${nextOf(r.id) ? '<button type="button" class="end" data-act="next">看下一篇</button>' : ''}`
      : `<a class="b" href="${p.open}" target="_blank" rel="noopener">${p.go}</a>${link}<button type="button" class="${doc && !next ? 'go' : ''}" data-act="done" data-k="${p.k}">记为已发布</button>
      ${s === '不发' ? `<span>记了${p.s}不发</span><button type="button" class="quiet" data-act="clear" data-k="${p.k}">改回来</button>` : `<details${s === '要发' ? ' open' : ''}><summary>改天发</summary><div>排到 ${when}<button type="button" data-act="on" data-k="${p.k}" data-n="1">明天</button>${s === '要发' ? `<button type="button" class="quiet" data-act="clear" data-k="${p.k}">不排了</button>` : ''}<button type="button" class="quiet" data-act="skip" data-k="${p.k}">${p.s}不发，别的平台发</button></div></details>`}<button type="button" class="end" data-act="store">不发了，存档</button>`;
  // 还没到日子的，先说清现在不用做什么
  const ahead =
    s === '要发' && d > today()
      ? `<p class="sug"><b>${dayText(d)}发${gapTo(p.s)}</b><span>到那天打开，它摆在最前面${!doc && ['file', 'page'].includes(bodyAt(r)) ? '，稿子也取好了' : ''}。现在不用做什么。</span></p>`
      : '';
  put($('sheet'), ahead + list + `<div class="rec">${rec}</div>`);
  // 往下读的时候，“预览”那一行停在最上面，带着同样的几个按钮
  put(
    $('tools'),
    !doc
      ? ''
      : (p.k === 'md' ? '' : '复制') +
          main
            .filter(([k]) => k !== 'cover')
            .map(([k, n]) => copyBtn(k, (p.k === 'md' ? '复制' : '') + n + (S.copied.has(key(k)) ? ' ✓' : '')))
            .join('') +
          `<a class="b" href="${p.open}" target="_blank" rel="noopener">${p.go}</a>`,
  );
  const th = $('sheet').querySelector('[data-cover]');
  if (th && !th.src) th.src = cover;
  drawSaid();
}
function drawWarn(doc) {
  const p = PL[prefs.plat],
    w = [];
  if (p.k === 'gz') {
    if (doc.title.trim().length > 64) w.push(`标题 ${doc.title.trim().length} 字，公众号最多 64 字。`);
  } else if (conv) {
    const link = conv.figures - conv.manual.length;
    if (conv.manual.length) w.push(`配图 ${esc(conv.manual.join('、'))} 没有原刊链接。${p.s}会丢掉内嵌的图，粘贴后在标记的位置手动上传。`);
    if (link > 0) w.push(`${link} 张配图用原刊链接，粘贴后数一遍有没有缺。`);
    if (conv.captions.length)
      w.push(
        `要把图注贴进图片说明栏：${conv.captions.map((c, i) => `<button type="button" data-act="cap" data-n="${i}">复制图注 ${esc(c.id)}</button>`).join('')}`,
      );
    if (conv.videos) w.push(`有 ${conv.videos} 处要插视频，正文里留了位置。`);
    if (conv.unknown.length) w.push(`这些标记没认出来，照原样放进正文了：${conv.unknown.map(x => '［' + esc(x) + '］').join('')}`);
  }
  put($('warn'), w.map(x => `<li>${x}</li>`).join(''));
  $('warn').hidden = !w.length || stored(cur());
}

/* ---------- 配图：看得见哪张在、哪张没取到，能补、能换、能挪 ---------- */
function drawFigs() {
  const el = $('figs'),
    id = docId(),
    doc = docNow(),
    r = cur(),
    p = work.pairOf(id);
  if (!doc || $('lay').hidden || $('work').hidden || stored(r)) {
    el.hidden = true;
    return;
  }
  const figs = P.figures(doc.text),
    off = work.spare(id),
    lost = work.lostOf(id),
    busy = S.busy.has(id) || S.jobs.get(id)?.step === 'pic',
    url = doc.url || r?.p['原文链接'],
    has = no => /^data:/.test(doc.art.get(no)?.src || ''),
    gone = no => P.isGone(work.keyOf(id, { no, url: '' })),
    bad = figs.filter(f => !has(f.no));
  const b = (act, t, more = '', c = 'quiet') => `<button type="button" class="${c}" data-act="${act}" ${more}>${t}</button>`;
  const card = f => {
    const ok = has(f.no),
      at = p && Object.keys(p.zh).length ? P.placeOf(p, doc.text, f.no) : '';
    return `<li><div class="ph${ok ? '' : ' no'}">${ok ? `<img data-art="${f.no}" data-v="${doc.art.get(f.no).src.length}" alt="">` : `<span>${gone(f.no) ? P.GONE + '。截个图补上，或者拿掉' : busy ? '正在取图' : esc(lost.get(f.no) || '还没有取')}</span>`}</div>
    <textarea data-fig="cap" data-no="${f.no}" rows="2" aria-label="第 ${Number(f.no)} 张图的图注" placeholder="图注，可以空着">${esc(f.caps.join('\n'))}</textarea>${at === '' ? '' : `<label>放在第 <input type="number" inputmode="numeric" min="0" data-fig="at" data-no="${f.no}" value="${at}"> 段后面</label>`}
    <div class="fa">${ok ? b('figsave', '存到电脑', `data-no="${f.no}"`) : gone(f.no) ? '' : b('figtry', '再取一次', `data-no="${f.no}"${busy ? ' disabled' : ''}`)}${b('figswap', ok ? '换一张' : '选文件补上', `data-no="${f.no}"`)}${b('figout', '拿掉', `data-no="${f.no}"`)}</div></li>`;
  };
  const extra = v =>
    `<li><div class="ph no">${S.art.get(id)?.has(v.img) ? `<img data-key="${esc(v.img)}" alt="">` : `<span>原文里有这张，没放进来<small>${esc(P.fileOf(v.img))}</small></span>`}</div><div class="fa">${b('figin', '放进去', `data-id="${v.id}"`, '')}</div></li>`;
  const none = !figs.length && !off.length,
    less = !figs.some(f => has(f.no)) && store.get('lack', {})[id],
    title = none
      ? less
        ? '配图没有带过来'
        : '没有配图'
      : figs.length
        ? `配图 ${figs.length} 张${bad.length && !busy ? `，${bad.length} 张没取到` : ''}`
        : '配图还没放进来',
    open = none || bad.length || off.length ? true : prefs.figs !== false;
  el.hidden = false;
  if (none && !less)
    return put(
      el,
      `<div class="bare"><b>没有配图</b>${b('figadd', '加一张图', '', '')}${web(url) && !busy ? b('hunt', '到原网页找') : ''}</div>`,
    );
  put(
    el,
    `<details${open ? ' open' : ''}><summary>${title}</summary>${figs.length + off.length ? `<ol>${[...bad, ...figs.filter(f => has(f.no))].map(card).join('')}${off.map(extra).join('')}</ol>` : ''}${less ? `<p class="tip">${esc(less)}</p>` : ''}<div class="lead">${less ? `<a class="b" href="${esc(r.p['译稿页'])}" target="_blank" rel="noopener">打开译稿页</a><button type="button" data-act="file">选排版文件</button>` : ''}${b('figadd', '加一张图', '', '')}${web(url) && !busy && (none || !off.length) ? b('hunt', none ? '到原网页找' : '到原网页再找找') : ''}${bad.filter(f => !gone(f.no)).length > 1 && !busy ? b('figtry', '没取到的都再取一次') : ''}</div></details>`,
  );
  for (const im of el.querySelectorAll('img'))
    if (!im.src) im.src = im.dataset.art ? doc.art.get(im.dataset.art).src : S.art.get(id).get(im.dataset.key);
}
// 选来的图片：太大的先缩小，动图照原样
async function readPic(f) {
  const src = await new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = no;
    r.readAsDataURL(f);
  });
  if (/gif/.test(f.type)) return src;
  const im = new Image();
  im.src = src;
  await im.decode();
  const k = Math.min(1, 2000 / im.naturalWidth);
  if (k === 1 && src.length < 2.2e6) return src;
  const c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k);
  c.height = Math.round(im.naturalHeight * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}
const newKey = () => 'local:u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
async function addPics(files) {
  const id = docId(),
    doc = docNow(),
    p = work.pairOf(id),
    l = files.filter(f => /^image\//.test(f.type));
  if (!doc || !l.length) return;
  pull();
  let text = doc.text;
  const art = await work.artOf(id),
    was = doc.text;
  for (const f of l) {
    let src;
    try {
      src = await readPic(f);
    } catch {
      toast(`${f.name} 打不开。`);
      continue;
    }
    const key = newKey(),
      no = P.nextNo(text, p?.pics?.length || 0);
    let at = P.topLine(text);
    for (const g of P.figures(text)) if (g.at === at) at = g.end + 1;
    art.set(p ? key : '#' + no, src);
    doc.art.set(no, { src, alt: '' });
    text = P.addFigure(text, at, { no });
    if (p) {
      (p.pics ||= [])[Number(no) - 1] = key;
      let i = 0;
      while (p.blocks[i]?.k === 'pic' || p.blocks[i]?.k === 'cap' || p.blocks[i]?.x) i++;
      p.blocks.splice(i, 0, { id: Math.max(...p.blocks.map(b => b.id)) + 1, k: 'pic', t: '', img: key, u: 1 });
      work.savePair(id);
    }
  }
  work.saveArt(id);
  setText(id, text);
  work.bring(id).catch(() => {});
  if (text !== was) toast('放在正文最前面了，改“放在第几段后面”能挪。');
}
async function swapPic(no, f) {
  const id = docId(),
    doc = docNow(),
    p = work.pairOf(id);
  if (!f || !doc) return;
  let src;
  try {
    src = await readPic(f);
  } catch {
    return toast(`${f.name} 打不开。`);
  }
  pull();
  const art = await work.artOf(id),
    old = work.keyOf(id, { no, url: '' }),
    key = p ? newKey() : '#' + no;
  art.set(key, src);
  if (p) {
    const b = p.blocks.find(v => v.k === 'pic' && v.img === old);
    if (b) {
      b.img = key;
      b.u = 1;
    }
    (p.pics ||= [])[Number(no) - 1] = key;
    work.savePair(id);
  }
  doc.art.set(no, { src, alt: doc.art.get(no)?.alt || '' });
  work.lostOf(id).delete(no);
  work.again(id, no);
  work.saveArt(id);
  const t = P.editFigure(doc.text, no, { url: '' });
  if (t === doc.text) reset(id);
  else setText(id, t);
  doc.dirty = true;
  draftOut(id);
  work.bring(id).catch(() => {});
  toast('换好了。');
}
// 拿掉、挪动都能撤销：先记下稿子和对读稿原来的样子
function figEdit(label, fn) {
  const id = docId(),
    doc = docNow(),
    p = work.pairOf(id);
  pull();
  const was = doc.text,
    blocks = p && JSON.stringify(p.blocks);
  if (fn(id, doc, p) === false) return;
  if (p) work.savePair(id);
  toast(label, () => {
    if (p) {
      p.blocks = JSON.parse(blocks);
      work.savePair(id);
    }
    setText(id, was);
    drawDraft();
  });
}
const capsAfter = (p, i) => {
  let j = i + 1;
  while (p.blocks[j]?.k === 'cap') j++;
  return j;
};
const figAct = {
  figout({ no }) {
    figEdit('这张图拿掉了，随时能放回去。', (id, doc, p) => {
      const b = p?.blocks.find(v => v.k === 'pic' && v.img === work.keyOf(id, { no, url: '' }));
      if (b)
        for (const v of p.blocks.slice(p.blocks.indexOf(b), capsAfter(p, p.blocks.indexOf(b)))) Object.assign(v, { x: 1, u: 1, off: 1 });
      setText(id, P.dropFigure(doc.text, no));
    });
  },
  figswap({ no }) {
    S.figTo = no;
    $('pic').click();
  },
  figadd() {
    S.figTo = '';
    $('pic').click();
  },
  async figsave({ no }) {
    const doc = docNow(),
      src = no === 'cover' ? coverOf(doc) : doc.art.get(no)?.src;
    if (!/^data:/.test(src || '')) return toast('这张图还没取到。');
    const type = src.slice(5, src.indexOf(';')),
      s = atob(src.slice(src.indexOf(',') + 1));
    save(
      `${no === 'cover' ? '封面' : '配图 ' + no}.${{ 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' }[type] || 'jpg'}`,
      new Blob([Uint8Array.from(s, c => c.charCodeAt(0))], { type }),
    );
  },
};
function figInput(t) {
  const no = t.dataset.no;
  if (t.dataset.fig === 'cap') {
    const id = docId(),
      doc = docNow(),
      caps = t.value
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);
    pull();
    setText(id, P.editFigure(doc.text, no, { caps }));
    return;
  }
  const n = Math.max(0, Math.round(Number(t.value) || 0));
  figEdit(n ? `挪到第 ${n} 段后面了。` : '挪到正文最前面了。', (id, doc, p) => {
    const f = P.figures(doc.text).find(v => v.no === no),
      rest = P.dropFigure(doc.text, no),
      at = P.after(p, rest, n);
    if (at < 0) {
      toast(`第 ${n} 段没有收进来，或者没有译文。段号看“对读”。`);
      drawFigs();
      return false;
    }
    const b = p.blocks.find(v => v.k === 'pic' && v.img === work.keyOf(id, { no, url: '' }));
    if (b) {
      const i = p.blocks.indexOf(b),
        g = p.blocks.splice(i, capsAfter(p, i) - i),
        k = n ? p.blocks.findIndex(v => v.id === n) + 1 : 0;
      p.blocks.splice(k, 0, ...g);
    }
    setText(id, P.addFigure(rest, at, f));
  });
}

/* ---------- 稿子：读进来、放进模板、转成别的版本 ---------- */
const LOOSE = 'loose';
const docId = () => cur()?.id || LOOSE;
const docNow = () => S.docs.get(docId());
const blankDoc = () => ({ title: '', digest: '', url: '', text: '', art: new Map(), cover: null, opts: {}, books: '' });
const okImg = s => /^(data:image\/(png|jpe?g|gif|webp|apng);base64,|https:\/\/)/i.test(s || '');

// 排版文件和模板的字段一样，这里只取文字和图片，文件里的脚本不运行
function readFields(d) {
  const val = k => {
    const e = d.getElementById(k);
    return e ? (e.value ?? e.getAttribute('value') ?? e.textContent ?? '') : '';
  };
  const doc = {
    ...blankDoc(),
    title: val('title'),
    digest: val('digest'),
    url: val('url') || val('origin'),
    text: val('edit').replace(/\r/g, ''),
  };
  const box = k => {
    const e = d.getElementById(k);
    return e?.content || e;
  };
  for (const im of [
    ...(d.getElementById('out')?.querySelectorAll('img[data-art]') || []),
    ...(box('artStore')?.querySelectorAll('img[data-art]') || []),
  ]) {
    const src = im.getAttribute('src');
    if (okImg(src) && /^\d{1,6}$/.test(im.dataset.art) && !doc.art.has(im.dataset.art))
      doc.art.set(im.dataset.art, { src, alt: im.getAttribute('alt') || '' });
  }
  const c = d.getElementById('out')?.querySelector('img:not([data-art])') || box('storedPhoto')?.querySelector('img');
  if (c && okImg(c.getAttribute('src')))
    doc.cover = {
      src: c.getAttribute('src'),
      alt: c.getAttribute('alt') || '',
      frames: d.getElementById('storedPhoto')?.dataset.frames || '',
    };
  try {
    const b = JSON.parse(d.getElementById('bookData')?.textContent || '');
    if (Array.isArray(b?.books) && b.books.length) doc.books = JSON.stringify(b).replace(/</g, '\\u003c');
  } catch {
    /* 没有书单就空着 */
  }
  for (const k of ['heads', 'notes', 'bookTitles', 'usePic', 'showArt']) {
    const e = d.getElementById(k);
    if (e) doc.opts[k] = d.defaultView ? e.checked : e.hasAttribute('checked');
  }
  return doc;
}
// 不是用模板做的网页，只取标题和段落
function readPlain(d) {
  const root = d.querySelector('article') || d.querySelector('main') || d.body,
    doc = blankDoc(),
    out = [];
  const line = el => {
    const c = el.cloneNode(true);
    c.querySelectorAll('script,style,button').forEach(x => x.remove());
    c.querySelectorAll('a[href^="http"]').forEach(a => a.replaceWith(`[${a.textContent.trim()}](${a.getAttribute('href')})`));
    c.querySelectorAll('strong,b').forEach(b => b.replaceWith(`**${b.textContent.trim()}**`));
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  for (const el of root.querySelectorAll('h1,h2,h3,h4,p,blockquote,li,figcaption')) {
    if (el.parentElement.closest('blockquote,li,figcaption') || el.closest('nav,header,footer,button')) continue;
    const t = line(el),
      tag = el.tagName;
    if (!t) continue;
    if (tag === 'H1' && !doc.title) doc.title = t;
    else if (tag === 'H4' && !doc.digest && !out.length) doc.digest = t;
    else
      out.push(
        tag[0] === 'H' ? '## ' + t : tag === 'BLOCKQUOTE' ? '> ' + t : tag === 'FIGCAPTION' ? '[注释] ' + t : tag === 'LI' ? '· ' + t : t,
      );
  }
  doc.text = out.join('\n');
  return doc;
}
function readAny(text) {
  if (/<(html|body|textarea|article|p|h1)[\s>]/i.test(text)) {
    const d = new DOMParser().parseFromString(text, 'text/html');
    if (d.getElementById('edit')) return { doc: readFields(d) };
    return { doc: readPlain(d), note: '这份文件不是用你的公众号模板做的，只取了文字，版式要重看一遍。' };
  }
  return { doc: { ...blankDoc(), ...unpack(text) } };
}
const recopy = (id, ...ks) => {
  for (const k of [...S.copied]) if (k.startsWith(id + ':') && (!ks.length || ks.includes(k.split(':')[2]))) S.copied.delete(k);
};
function setText(id, text) {
  const doc = S.docs.get(id);
  if (!doc || doc.text === text) return;
  doc.text = text;
  doc.dirty = true;
  recopy(id, 'body', 'full');
  draftOut(id);
  reset(id);
}
function take(id, doc, note) {
  doc.text = doc.text.split('\n').map(unnest).join('\n');
  S.docs.set(id, Object.assign(doc, { dirty: true }));
  lack(id);
  draftOut(id);
  S.stage.set(id, 'lay');
  recopy(id);
  frameFor = null;
  draw();
  drawDraft();
  work.adopt(id, doc);
  toast(note || '稿子放好了，三个版本都能看。');
}
const draftOut = id => {
  const d = S.docs.get(id);
  if (d) {
    store.set('draft:' + id, { at: Date.now(), body: pack(d) });
    if (d.dirty) touch(id);
  }
};

const SHIM = `(()=>{const P=parent,made=new Map(),make=URL.createObjectURL.bind(URL),tell=d=>P.postMessage(d,'*');
URL.createObjectURL=b=>{const u=make(b);made.set(u,b);return u};
const click=HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click=function(){if(!this.download)return click.call(this);const b=made.get(this.href);tell({desk:'save',name:this.download,blob:b||null,href:b?'':this.href})};
let last='',at=0;window.confirm=m=>{const n=Date.now();if(m===last&&n-at<8000){last='';return true}last=m;at=n;tell({desk:'say',text:m+' 要继续就再点一次。'});return false};
window.alert=m=>tell({desk:'say',text:String(m)});window.prompt=()=>null})()`;
const SKIN =
  'header{display:none!important}#new,#readLink,#editLink{display:none!important}main{padding-top:14px!important}#editArea,article{scroll-margin-top:0!important}html.lite #editArea,html.lite article>.sub>strong,html.lite #width{display:none!important}html.lite,html.lite body{height:auto!important;min-height:0!important;overflow:hidden!important}html.lite main{display:block!important;max-width:820px!important;padding-top:10px!important}html.lite article{display:block!important;margin:0!important;height:auto!important;min-height:0!important}html.lite #view{height:auto!important;overflow:visible!important}html.lite #paper{min-height:0!important}html.lite #out img{pointer-events:none}@media(min-width:861px){html:not(.lite) main{max-width:none!important;padding-block:12px!important}html:not(.lite) #editArea:not(:has(#workReview[open])),html:not(.lite) article{height:calc(100dvh - 24px)!important;min-height:560px!important}html:not(.lite) #digest{height:auto!important;min-height:64px!important;max-height:90px;field-sizing:content}html:not(.lite) #note{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0}}@media(max-width:860px){html:not(.lite) article{order:1!important}}html.lite article>.sub{justify-content:flex-end}html.lite #paper{max-width:677px!important}';
let template = null,
  frameFor = null,
  frameTimer;
const frame = () => $('gz').querySelector('iframe');
const tuning = () => !!S.tune && prefs.plat === 'gz';
// 公众号那一版在框里。框跟着正文长高，整页只有一条滚动条。改版式时占满窗口，不用量
const grow = () => {
  const f = frame(),
    m = f?.contentDocument?.querySelector('main');
  if (m) f.style.height = tuning() ? '' : Math.ceil(m.getBoundingClientRect().bottom) + 2 + 'px';
};
const lite = () => {
  const on = tuning();
  document.body.classList.toggle('tune', on);
  try {
    frame()?.contentDocument?.documentElement.classList.toggle('lite', !on);
    grow();
  } catch {
    /* 模板还没出来 */
  }
  $('tune').className = on ? 'go' : 'quiet';
  $('tune').textContent = prefs.plat !== 'gz' ? (S.opts ? '收起选项' : '选项') : on ? '改好了' : '改版式';
  $('peek').querySelector('h3').textContent = on ? '改版式' : '预览';
};
async function mount(id) {
  const doc = S.docs.get(id);
  if (!doc || frameFor === id) return;
  frameFor = id;
  try {
    template ??= await fetch('wechat-template.html').then(r => {
      if (!r.ok) throw Error(r.status);
      return r.text();
    });
  } catch {
    frameFor = null;
    $('gz').textContent = '公众号模板没有载入，刷新页面再试。';
    return;
  }
  const d = new DOMParser().parseFromString(template, 'text/html'),
    el = k => d.getElementById(k);
  el('title').setAttribute('value', doc.title);
  el('url').setAttribute('value', doc.url);
  el('picAlt').setAttribute('value', doc.cover?.alt || '');
  if (doc.books) el('bookData').textContent = doc.books;
  el('digest').textContent = doc.digest;
  el('edit').textContent = doc.text;
  el('out').replaceChildren();
  el('state').textContent = '从发布台载入';
  el('note').title = el('note').textContent.trim();
  for (const k of ['heads', 'notes', 'bookTitles', 'usePic', 'showArt']) el(k).toggleAttribute('checked', doc.opts[k] ?? true);
  const img = (x, css) => {
    const im = d.createElement('img');
    im.setAttribute('src', x.src);
    im.setAttribute('alt', x.alt || '');
    im.setAttribute('style', css);
    return im;
  };
  for (const [k, x] of doc.art) {
    const im = img(x, 'display:block;margin:0 auto;max-width:100%;width:100%;height:auto;border:0;padding:0');
    im.dataset.art = k;
    el('artStore').content.append(im);
  }
  if (doc.cover) {
    const s = d.createElement('section');
    s.setAttribute('style', 'width:100%;padding:0;margin:0 0 22px;line-height:0;text-align:center');
    s.append(img(doc.cover, 'display:block;width:100%;max-width:100%;height:auto;margin:0;padding:0;border:0'));
    el('storedPhoto').content.append(s);
    if (doc.cover.frames) el('storedPhoto').dataset.frames = doc.cover.frames;
  }
  const sh = d.createElement('script');
  sh.textContent = SHIM;
  d.head.prepend(sh);
  const st = d.createElement('style');
  st.textContent = SKIN;
  d.head.append(st);
  d.documentElement.classList.toggle('lite', !tuning());
  if (frameFor !== id) return;
  const f = Object.assign(document.createElement('iframe'), { title: '你的公众号排版模板' });
  f.setAttribute('allow', 'clipboard-write');
  f.srcdoc = '<!DOCTYPE html>' + d.documentElement.outerHTML;
  f.onload = () => {
    const w = inner();
    if (!w) return;
    for (const type of ['input', 'change', 'click'])
      w.document.addEventListener(type, e => {
        if (type === 'click' && !e.target.closest('button')) return;
        clearTimeout(frameTimer);
        frameTimer = setTimeout(() => changed(id), 700);
      });
    w.document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && tuning() && !w.document.querySelector('dialog[open]')) act.tune();
      // 框自己不滚。别的翻页键会传到外面这一页，空格不会
      if (e.key === ' ' && !tuning() && e.target === w.document.body) {
        e.preventDefault();
        scrollBy({
          top: innerHeight * (e.shiftKey ? -0.88 : 0.88),
          behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth',
        });
      }
    });
    new w.ResizeObserver(grow).observe(w.document.querySelector('main'));
    lite();
    drawSheet();
  };
  $('gz').replaceChildren(f);
}
const inner = () => {
  try {
    const w = frame()?.contentWindow;
    return w?.document?.getElementById('edit') && typeof w.richContent === 'function' ? w : null;
  } catch {
    return null;
  }
};
function pull() {
  const w = inner(),
    id = frameFor;
  if (!w || !S.docs.has(id)) return false;
  const old = S.docs.get(id),
    now = readFields(w.document);
  const same = pack(old) === pack(now) && old.art.size === now.art.size;
  if (old.title !== now.title) recopy(id, 'title', 'full');
  if (old.digest !== now.digest) recopy(id, 'digest', 'full');
  if (old.text !== now.text) recopy(id, 'body', 'full');
  Object.assign(old, now);
  if (!same) old.dirty = true;
  return !same;
}
function changed(id) {
  if (frameFor !== id) return;
  const n = S.docs.get(id)?.art.size;
  if (!pull()) return;
  draftOut(id);
  drawSheet();
  drawFigs();
  if (S.docs.get(id).art.size > n) work.adopt(id, S.docs.get(id));
} // 在模板里加的图，也记下来
// 在清单里直接改标题、摘要，模板里的那一格跟着变
function setField(k, v) {
  pull();
  const id = docId(),
    doc = docNow();
  if (!doc || doc[k] === v) return;
  doc[k] = v;
  doc.dirty = true;
  recopy(id, k, 'full');
  const w = frameFor === id && inner();
  if (w) {
    const e = w.document.getElementById(k);
    e.value = v;
    e.dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  draftOut(id);
  drawDraft();
}

const optsNow = () => ({
  heads: prefs.heads,
  notes: prefs.notes,
  captions: prefs.captions,
  origin: prefs.origin,
  ai: prefs.ai[prefs.plat],
  aiText: prefs.aiText,
});
function drawDraft() {
  const id = docId(),
    doc = docNow(),
    r = cur(),
    gz = prefs.plat === 'gz';
  drawHead();
  const at = work.drawStages();
  drawSync();
  drawSaid();
  if (at !== 'lay' || !doc || stored(r)) {
    S.tune = false;
    document.body.classList.remove('tune');
  }
  if (at !== 'lay') {
    conv = null;
    return;
  }
  const none = !r && !doc;
  $('drop').hidden = !!doc || stored(r);
  $('work').hidden = !doc;
  $('sheet').hidden = none;
  drawSheet();
  if (!doc) {
    conv = null;
    drawDrop(r);
    return;
  }
  $('gz').hidden = !gz;
  $('reader').hidden = gz;
  $('opts').hidden = gz || !S.opts;
  lite();
  $('tune').hidden = stored(r);
  if (gz) {
    conv = null;
    mount(id);
  } else {
    conv = convert(doc, optsNow());
    const box = (k, n) =>
      `<label><input type="checkbox" data-opt="${k}"${(k === 'ai' ? prefs.ai[prefs.plat] : prefs[k]) ? ' checked' : ''}>${n}</label>`;
    put(
      $('opts'),
      box('heads', '小标题') +
        box('notes', '译注') +
        box('captions', '图注') +
        box('origin', '文末附原文链接') +
        box('ai', '开头写明 AI 翻译') +
        (prefs.ai[prefs.plat] ? `<input type="text" id="aiText" value="${esc(prefs.aiText)}" aria-label="AI 说明">` : ''),
    );
    drawReader(doc);
  }
  drawWarn(doc);
  drawFigs();
}
function drawSaid() {
  const el = $('said');
  if (!el) return;
  const id = docId(),
    some = docNow() || work.pairOf(id),
    d = dirty(id),
    bad = S.unsaved.get(id);
  put(
    el,
    !cur() || !some
      ? ''
      : !mcp
        ? '没连 Notion，只存在这台浏览器'
        : S.jobs.has(id)
          ? ''
          : S.saves.has(id)
            ? '正在存进 Notion'
            : d && bad
              ? `还没存进 Notion <button type="button" data-act="save" title="${esc(bad)}">再存一次</button>`
              : d
                ? '改动会自动存'
                : `<a href="${pageURL(cur())}" target="_blank" rel="noopener">已存进 Notion，打开看</a>`,
  );
}
function drawReader(doc) {
  // 没有变就不重画，免得读到一半跳动，选中的字也还在
  const now = [prefs.plat, conv.full, ...[...doc.art].map(([k, v]) => k + (v.src || '').length + (v.src || '').slice(-48))].join('|');
  if ($('reader').firstChild && $('reader')._now === now) return;
  $('reader')._now = now;
  const t = document.createElement('template');
  t.innerHTML = conv.full; // conv 里的文字都转义过
  const byURL = new Map(
    P.figures(doc.text)
      .map(f => [f.url, doc.art.get(f.no)?.src])
      .filter(v => v[0]),
  );
  for (const im of t.content.querySelectorAll('img')) {
    const u = im.getAttribute('src'),
      mine = byURL.get(u);
    if (/^data:/.test(mine || '')) {
      im.src = mine;
      continue;
    }
    const s = Object.assign(document.createElement('div'), { className: 'slot', textContent: `配图用原刊链接，粘贴后会显示：${u}` });
    s.style.color = 'inherit';
    (im.closest('figure') || im).replaceWith(s);
  }
  for (const p of t.content.querySelectorAll('[data-slot]')) {
    const pic = doc.art.get(p.dataset.slot),
      s = Object.assign(document.createElement('div'), { className: 'slot' });
    if (pic && /^data:/.test(pic.src)) {
      const im = new Image();
      im.src = pic.src;
      im.alt = pic.alt;
      s.append(im);
    }
    s.append(p.dataset.slot === 'video' ? '这里要在后台插视频' : `配图 ${p.dataset.slot} 没有原刊链接，粘贴后要手动上传`);
    p.replaceWith(s);
  }
  const a = document.createElement('article');
  a.append(t.content);
  $('reader').replaceChildren(a);
}
function drawDrop(r) {
  if (!r) {
    put(
      $('drop'),
      `<ol class="how"><li><b>先读解读</b><span>链接、全文、PDF 或长截图，放进最上面的框。先看取全没有、讲了什么、值不值得译，译不译你定。</span></li><li><b>对读</b><span>点了翻译才译。另一个模型会核对一遍，要看的几处单独列出来，照改或不改。</span></li><li><b>发布，或者存档</b><span>标题、正文、配图逐项拿到平台上发，回来记一笔。不想发就存档，随时能拿回来。</span></li></ol><p class="tip">每一篇都存在你的 Notion 台账里：解读、原文、译文、排版和配图。这台浏览器只留一份工作用的副本。</p><details><summary>手上有排好的 HTML，只想换成别的平台的版本</summary><div class="lead"><button type="button" data-act="file">选排版文件</button></div></details>`,
    );
    return;
  }
  const where = r.p['排版文件在哪'],
    kept = where && !['没有查到', '台账'].includes(where),
    wait = work.fresh(r),
    old = web(r.p['译稿页']) && where !== '台账',
    look = S.old?.id === r.id ? S.old : null,
    file = '<button type="button" data-act="file">选排版文件</button>',
    paste =
      '<details><summary>没有文件，直接贴译稿</summary><textarea id="paste" aria-label="贴译稿" placeholder="一行一段。小标题写成 ## 小标题，引语写成 > 引语"></textarea><button type="button" data-act="paste">用这段文字</button></details>';
  if (!old) {
    put(
      $('drop'),
      `<p>${wait ? '这篇还没有译稿。译好以后，三个平台的版本会排在这里。手上已经有译稿的，' : kept ? `这篇的排版文件记在 ${esc(where)}。要做别的平台的版本，` : '要做别的平台的版本，'}把排版 HTML 拖到这里。</p><div class="lead">${file}</div>${paste}`,
    );
    return;
  }
  const page = `<a class="b quiet" href="${esc(r.p['译稿页'])}" target="_blank" rel="noopener">打开译稿页</a>`;
  put(
    $('drop'),
    look?.busy
      ? '<p>正在读译稿页。</p>'
      : look?.list?.length
        ? `<p>${esc(look.say || '')}译稿页里有 ${look.list.length} 份，用哪一份？</p><div class="lead">${look.list.map((o, i) => `<button type="button" data-act="old" data-n="${i}" class="${i ? '' : 'go'}">${esc(o.name)}</button>`).join('')}</div>`
        : look?.fail
          ? `<p>${esc(look.fail)}${kept ? `排版文件记在 ${esc(where)}，` : ''}把排版 HTML 拖到这里也行。</p><div class="lead">${file}<button type="button" data-act="old">再取一次</button>${page}</div>${paste}`
          : bodyAt(r) === 'none'
            ? `<p>译稿页里没找到正文。${fileAt(r) ? `${fileAt(r)}，把它` : '把排版 HTML '}拖到这里。</p><div class="lead">${file.replace('<button ', '<button class="go" ')}<button type="button" data-act="old">再找一次</button>${page}</div>${paste}`
            : `<p>译稿在 Notion 的译稿页里，取过来就能排成三个平台的版本。</p><div class="lead"><button type="button"${aheadOn(r) ? '' : ' class="go"'} data-act="old">从译稿页取稿</button>${file}${page}</div>${paste}`,
  );
}
// 取稿时图没有带过来的，在“配图”里留一句话。换了文件，或者补上了图，就不再说
const lack = (id, t) => {
  const m = store.get('lack', {});
  t ? (m[id] = t) : delete m[id];
  store.set('lack', m);
};
// 从译稿页取稿：页里附的排版文件优先，没有或者取不来，就取写成文字的译文
const niceName = s =>
  s
    .replace(/\.(html?|txt|md)$/i, '')
    .replace(/^公众号排版[_\s-]*/, '')
    .replace(/_/g, ' ');
async function takeOld(r, n) {
  const id = r.id,
    show = v => {
      S.old = { id, ...v };
      if (prefs.sel === id) drawDrop(cur());
    },
    had = S.old?.id === id && S.old.list ? S.old : null;
  let { list, rest, say = '', big } = had || {};
  show({ busy: true });
  try {
    if (!list) {
      const o = await oldPage(r),
        html = o.files.filter(f => f.web).map(f => ({ name: niceName(f.name), ref: f.ref, web: true })),
        text = [
          ...o.texts.map(t => ({ name: `${t.name}，${(t.size / 1e4).toFixed(1)} 万字`, t })),
          ...o.files.filter(f => !f.web).map(f => ({ name: niceName(f.name), ref: f.ref })),
        ].map(v => ({ ...v, title: o.title, top: o.top, part: o.part }));
      found(id, o);
      [list, rest] = html.length ? [html, text] : [text, []];
      if (!list.length) return show({ fail: '译稿页里没有附排版文件，也没有写着“全译”的一节。' });
      if (list.length > 1) return show({ list, rest });
    }
    let got;
    try {
      got = await readOld(list[n || 0]);
    } catch (e) {
      if (!rest?.length) throw e;
      big = true;
      say = `排版文件没有取到（${e?.code === 'response_too_large' ? '带着图，太大了' : explain(e).replace(/。$/, '')}），用的是译文的文字。`;
      if (rest.length > 1) return show({ list: rest, rest: [], say, big });
      got = await readOld(rest[0]);
    }
    const { doc, note, pics } = got;
    doc.title ||= nameOf(r);
    doc.url ||= r.p['原文链接'] || '';
    S.old = null;
    if (!rowOf(id)) return;
    // 排版文件没取到，文字稿里又没写图在哪；或者有图没取来：在“配图”里说清楚怎么补
    const bare = big && !P.figures(doc.text).length;
    take(id, doc, [say, note, bare && '图怎么补，写在“配图”里。'].filter(Boolean).join(''));
    if (bare || pics) {
      lack(
        id,
        bare
          ? '排版文件太大，没有取到，图还在那里面。到译稿页下载它，拖到这里，图和版式就都有了。'
          : `译稿页里有 ${pics} 张图没有取到。到译稿页存下来，在这里加；有排版文件的，拖到这里更省事。`,
      );
      drawFigs();
    }
    draftDigest(id);
  } catch (e) {
    show({ fail: '没有取到。' + explain(e) });
  }
}
// 今天要发的，译稿还在译稿页里，打开就替你取过来，不等人点
S.took = new Set();
function takeDue(r) {
  if (!mcp || !r || S.took.has(r.id) || S.docs.has(r.id) || stored(r) || !dueOn(r).length || ['here', 'none'].includes(bodyAt(r))) return;
  S.took.add(r.id);
  takeOld(r);
}
// 没有摘要的，请 Claude 拟一段。自己先写了就不动
S.digging = new Set();
async function draftDigest(id, asked) {
  const doc = S.docs.get(id);
  if (!doc?.text.trim() || doc.digest.trim() || S.digging.has(id)) return;
  let say = '';
  S.digging.add(id);
  if (docId() === id) drawSheet();
  try {
    await S.up;
    const r = await work.ask(digestPrompt(doc, await work.rules()), { cache: false }),
      t = readDigest(r?.text),
      now = S.docs.get(id),
      e = document.activeElement;
    if (!t) throw { code: 'empty_completion' };
    if (!now || now.digest.trim() || (e?.id === 't-digest' && e.value.trim())) return;
    const odd = (t.match(/\d(?:[\d,.]*\d)?/g) || []).filter(n => !now.text.includes(n));
    if (docId() === id) setField('digest', t);
    else {
      Object.assign(now, { digest: t, dirty: true });
      recopy(id, 'digest', 'full');
      draftOut(id);
    }
    say = odd.length
      ? `摘要是 Claude 拟的，里面的 ${odd.join('、')} 正文里没有，改一下再用。`
      : '摘要是 Claude 照正文拟的，看一眼，不合适就改。';
  } catch (e) {
    if (asked) say = '摘要没有拟出来。' + work.why(e);
  } finally {
    S.digging.delete(id);
    if (docId() === id) drawSheet();
  }
  if (say && docId() === id) toast(say);
}
async function readOld(o) {
  let t = o.t,
    note = '';
  if (o.ref) {
    const x = await raw('Notion', 'notion-get-file-content', { file: o.ref }),
      l = x?.content || [],
      text = l.map(c => c.resource?.text || '').join('') || l.map(c => c.text || '').join('');
    if (!/[㐀-鿿]/.test(text)) throw { message: `“${o.name}”没有读到内容` };
    if (o.web) {
      const v = readAny(text);
      if (!v.doc.text.trim()) throw { message: `“${o.name}”里没有认出正文` };
      return v;
    }
    t = fromMd(text);
  }
  const art = new Map();
  // 存在 Notion 里的图，一张一张取过来
  await work.pool(t.refs || [], 3, async ([no, ref]) => {
    const src = P.picIn(await raw('Notion', 'notion-get-file-content', { file: ref }).catch(() => null));
    if (src) art.set(no, { src, alt: '' });
  });
  const pics = (t.pics || 0) + (t.refs?.length || 0) - art.size,
    have = P.figures(t.text).length - (t.refs?.length || 0) + art.size;
  note = [
    `取来了，${t.size} 字${have ? `，${have} 张配图` : ''}。`,
    pics && `有 ${pics} 张图没有带过来，在“配图”里补。`,
    t.ads && `片头、片尾和赞助口播 ${t.ads} 节没有带。`,
    t.cut && `开头 ${t.cut} 段版本说明没有带。`,
    t.pages && `${t.pages} 处原刊页码没有带。`,
    o.part && '这一页很长，Notion 没有给全，对一下结尾。',
  ]
    .filter(Boolean)
    .join('');
  // 页里写明了发布用的标题，就用那一个
  const doc = {
    title: o.top?.title || t.title || o.title,
    digest: t.digest || o.top?.digest || '',
    url: t.url || o.top?.url || '',
    text: t.text,
    art,
  };
  return { doc: { ...blankDoc(), ...doc }, note, pics };
}

/* ---------- 台账里的稿子 ---------- */
const contentOf = t => String(t || '').match(/<content>\n?([\s\S]*?)\n?<\/content>/)?.[1] ?? '';
const flat = s =>
  String(s ?? '')
    .replace(/[ \t]+$/gm, '')
    .trimEnd();
async function pageBody(id) {
  const r = await call('notion-fetch', { id });
  if (r?.truncated || r?.metadata?.truncated || r?.unknown_block_count || r?.unknown_block_ids?.length)
    throw { message: '台账这一行的页面太长，Notion 没有给全，先不动它' };
  return contentOf(r?.text);
}
// 台账那份和本机这份不一样时，本机没有没存的改动，才换成台账那份
async function readBack(row, quiet) {
  if (!mcp) return;
  if (!quiet) toast('正在从台账读稿。');
  const id = row.id,
    busy = () => S.jobs.has(id) || work.queued(id);
  try {
    const page = await pageBody(id),
      body = layoutOf(page, true) ?? (isOurs(page) ? null : fromPage(page)),
      pair = takePair(page),
      had = work.pairOf(id),
      force = !quiet;
    if (!rowOf(id) || busy()) return;
    S.kept.set(id, P.refsOf(page));
    const newPair = pair && (!had || ((force || !work.changed(id)) && !sameText(had, pair)));
    if (newPair) await work.load(id, pair);
    if (body == null) {
      if (!quiet) toast(pair ? '读回来了，还没有排版。' : '台账这一行的页面里还没有稿子。');
      if (newPair && prefs.sel === id) drawDraft();
      return;
    }
    const mine = S.docs.get(id);
    if (mine && !force && (mine.dirty || flat(pack(mine)) === flat(body))) {
      if (newPair && prefs.sel === id) drawDraft();
      work.mend(id);
      return;
    }
    const doc = Object.assign(
      { ...blankDoc(), ...unpack(body) },
      { dirty: false, cover: mine?.cover || null, books: mine?.books || '', opts: mine?.opts || {} },
    );
    if (mine) for (const [k, v] of mine.art) doc.art.set(k, v);
    await work.dress(id, doc);
    if (busy()) return;
    S.docs.set(id, doc);
    store.set('draft:' + id, null);
    if (frameFor === id) frameFor = null;
    if (['收件', '已解读', '翻译中'].includes(row.p['稿件状态']))
      write(row, { 稿件状态: '待校' }, '译稿到了，改成待校', quiet ? 'quiet' : false);
    else if (!quiet) toast('读回来了。');
    if (prefs.sel === id) drawDraft();
    work.mend(id);
    work.bring(id).catch(() => {});
  } catch (e) {
    if (!quiet) toast('没有读到稿子。' + explain(e));
  }
}
// 同一行的读写排成一队，免得配图刚放进去就被整页重写盖掉
function inLine(id, fn) {
  const job = (S.saves.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  S.saves.set(id, job);
  drawSaid();
  return job.finally(() => {
    if (S.saves.get(id) === job) S.saves.delete(id);
    drawSaid();
  });
}
// full：连同能读的解读、译文、原文一起重写。边改边存时只换数据那两块，人离开这篇再补上
const saveText = (row, quiet, full) => inLine(row.id, () => saveNow(row, quiet, full));
async function saveNow(row, quiet, full) {
  pull();
  const id = row.id,
    doc = S.docs.get(id),
    p = work.pairOf(id),
    pair = work.pack(id);
  if (!rowOf(id)) return;
  if (!doc && pair == null) {
    S.stale.delete(id);
    return;
  }
  const body = doc ? pack(doc) : null;
  try {
    const page = await pageBody(id),
      refs = P.refsOf(page);
    full ||= !isNew(page);
    const now = compose(page, {
      ...(full && p?.view ? { view: viewText(p, work.sizeText(p)) } : {}),
      ...(full && doc ? { zh: zhText(doc, refs) } : {}),
      ...(full && p && live(p).length < 700 ? { src: srcText(p) } : {}),
      body,
      pair,
      refs,
    });
    await call('notion-update-page', { page_id: id, command: 'replace_content', new_str: now, allow_async: false });
    const back = await pageBody(id);
    if ((body != null && flat(layoutOf(back)) !== flat(body)) || (pair != null && flat(takePair(back)) !== flat(pair)))
      throw { message: '存进去以后读回来，和原稿有出入。本机还留着草稿。' };
    if (doc && pack(doc) === body) {
      doc.dirty = false;
      store.set('draft:' + id, null);
    }
    if (pair != null && work.pack(id) === pair) work.clean(id);
    S.kept.set(id, P.refsOf(back));
    S.unsaved.delete(id);
    full ? S.stale.delete(id) : S.stale.add(id);
    if (dirty(id)) touch(id);
    if (!rowOf(id)) return;
    const props = { 排版文件在哪: '台账' },
      url = doc?.url || p?.url;
    if (!web(row.p['原文链接']) && web(url)) props['原文链接'] = cleanURL(url);
    if (doc && ['收件', '已解读', '翻译中'].includes(row.p['稿件状态'])) props['稿件状态'] = '待校';
    if (Object.entries(props).some(([k, v]) => row.p[k] !== v)) await write(row, props, '存进 Notion 了', 'quiet');
    if (!quiet) toast('存进 Notion 了。');
  } catch (e) {
    S.unsaved.set(id, explain(e));
    if (!quiet || !S.told) {
      S.told = 1;
      toast('这篇还没存进 Notion，一分钟后再试。' + explain(e));
    }
  }
}
function open(id) {
  if (frameFor && frameFor !== id) {
    if (pull()) draftOut(frameFor);
  }
  const row = rowOf(id);
  if (row && !S.jobs.has(id) && !work.queued(id)) {
    const d = !S.docs.has(id) && store.get('draft:' + id, null);
    if (d?.body) {
      const doc = Object.assign({ ...blankDoc(), ...unpack(d.body) }, { dirty: true });
      S.docs.set(id, doc);
      touch(id);
      work.dress(id, doc).then(() => {
        if (doc.art.size) reset(id);
      });
    }
    if (work.changed(id)) touch(id);
    if (row.p['排版文件在哪'] === '台账' || ['已解读', '翻译中', '待校', '存档'].includes(row.p['稿件状态'])) readBack(row, true);
    else work.mend(id);
  }
  drawDraft();
  takeDue(row);
}
function reset(id, wait) {
  if (frameFor === id) frameFor = null;
  if (docId() === id && !wait) drawDraft();
}
function goto(id, list) {
  nums.close();
  prefs.sel = S.show = id || null;
  S.alts = '';
  keep();
  document.body.classList.toggle('open', !!id && !list);
  drawList();
  drawHead();
  open(id || LOOSE);
}
const PROMPT = r => `请把这篇文章完整译成中文，并排成公众号稿：
${web(r.p['原文链接']) ? r.p['原文链接'] + '\n打不开网页，就以我附上的 PDF 或截图为准。' : nameOf(r) + '\n原文见我附上的 PDF 或截图。'}

${RULES ? `翻译和排版按这一页的规则做：${RULES}\n` : ''}
做完以后：
1. 把排版标记稿写进这个 Notion 页面的正文，放在一个代码块里：${pageURL(r)}
   代码块第一行写“标题：”，第二行写“摘要：”，第三行写“原文：”，第四行写“---”，从第五行起是正文，一行一段。
2. 有配图时，每张图单独写一行 [配图] 01，下一行写 [图注] 说明，再下一行写 [编辑提示] 图源 01 和原刊图片网址。
3. 把这个页面的“稿件状态”改成“待校”。`;

/* ---------- 复制 ---------- */
function copyRich(html, text) {
  let ok = false;
  const on = e => {
    e.clipboardData.setData('text/plain', text);
    if (html) e.clipboardData.setData('text/html', html);
    e.preventDefault();
    e.stopImmediatePropagation();
    ok = true;
  };
  const s = Object.assign(document.createElement('span'), { textContent: '稿' });
  s.style.cssText = 'position:fixed;left:0;top:0;opacity:0;user-select:text';
  document.body.append(s);
  const sel = getSelection(),
    g = document.createRange();
  g.selectNodeContents(s);
  sel.removeAllRanges();
  sel.addRange(g);
  document.addEventListener('copy', on, true);
  try {
    document.execCommand('copy');
  } catch {
    /* 下面还有第二种写法 */
  }
  document.removeEventListener('copy', on, true);
  sel.removeAllRanges();
  s.remove();
  return ok;
}
async function copy(html, text) {
  if (copyRich(html, text)) return true;
  try {
    if (html)
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
      ]);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
async function copyPart(k) {
  pull();
  const doc = docNow(),
    p = PL[prefs.plat];
  if (!doc) return;
  let html = '',
    text = '',
    n = p.parts.find(x => x[0] === k)[1];
  if (p.k === 'gz') {
    if (k === 'body') {
      const w = inner();
      if (!w) return toast('正文还没排好，等预览出来再点。');
      html = w.richContent();
      text = w.document.getElementById('out').innerText;
    } else text = doc[k].trim();
  } else {
    conv = convert(doc, optsNow());
    text = { full: conv.fullText, title: doc.title.trim(), digest: doc.digest.trim(), body: conv.bodyText }[k];
    html =
      p.k === 'md'
        ? { full: conv.full, title: conv.titleHTML, digest: conv.digestHTML, body: conv.body }[k]
        : k === 'body'
          ? conv.body
          : '';
  }
  if (!text.trim() && !html) return toast(n + '是空的。');
  if (!(await copy(html, text))) return toast('浏览器没放行复制。在预览里全选，再按 Ctrl+C。');
  S.copied.add(`${docId()}:${p.k}:${k}`);
  drawSheet();
  toast(n + '复制好了，去' + p.go.slice(2) + '粘贴。');
}

/* ---------- 每个按钮做什么 ---------- */
Object.assign(act, {
  pick({ id, k }) {
    const wait = planOn(rowOf(id)).sort((p, q) => ((dateOf(rowOf(id), p.k) || '9') < (dateOf(rowOf(id), q.k) || '9') ? -1 : 1));
    // 没有指定平台，就到排好要发的那个平台
    if (k) prefs.plat = k;
    else if (wait.length && !wait.some(p => p.k === prefs.plat)) prefs.plat = wait[0].k;
    goto(id);
    // 窄屏换成了稿子，宽屏可能正滚在上一篇的半中间：都回到这一篇的开头
    if (!WIDE.matches || $('slip').getBoundingClientRect().top < 0) $('slip').scrollIntoView();
  },
  tab({ k }) {
    prefs.tab = k;
    S.q = $('find').value = S.topic = S.show = '';
    S.cat = ONCE[0].n;
    PG.at = 0;
    keep();
    drawList();
  },
  cat({ k }) {
    S.cat = k;
    PG.at = 0;
    drawList();
  },
  turn({ n }) {
    PG.at = Number(n);
    S.show = PG.tops[n]; // 正好要重新量的时候，也翻到要看的那一篇
    fitList();
    if ($('list').getBoundingClientRect().top < 0) $('list').scrollIntoView();
  },
  fold() {
    prefs.unfold = !prefs.unfold;
    keep();
    drawList();
  },
  week({ n }) {
    S.week += Number(n);
    drawList();
  },
  plan() {
    S.week = planNow() ?? 0;
    act.tab({ k: 'week' });
  },
  ahead() {
    S.week = Math.floor((toDate(aheadDays()[0]) - monday(0)) / 6048e5 + 0.02); // 多出来的一点，留给夏令时
    act.tab({ k: 'week' });
  },
  // 改草案：换一篇，不排，或者从头再排
  replan({ i, w }) {
    const k = iso(monday()),
      x = { ...planX(k), text: r => bodyAt(r) },
      plan = planAt(S.week),
      v = plan[i],
      mine = { pins: plan, no: x.no || [], off: x.off || [] };
    if (w === 'reset') {
      savePlan(k, null);
      S.spot = null;
    } else if (w === 'off') savePlan(k, { ...mine, pins: plan.filter(q => q !== v), off: [...mine.off, v.k + v.d] });
    else {
      // 换过一轮就从头再来
      let id = nextFor(x, plan, Number(i)),
        no = [...mine.no, v.k + v.id];
      if (!id && mine.no.length) {
        no = [v.k + v.id];
        id = nextFor({ ...x, no: [] }, plan, Number(i));
      }
      if (!id) return toast('这一天没有别的稿子能换了。');
      savePlan(k, { ...mine, no, pins: plan.map(q => (q === v ? { ...q, id } : q)) });
    }
    drawList();
  },
  // 草案定下来：一篇一篇写进台账，一次撤销能全撤
  async settle() {
    const k = iso(monday()),
      plan = planAt(S.week),
      had = plans[k],
      many = [];
    if (!plan.length || S.settling) return;
    S.settling = true;
    savePlan(k, { shut: 1 });
    const ok = await Promise.all(
      plan.map(v => {
        const r = rowOf(v.id),
          props = { [PL[v.k].st]: '要发', [PL[v.k].dt]: v.d };
        many.push({ id: v.id, before: Object.fromEntries(Object.keys(props).map(q => [q, r.p[q] ?? null])) });
        return write(r, props, '', 'quiet');
      }),
    );
    S.settling = false;
    const back = () => savePlan(k, had),
      n = ok.filter(Boolean).length,
      label = `${n} 篇排好了，写进了台账`;
    if (n < ok.length) savePlan(k, { ...had, pins: plan.filter((_, i) => !ok[i]) });
    if (n) {
      remember({ many: many.filter((_, i) => ok[i]), label, then: back });
      if (n === ok.length) toast(label + '。到日子会排在“手上”最前面。', undo);
    }
    draw();
  },
  old({ n }) {
    takeOld(cur(), Number(n || 0));
  },
  digest() {
    draftDigest(docId(), true);
  },
  plat({ k }) {
    pull();
    prefs.plat = k;
    keep();
    drawDraft();
  },
  tune() {
    if (prefs.plat !== 'gz') {
      S.opts = !S.opts;
      $('opts').hidden = !S.opts;
      return lite();
    }
    if (!S.tune) S.back = scrollY; // 改完回到原来那一处
    S.tune = !S.tune;
    lite();
    if (!S.tune) scrollTo(0, S.back);
  },
  up() {
    $('slip').scrollIntoView();
  },
  alts() {
    S.alts = S.alts === docId() ? '' : docId();
    drawSheet();
  },
  big() {
    document.body.classList.toggle('big');
    $('more')?.removeAttribute('open');
  },
  save() {
    const r = cur();
    if (r) saveText(r);
  },
  swap() {
    const id = docId();
    pull();
    S.docs.delete(id);
    store.set('draft:' + id, null);
    frameFor = null;
    $('gz').replaceChildren();
    S.stage.set(id, 'lay');
    drawDraft();
  },
  // 发过的稿子连着发布记录，多问一次
  del(d, b) {
    const r = cur();
    if (!r) return;
    if (doneOn(r).length && b.dataset.sure !== '1') {
      b.dataset.sure = '1';
      b.className = 'sure';
      b.textContent = '发布记录也会删，再点一次';
      setTimeout(() => {
        if (b.isConnected) {
          b.dataset.sure = '';
          b.className = 'quiet del';
          b.textContent = '删除';
        }
      }, 6000);
      return;
    }
    remove(r);
  },
  // 存档：不发也能收尾。离开“手上”，接着看下一篇
  store() {
    const r = cur();
    if (!r) return;
    const id = r.id,
      next = prefs.tab === 'hand' ? nextOf(id) : '', // 在别的列表里存的，不把手上的稿子推到眼前
      props = { 稿件状态: '存档' },
      off = planOn(r) // 排好的日子会跟着撤掉，要说出来
        .map(p => `${dateOf(r, p.k) ? dayText(dateOf(r, p.k)) : ''}发${gapTo(p.s)}`)
        .join('、');
    for (const p of planOn(r)) Object.assign(props, { [p.st]: null, [p.dt]: null });
    work.halt(id);
    if (frameFor === id && pull()) draftOut(id);
    if (S.docs.has(id) || work.pairOf(id)) S.stale.add(id);
    write(r, props, `${quoted(r)}存档了，${off ? off + '也取消了' : '在“存档”里随时能拿回来'}。`, false, true);
    goto(next || null, !next);
    $('slip').scrollIntoView({ block: 'nearest' });
  },
  unstore() {
    const r = cur(),
      p = work.pairOf(r.id),
      n = p ? Object.keys(p.zh).length : 0,
      doc = docNow() || (r.p['排版文件在哪'] !== '台账' && r.p['排版文件在哪']);
    write(
      r,
      {
        稿件状态: doc ? (n && work.looks(r.id) ? '待校' : '已定稿') : n ? '翻译中' : p?.view || r.p['一句话'] ? '已解读' : '收件',
        ...(PLATS.every(q => stOf(r, q.k) === '不发') ? Object.fromEntries(PLATS.map(q => [q.st, null])) : {}),
      },
      doneOn(r).length && !planOn(r).length ? `${quoted(r)}拿出来了，在“补发”里。要发就在“改天发”里排个日子。` : `${quoted(r)}拿回手上了。`,
    );
    S.stage.delete(r.id);
    drawDraft();
  },
  next() {
    const n = nextOf(docId());
    goto(n || null, !n);
    $('slip').scrollIntoView({ block: 'nearest' });
  },
  ...figAct,
  need({ k, ok }) {
    const r = cur(),
      left = needs(r).filter(x => x !== k),
      p = { 还差什么: left.length ? left : null };
    if (k === '补 AI 说明' && ok) p['AI 说明'] = '已写明';
    write(r, p, ok ? `${k}，补好了` : `${k}，不用补`);
  },
  skip({ k }) {
    write(cur(), { [PL[k].st]: '不发', [PL[k].dt]: null }, `${PL[k].s}不发`);
  },
  clear({ k }) {
    write(cur(), { [PL[k].st]: null, [PL[k].dt]: null }, `${PL[k].s}改回还没发`);
  },
  on({ k, n }) {
    const d = new Date();
    d.setDate(d.getDate() + Number(n));
    write(cur(), { [PL[k].st]: '要发', [PL[k].dt]: iso(d) }, `${PL[k].s}排在 ${dayText(iso(d))}${hold(cur(), iso(d))}`);
  },
  done({ k }) {
    record(k);
  },
  copy({ k }) {
    copyPart(k);
  },
  cap({ n }) {
    const c = conv?.captions[Number(n)];
    if (c) copy('', c.text).then(ok => toast(ok ? `图注 ${c.id} 复制好了。` : '浏览器没放行复制。'));
  },
  prompt() {
    const r = cur();
    copy('', PROMPT(r)).then(ok => {
      if (!ok) return toast('浏览器没放行复制。');
      if (r.p['稿件状态'] === '收件') write(r, { 稿件状态: '翻译中' }, '翻译指令复制好了，改成翻译中');
      else toast('翻译指令复制好了。');
    });
  },
  read() {
    readBack(cur());
  },
  file() {
    S.toNew = false;
    $('file').click();
  },
  paste() {
    const t = $('paste').value;
    if (!t.trim()) return toast('先贴一段文字。');
    const { doc, note } = readAny(t);
    if (!doc.title && cur()) doc.title = nameOf(cur());
    doc.url ||= cur()?.p['原文链接'] || '';
    take(docId(), doc, note);
  },
});
function record(k, link) {
  const r = cur(),
    p = PL[k];
  if (!r) return;
  const props = { [p.st]: '已发布', [p.dt]: stOf(r, k) === '已发布' && dateOf(r, k) ? dateOf(r, k) : today() };
  if (link) props[p.ln] = link;
  if (['收件', '已解读', '翻译中', '待校', undefined].includes(r.p['稿件状态'])) props['稿件状态'] = '已定稿';
  write(r, props, `${p.s}记为已发布，${dayText(props[p.dt])}`).then(ok => {
    pull();
    if (ok && (dirty(r.id) || S.stale.has(r.id))) saveText(r, true, true);
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'),
    m = $('more');
  if (m?.open && (!m.contains(e.target) || (b && b.dataset.act !== 'resrc'))) m.open = false;
  if (b && !b.disabled) act[b.dataset.act]?.(b.dataset, b);
});
document.addEventListener('change', e => {
  const t = e.target,
    r = cur(),
    id = t.id;
  if (t.dataset.fig) return figInput(t);
  if (t.dataset.nums || id === 'numfill') return nums.change(t);
  if (t.dataset.move) {
    const k = iso(monday()),
      x = planX(k),
      plan = planAt(S.week);
    savePlan(k, {
      pins: plan.map((q, i) => (i === Number(t.dataset.move) ? { ...q, d: t.value } : q)),
      no: x.no || [],
      off: [...(x.off || []), plan[t.dataset.move].k + plan[t.dataset.move].d],
    });
    return drawList();
  }
  if (t.dataset.opt) {
    if (t.dataset.opt === 'ai') prefs.ai[prefs.plat] = t.checked;
    else prefs[t.dataset.opt] = t.checked;
    keep();
    drawDraft();
    return;
  }
  if (id === 'aiText') {
    prefs.aiText = t.value;
    keep();
    drawDraft();
    return;
  }
  if (id === 't-title' || id === 't-digest') return setField(id.slice(2), t.value.replace(/\s*\n\s*/g, ' ').trim());
  if (!r) return;
  if (id === 'name' && t.value.trim() && t.value.trim() !== nameOf(r)) {
    delete r.auto;
    delete work.pairOf(r.id)?.auto;
    write(r, { 稿件: t.value.replace(/\s*\n\s*/g, ' ').trim() }, '名字改好了');
  }
  if (id === 'topic') write(r, { 主题: t.value || null }, t.value ? `主题：${t.value}` : '主题空着');
  if (id === 'kind') write(r, { 体裁: t.value || null }, t.value ? `体裁：${t.value}` : '体裁空着');
  if (id === 'state') write(r, { 稿件状态: t.value || null }, t.value ? `状态改成${t.value}` : '状态空着');
  if (id === 'src') {
    const u = cleanURL(t.value.trim());
    if (!web(u)) return toast('链接要以 http 开头。');
    write(r, { 原文链接: u }, '原文链接记好了');
    const doc = docNow();
    if (doc && !web(doc.url)) setField('url', u);
    drawDraft();
  }
  const [, f, k] = id.match(/^([dl])-(\w+)$/) || [];
  if (f === 'd') {
    const on = stOf(r, k) === '已发布';
    write(
      r,
      { [PL[k].dt]: t.value || null, ...(!on && t.value ? { [PL[k].st]: '要发' } : {}) },
      t.value ? `${PL[k].s}${on ? '发布日期' : '排在'}：${dayText(t.value)}${on ? '' : hold(r, t.value)}` : `${PL[k].s}日期空着`,
    );
  }
  if (f === 'l') {
    const u = t.value.trim();
    if (u && !web(u)) return toast('链接要以 http 开头。');
    if (u && stOf(r, k) !== '已发布') record(k, u);
    else write(r, { [PL[k].ln]: u || null }, u ? `${PL[k].s}链接记好了` : `${PL[k].s}链接清空了`);
  }
});
document.addEventListener('keydown', e => {
  if (['name', 't-title'].includes(e.target.id) && e.key === 'Enter') {
    e.preventDefault();
    e.target.blur();
  }
  if (e.target.id === 'links' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('add').requestSubmit();
  }
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.isContentEditable) {
    e.preventDefault();
    $('find').focus();
  }
  if (e.key === 'Escape') {
    if ($('more')?.open) $('more').open = false;
    else if (tuning()) act.tune();
    else if (document.body.classList.contains('big')) act.big();
  }
});

/* ---------- 收进来：链接、全文、文件，都从最上面进 ---------- */
// 挑着的这篇还缺原文，新放进来的文件和全文就给它，不另建一篇
const waiting = () => {
  const r = cur();
  return r && work.fresh(r) && !work.pairOf(r.id) && !S.docs.has(r.id) && !S.jobs.has(r.id) && !work.queued(r.id) ? r.id : '';
};
const ready = () => {
  if (mcp && !S.loading) return true;
  toast('还没连上台账，等一下再放。');
  return false;
};
async function collect(list, { old = 0, go = true, auto } = {}) {
  let no = Math.max(0, ...S.rows.map(r => r.p['序号'] || 0));
  const pages = list.map(v => ({ properties: { 稿件: v.name, 序号: ++no, 稿件状态: '收件', ...(v.url ? { 原文链接: v.url } : {}) } }));
  $('collect').disabled = true;
  hint(`正在收 ${pages.length} 篇。`);
  let ids = [];
  try {
    const r = await call('notion-create-pages', { parent: { type: 'data_source_id', data_source_id: DS }, pages, allow_async: false });
    ids = (r?.pages || []).map(p => hex(p.id || p.url));
    $('links').value = '';
    typed();
    if (ids.length === pages.length && ids.every(Boolean)) {
      pages.forEach((p, i) => S.rows.unshift({ id: ids[i], p: { ...p.properties }, ...(auto ? { auto } : {}) }));
      prefs.tab = 'hand';
      S.q = $('find').value = '';
      goto(ids[0]);
      draw();
      if (go) list.forEach((v, i) => v.url && work.enqueue(ids[i]));
    } else {
      ids = [];
      await load();
    }
    hint(`收了 ${pages.length} 篇${old ? `，另有 ${old} 篇以前收过` : ''}。`, true);
    $('links').blur();
  } catch (err) {
    ids = [];
    hint('没有收进台账。' + explain(err));
  }
  drawSync();
  return ids;
}
async function submit(go) {
  if (!ready()) return;
  const v = $('links').value;
  if (!v.trim()) {
    $('links').focus();
    return hint('先贴一个链接，或者拖一份 PDF、截图进来。');
  }
  if (isArticle(v)) return intakeText('', v);
  const got = readLinks(v);
  if (!got.length) return hint('没认出链接。这里收链接、整篇文章，或者一行稿件名字。');
  const fresh = [],
    old = [];
  for (const x of got) {
    const same = (u, n) => (x.url ? web(u) && sameURL(u) === sameURL(x.url) : n === x.name),
      r = S.rows.find(r => same(r.p['原文链接'], nameOf(r)));
    r ? old.push(r) : fresh.some(f => same(f.url, f.name)) || fresh.push(x);
  }
  if (!fresh.length) {
    $('links').value = '';
    typed();
    goto(old[0].id);
    return hint('这篇收过了，已经打开。', true);
  }
  await collect(fresh, { old: old.length, go });
}
const isPDF = f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf',
  isPage = f => /\.(html?|txt|md|markdown)$/i.test(f.name);
const nameFile = f => {
  const n = f.name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 60);
  return n.length < 2 || /^image$/i.test(n) ? '新收的稿子' : n;
};
const other = (id, again) => ({
  label: '另收一篇',
  run: () => {
    work.halt(id, true);
    setTimeout(() => {
      work.clear(id);
      again();
    }, 60);
  },
});
async function intakeFiles(files, fresh) {
  if (!ready()) return;
  if ([...files].every(isSheet)) return nums.files([...files]); // 后台导出的表格，不是稿子
  const list = [...files],
    pdfs = list.filter(isPDF),
    id = !fresh && waiting();
  if (pdfs.length > 1) {
    for (const f of pdfs) {
      const [n] = await collect([{ name: nameFile(f), url: '' }], { go: false, auto: 1 });
      if (n) work.files([f], n);
    }
    return;
  }
  if (id) {
    await work.files(list, id);
    return toast(
      `放进${quoted(rowOf(id))}了，接着读。`,
      other(id, () => intakeFiles(list, true)),
    );
  }
  const [n] = await collect([{ name: nameFile(pdfs[0] || list[0]), url: '' }], { go: false, auto: 1 });
  if (n) work.files(list, n);
}
async function intakeText(html, text, fresh) {
  if (!ready()) return;
  const id = !fresh && waiting();
  $('links').value = '';
  typed();
  if (id) {
    work.text(html, text, id);
    return toast(
      `放进${quoted(rowOf(id))}了，接着读。`,
      other(id, () => intakeText(html, text, true)),
    );
  }
  const first =
      text
        .split('\n')
        .map(l => l.trim())
        .find(l => l.length > 5 && l.length < 120) || '新收的稿子',
    [n] = await collect([{ name: first.slice(0, 60), url: '' }], { go: false, auto: 1 });
  if (n) work.text(html, text, n);
}
// 粘贴：文件和整篇文章直接收，链接留在框里等你按“解读”
function pasted(e, top) {
  const c = e.clipboardData,
    files = [...c.files],
    html = c.getData('text/html'),
    text = c.getData('text/plain');
  if (mcp && !S.loading && nums.paste(html, text, files, top)) {
    e.preventDefault();
    return;
  }
  if (files.length && !text.trim()) {
    e.preventDefault();
    intakeFiles(files);
    return;
  }
  if (isArticle(text)) {
    e.preventDefault();
    intakeText(html, text);
    return;
  }
  if (!top) {
    if (/https?:\/\//.test(text)) {
      e.preventDefault();
      $('links').value = text.trim();
      typed();
      submit(true);
    } else if (text.trim()) toast('粘进来的字太少，看不出是一篇文章。在原网页先全选，再复制。');
    return;
  }
  if (html && text.trim() && !/https?:\/\//.test(text)) {
    // 从网页上拷的标题，把它带的链接也取出来
    const a = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href^="http"]')].slice(0, 20);
    if (!a.length) return;
    e.preventDefault();
    $('links').value = a.map(v => `${v.textContent.replace(/\s+/g, ' ').trim()} ${v.href}`).join('\n');
    typed();
  }
}
const typed = () => {
  $('later').hidden = !$('links').value.trim();
};
$('links').addEventListener('input', typed);
$('links').addEventListener('paste', e => {
  pasted(e, true);
});
document.addEventListener('paste', e => {
  const t = e.target;
  if (!t.closest?.('input,textarea,[contenteditable]')) return pasted(e, false);
  // 贴上发好的文章链接就记下来，不用再按回车
  if (/^l-/.test(t.id || '')) setTimeout(() => web(t.value.trim()) && t.blur());
});
$('add').addEventListener('submit', e => {
  e.preventDefault();
  submit(true);
});
$('later').onclick = () => submit(false);
$('pickNew').onclick = () => {
  S.toNew = true;
  $('file').click();
};
$('find').addEventListener('input', e => {
  S.q = e.target.value;
  PG.at = 0;
  drawList();
});
$('topicOf').addEventListener('change', e => {
  S.topic = e.target.value;
  PG.at = 0;
  drawList();
});
$('undo').onclick = undo;
$('refresh').onclick = () => (mcp ? load() : boot());
for (const k of ['back', 'home'])
  $(k).onclick = () => {
    pull();
    nums.close();
    document.body.classList.remove('open');
    $('list').scrollIntoView();
  };
// 稿子开头那个“回到列表”滚出去了，左下角再给一个
new IntersectionObserver(([e]) => {
  $('home').hidden = e.isIntersecting || !e.boundingClientRect.width;
}).observe($('back'));
$('file').onchange = e => {
  const l = [...e.target.files];
  e.target.value = '';
  if (l.length) S.toNew ? intakeFiles(l) : work.files(l);
};
$('numfile').onchange = e => {
  const l = [...e.target.files];
  e.target.value = '';
  if (l.length) nums.files(l);
};
$('pic').onchange = e => {
  const l = [...e.target.files];
  e.target.value = '';
  if (l.length) S.figTo ? swapPic(S.figTo, l[0]) : addPics(l);
};
function fromFile(f, text, id = docId()) {
  const { doc, note } = readAny(text);
  if (!doc.text.trim()) return toast('这份文件里没找到正文。');
  take(
    id,
    doc,
    note ||
      `读进来了：${doc.text.split('\n').filter(x => x.trim()).length} 段${doc.art.size ? `，${doc.art.size} 张配图` : ''}${doc.cover ? '，有封面' : ''}。`,
  );
}
// 拖到哪里都收。排版文件落在稿签上，就给这一篇；别的给缺原文的那篇，或者新收一篇
const forThis = (files, el) => {
  const r = cur(),
    page = files.every(isPage),
    pics = files.every(f => /^image\//.test(f.type));
  if (!r) return page && !el?.closest?.('#add');
  if (!el?.closest?.('#slip')) return false;
  return page || (!work.pairOf(r.id) && !S.docs.has(r.id)) || (pics && S.docs.has(r.id) && !$('lay').hidden);
};
for (const type of ['dragover', 'dragleave', 'drop'])
  document.addEventListener(type, e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    const slip = !!e.target.closest?.('#slip');
    for (const k of ['drop', 'well', 'numwell']) $(k)?.classList.toggle('over', type === 'dragover' && slip);
    $('add').classList.toggle('over', type === 'dragover' && !nums.isOpen() && !(slip && ($('well') || !$('drop').hidden)));
    if (type === 'drop' && e.dataTransfer.files.length) {
      const l = [...e.dataTransfer.files];
      if (nums.isOpen() && slip) nums.files(l);
      else forThis(l, e.target) ? work.files(l) : intakeFiles(l);
    }
  });
let saver;
async function save(filename, data) {
  saver ??= (await window.claude?.use?.('downloads').catch(() => null)) ?? null;
  if (!saver) return toast('这里不能下载文件。');
  try {
    await saver.save({ filename: filename.slice(0, 120), data });
    toast('文件存好了。');
  } catch {
    toast('文件没有存下来。');
  }
}
document.addEventListener(
  'toggle',
  e => {
    if (e.target.matches?.('.other')) S.parts = e.target.open ? docId() : '';
    if (e.target.parentElement?.id === 'figs' && e.isTrusted) {
      prefs.figs = e.target.open;
      keep();
    }
  },
  true,
);
addEventListener('message', async e => {
  if (e.source !== frame()?.contentWindow || !e.data?.desk) return;
  if (e.data.desk === 'say') return toast(String(e.data.text).slice(0, 200));
  if (e.data.desk !== 'save') return;
  let data = e.data.blob;
  if (!data && /^data:/.test(e.data.href)) {
    const [h, b] = e.data.href.split(','),
      s = atob(b);
    data = new Blob([Uint8Array.from(s, c => c.charCodeAt(0))], { type: h.slice(5).split(';')[0] });
  }
  if (data) save(String(e.data.name), data);
});
// “预览”那一行停在最上面了没有
const stick = () => $('peek').classList.toggle('stuck', $('mark').getBoundingClientRect().top < 0);
addEventListener('scroll', stick, { passive: true });
new IntersectionObserver(stick).observe($('mark'));
addEventListener('pagehide', () => {
  if (pull()) draftOut(frameFor);
});

/* ---------- 开始 ---------- */
if (config.ledgerURL) $('ledger').href = config.ledgerURL;
else $('ledger').hidden = true;
async function boot() {
  S.linking = true;
  drawSync();
  try {
    mcp = (await window.claude?.use?.('mcp')) ?? null;
  } catch {
    mcp = null;
  }
  S.linking = false;
  S.up = work.boot();
  if (!mcp) {
    S.loading = false;
    draw();
    drawDraft();
    hint('没有连上 Notion。排版还能用，收稿和记录要在 Claude 里打开这个页面。');
    return;
  }
  await load();
  const r = $('links').value.trim() ? null : dueNow();
  if (r && prefs.met !== today()) {
    // 每天头一回打开，要发的那篇已经摆好。之后停在你上次看的那篇
    Object.assign(prefs, { met: today(), tab: 'hand' });
    act.pick({ id: r.id });
  } else if (prefs.sel && rowOf(prefs.sel)) {
    document.body.classList.toggle('open', !!S.reopen);
    if (WIDE.matches) S.show = prefs.sel; // 稿签上摆着上次那一篇，左边也翻到它
    drawList();
    open(prefs.sel);
  } else {
    prefs.sel = null;
    drawDraft();
  }
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ links: $('links').value, open: document.body.classList.contains('open') }));
const start = d => {
  if (d?.links) $('links').value = d.links;
  typed();
  S.reopen = d?.open;
  draw();
  drawDraft();
  boot();
};
hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
