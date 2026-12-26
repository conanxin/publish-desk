// 把公众号模板的标记稿转成 Medium / Substack 能识别的基本 HTML。
// 标记的写法和模板里的 readLine() 一致：一行一段，[标记] 文字，## 小标题，> 引语。
const NAMES = {
  正文: 'p',
  章节: 'head',
  章号: 'num',
  重点: 'em',
  引语: 'quote',
  译注: 'foot',
  栏目: 'kicker',
  信息: 'meta',
  提问: 'q',
  注释: 'note',
  小题: 'sub',
  分隔: 'part',
  提问人: 'personq',
  发言人: 'person',
  插话: 'aside',
  时间点: 'jump',
  结尾: 'prompt',
  署名: 'source',
  出处: 'date',
  下期: 'end',
  原隔: 'orig',
  题注: 'credit',
  英文书名: 'book',
  书名说明: 'booknote',
  导题: 'lead',
  书名: 'workhead',
  合荐: 'bundle',
  分册: 'volume',
  旁引: 'cited',
  著者: 'writer',
  荐书人: 'reader',
  职务: 'job',
  诗节: 'stanza',
};
const VIDEO = /^\[(视频介绍|视频标题|视频|视频说明|视频索引|视频占位|编辑提示)\](?!\()\s*(.*)$/;
const LINK = 'https?:\\/\\/(?:[^\\s()<>]|\\((?:[^\\s()<>]|\\([^\\s()<>]*\\))*\\))+';
const RICH = new RegExp('\\*\\*([^*]+)\\*\\*|\\[([^\\]\\n]+)\\]\\((' + LINK + ')\\)', 'gi');
export const rich = () => new RegExp(RICH.source, 'gi'); // 粗体和链接

export const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function readLine(line) {
  const s = line.trim();
  if (s.startsWith('## ')) return ['head', s.slice(3).trim()];
  if (s.startsWith('> ')) return ['quote', s.slice(2).trim()];
  if (/^\*\*[^*]+\*\*$/.test(s)) return ['em', s.slice(2, -2).trim()];
  const m = s.match(/^\[([^\]]+)\]\s+(.+)$/) || s.match(/^\[(书名说明|译注|英文书名)\](?!\(https?:\/\/)(\S.*)$/);
  if (m && Object.hasOwn(NAMES, m[1])) return [NAMES[m[1]], m[2].trim()];
  return ['p', s];
}

// 逐行读成段落块，图、图注、视频和编辑提示单独标出来
export function parse(text) {
  const blocks = [],
    sources = new Map(),
    unknown = [];
  let figure = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s) {
      figure = null;
      continue;
    }
    if (/^\[封面图注\](?=\s|$)/.test(s)) {
      figure = null;
      continue;
    }
    const pic = s.match(/^\[配图\]\s*(\d{1,6})$/);
    if (pic) {
      figure = { k: 'figure', id: String(Number(pic[1])).padStart(2, '0'), caps: [] };
      blocks.push(figure);
      continue;
    }
    const cap = s.match(/^\[图注\](?:\s+(.*))?$/);
    if (cap) {
      if (figure && cap[1]) figure.caps.push(cap[1].trim());
      continue;
    }
    const v = s.match(VIDEO);
    if (v) {
      if (v[1] === '编辑提示') {
        const from = v[2].match(/^图源\s*(\d{1,6})\s+(https:\/\/\S+)$/);
        if (from) sources.set(String(Number(from[1])).padStart(2, '0'), from[2]);
        continue;
      }
      figure = null;
      if (v[1] === '视频' || v[1] === '视频占位') blocks.push({ k: 'video' });
      else if (v[2]) blocks.push({ k: { 视频介绍: 'p', 视频标题: 'sub', 视频说明: 'credit', 视频索引: 'jump' }[v[1]], t: v[2] });
      continue;
    }
    figure = null;
    const [k, t] = readLine(s);
    if (!t) continue;
    const odd = k === 'p' && s.match(/^\[([^\]]{1,8})\](?!\()/);
    if (odd && !Object.hasOwn(NAMES, odd[1])) unknown.push(odd[1]);
    blocks.push({ k, t });
  }
  return { blocks, sources, unknown };
}

const LINKED = '\\[([^\\]\\n]+)\\]\\((' + LINK + ')\\)',
  THICK = /^\*\*[^*]+\*\*$/;
