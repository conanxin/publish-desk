// 台账里每一行的页面长什么样：解读、译文、原文给人看，最下面折起来的“发布台的数据”给程序恢复稿子用。
// 页面里你自己写的东西不动，只换这几节。
import { bare, fence, parse, rich, takeBlock, takePair } from './marks.js';
import { live, show } from './translate.js';
import { FULL } from './read.js';
import { GONE, isGone } from './pics.js';

const NOTE = '这一节由发布台写入，要改请在发布台里改，这里会跟着换。';
const DATA = '发布台的数据',
  DATANOTE = '发布台靠下面两块恢复排版和对读，请不要改。';
const MINE = { 解读: 'view', 译文: 'zh', 原文: 'src', [DATA]: 'data', 对读稿: 'data', 配图: 'data' };

/* ---------- 文字写成 Notion 认得的样子 ---------- */
const safe = s => String(s ?? '').replace(/[\\`*_~[\]<>$^|{}]/g, '\\$&');
const start = s => s.replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2').replace(/^([#+-])(?=\s|$)/, '\\$1');
const href = u => (/[()\s]/.test(u) ? `<${u}>` : u);
const inline = s => {
  let out = '',
    i = 0;
  const t = String(s ?? '');
  for (const m of t.matchAll(rich())) {
    out += safe(t.slice(i, m.index)) + (m[1] ? `<b>${links(m[1])}</b>` : `[${safe(m[2])}](${href(m[3])})`);
    i = m.index + m[0].length;
  }
  return start(out + safe(t.slice(i)));
};
// 粗体里套着的链接
const links = s => {
  let out = '',
    i = 0;
  for (const m of s.matchAll(rich())) {
    if (!m[2]) continue;
    out += safe(s.slice(i, m.index)) + `[${safe(m[2])}](${href(m[3])})`;
    i = m.index + m[0].length;
  }
  return out + safe(s.slice(i));
};
const gray = t => `<p color="gray">${t}</p>`;
const strong = t => `<b>${links(String(t ?? '').replace(/\*\*/g, ''))}</b>`; // 用 <b>，星号挨着中文引号或书名号时 Notion 不认

const where = n => String(n).replace(/-/g, ' 到 ');
const said = s =>
  inline(
    String(s || '')
      .replace(/(\d)］\s*［(?=\d)/g, '$1、') // 连着几个段号并成一处
      .replace(/［(\d+(?:[、-]\d+)*)］/g, (m, n, i, all) => {
        const open = (all.slice(0, i).match(/[（(]/g) || []).length > (all.slice(0, i).match(/[）)]/g) || []).length;
        return open
          ? `第 ${where(n)} 段${/^[）)，。；、：,;:]|^$/.test(all.slice(i + m.length, i + m.length + 1)) ? '' : '，'}`
          : `（第 ${where(n)} 段）`;
      }), // 已经在括号里的，不再套一层
  );
export function viewText(p, size) {
  const v = p.view;
  if (!v) return null;
  const out = ['# 解读'],
    put = (...l) => out.push(...l.filter(Boolean)),
    list = (name, l) => l.length && put(l.map(t => `- <b>${name}</b> ${said(t)}`).join('\n'));
  put(
    `<callout icon="📖" color="${{ 值得译: 'red_bg', 可译可不译: 'yellow_bg' }[v.worth] || 'gray_bg'}">\n${v.worth ? `<b>${v.worth}。</b> ` : ''}${said(v.one || v.gist)}\n</callout>`,
  );
  put(gray(`${FULL[v.full || '']}${v.lack ? '：' + said(v.lack) : ''}　${size}　解读于 ${v.at || ''}，由 Claude 写成，没有逐条查证。`));
  if (v.gist) put('## 讲了什么', said(v.gist));
  if (v.flow.length)
    put('## 怎么推进', v.flow.map(f => `- ${f.a ? `<b>第 ${f.a === f.b ? f.a : `${f.a} 到 ${f.b}`} 段</b> ` : ''}${said(f.t)}`).join('\n'));
  if (v.points.length) put('## 要点', v.points.map(x => `- ${said(x.t)}${x.p ? `（第 ${x.p} 段）` : ''}`).join('\n'));
  if (v.read.length) put('## 怎么读它', ...v.read.map(said));
  if (v.know.length) put('## 要先知道的', v.know.map(k => `- ${k.s ? `<b>${safe(k.s)}</b> ` : ''}${said(k.t)}`).join('\n'));
  if (v.good.length || v.weak.length) {
    put('## 站得住的，要打问号的');
    list('站得住', v.good);
    list('要打问号', v.weak);
  }
  put('## 译不译');
  if (v.worth)
    put(`<b>${v.worth}</b>${v.plat ? `，适合${/^[A-Z]/.test(v.plat) ? ' ' : ''}${v.plat}${v.fit ? '：' + said(v.fit) : ''}` : ''}`);
  list('理由', v.why);
  list('顾虑', v.but);
  list('难点', v.hard);
  list(
    '相关',
    v.kin.map(k => `${k.n}：${k.t}`),
  );
  const w = v.web;
  if (w)
    put(
      '## 上网查到的',
      (w.zh.length ? w.zh.map(x => `- 已有中文译文：[${safe(x.t)}](${href(x.u)})`) : ['- 没有查到中文译文'])
        .concat(
          w.who ? `- 作者：${said(w.who)}${w.who_u ? ` [来源](${href(w.who_u)})` : ''}` : [],
          w.say ? `- 反响：${said(w.say)}${w.say_u ? ` [来源](${href(w.say_u)})` : ''}` : [],
        )
        .join('\n'),
      gray(`查于 ${w.at}`),
    );
  return out.join('\n\n');
}

// 译文：照排版稿的顺序写成能读的正文，图放在原来的位置
export function zhText(doc, refs = new Map()) {
  if (!doc?.text?.trim()) return null;
  const { blocks, sources } = parse(doc.text),
    out = ['# 译文', gray(NOTE)],
    put = t => {
      if (t) out.push(t);
    };
  put(doc.title && strong(doc.title));
  put(doc.digest && gray(safe(doc.digest)));
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i],
      next = blocks[i + 1],
      t = b.t;
    if (b.k === 'figure') {
      const r = refs.get(b.id),
        u = sources.get(b.id);
      put(r ? `<image source="${r}" />` : gray(u ? `图 ${b.id} 没有存进来，[看原图](${href(u)})` : `图 ${b.id} 没有存进来`));
      put(b.caps.length && gray(b.caps.map(inline).join('　')));
      continue;
    }
    if (b.k === 'video') {
      put(gray('这里有一段视频'));
      continue;
    }
    if (b.k === 'num' && next?.k === 'head') {
      put('## ' + safe(bare(t + '　' + next.t)));
      i++;
      continue;
    }
    if ((b.k === 'personq' || b.k === 'person') && next && ['p', 'q'].includes(next.k)) {
      put(next.k === 'q' ? strong(`${t}：${next.t}`) : `${strong(t + '：')}${inline(next.t)}`);
      i++;
      continue;
    }
    if (b.k === 'head') put('## ' + safe(bare(t)));
    else if (['sub', 'workhead', 'bundle'].includes(b.k)) put('### ' + safe(bare(t)));
    else if (b.k === 'quote') put('> ' + inline(t));
    else if (b.k === 'part') put('---');
    else if (b.k === 'stanza') put(t.split(' / ').map(safe).join('\\\n'));
    else if (b.k === 'foot') put(gray((/^(?:译|译者|编辑|编者)?注(?=[\s　：:])/.test(t) ? '' : '译注：') + inline(t)));
    else if (['em', 'q', 'personq', 'person', 'lead', 'reader', 'volume', 'prompt', 'num'].includes(b.k)) put(strong(t));
    else if (['kicker', 'meta', 'note', 'aside', 'credit', 'book', 'booknote', 'job', 'orig', 'date', 'jump', 'source'].includes(b.k))
      put(gray(inline(t)));
    else put(inline(t));
  }
  return out.join('\n\n');
}

const toggle = (title, body) => `<toggle heading="h1">\n${title}\n\n${body}\n</toggle>`;
const italic = (p, s) => {
  let out = '',
    i = 0;
  for (const m of s.matchAll(/\[([^\]]*)\]\(L(\d+)\)|(?<![\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])/gu)) {
    const u = p.links[m[2] - 1];
    out += safe(s.slice(i, m.index)) + (m[3] ? `*${safe(show(m[3]))}*` : u ? `[${safe(show(m[1]))}](${href(u)})` : safe(show(m[1])));
    i = m.index + m[0].length;
  }
  return start(out + safe(s.slice(i)));
};
export function srcText(p) {
  // 段号写在前面，解读里说的“第 12 段”在这里找
  const no = b => `<span color="gray">${b.id}　</span>`,
    line = b => {
      if (b.k === 'hr') return '---';
      if (b.k === 'pic')
        return /^https:/.test(b.img || '') ? gray(`${b.id}　[图](${href(b.img)})`) : isGone(b.img) ? gray(`${b.id}　（${GONE}）`) : '';
      return b.k === 'head'
        ? `### ${no(b)}${safe(show(b.t))}`
        : b.k === 'quote'
          ? `> ${no(b)}${italic(p, b.t)}`
          : b.k === 'li'
            ? `- ${no(b)}${italic(p, b.t)}`
            : ['cap', 'fn'].includes(b.k)
              ? gray(`${b.id}　${italic(p, b.t)}`)
              : no(b) + italic(p, b.t);
    };
  return toggle(
    '原文',
    [gray([p.meta.author, p.meta.journal, p.meta.date].filter(Boolean).map(safe).join('　') || '没有署名'), ...live(p).map(line)]
      .filter(Boolean)
      .join('\n\n'),
  );
}
const dataText = (body, pair, spare = []) =>
  toggle(
    DATA,
    [DATANOTE, body != null && fence(body), pair != null && fence(pair, '对读稿'), ...spare.map(([no, r]) => `<image source="${r}" />`)]
      .filter(Boolean)
      .join('\n\n'),
  );

