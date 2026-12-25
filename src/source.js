// 取原文。链接、PDF、长截图、网页粘贴，最后都变成同一种段落：
// {k: 'p' 正文 | 'head' 小标题 | 'quote' 引文 | 'li' 列表 | 'cap' 图注 | 'fn' 注释 | 'pic' 图 | 'hr' 分隔, t: 文字, img: 图的来处, lv: 标题级别, b: 整段加粗}
// 网页用代码画的图取不到，img 写成 gone:1，占住位置，等人补
const HERE = new URL('.', import.meta.url).href;
const URLISH = '((?:[^()\\s]|\\((?:[^()\\s]|\\([^()\\s]*\\))*\\))+)';
const LINKS = new RegExp('\\[([^\\]\\n]*)\\]\\(' + URLISH + '(?:\\s+"[^"]*")?\\)', 'g');
const PICS = new RegExp('!\\[([^\\]\\n]*)\\]\\(' + URLISH + '(?:\\s+"[^"]*")?\\)', 'g');
const PICLINK = new RegExp(
  '\\[\\s*(!\\[[^\\]\\n]*\\]\\(' + URLISH + '(?:\\s+"[^"]*")?\\))\\s*\\]\\(' + URLISH + '(?:\\s+"[^"]*")?\\)',
  'g',
);
const END = /[.!?…。！？][”"’'»)\]〕]*\s*$/;
const LOWER = /^[“"‘'(\[]?\p{Ll}/u;

const tidy = s =>
  String(s)
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
    .replace(/[\u00a0\u2000-\u200a\u202f\t]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
const decode = s =>
  /&[a-z#0-9]+;/i.test(s) ? new DOMParser().parseFromString('<i>' + s.replace(/</g, '&lt;') + '</i>', 'text/html').body.textContent : s;
const full = (u, base) => {
  try {
    const x = new URL(u, base || undefined);
    return /^https?:$/.test(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
};

// 斜体多半是作品名或强调，留着；加粗只记“整段加粗”
function marks(s) {
  const hold = [],
    put = x => `\u0002${hold.push(x) - 1}\u0002`;
  let t = s
    .replace(/\\([\\`*_{}[\]()#+\-.!~|<>$&"'])/g, (_, c) => put(c))
    .replace(LINKS, (_, w, u) => `[${w}](${put(u)})`)
    .replace(/<br\s*\/?>/gi, ' / ')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  const seg = [];
  let i = false,
    b = false,
    at = 0,
    thick = 0,
    all = 0;
  const cut = end => {
    const x = t.slice(at, end);
    if (x) {
      const n = (x.match(/[\p{L}\p{N}]/gu) || []).length;
      all += n;
      if (b) thick += n;
      const l = seg[seg.length - 1];
      l && l.i === i ? (l.t += x) : seg.push({ t: x, i });
    }
  };
  for (const m of t.matchAll(/\*+|_+/g)) {
    const pre = t[m.index - 1] || ' ',
      post = t[m.index + m[0].length] || ' ',
      n = m[0].length;
    if (m[0][0] === '_' && /[\p{L}\p{N}]/u.test(pre) && /[\p{L}\p{N}]/u.test(post) && !i) continue; // 词里的下划线
    if (/\s/.test(pre) && /\s/.test(post) && n === 1) continue;
    cut(m.index);
    at = m.index + n;
    if (n % 2) i = !i;
    if ((n >> 1) % 2) b = !b; // 四个连着，是上一段粗体刚完、下一段又开始
  }
  cut(t.length);
  for (let k = 1; k < seg.length - 1; k++)
    if (seg[k - 1].i && seg[k + 1].i && !seg[k].t.trim()) {
      seg[k - 1].t = (seg[k - 1].t + seg[k].t + seg[k + 1].t).replace(/ +([:;,.!?])/g, '$1');
      seg.splice(k, 2);
      k--;
    }
  t = seg
    .map(x => {
      if (!x.i || !/[\p{L}\p{N}]/u.test(x.t)) return x.t;
      const [, l, mid, r] = x.t.match(/^(\s*)([\s\S]*?)(\s*)$/);
      return `${l}_${mid}_${r}`;
    })
    .join('');
  t = t.replace(/\u0002(\d+)\u0002/g, (_, n) => hold[n]);
  return { t: tidy(decode(t)), b: all > 1 && thick > all * 0.9 };
}
// 注释编号写成〔2〕，“回到正文”的箭头和标题旁边的 # 去掉，别的页内链接只留文字。不是页内链接就回 null
const same = u =>
  String(u || '')
    .replace(/[?#].*$/, '')
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/\/$/, '')
    .toLowerCase();
const NOTELINK = /#_?(fn|ftn|edn|foot|endnote|note|cite|ref|sdfoot)/i;
const ARROW = /^[↩↑⤴⏎↵^]+\d*$/;
function jump(t, u, base) {
  const at = u.indexOf('#'),
    here = at === 0 || (at > 0 && same(u) === same(base));
  if (!here && !(at > 0 && NOTELINK.test(u))) return null;
  const s = t.replace(/[\s_*\\\ufe0e\ufe0f]/g, ''),
    n = s.match(/^[[(（〔]?(\d{1,3})[\])）〕]?$/)?.[1];
  if (n) return `〔${n}〕`;
  if (ARROW.test(s) || /^[#¶§]+$/.test(s) || /^(back|return|jump) (to|up)\b/i.test(t.trim())) return '';
  return here ? t : null;
}
const snug = s => s.replace(/\s+(?=〔\d{1,3}〕)/g, '').replace(/([“‘(（])\s+(?=\[)/g, '$1');
// 文末注释：前面的编号换成〔1〕，和正文里的对上
const asNote = (t, n) => {
  const m = t.match(/^(?:〔(\d{1,3})〕|0*(\d{1,3})[.)]\s)\s*/),
    no = m?.[1] || m?.[2] || n;
  return no ? `〔${Number(no)}〕${m ? t.slice(m[0].length) : t}` : '';
};
// 编号自己占一行、注文在下一段的，接起来。夹在注释中间的列表也是注释
function notes(l) {
  const out = [];
  for (const b of l) {
    const a = out[out.length - 1];
    if (a && ['p', 'li'].includes(a.k) && /^〔\d{1,3}〕$/.test(a.t) && ['p', 'li'].includes(b.k)) {
      a.t += b.t;
      a.k = 'fn';
    } else out.push(b);
  }
  const at = out.findIndex(b => b.k === 'fn'),
    to = out.findLastIndex(b => b.k === 'fn');
  for (let i = at; i >= 0 && i <= to; i++) {
    const t = out[i].k === 'li' && asNote(out[i].t);
    if (t) Object.assign(out[i], { k: 'fn', t });
  }
  return out;
}

const JUNKPIC = /\.svg(\?|$)|sprite|pixel|1x1|spacer|\bemoji\b/i,
  INLINE = /^data:image\/(png|jpe?g|gif|webp);base64,/i;

export function fromMarkdown(md, base = '') {
  const out = [];
  let buf = [],
    kind = 'p',
    fence = false;
  const picture = (alt, u) => {
    const x = full(decode(u), base);
    return x && !JUNKPIC.test(x) ? [{ k: 'pic', t: marks(alt).t, img: x }] : [];
  };
  const write = (k, raw, lv) => {
    const { t, b } = marks(
      snug(
        raw.replace(/\[\\?\[\s*(\d{1,3})\s*\\?\]\]\(([^)\s]*#[^)\s]*)\)/g, '[$1]($2)').replace(LINKS, (_, t, u) => {
          const w = decode(u),
            j = jump(t, w, base),
            x = full(w, base);
          return j ?? (!t.trim() ? '' : x ? `[${t.trim()}](${x})` : t);
        }),
      ),
    );
    if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
    const note = ['p', 'li'].includes(k) && /\[[\s↩↑⤴⏎↵^\ufe0e\ufe0f]+\d*\]\([^)\s]*#[^)\s]*\)/.test(raw) && asNote(t);
    out.push(note ? { k: 'fn', t: note } : { k, t, ...(lv ? { lv } : {}), ...(b && k === 'p' ? { b: 1 } : {}) });
  };
  const add = (k, raw, lv) => {
    const src = raw.replace(PICLINK, '$1').trim(),
      l = src.split(PICS); // 文字、替代文字、网址、文字、替代文字、网址……
    // 图打头，后面跟着字：一张一张按原来的次序放，紧贴着图的字是图注
    if (k === 'p' && l.length > 1 && !l[0].trim()) {
      for (let i = 1; i < l.length; i += 3) {
        const pic = picture(l[i], l[i + 1]),
          t = l[i + 2];
        out.push(...pic);
        write(pic.length && /^\S/.test(t) && t.length < 600 ? 'cap' : 'p', t.replace(/^\s*\/\s/, ''));
      }
      return;
    }
    const pics = [];
    write(
      k,
      src.replace(PICS, (_, alt, u) => {
        pics.push(...picture(alt, u));
        return ' ';
      }),
      lv,
    );
    out.push(...pics);
  };
  const flush = () => {
    if (buf.length) add(kind, buf.join(' '));
    buf = [];
    kind = 'p';
  };
  for (const raw of String(md || '')
    .replace(/\r/g, '')
    .split('\n')) {
    const s = raw.trim();
    let m;
    if (/^(`{3}|~~~)/.test(s)) {
      flush();
      fence = !fence;
      continue;
    }
    if (!s) {
      flush();
      continue;
    }
    if (fence) {
      out.push({ k: 'p', t: tidy(raw) });
      continue;
    }
    if (/^([-*_]\s*){3,}$/.test(s)) {
      flush();
      out.push({ k: 'hr', t: '' });
      continue;
    }
    if ((m = s.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      add('head', m[2].replace(/\s#+$/, ''), m[1].length);
      continue;
    }
    if ((m = s.match(/^>\s?(.*)$/))) {
      const q = m[1].trim(),
        li = q.match(/^([-*+]|\d{1,3}[.)])\s+(.*)$/);
      if (kind !== 'quote' || !q || li) flush();
      kind = 'quote';
      if (q) buf.push(li ? (/\d/.test(li[1]) ? li[1] : '·') + ' ' + li[2] : q);
      continue;
    }
    if ((m = s.match(/^([-*+]|\d{1,3}[.)])\s+(.*)$/))) {
      flush();
      kind = 'li';
      buf.push(/\d/.test(m[1]) ? m[1] + ' ' + m[2] : m[2]);
      continue;
    }
    if (/^\|.*\|$/.test(s)) {
      flush();
      if (!/^\|[\s:|-]+\|$/.test(s))
        add(
          'p',
          s
            .slice(1, -1)
            .split('|')
            .map(x => x.trim())
            .filter(Boolean)
            .join('　'),
        );
      continue;
    }
    buf.push(/( {2}|\\)$/.test(raw) ? s.replace(/\\$/, '') + ' / ' : s);
  }
  flush();
  return notes(trimBreaks(out));
}
const trimBreaks = l =>
  l.map(b => ({ ...b, t: b.t.replace(/(\s*\/\s*)+$/, '').replace(/( \/ ){2,}/g, ' / ') })).filter(b => b.t || b.img || b.k === 'hr');

const BLOCK =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|CENTER|DD|DETAILS|DIV|DL|DT|FIGCAPTION|FIGURE|H[1-6]|HEADER|HR|LI|MAIN|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TH|THEAD|TR|UL)$/;
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
// 列表里的这一条是不是文末注释
const noteItem = n =>
  /^(fn|footnote|endnote|cite_note)/i.test(n.id) ||
  /\b(footnote|endnote)/i.test(n.getAttribute('class') || '') ||
  [...n.querySelectorAll('a[href*="#"]')].some(a => ARROW.test(a.textContent.replace(/[\s\ufe0e\ufe0f]/g, '')));
export function fromHTML(html, base = '', art = new Map()) {
  const d = new DOMParser().parseFromString(html, 'text/html'),
    out = [];
  // 晚加载的图，真网址在 noscript 里
  for (const n of d.querySelectorAll('figure noscript'))
    if (n.querySelector('img') && !n.closest('figure').querySelector('img:not(noscript img)')) n.replaceWith(...n.childNodes);
  // 有图注、没有图片：网页用代码画的图，或者视频。留一个空位
  for (const f of d.querySelectorAll('figure')) {
    if (!f.querySelector('figcaption')?.textContent.trim() || f.querySelector('img,picture,blockquote,table,pre')) continue;
    const n = f.querySelector('svg,canvas,iframe,video,object,[role=img]');
    f.setAttribute(
      'data-gone',
      tidy(n?.getAttribute('aria-label') || n?.getAttribute('title') || n?.querySelector('title')?.textContent || ''),
    );
  }
  base ||=
    d.querySelector('link[rel=canonical]')?.getAttribute('href') ||
    d.querySelector('meta[property="og:url"]')?.getAttribute('content') ||
    '';
  d.querySelectorAll(
    'script,style,noscript,template,nav,footer,form,button,svg,iframe,select,input,textarea,[hidden],[aria-hidden=true]',
  ).forEach(x => x.remove());
  const long = [...d.querySelectorAll('article,main,[role=main]')].sort((a, b) => b.textContent.length - a.textContent.length)[0];
  const root = long && long.textContent.length > d.body.textContent.length * 0.4 ? long : d.body;
  let pics = [],
    lead = '', // 这一条的编号，写在开头
    back = false, // 碰到过“回到正文”的箭头
    gone = 0;
  const image = n => {
    const raw = n.getAttribute('src') || '',
      alt = tidy(n.getAttribute('alt') || '');
    if (INLINE.test(raw) && raw.length > 9000) {
      const id = 'local:' + (art.size + 1);
      art.set(id, raw);
      pics.push({ k: 'pic', t: alt, img: id });
      return;
    }
    const set = (n.getAttribute('srcset') || n.getAttribute('data-srcset') || '')
        .split(/,\s+/)
        .map(x => x.trim().split(/\s+/))
        .filter(x => x[0] && !/^data:/.test(x[0]))
        .map(([u, w]) => ({ u, w: parseFloat(w) || 0 }))
        .sort((a, b) => b.w - a.w),
      src = (set.find(x => x.w <= 2048) || set[set.length - 1])?.u || n.getAttribute('data-src') || (/^data:/.test(raw) ? '' : raw),
      u = src && full(src, base),
      w = Number(n.getAttribute('width')) || 999;
    if (u && !JUNKPIC.test(u) && w > 90) pics.push({ k: 'pic', t: alt, img: u });
  };
  const inline = n => {
    if (n.nodeType === 3) return n.data.replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    if (n.tagName === 'IMG') {
      image(n);
      return ' ';
    }
    if (n.tagName === 'BR') return '\u0001';
    const t = [...n.childNodes].map(inline).join('');
    if (!t.trim()) return t;
    const [, a, mid, z] = t.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (n.tagName === 'A') {
      const href = n.getAttribute('href') || '#',
        j = jump(mid, href, base),
        u = j == null ? full(href, base) : '';
      if (j === '') back = true;
      return j != null ? (j ? a + j + z : '') : u ? `${a}[${mid.replace(/[[\]]/g, '')}](${u})${z}` : t;
    }
    if (/^(EM|I|CITE)$/.test(n.tagName)) return `${a}_${mid.replace(/_/g, '')}_${z}`;
    if (/^(STRONG|B)$/.test(n.tagName)) return `${a}**${mid.replace(/\*\*/g, '')}**${z}`;
    if (n.tagName === 'SUP' && /^[^a-z\d]*\d{1,3}[^a-z\d]*$/i.test(mid)) {
      // 10²、m² 是指数，不是注释编号
      const no = mid.match(/\d+/)[0],
        unit = !n.querySelector('a') && /(\d|\b([kcm]?m|ft|in|mi|[a-z]))$/i.test(n.previousSibling?.textContent || '');
      return unit ? (/[-−–]/.test(mid) ? '⁻' : '') + [...no].map(c => SUP[c]).join('') : `〔${no}〕`;
    }
    return t;
  };
  const add = (k, lv, run) => {
    for (const part of run.split(/\u0001\s*\u0001[\s\u0001]*/)) {
      const { t, b } = marks(snug(part.replace(/\u0001/g, ' / ')));
      if (!t || !/[\p{L}\p{N}]/u.test(t)) continue;
      const own = /^〔\d{1,3}〕/.test(t);
      if (own && back && k === 'p') out.push({ k: 'fn', t });
      else out.push({ k, t: own ? t : lead + t, ...(lv ? { lv } : {}), ...(b && k === 'p' ? { b: 1 } : {}) });
      lead = '';
    }
    back = false;
    out.push(...pics);
    pics = [];
  };
  const walk = (el, k, lv) => {
    let run = '';
    const end = () => {
      add(k, lv, run);
      run = '';
    };
    for (const n of el.childNodes) {
      if (n.nodeType === 1 && (BLOCK.test(n.tagName) || n.querySelector?.('p,div,h1,h2,h3,h4,li,blockquote,figure'))) {
        end();
        const T = n.tagName;
        if (T === 'HR') {
          out.push({ k: 'hr', t: '' });
          continue;
        }
        if (T === 'PRE') {
          for (const l of n.textContent.split('\n')) if (l.trim()) out.push({ k: 'p', t: tidy(l) });
          continue;
        }
        if (T === 'TR' && !n.querySelector('p,div,ul,ol,h1,h2,h3,h4,img,table')) {
          const cells = [...n.children].map(c =>
            inline(c)
              .replace(/\u0001/g, ' ')
              .trim(),
          );
          add('p', 0, cells.filter(Boolean).join('　'));
          continue;
        }
        const h = T.match(/^H([1-6])$/),
          at = out.length;
        let kind = h ? 'head' : T === 'BLOCKQUOTE' ? 'quote' : T === 'FIGCAPTION' ? 'cap' : k;
        if (T === 'LI') {
          const ol = n.parentNode?.tagName === 'OL' && n.parentNode,
            no =
              ol &&
              (Number(n.getAttribute('value')) ||
                [...ol.children].filter(c => c.tagName === 'LI').indexOf(n) + (Number(ol.getAttribute('start')) || 1)),
            note = noteItem(n);
          kind = note ? 'fn' : k === 'quote' ? 'quote' : 'li';
          lead = note ? (no ? `〔${no}〕` : '') : no ? no + '. ' : k === 'quote' ? '· ' : '';
        }
        walk(n, kind, h ? Number(h[1]) : 0);
        if (T === 'LI') lead = '';
        if (T === 'FIGURE') {
          const l = out.splice(at),
            caps = l.filter(b => b.k === 'cap');
          if (n.hasAttribute('data-gone')) out.push({ k: 'pic', t: n.getAttribute('data-gone'), img: 'gone:' + ++gone }, ...l);
          else if (l[0]?.k === 'cap' && l.every(b => ['pic', 'cap'].includes(b.k))) out.push(...l.filter(b => b.k === 'pic'), ...caps);
          else out.push(...l);
        }
      } else run += inline(n);
    }
    end();
  };
  walk(root, 'p', 0);
  return notes(trimBreaks(out));
}
// 网页：正文和网页代码各取了一份。有图注、注释的网页看代码才分得清，但字数不能少
const RICH = /<figcaption\b|<sup\b|href="[^"]*#(fn|ftn|_ftn|footnote|endnote|cite_note)/i;
export function fromPage(md, html, base = '') {
  const a = fromMarkdown(md, base);
  if (!html || !RICH.test(html)) return a;
  const b = fromHTML(html, base),
    n = words(a).n;
  return words(b).n > n * 0.93 ? b : a;
}

// 纯文字。空行分段；没有空行、又像从 PDF 里拷出来的硬换行，就接回整段
export function fromText(text) {
  const s = String(text || '').replace(/\r/g, '');
  if (/\n\s*\n/.test(s) || /^#{1,6}\s|^>\s|\]\(https?:/m.test(s)) return fromMarkdown(s);
  const lines = s.split('\n').map(tidy).filter(Boolean),
    w = Math.max(...lines.map(l => l.length));
  if (lines.length < 6 || w > 160 || lines.filter(l => END.test(l)).length > lines.length * 0.6) return lines.map(t => ({ k: 'p', t }));
  const out = [];
  let cur = '';
  for (const l of lines) {
    cur = cur ? glue(cur, l) : l;
    if (END.test(l) && l.length < w * 0.88) {
      out.push({ k: 'p', t: cur });
      cur = '';
    }
  }
  if (cur) out.push({ k: 'p', t: cur });
  return out;
}
const glue = (a, b, seen) => {
  if (/[\p{L}]-$/u.test(a) && LOWER.test(b)) {
    const l = a.match(/([\p{L}]+)-$/u)[1],
      r = b.match(/^[\p{L}]+/u)?.[0] || '';
    return seen?.has((l + '-' + r).toLowerCase()) ? a + b : a.slice(0, -1) + b;
  }
  if (/[\u2010\u00ad]$/.test(a)) return a.slice(0, -1) + b;
  return /[\u3040-\u9fff，。、]$/.test(a) && /^[\u3040-\u9fff，。、]/.test(b) ? a + b : a + ' ' + b;
};

/* ---------- PDF ---------- */
let lib;
async function pdfjs() {
  if (!lib) {
    lib = await import('./pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = HERE + 'pdf.worker.min.mjs';
  }
  return lib;
}
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const median = a => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
};

function toLines(items, view, page, no) {
  const out = [];
  let cur = null;
  const style = f => {
    try {
      const n = page.commonObjs.has(f) ? page.commonObjs.get(f)?.name || '' : '';
      return { i: /ital|obliq/i.test(n), b: /bold|black|heavy|demi/i.test(n) };
    } catch {
      return {};
    }
  };
  const close = () => {
    if (cur) {
      if (cur.i) cur.t += '_';
      cur.t = tidy(
        cur.t
          .replace(/_(\s*)_/g, '$1')
          .replace(/_(\s+)([^_]*?)_/g, '$1_$2_')
          .replace(/_([^_]*?)(\s+)_/g, '_$1_$2'),
      );
      if (cur.t) out.push(cur);
    }
    cur = null;
  };
  for (const it of items) {
    if (it.str == null) continue;
    const [a, b, c, d, e, f] = it.transform,
      h = Math.hypot(c, d) || it.height || 10,
      x = e - view[0],
      y = view[3] - f;
    if (Math.abs(b) > Math.abs(a)) continue; // 竖着印的字，多半是页边
    if (!it.str.trim()) {
      if (cur) {
        if (!/\s$/.test(cur.t)) cur.t += ' ';
        if (it.hasEOL) close();
      }
      continue;
    }
    const st = style(it.fontName);
    if (cur && Math.abs(y - cur.y) < 0.62 * Math.max(h, cur.h) && x >= cur.x1 - 0.6 * h && x - cur.x1 < 5 * h) {
      if (h < 0.78 * cur.h && /^\W*\d{1,3}\W*$/.test(it.str)) {
        cur.t += `〔${it.str.match(/\d+/)[0]}〕`;
        cur.x1 = x + it.width;
        if (it.hasEOL) close();
        continue;
      }
      if (x - cur.x1 > 0.17 * h && !/\s$/.test(cur.t) && !/^\s/.test(it.str)) cur.t += ' ';
    } else {
      close();
      cur = { t: '', x0: x, x1: x, y, h, n: 0, no, b: true, i: false };
    }
    if (st.i !== undefined && st.i !== cur.i) {
      cur.t += '_';
      cur.i = st.i;
    }
    cur.t += it.str;
    cur.x1 = Math.max(cur.x1, x + it.width);
    cur.b &&= !!st.b;
    if (it.str.length > cur.n) {
      cur.n = it.str.length;
      cur.h = h;
      cur.y = y;
    }
    if (it.hasEOL) close();
  }
  close();
  return out;
}
function pictures(ops, OPS, view) {
  const out = [],
    st = [];
  let m = [1, 0, 0, 1, 0, 0];
  ops.fnArray.forEach((f, i) => {
    const a = ops.argsArray[i];
    if (f === OPS.save) st.push(m);
    else if (f === OPS.restore) m = st.pop() || m;
    else if (f === OPS.transform) m = mul(m, a);
    else if (f === OPS.paintFormXObjectBegin) {
      st.push(m);
      if (a?.[0]) m = mul(m, a[0]);
    } else if (f === OPS.paintFormXObjectEnd) m = st.pop() || m;
    else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject) {
      const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]],
        ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
      out.push({
        ref: a[0],
        iw: a[1] || a[0]?.width,
        ih: a[2] || a[0]?.height,
        x: Math.min(...xs) - view[0],
        w: Math.max(...xs) - Math.min(...xs),
        y: view[3] - Math.max(...ys),
        h: Math.max(...ys) - Math.min(...ys),
        flip: m[3] < 0,
      });
    }
  });
  return out;
}
const canvas = (w, h) =>
  Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
async function pixels(page, ref) {
  const o =
    typeof ref !== 'string'
      ? ref
      : await new Promise(ok => {
          const t = setTimeout(() => ok(null), 9000);
          (ref.startsWith('g_') ? page.commonObjs : page.objs).get(ref, v => {
            clearTimeout(t);
            ok(v);
          });
        });
  if (!o?.width) return null;
  const c = canvas(o.width, o.height),
    g = c.getContext('2d');
  if (o.bitmap) g.drawImage(o.bitmap, 0, 0);
  else if (o.data) {
    const im = g.createImageData(o.width, o.height),
      s = o.data,
      t = im.data;
    if (s.length === t.length) t.set(s);
    else if (s.length >= o.width * o.height * 3)
      for (let i = 0, j = 0; j < t.length; i += 3, j += 4) {
        t[j] = s[i];
        t[j + 1] = s[i + 1];
        t[j + 2] = s[i + 2];
        t[j + 3] = 255;
      }
    else {
      const row = (o.width + 7) >> 3;
      for (let y = 0; y < o.height; y++)
        for (let x = 0; x < o.width; x++) {
          const v = s[y * row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0,
            j = (y * o.width + x) * 4;
          t[j] = t[j + 1] = t[j + 2] = v;
          t[j + 3] = 255;
        }
    }
    g.putImageData(im, 0, 0);
  } else return null;
  return c;
}
function toURL(c, max = 1800) {
  if (c.width > max) {
    const s = canvas(max, (c.height * max) / c.width);
    s.getContext('2d').drawImage(c, 0, 0, s.width, s.height);
    c = s;
  }
  const f = canvas(c.width, c.height),
    g = f.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, f.width, f.height);
  g.drawImage(c, 0, 0);
  return f.toDataURL('image/jpeg', 0.92);
}

const RUNNING =
  /^(page )?\d{1,4}$|^\d{1,4}\s*(\/|of)\s*\d{1,4}$|^https?:\/\/\S+(\s+\d+\/\d+)?$|^\d{1,4}[/.年-]\d{1,2}[/.月-]\d{1,4}日?[,，]?\s+(上午|下午)?\d{1,2}:\d{2}/i;
export async function fromPDF(data, tell = () => {}) {
  const { getDocument, OPS } = await pdfjs(),
    pdf = await getDocument({ data, isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  let chars = 0;
  for (let no = 1; no <= pdf.numPages; no++) {
    tell(`读 PDF 第 ${no} 页，共 ${pdf.numPages} 页`);
    const page = await pdf.getPage(no),
      view = page.view,
      ops = await page.getOperatorList(),
      tc = await page.getTextContent();
    const lines = toLines(tc.items, view, page, no);
    chars += lines.reduce((n, l) => n + l.t.length, 0);
    pages.push({ page, lines, W: view[2] - view[0], H: view[3] - view[1], pics: pictures(ops, OPS, view) });
  }
  if (chars < 90 * pdf.numPages) return { scan: true, pdf };

  // 页眉、页脚、页码
  const key = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' '),
    count = new Map();
  const edge = (l, p) => l.y < p.H * 0.075 || l.y > p.H * 0.925;
  for (const p of pages) for (const k of new Set(p.lines.filter(l => edge(l, p)).map(l => key(l.t)))) count.set(k, (count.get(k) || 0) + 1);
  for (const p of pages)
    p.lines = p.lines.filter(
      l => !(edge(l, p) && (RUNNING.test(l.t.replace(/_/g, '')) || count.get(key(l.t)) >= Math.max(2, pages.length * 0.4))),
    );

  const all = pages.flatMap(p => p.lines),
    size = new Map();
  for (const l of all) {
    const k = Math.round(l.h * 2) / 2;
    size.set(k, (size.get(k) || 0) + l.t.length);
  }
  const body = [...size].sort((a, b) => b[1] - a[1])[0]?.[0] || 10,
    gaps = [];
  for (const p of pages)
    p.lines.forEach((l, i) => {
      const q = p.lines[i - 1];
      if (q && Math.abs(l.h - q.h) < 0.6 && Math.abs(l.h - body) < 0.6 && l.y > q.y && l.y - q.y < 3 * body) gaps.push(l.y - q.y);
    });
  const pitch = median(gaps) || body * 1.4,
    seen = new Set(all.flatMap(l => l.t.toLowerCase().match(/\p{L}+-\p{L}+/gu) || []));

  for (const p of pages)
    for (const c of p.lines.filter(l => /^[“"‘]?\p{Lu}$/u.test(l.t) && l.h > 1.8 * body)) {
      const next = p.lines
        .filter(l => l !== c && l.x0 > c.x0 && l.x0 < c.x1 + 3 * body && l.y <= c.y + 2 && l.y > c.y - 1.2 * c.h && /^[’'\p{L}]/u.test(l.t))
        .sort((a, b) => a.y - b.y)[0];
      if (next) {
        next.t = c.t + next.t;
        next.x0 = c.x0;
        p.lines.splice(p.lines.indexOf(c), 1);
      }
    }
  const paras = [];
  let q = null;
  for (const p of pages) {
    for (const l of p.lines) {
      const mates = p.lines.filter(m => Math.abs(m.h - l.h) < 0.8 && Math.abs(m.x0 - l.x0) < 4 * l.h),
        left = median(mates.map(m => m.x0)),
        right = Math.max(...mates.map(m => m.x1));
      Object.assign(l, { left, right });
      const cur = paras[paras.length - 1],
        word = l.t.split(' ')[0],
        wide = ((l.x1 - l.x0) * (word.length + 1)) / Math.max(1, l.t.length);
      let fresh = !q || !cur;
      if (!fresh) {
        const same = Math.abs(l.h - q.h) < 0.1 * body,
          done = END.test(q.t.replace(/_$/, ''));
        if (!same) fresh = true;
        else if (l.no !== q.no || l.y < q.y - 2) fresh = done && !LOWER.test(l.t);
        else if (l.y - q.y > (Math.abs(l.h - body) < 0.6 ? pitch : l.h * 1.35) * 1.38) fresh = true;
        else if (l.x0 - left > 0.8 * l.h && l.x0 - q.x0 > 0.6 * l.h && done) fresh = true;
        else if (q.x1 + wide < q.right - 0.6 * l.h && (done || q.x1 - q.left < 0.55 * (q.right - q.left))) fresh = true;
      }
      if (fresh) paras.push({ t: l.t, h: l.h, y: l.y, x: l.x0, no: l.no, b: l.b });
      else {
        cur.t = glue(cur.t, l.t, seen);
        cur.b &&= l.b;
      }
      q = l;
    }
  }
  const top = Math.max(...paras.filter(p => p.no <= 2 && p.t.length > 6 && p.t.length < 220).map(p => p.h), 0);
  const out = paras
    .map(p => {
      const t = tidy(p.t.replace(/_(\s*)_/g, '$1')),
        big = p.h > body * 1.12 && t.length < 220;
      return {
        k: big ? 'head' : 'p',
        t,
        ...(big ? { lv: p.h >= top - 0.5 ? 1 : 2 } : {}),
        ...(p.b && !big && t.length < 160 ? { b: 1 } : {}),
        at: p,
      };
    })
    .filter(b => /[\p{L}\p{N}]/u.test(b.t));

  // 原图：按显示尺寸挑，反复出现的当作台标
  const art = new Map(),
    sig = x => `${x.iw}x${x.ih}@${Math.round(x.x / 6)},${Math.round(x.y / 6)}`,
    times = new Map();
  for (const p of pages) for (const x of p.pics) times.set(sig(x), (times.get(sig(x)) || 0) + 1);
  for (const p of pages) {
    const keep = p.pics
      .filter(
        x => x.w > p.W * 0.17 && x.h > p.H * 0.06 && x.w * x.h > p.W * p.H * 0.03 && x.iw >= 160 && x.ih >= 100 && times.get(sig(x)) < 3,
      )
      .sort((a, b) => a.y - b.y);
    for (const x of keep) {
      tell(`取第 ${p.page.pageNumber} 页的配图`);
      const c = await pixels(p.page, x.ref).catch(() => null);
      if (!c) continue;
      const id = 'local:' + (art.size + 1),
        no = p.page.pageNumber;
      art.set(id, toURL(c));
      let i = out.findIndex(
        b => b.at && (b.at.no > no || (b.at.no === no && b.at.y > x.y + x.h * 0.92 && b.at.x < x.x + x.w && b.at.x > x.x - p.W * 0.25)),
      );
      if (i < 0) i = out.findIndex(b => b.at && b.at.no > no);
      if (i < 0) i = out.length;
      out.splice(i, 0, { k: 'pic', t: '', img: id });
      const cap = out[i + 1];
      if (cap?.k === 'p' && cap.at.h < body * 0.94 && cap.at.no === no && cap.at.y - (x.y + x.h) < 4 * body) cap.k = 'cap';
    }
    p.page.cleanup();
  }
  for (const b of out) delete b.at;
  return { blocks: out, art, pages: pdf.numPages };
}
export async function scanPages(pdf, tell = () => {}) {
  const out = [];
  for (let no = 1; no <= Math.min(pdf.numPages, 60); no++) {
    tell(`把第 ${no} 页转成图片`);
    const page = await pdf.getPage(no),
      v = page.getViewport({ scale: 1 }),
      s = 1300 / v.width,
      view = page.getViewport({ scale: s }),
      c = canvas(view.width, view.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: view }).promise;
    out.push(c);
    page.cleanup();
  }
  return out;
}

/* ---------- 长截图 ---------- */
// 每一行像素有没有内容。空白行用来找切口，切口不落在字上
function profile(img, W, H) {
  const N = 260,
    ink = new Uint8Array(H),
    step = 1500,
    c = canvas(N, step),
    g = c.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < H; y += step) {
    const h = Math.min(step, H - y);
    g.clearRect(0, 0, N, step);
    g.drawImage(img, 0, y, W, h, 0, 0, N, h);
    const d = g.getImageData(0, 0, N, h).data;
    for (let r = 0; r < h; r++) {
      let lo = 255,
        hi = 0;
      for (let x = 0; x < N; x++) {
        const i = (r * N + x) * 4,
          v = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      ink[y + r] = hi - lo > 16 ? 1 : 0;
    }
  }
  return ink;
}
export async function cutShots(images, tell = () => {}) {
  const tiles = [];
  for (const [n, img] of images.entries()) {
    tell(images.length > 1 ? `切第 ${n + 1} 张截图` : '把长截图切成几段');
    const W = img.width,
      H = img.height,
      ink = profile(img, W, H),
      runs = [];
    let s = -1;
    for (let y = 0; y <= H; y++) {
      if (ink[y] && s < 0) s = y;
      else if (!ink[y] && s >= 0) {
        if (y - s > 5 && y - s < 140) runs.push(y - s);
        s = -1;
      }
    }
    const line = median(runs) || 20,
      scale = Math.min(1, Math.max(0.3, 21 / line, 520 / W)),
      tall = Math.floor(Math.min(1500, 1.15e6 / (W * scale)) / scale);
    for (let y = 0; y < H;) {
      let end = Math.min(H, y + tall);
      if (end < H) {
        // 往回找最宽的一条空白
        let best = 0,
          at = 0,
          run = 0;
        for (let r = end; r > y + tall * 0.62; r--) {
          if (!ink[r]) {
            run++;
            if (run > best) {
              best = run;
              at = r + (run >> 1);
            }
          } else run = 0;
        }
        if (best >= 3) end = at;
      }
      if (ink.subarray(y, end).some(Boolean)) {
        const c = canvas(W * scale, (end - y) * scale),
          g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, y, W, end - y, 0, 0, c.width, c.height);
        tiles.push({ img, ink, W, y0: y, y1: end, blob: await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.9)) });
      }
      y = end;
    }
  }
  return tiles;
}
// 模型给的上下边只是大概，往外找到真正的空白边
export function crop(t, a, b) {
  const { img, ink, W } = t,
    H = img.height,
    h = t.y1 - t.y0,
    mid = Math.round(t.y0 + (h * (a + b)) / 200),
    half = (h * (b - a)) / 200;
  const blank = (y, dir) => {
    for (let i = 0; i < 6; i++) if (ink[y + i * dir]) return false;
    return true;
  };
  let top = Math.round(mid - half * 0.7),
    end = Math.round(mid + half * 0.7);
  while (top > 6 && top > mid - half - h * 0.12 && !blank(top, -1)) top--;
  while (end < H - 6 && end < mid + half + h * 0.12 && !blank(end, 1)) end++;
  if (end - top < 60) return null;
  const c = canvas(W, end - top),
    g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, top, W, end - top, 0, 0, W, end - top);
  // 左右两边的空白也去掉
  const N = 120,
    s = canvas(W, N),
    sg = s.getContext('2d', { willReadFrequently: true });
  sg.drawImage(c, 0, 0, W, end - top, 0, 0, W, N);
  const d = sg.getImageData(0, 0, W, N).data,
    flat = x => {
      let lo = 255,
        hi = 0;
      for (let r = 0; r < N; r++) {
        const i = (r * W + x) * 4,
          v = (d[i] + d[i + 1] + d[i + 2]) / 3;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      return hi - lo < 12;
    };
  let l = 0,
    r = W - 1;
  while (l < W * 0.4 && flat(l)) l++;
  while (r > W * 0.6 && flat(r)) r--;
  const o = canvas(r - l + 1, end - top);
  o.getContext('2d').drawImage(c, l, 0, o.width, o.height, 0, 0, o.width, o.height);
  return toURL(o);
}
export const SHOT = (
  n,
  first,
) => `下面 ${n} 张图是同一篇文章的截图，从上到下切开，按顺序排列。把文章逐字抄下来。用原来的语言，不翻译，不改写，不补字，不概括。

一行一段，每行开头写类型，用“｜”隔开：
标题｜　副题｜　小标题｜　正文｜　引文｜　图注｜　作者｜　日期｜
图｜第几张图｜上边缘百分比-下边缘百分比｜画面里有什么，用中文写一句
略｜导航、按钮、广告、推荐阅读，只写几个字说明是什么
${first ? '' : '续｜只用在第一张图的开头：那里接着上一张没写完的段落\n'}
- 同一段文字被切到两张图里，接成一行。屏幕上的折行不算分段。
- 斜体写成 _斜体_。看不清的字写成 □，不要猜。
- 百分比按那一张图的高度算，比如：图｜2｜10-46｜一位老人站在讲台后面

只回这些行，不要写别的话。`;
const SHOTK = {
  标题: ['head', 1],
  副题: ['head', 2],
  小标题: ['head', 3],
  正文: ['p'],
  引文: ['quote'],
  图注: ['cap'],
  作者: ['p'],
  日期: ['p'],
  续: ['p'],
};
export function readShots(text, tiles, art) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const m = raw.trim().match(/^(标题|副题|小标题|正文|引文|图注|作者|日期|续|图|略)\s*[｜|]\s*(.*)$/);
    if (!m) {
      const l = out[out.length - 1];
      if (raw.trim() && l && l.k !== 'pic' && !/^`{3}/.test(raw)) l.t += ' ' + raw.trim();
      continue;
    }
    if (m[1] === '略') continue;
    if (m[1] === '图') {
      const p = m[2].match(/^(\d+)\s*[｜|]\s*([\d.]+)\s*%?\s*[-–—~至到]\s*([\d.]+)\s*%?\s*[｜|]?\s*(.*)$/),
        t = p && tiles[Number(p[1]) - 1];
      if (!t) continue;
      const src = crop(t, Math.min(+p[2], +p[3]), Math.max(+p[2], +p[3]));
      if (!src) continue;
      const id = 'local:' + (art.size + 1);
      art.set(id, src);
      out.push({ k: 'pic', t: '', img: id, say: p[4].trim() });
      continue;
    }
    const [k, lv] = SHOTK[m[1]],
      t = tidy(m[2]);
    if (t) out.push({ k, t, ...(lv ? { lv } : {}), ...(m[1] === '续' ? { cont: 1 } : {}) });
  }
  return out;
}
export function joinShots(groups) {
  const out = [];
  for (const g of groups)
    for (const b of g) {
      const l = out.findLast(x => x.k === 'p');
      if (b.cont && l) l.t = glue(l.t, b.t);
      else out.push(b);
      delete b.cont;
    }
  return out;
}
export const loadImage = f => createImageBitmap(f);

/* ---------- 语言和字数 ---------- */
export const isChinese = s => {
  const t = String(s).replace(/\s/g, ''),
    n = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  return n > 3 && n > t.length * 0.3 && !(/[\u3040-\u30ff]/.test(t) && t.match(/[\u3040-\u30ff]/g).length > n * 0.15);
};
// 网页自己登记的题名、作者、日期
export function card(m) {
  const one = (...k) =>
      k
        .map(x => [].concat(m?.[x] ?? [])[0])
        .find(v => typeof v === 'string' && v.trim() && !/^https?:/.test(v))
        ?.trim() || '',
    ld =
      []
        .concat(m?.jsonLd || [])
        .flatMap(v => (v && typeof v === 'object' ? [].concat(v['@graph'] || v) : []))
        .find(v => /Article|Posting|Review|Report/i.test(String(v?.['@type']))) || {},
    who = []
      .concat(ld.author || [])
      .map(a => (typeof a === 'string' ? a : a?.name))
      .filter(v => typeof v === 'string' && v && !/^https?:/.test(v))
      .join('、');
  return {
    title: one('ogTitle', 'og:title', 'title').slice(0, 200),
    author: (who || one('author', 'article:author', 'og:article:author', 'citation_author', 'parsely-author')).slice(0, 120),
    date: String(
      ld.datePublished || one('publishedTime', 'article:published_time', 'og:article:published_time', 'citation_publication_date'),
    ).slice(0, 10),
    site: one('ogSiteName', 'og:site_name').slice(0, 80),
    desc: one('ogDescription', 'og:description', 'description').slice(0, 300),
  };
}
export const words = l => {
  const s = l
      .map(b => b.t)
      .join(' ')
      .replace(/\]\([^)]*\)/g, ']'),
    cjk = (s.match(/[\u3040-\u9fff\uac00-\ud7af]/g) || []).length;
  return cjk > s.length * 0.3 ? { n: cjk, u: '字' } : { n: (s.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) || []).length, u: '词' };
};