// 粗体和链接套在一起的，拆成一层。整行都粗，粗体放在外面；夹在句子里的，链接那几个字不加粗
export function unnest(line) {
  const one = line.match(new RegExp('^' + LINKED + '$', 'i'));
  if (one && THICK.test(one[1])) return `**[${one[1].slice(2, -2)}](${one[2]})**`;
  const s = line.replace(new RegExp(LINKED, 'gi'), (_, t, u) => `[${t.replace(/\*\*/g, '')}](${u})`);
  if (THICK.test(s)) return s;
  return s.replace(/\*\*([^*]+)\*\*/g, (m, t) => {
    const l = t.split(new RegExp('(\\[[^\\]\\n]+\\]\\(' + LINK + '\\))', 'gi'));
    return l.length < 2 ? m : l.map((v, i) => (i % 2 || !v.trim() ? v : `**${v}**`)).join('');
  });
}
function inline(s) {
  let out = '',
    i = 0;
  const t = unnest(s);
  for (const m of t.matchAll(RICH)) {
    out += esc(t.slice(i, m.index));
    out += m[1] ? `<strong>${inline(m[1])}</strong>` : `<a href="${esc(m[3])}">${esc(m[2])}</a>`;
    i = m.index + m[0].length;
  }
  return out + esc(t.slice(i));
}
export const bare = s => unnest(s).replace(RICH, (_, b, t) => (b ? bare(b) : t));
const strong = s => `<strong>${inline(s.replace(/\*\*([^*]+)\*\*/g, '$1'))}</strong>`;

// doc: {title, digest, url, text, art: Map(id -> {src, alt})}
// opt: {heads, notes, captions, pictures, ai, aiText, origin}
export function convert(doc, opt = {}) {
  const o = { heads: true, notes: true, captions: true, pictures: true, ai: false, aiText: '', origin: true, ...opt };
  const { blocks, sources, unknown } = parse(doc.text);
  const html = [],
    text = [],
    captions = [],
    manual = [];
  let videos = 0;
  const put = (h, t) => {
    html.push(h);
    if (t) text.push(t);
  };
  if (o.ai && o.aiText.trim()) put(`<p><em>${inline(o.aiText.trim())}</em></p>`, bare(o.aiText.trim()));

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i],
      next = blocks[i + 1];
    if (b.k === 'figure') {
      if (!o.pictures) continue;
      const pic = doc.art?.get?.(b.id),
        url = sources.get(b.id) || (/^https:\/\//.test(pic?.src || '') ? pic.src : '');
      const cap = b.caps.join('　');
      if (cap) captions.push({ id: b.id, text: bare(cap) });
      if (url) html.push(`<figure><img src="${esc(url)}" alt="${esc(pic?.alt || '')}"></figure>`);
      else {
        manual.push(b.id);
        put(`<p data-slot="${esc(b.id)}">［在这里上传配图 ${esc(b.id)}］</p>`, `［在这里上传配图 ${b.id}］`);
      }
      if (cap && o.captions) put(`<p><em>${inline(cap)}</em></p>`, bare(cap));
      continue;
    }
    if (b.k === 'video') {
      videos++;
      put('<p data-slot="video">［在这里插入视频］</p>', '［在这里插入视频］');
      continue;
    }
    if (!o.heads && ['head', 'num', 'credit'].includes(b.k)) continue;
    if (o.heads && b.k === 'orig') continue;
    if (!o.notes && b.k === 'foot') continue;
    let t = b.t;
    // 章号并进小标题，问答的人名并进第一段
    if (b.k === 'num' && next?.k === 'head') {
      put(`<h2>${inline(t + '　' + next.t)}</h2>`, bare(t + '　' + next.t));
      i++;
      continue;
    }
    if ((b.k === 'personq' || b.k === 'person') && next && ['p', 'q'].includes(next.k)) {
      const who = `${t}：`;
      put(next.k === 'q' ? `<p>${strong(who + next.t)}</p>` : `<p>${strong(who)}${inline(next.t)}</p>`, bare(who + next.t));
      i++;
      continue;
    }
    if (b.k === 'stanza') {
      const l = t.split(' / ');
      put(`<p>${l.map(esc).join('<br>')}</p>`, l.join('\n'));
      continue;
    }
    if (b.k === 'part') {
      put(`<hr><h2>${inline(t)}</h2>`, bare(t));
      continue;
    }
    if (b.k === 'source') {
      put(`<hr><p>${inline(t)}</p>`, bare(t));
      continue;
    }
    if (b.k === 'head') {
      put(`<h2>${inline(t)}</h2>`, bare(t));
      continue;
    }
    if (['sub', 'workhead', 'bundle'].includes(b.k)) {
      put(`<h4>${inline(t)}</h4>`, bare(t));
      continue;
    }
    if (b.k === 'quote') {
      put(`<blockquote>${inline(t)}</blockquote>`, bare(t));
      continue;
    }
    if (['em', 'q', 'personq', 'person', 'reader', 'volume', 'prompt', 'num'].includes(b.k)) {
      put(`<p>${strong(t)}</p>`, bare(t));
      continue;
    }
    if (['foot', 'note', 'aside', 'kicker', 'meta', 'credit', 'book', 'booknote', 'job', 'orig'].includes(b.k)) {
      put(`<p><em>${inline(t)}</em></p>`, bare(t));
      continue;
    }
    put(`<p>${inline(t)}</p>`, bare(t));
  }
  const url = /^https?:\/\//.test(doc.url || '') ? doc.url.trim() : '';
  if (o.origin && url && !doc.text.includes(url)) put(`<hr><p>原文链接：<a href="${esc(url)}">${esc(url)}</a></p>`, '原文链接：' + url);
  const title = (doc.title || '').trim(),
    digest = (doc.digest || '').trim();
  const top = (title ? `<h1>${esc(title)}</h1>` : '') + (digest ? `<h4>${esc(digest)}</h4>` : '');
  return {
    body: html.join('\n'),
    bodyText: text.join('\n\n'),
    full: top + '\n' + html.join('\n'),
    fullText: [title, digest, ...text].filter(Boolean).join('\n\n'),
    titleHTML: `<h1>${esc(title)}</h1>`,
    digestHTML: `<h4>${esc(digest)}</h4>`,
    captions,
    manual,
    videos,
    unknown: [...new Set(unknown)],
    figures: blocks.filter(b => b.k === 'figure').length,
    count: text.join('').replace(/\s/g, '').length,
  };
}