/* ---------- 拆开、换掉、拼回去 ---------- */
// 顶层切块：一级标题管到下一个一级标题、折叠块或代码块，折叠块整块算一块，标题外面的代码块单独算
export function cut(content) {
  const out = [];
  let cur = null,
    ticks = '',
    deep = 0;
  const open = (kind, name = '') => {
    cur = { kind, name, lines: [] };
    out.push(cur);
  };
  for (const l of String(content || '').split('\n')) {
    if (ticks) {
      cur.lines.push(l);
      if (l.trim() === ticks) {
        ticks = '';
        if (cur.kind === 'code' && !deep) cur = null;
      }
      continue;
    }
    const f = l.match(/^(`{3,}|~{3,})/)?.[1],
      h = l.match(/^# (.+)$/);
    if (deep) {
      cur.lines.push(l);
      if (f) ticks = f;
      else if (/^<toggle\b/.test(l)) deep++;
      else if (/^<\/toggle>/.test(l)) {
        if (!--deep) cur = null;
      } else if (cur.kind === 'fold' && !cur.name && l.trim()) cur.name = l.trim();
      continue;
    }
    if (/^<toggle\b/.test(l)) {
      open(/heading="h1"/.test(l) ? 'fold' : 'text');
      cur.lines.push(l);
      deep = 1;
      continue;
    }
    if (h) {
      open('part', h[1].trim());
      cur.lines.push(l);
      continue;
    }
    if (f) {
      if (cur?.kind !== 'part' || !MINE[cur.name]) open('code');
      cur.lines.push(l);
      ticks = f;
      continue;
    }
    if (!cur) {
      if (!l.trim()) continue;
      open('text');
    }
    cur.lines.push(l);
  }
  return out.map(c => ({ ...c, text: c.lines.join('\n').trim() })).filter(c => c.text);
}
const mine = c => (['part', 'fold'].includes(c.kind) ? MINE[c.name] || '' : '');
// 排版稿：在“发布台的数据”里找。旧页面没有这一节，就找写着“标题：”的代码块。loose：别的工具写的译稿，没有标题那一行也认
export function layoutOf(page, loose) {
  const list = cut(page),
    fold = list.find(c => c.kind === 'fold' && c.name === DATA),
    b = takeBlock(fold ? fold.text : page);
  return b != null && (fold || /^\s*标题\s*[：:]/.test(b) || (loose && !list.some(mine))) ? b : null;
}
const kindOf = (c, page) =>
  c.kind === 'code' ? (c.text.includes(layoutOf(page) ?? '\u0000') || c.text.includes(takePair(page) ?? '\u0000') ? 'data' : '') : mine(c);
export const isNew = page => cut(page).some(c => c.kind === 'fold' && c.name === DATA); // 已经是现在这种样子
export const isOurs = page => cut(page).some(c => ['view', 'src', 'data'].includes(kindOf(c, page))); // 发布台写过的页面
// 数据那几节里，不是我们写的字留着
const left = c => {
  let on = '';
  return c.lines
    .filter(l => {
      const f = l.match(/^(`{3,}|~{3,})/)?.[1];
      if (on) {
        if (l.trim() === on) on = '';
        return false;
      }
      if (f) {
        on = f;
        return false;
      }
      return !/^(# |<\/?toggle|<image|<\/image|!\[)/.test(l) && ![DATA, DATANOTE].includes(l.trim()) && !/^\d{1,3}$/.test(l.trim());
    })
    .join('\n')
    .trim();
};
// now：{view, zh, src, body, pair, refs}。没给的那一节照旧，给 null 就去掉
export function compose(content, now) {
  const list = cut(content),
    had = {},
    top = [],
    tail = [];
  let met = false;
  for (const c of list) {
    const k = kindOf(c, content);
    if (k) {
      met = true;
      if (k !== 'data') had[k] = c.text;
      else if (c.kind !== 'code' && left(c)) tail.push(left(c));
    } else (met ? tail : top).push(c.text);
  }
  const pick = k => (now[k] === undefined ? had[k] : now[k]),
    zh = pick('zh'),
    used = String(zh || ''),
    spare = [...(now.refs || new Map())].filter(([, r]) => !used.includes(r));
  return [...top, pick('view'), zh, pick('src'), dataText(now.body ?? layoutOf(content), now.pair ?? takePair(content), spare), ...tail]
    .filter(Boolean)
    .join('\n\n');
}