// 台账页面里存的样子：标题、摘要、原文各一行，--- 以下是正文
export function pack(doc) {
  const one = s =>
    String(s || '')
      .replace(/\s*\n\s*/g, ' ')
      .trim();
  return `标题：${one(doc.title)}\n摘要：${one(doc.digest)}\n原文：${one(doc.url)}\n---\n${String(doc.text || '')
    .replace(/\r/g, '')
    .trimEnd()}`;
}
export function unpack(s) {
  const doc = { title: '', digest: '', url: '', text: '' },
    lines = String(s || '')
      .replace(/\r/g, '')
      .split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(标题|摘要|原文链接|原文)\s*[：:]\s*(.*)$/);
    if (!m) break;
    doc[m[1] === '标题' ? 'title' : m[1] === '摘要' ? 'digest' : 'url'] = m[2].trim();
  }
  if (/^\s*-{3,}\s*$/.test(lines[i] || '')) i++;
  doc.text = lines.slice(i).join('\n').trimEnd();
  return doc;
}

// 页面里有两个代码块：排版稿，和以“对读稿”开头的对读稿。整页怎么拼见 page.js
const FENCES = /(^|\n)(`{3,})[^\n`]*\n([\s\S]*?)\n\2(?=\n|$)/g;
// 太长的稿子分几块存，后面的块第一行写“对读稿 续 2”，读的时候接回来
const MORE = /^(对读稿|排版稿) 续 \d+\n/;
const find = (content, pair) => {
  const all = [...String(content || '').matchAll(FENCES)].map(m => m[3]),
    l = all.filter(t => !MORE.test(t) && /^对读稿/.test(t) === pair),
    head = pair ? l[0] : (l.find(t => /^\s*标题\s*[：:]/.test(t)) ?? l[0]); // 你自己贴的代码块不当成排版稿
  return head == null
    ? null
    : [head, ...all.filter(t => t.match(MORE)?.[1] === (pair ? '对读稿' : '排版稿')).map(t => t.replace(MORE, ''))].join('\n');
};
// 正文里要是有三个以上连着的反引号，Notion 会把代码块认乱。存进去之前换成全角的，读出来再换回来
const swap = (s, from, to) => s.replace(new RegExp(from + '{3,}', 'g'), m => to.repeat(m.length));
const back = t => (t == null ? null : swap(t, '｀', '`'));
export const takeBlock = content => back(find(content, false));
export const takePair = content => back(find(content, true));
// 译稿直接写在页面里、没放进代码块时，把 Notion 的写法还原成标记稿
export function fromPage(content) {
  const lines = String(content || '')
    .replace(FENCES, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !/^<[^>]+>$/.test(l))
    .map(l => {
      let s = l
        .replace(/<\/?b>/g, '**')
        .replace(/<br\s*\/?>/g, ' ')
        .replace(/<mention[^>]*>([^<]*)<\/mention>/g, '$1')
        .replace(/<\/?(i|u|s|span|p|date|quote|callout)\b[^>]*>/g, '');
      s = s.replace(/^#{1,4}\s+/, '## ').replace(/^!\[([^\]]*)\]\([^)]*\)$/, '');
      return s
        .replace(/\\([\\`*_{}[\]()#+\-.!~|<>$^])/g, '$1')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .trim();
    })
    .filter(Boolean);
  return lines.join('').length >= 200 ? lines.join('\n') : null;
}
/* ---------- 从早先的译稿页里取稿 ---------- */
// 页里附的排版文件。写着“全译”的排前面
export function filesIn(content) {
  const out = new Map();
  for (const [, ref] of String(content || '').matchAll(/="(notion-file-block:\/\/[^"\s]+)"/g)) {
    const src = ref.replace(/&amp;/g, '&');
    let name = src.match(/[?&]name=([^&]+)/)?.[1] || '';
    try {
      name = decodeURIComponent(name);
    } catch {
      /* 名字认不出来就照原样 */
    }
    if (/\.(html?|txt|md)$/i.test(name) && !/对照|校对|字幕/.test(name)) out.set(src, name);
  }
  return [...out]
    .map(([ref, name]) => ({ ref, name, web: /\.html?$/i.test(name) }))
    .sort((a, b) => b.web - a.web || /全译|译文/.test(b.name) - /全译|译文/.test(a.name));
}
// 译稿不在这一页时，去哪几页找：它的子页、上一层，和前面写明“译文”“全文”的链接。
// 单独一行全是链接的，里面那几页要再验一下是不是同一个项目的（ask）。别的链接多半是以前几期的译稿，跟过去会拿错
export function linksIn(page, name = '') {
  const s = String(page || ''),
    out = new Map(),
    num = t => t.match(/^0?(\d{1,2})[\s　]/)?.[1],
    add = (url, t, ask) => {
      const id = url
        .replace(/-/g, '')
        .match(/[0-9a-f]{32}/i)?.[0]
        .toLowerCase();
      if (!id || !ZH.test(t) || /复盘|手册|清单|规划|台账/.test(t)) return;
      if (ask && (/深读|精读|细读|解读/.test(t) || (num(name) && num(t) && num(name) !== num(t)))) return;
      if (!out.has(id) || !ask) out.set(id, { id, name: t, ask: !!ask });
    };
  for (const l of s.split('\n')) {
    const bare = !han(
      l
        .replace(/<mention [^>]*>[^<]*<\/mention>/g, '')
        .replace(/\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/<[^>]+>/g, ''),
    );
    for (const m of l.matchAll(/<mention url="([^"]+)"[^>]*>([^<]*)<\/mention>/g))
      if (/(?:全译|译文|译本|译稿|正文|全文)[^<>。]{0,12}$/.test(l.slice(0, m.index))) add(m[1], m[2]);
      else if (bare) add(m[1], m[2], true);
  }
  for (const m of s.matchAll(/<page url="([^"]+)"[^>]*>\s*([^<]*?)\s*<\/page>/g)) add(m[1], m[2]);
  for (const m of s.matchAll(/<parent-page url="([^"]+)" title="([^"]*)"/g)) add(m[1], m[2]);
  return [...out.values()].slice(0, 3);
}
// 用 Markdown 写的译稿
export function fromMd(text) {
  const out = [];
  let title = '',
    no = 0,
    cut = 0;
  for (const l of String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(v => v.trim())) {
    if (!l || /^-{3,}$|^\*{3,}$/.test(l)) continue;
    const h = l.match(/^(#{1,6})\s+(.+)$/),
      img = l.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)[^)]*\)$/);
    if (h?.[1] === '#' && !title && !out.length) title = h[2].replace(/\*\*/g, '');
    else if (h) out.push('## ' + h[2].replace(/\*\*/g, ''));
    else if (img) {
      no++;
      const n = String(no).padStart(2, '0');
      out.push(`[配图] ${n}`);
      if (img[1]) out.push(`[图注] ${img[1]}`);
      out.push(`[编辑提示] 图源 ${n} ${img[2]}`);
    } else if (/^\[[^\]]{0,6}第\s*\d+\s*页\]\([^)]*\)$/.test(l)) cut++;
    else
      out.push(
        l
          .replace(/^>\s*(\*\*)?(译注|注|编者按)(\*\*)?[\s　：:]*/, '[注释] $2　')
          .replace(/^[-*+]\s+/, '· ')
          .replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, '$1$2')
          .replace(/\\([\\`*_{}[\]()#+\-.!~|<>$^])/g, '$1'),
      );
  }
  return { title, digest: '', url: '', text: out.join('\n'), size: han(out.join('')), pics: 0, cut: 0, pages: cut };
}
// 哪些标题下面是译文，哪些只是在谈翻译
const ZH = /全译|译文|译稿|阅读全文/,
  ABOUT = /说明|复盘|查证|检索|核对|校[对订读记]|记录|封面|对照|清单|版本|排版|预览|手册/;
const han = s => (s.match(/[㐀-鿿]/g) || []).length;
const clean = s =>
  s
    .replace(/<\/?(b|strong)>/g, '**')
    .replace(/\*{4}/g, '')
    .replace(/<br\s*\/?>/g, ' ')
    .replace(/<date start="(\d+)-(\d+)-(\d+)"[^>]*\/>/g, (_, y, m, d) => `${y} 年 ${+m} 月 ${+d} 日`)
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~|<>$^])/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
// 视频时间点：带链接的、带方括号的，或者后面空一格的
const AT = '\\d{1,2}:\\d{2}(?::\\d{2})?',
  CLOCK = `(?:\\[${AT}\\]\\(https?:[^)]*\\)[\\s　]*|\\[${AT}\\][\\s　]*|${AT}(?:[　]\\s*|\\s{2,}|$))`,
  HEAD_AT = new RegExp(`^(?:(\\d{1,2})[\\s　]*[／/|｜·][\\s　]*)?${CLOCK}[·|｜／/\\s　]*`),
  NAME_AT = new RegExp(`^(\\*\\*[^*\\n]{1,24}\\*\\*[\\s　]*)${CLOCK}`),
  LINE_AT = new RegExp(`^${CLOCK}`);
const headText = s =>
  clean(s)
    .replace(/\*\*/g, '')
    .replace(new RegExp(`[\\s　·|｜]*(?:\\[${AT}\\](?:\\(https?:[^)]*\\))?|${AT})\\s*$`), '')
    .replace(HEAD_AT, (_, n) => (n ? n + '　' : ''))
    .trim();
const blank = (L, i) => {
  while (i < L.length && !L[i]) i++;
  return i;
};
// 每个标题管到哪一行：折叠标题到它收尾，普通标题到同级或更高一级的下一个标题
function outline(L) {
  const heads = [],
    open = [];
  for (let i = 0; i < L.length; i++) {
    const h = L[i].match(/^(#{1,4})\s+(.+)$/);
    if (h) heads.push({ n: h[1].length, t: headText(h[2]), i: i + 1, in: open.at(-1) });
    else if (/^<(toggle|details)\b/.test(L[i])) {
      const k = blank(L, i + 1),
        o = { n: Number(L[i].match(/heading="h(\d)"/)?.[1] || 5), t: headText(L[k] || ''), i: k + 1, in: open.at(-1) };
      heads.push(o);
      open.push(o);
    } else if (/^<\/(toggle|details)>/.test(L[i])) {
      const o = open.pop();
      if (o) o.j = i;
    }
  }
  heads.forEach((h, k) => {
    h.j ??= heads.slice(k + 1).find(v => v.in === h.in && v.n <= h.n)?.i - 1 || h.in?.j || L.length;
  });
  return heads;
}
const plainLines = content =>
  String(content || '')
    .replace(FENCES, '\n')
    .split('\n')
    .map(l => l.trim());
// 页里单独交代的发布标题、摘要和原文链接
export function topOf(content) {
  const L = plainLines(content),
    line = re => clean(L.find(l => re.test(clean(l))) || '').match(re)?.[1] || '',
    URL_ = '(https?:\\/\\/(?!chatgpt\\.com)[^)\\s]+)';
  return {
    title: line(/^\*\*(?:公众号|推送)?标题\*\*[\s　：:]*(.+)$/),
    digest: line(/^\*\*(?:公众号|推送)?摘要\*\*[\s　：:]*(.+)$/),
    url:
      String(content || '').match(new RegExp('\\[[^\\]\\n]*(?:英文原|原刊|原文|英文文字稿)[^\\]\\n]*\\]\\(' + URL_ + '\\)'))?.[1] ||
      line(new RegExp('^\\*\\*原文(?:链接)?\\*\\*[\\s　：:]*\\[[^\\]]*\\]\\(' + URL_ + '\\)')),
  };
}
// 页名里去掉“深读与中文全译”这类交代，剩下的就是题目
export const titleOf = name =>
  String(name || '')
    .replace(/^(?:0\d[\s　]+|\d{1,2}　+)/, '')
    .split('｜')
    .map(t => t.replace(/[\s　（(]*(?:完整)?(?:中文)?(?:全译|译文|译本|中译)[）)]*$/, '').trim())
    .filter(t => t && !/深读|精读|细读|解读|复盘|排版|发布稿|核查|查证|听读|全译|译文|中译/.test(t))
    .join('｜');
// 标题里除了“中文全译”这类字，剩下的就是题目
const named = t =>
  t
    .split(/[｜|　]+/)
    .filter(v => v && !ZH.test(v) && !ABOUT.test(v) && !/^(?:展开|点击|[上中下]篇|第.{1,3}部分|[一二三四五六七八九十\d.]+)/.test(v))
    .join('　');
// 标题是“中文全译”“译文”“译稿全文”这样的才算，“译文怎么校的”不算；收在复盘、检索这些节下面的也不算
const isZh = t =>
  /全译|阅读全文/.test(t) ||
  t
    .split(/[\s　｜|·：:]+/)
    .some(v => /^(?:[一二三四五六七八九十\d]+[、.．])?[^，。？！、]{0,6}(?:译文|译稿)(?:全文|正文|底稿)?(?:[（(].*)?$/.test(v));
// 译文直接写在页面里时，把写着“全译”“译文”的每一节取出来，长的在前
export function textsIn(content, name = '') {
  const L = plainLines(content),
    top = topOf(content),
    heads = outline(L),
    cutOut = (n, h) => {
      const v = section(L, h);
      return { ...top, name: n, ...v, title: top.title || v.title || (h.t ? named(h.t) : '') };
    };
  const all = heads
    .filter(h => isZh(h.t) && !ABOUT.test(h.t) && !heads.some(p => p.i < h.i && p.j >= h.j && /复盘|制作|检索|查证|编排/.test(p.t)))
    .map(h => ({ ...h, size: han(L.slice(h.i, h.j).join('')) }))
    .filter(h => h.size >= 800);
  // 页名写着“中文全译”，页里没有单独一节的，整页就是译文。有“正文”这个标题的，从那里开始，到谈排版、谈制作的地方为止
  if (!all.length && ZH.test(name) && !/深读|精读|细读|解读/.test(name) && !ABOUT.test(name) && han(L.join('')) >= 800) {
    const i = heads.find(h => /^(?:访谈|演讲|译文)?正文$/.test(h.t))?.i || 0,
      end = heads.find(h => h.i > i && /排版稿|公众号|复盘|制作|检索|查证|封面|配套文件/.test(h.t));
    return [cutOut(name, { i, j: end ? end.i - 1 : L.length })];
  }
  return all
    .filter(h => !all.some(v => v !== h && v.i <= h.i && v.j >= h.j))
    .sort((a, b) => b.size - a.size)
    .map(h => cutOut(h.t, h));
}
const SHOT = /^\[([^\]\n]+)\]\((https?:\/\/[^)\s]+?\.(?:jpe?g|png|webp|gif|avif)(?:\?[^)\s]*)?)\)$/i, // 整行就是一个图片链接
  // 只有你自己打得开的链接，不能带进要发的稿子
  OWN = /\[([^\]\n]*)\]\(https?:\/\/(?:chatgpt\.com|app\.notion\.com|(?:www\.)?notion\.so|claude\.ai)\/[^)\s]*\)/gi,
  AD = /赞助|口播|^片[头尾]/;
const capOf = s =>
  s
    .replace(/^[〔【［[(（]?\s*(?:配图|插图|照片|图)\s*\d{1,3}\s*[〕】］\])）]?[\s　.．、：:｜|]*/, '')
    .replace(/^(?:查看|点开|打开)?(?:原图|大图)$/, '')
    .trim();
function section(L, { i, j }) {
  const out = [],
    refs = []; // 存在 Notion 里的图，要另外去取
  let title = '',
    quote = 0,
    note = 0,
    no = 0,
    pics = 0,
    cut = 0,
    ads = 0,
    skip = false,
    begun = false;
  const shot = (url, cap) => {
    if (!/^(https?|notion-file-block):/.test(url)) return pics++;
    const n = String(++no).padStart(2, '0');
    out.push(`[配图] ${n}`);
    if (cap) out.push(`[图注] ${cap}`);
    if (/^http/.test(url)) out.push(`[编辑提示] 图源 ${n} ${url.replace(/^http:/, 'https:')}`);
    else refs.push([n, url]);
  };
  for (; i < j; i++) {
    const l = L[i];
    if (!l) continue;
    const h = l.match(/^(#{1,4})\s+(.+)$/);
    let t = h && headText(h[2]);
    if (/^<(toggle|details)\b/.test(l) || /^<h[1-4]\b[^>]*>$/.test(l)) {
      i = blank(L, i + 1);
      t = headText(L[i]);
    }
    if (t != null && t !== false) {
      begun = true;
      skip = AD.test(t); // 节目的片头、片尾和赞助口播
      if (skip) ads++;
      else if (t && !/点击.{0,4}展开/.test(t)) out.push('## ' + t);
      continue;
    }
    if (skip) continue;
    if (/^<quote\b/.test(l)) quote++;
    if (/^<\/quote>/.test(l)) quote--;
    if (/^<callout\b/.test(l)) note++;
    if (/^<\/callout>/.test(l)) note--;
    // 图：图注写在标签中间，或者写成图注带着原图的链接
    const im = l.match(/^<image\b[^>]*?\bsource="([^"]+)"[^>]*?(\/?)>(.*)$/),
      md = l.match(/^!\[([^\]]*)\]\(([^)\s]+)[^)]*\)$/);
    if (im) {
      let cap = im[3];
      while (!im[2] && !/<\/image>/.test(cap) && i + 1 < j) cap += ' ' + L[++i];
      shot(im[1].replace(/&amp;/g, '&'), capOf(clean(cap.replace(/<\/image>.*$/, ''))));
      continue;
    }
    if (md) {
      shot(md[2].replace(/&amp;/g, '&'), capOf(clean(md[1])));
      continue;
    }
    if (/^<[^>]+>$/.test(l) || /^-{3,}$/.test(l)) continue;
    let s = clean(l)
      .replace(LINE_AT, '')
      .replace(NAME_AT, '$1')
      .replace(new RegExp(`^\\*\\*([^*\\n]{1,24}?)[\\s　]+${AT}\\*\\*`), '**$1**')
      .replace(/\[返回(?=[^\]\n]+\]\()/g, '[') // “返回英文文字稿”是给那一页用的，发出去只写“英文文字稿”
      .replace(/^>\s*(\*\*)?(译注|注|编者按)(\*\*)?[\s　：:]+/, '[注释] $2　')
      .replace(/^[-*+]\s+(?!\[[ x]\])/, '· ')
      .trim();
    const mine = s.replace(OWN, '');
    if (mine !== s) {
      if (han(mine) < 6) continue;
      s = s.replace(OWN, '$1');
    }
    if (!s) continue;
    const pic = s.match(SHOT);
    if (pic) {
      shot(pic[2], capOf(pic[1]));
      continue;
    }
    // 开头交代底本、查过哪些版本的几段，是写给自己看的
    if (
      !begun &&
      (/^(?:> )?\*\*[^*]{0,12}(检索|底本|译本|版本|校对|核对)[^*]{0,8}\*\*/.test(s) || (cut && /全译|译出|译注|底本|编译所加|核对/.test(s)))
    ) {
      cut++;
      continue;
    }
    // 第一行就是整行加粗的题目，后面顶多跟着原题的链接
    const first = !out.length && !title && s.match(/^\*\*([^*]{3,60})\*\*(?:[\s　]*\[[^\]\n]*[A-Za-z][^\]\n]*\]\(https?:[^)\s]*\))?$/);
    if (first && !/^(?:导语|导言|引言|前言|编者按|译者按|作者|目录|原文)/.test(first[1])) {
      title = first[1].trim();
      continue;
    }
    if (!/^\*\*[^*]+\*\*$/.test(s)) begun = begun || han(s) > 60;
    out.push(note ? '[注释] ' + s : quote ? '> ' + s : s);
  }
  while (/^## /.test(out.at(-1) || '')) out.pop();
  return { title, text: out.join('\n'), size: han(out.filter(v => !/^\[(配图|编辑提示)\]/.test(v)).join('')), pics, cut, ads, refs };
}

// 一块不超过四万五千字节，再长 Notion 不一定收
const LIMIT = 45000;
export function fence(body, name = '排版稿') {
  const f = '`'.repeat(3),
    size = s => new TextEncoder().encode(s).length + 1,
    out = [[]];
  let n = 0;
  for (const l of swap(String(body), '`', '｀').split('\n')) {
    const k = size(l);
    if (n && n + k > LIMIT) {
      out.push([`${name} 续 ${out.length + 1}`]);
      n = 0;
    }
    out[out.length - 1].push(l);
    n += k;
  }
  return out.map(l => `${f}plain text\n${l.join('\n')}\n${f}`).join('\n\n');
}
// 贴进来的是整篇文章，还是几个链接或一个名字
export function isArticle(text) {
  const lines = String(text || '')
      .split('\n')
      .map(l => l.trim())
      .filter(l => l && !/^\S*https?:\/\/\S+$/.test(l)),
    size = l => l.length + (l.match(/[㐀-鿿]/g) || []).length;
  return lines.some(l => size(l.replace(/https?:\/\/\S+/g, '')) > 150) || lines.reduce((n, l) => n + size(l), 0) > 700;
}

// 收链接时用：认出名字和网址，去掉跟踪参数，同一篇不收两次
export function cleanURL(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    for (const k of [...x.searchParams.keys()])
      if (/^(utm_|fbclid|gclid|mc_|ref$|ref_|source$|share|spm|scene|srcid|sharer)/i.test(k)) x.searchParams.delete(k);
    return x.href;
  } catch {
    return '';
  }
}
export const sameURL = u =>
  cleanURL(u)
    .replace(/^https?:\/\/(www\.|m\.)?/i, '')
    .replace(/\/$/, '')
    .toLowerCase();
// 只有一行、又没有链接时，当作稿件名字。PDF 和截图来的稿子常常没有链接
export function readLinks(text) {
  const lines = String(text || '')
    .split(/\n+/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length === 1 && !/https?:\/\//.test(lines[0]))
    return lines[0].length >= 2 && lines[0].length <= 60 ? [{ url: '', name: lines[0] }] : [];
  return lines.flatMap(line => {
    const m = line.match(/https?:\/\/[^\s，。；、）》”]+/);
    if (!m) return [];
    const url = cleanURL(m[0]);
    if (!url) return [];
    const said = (line.slice(0, m.index) + line.slice(m.index + m[0].length)).replace(/[\s|｜·:：—-]+$/, '').trim();
    return [{ url, name: said || nameOf(url) }];
  });
}
function nameOf(url) {
  const x = new URL(url),
    parts = x.pathname
      .split('/')
      .filter(Boolean)
      .map(p => {
        try {
          return decodeURIComponent(p);
        } catch {
          return p;
        }
      });
  const slug = parts.reverse().find(p => /[a-z㐀-鿿]{3}.*[-_ ].*[a-z㐀-鿿]{2}/i.test(p)) || '';
  const words = slug
    .replace(/\.(html?|php|aspx?)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b[0-9a-f]{8,}\b/gi, '')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : x.hostname.replace(/^www\./, '') + ' 的文章';
}
