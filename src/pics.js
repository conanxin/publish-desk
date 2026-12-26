// 配图：挑哪几张、认图注、放进排版稿的哪里、存进 Notion 时怎么包。
export const picId = n => String(Number(n)).padStart(2, '0');
const SMALL = /(^|[/_.\-\s])(avatar|headshot|logo|icon|badge|gravatar|sponsor|promo|emoji|sprite|spacer|byline)s?([/_.\-\s\d]|$)/i;
const CREDIT =
  /\b(photos?|photograph(s|ed)?|images?|credits?|courtesy|illustrat(ion|ed)|getty|reuters|alamy|shutterstock|wikimedia|collection|archives?)\b|©|\bAP\b|摄影|图片|供图|插图|图源|资料图/i;

// 同一张图的不同尺寸算一张。有的图床把原图网址包在后面
export function samePic(u) {
  let s = String(u || '');
  try {
    s = decodeURIComponent(s);
  } catch {
    /* 解不开就用原样 */
  }
  s = s.match(/^https?:\/\/.*?(https?:\/\/.+)$/)?.[1] || s;
  return s
    .replace(/[?#].*$/, '')
    .replace(/[-_]\d{2,4}x\d{2,4}(?=\.\w+$)|@\dx(?=\.\w+$)/i, '')
    .replace(/^https?:\/\/(www\.)?/, '')
    .toLowerCase();
}
export const isGone = u => /^gone:/.test(u || ''); // 网页用代码画的图、视频，只占着位置
export const GONE = '网页用代码画的图或视频，取不到';
export const fileOf = u => {
  if (isGone(u)) return GONE;
  if (/^local:/.test(u || '')) return u;
  try {
    return decodeURIComponent(new URL(u).pathname.split('/').pop()).slice(-60) || u;
  } catch {
    return String(u || '').slice(0, 60);
  }
};

// 哪几张留下。Claude 说不要的图只当参考：题图没有替代文字时，它常常当成杂项
export function pickPics(p, said = new Set()) {
  const on = p.blocks,
    text = on.filter(b => !b.x && b.k !== 'pic' && b.k !== 'hr'),
    first = on.indexOf(text[0]),
    last = on.indexOf(text[text.length - 1]),
    seen = new Set();
  let lead = false;
  const near = (i, d) => {
    for (let j = i + d; on[j]; j += d) if (on[j].k !== 'pic' && on[j].k !== 'hr') return on[j];
  };
  on.forEach((b, i) => {
    if (b.k !== 'pic') return;
    const key = samePic(b.img);
    if (b.u) {
      if (!b.x) {
        seen.add(key);
        if (i < first) lead = true;
      }
      return;
    } // 人定过的不动
    let keep = !seen.has(key) && !SMALL.test(`${fileOf(b.img)} ${b.t}`);
    if (keep && i < first)
      keep = !lead; // 正文前面只留一张题图
    else if (keep && i > last) keep = !said.has(b.id) && last >= 0;
    else if (keep && said.has(b.id)) keep = !(near(i, -1)?.x && near(i, 1)?.x); // 夹在正文里的，两边都去掉了才跟着去掉
    if (keep) {
      seen.add(key);
      delete b.x;
      if (i < first) lead = true;
    } else b.x = 1;
  });
}
const looksCap = b =>
  !!b &&
  b.k === 'p' &&
  b.t.length < 260 &&
  !/[:：]\s*$/.test(b.t) &&
  (CREDIT.test(b.t) || (b.t.length < 140 && !/[.!?…。！？”"’]\s*$/.test(b.t)));
// 紧跟在图片后面的说明当图注
export function capsOf(p) {
  const on = p.blocks.filter(b => !b.x),
    out = [];
  on.forEach((b, i) => {
    if (b.k !== 'pic') return;
    const n = on[i + 1];
    if (looksCap(n)) {
      n.k = 'cap';
      out.push(n);
    }
    if (b.t) {
      b.say ||= b.t;
      b.t = '';
    } // 替代文字是给读屏软件的，不当图注登出来
  });
  return out;
}

/* ---------- 排版稿里的图：[配图] 01，下面跟图注和图源 ---------- */
export function figures(text) {
  const L = String(text || '').split('\n'),
    out = [];
  for (let i = 0; i < L.length; i++) {
    const m = L[i].trim().match(/^\[配图\]\s*(\d{1,6})$/);
    if (!m) continue;
    const f = { no: picId(m[1]), at: i, end: i, caps: [], url: '' };
    for (let j = i + 1; j < L.length; j++) {
      const s = L[j].trim(),
        c = s.match(/^\[图注\]\s*(.*)$/),
        u = s.match(/^\[编辑提示\]\s*图源\s*\d+\s+(https:\/\/\S+)$/);
      if (c) f.caps.push(c[1]);
      else if (u) f.url = u[1];
      else break;
      f.end = j;
    }
    out.push(f);
    i = f.end;
  }
  return out;
}
const linesOf = f => [
  `[配图] ${f.no}`,
  ...f.caps.filter(Boolean).map(c => '[图注] ' + c),
  ...(f.url ? [`[编辑提示] 图源 ${f.no} ${f.url}`] : []),
];
const find = (text, no) => figures(text).find(f => f.no === picId(no));
export function dropFigure(text, no) {
  const f = find(text, no);
  if (!f) return text;
  const L = text.split('\n');
  L.splice(f.at, f.end - f.at + 1);
  return L.join('\n');
}
export function editFigure(text, no, now) {
  const f = find(text, no);
  if (!f) return text;
  const L = text.split('\n');
  L.splice(f.at, f.end - f.at + 1, ...linesOf({ ...f, ...now }));
  return L.join('\n');
}
export function addFigure(text, at, f) {
  const L = String(text || '').split('\n');
  L.splice(Math.max(0, Math.min(at, L.length)), 0, ...linesOf({ caps: [], url: '', ...f }));
  return L.join('\n');
}
export const nextNo = (text, used = 0) => picId(Math.max(used, 0, ...figures(text).map(f => Number(f.no))) + 1);

// 放在哪一行。顺着原文的位置找：前一段译文的后面，找不到就在后一段的前面，再不行放在开头
const TOP = /^\[(栏目|小题|信息|导题|书名说明|题注|封面图注)\]/;
export const topLine = text => {
  const L = String(text || '').split('\n');
  let i = 0;
  while (i < L.length && (!L[i].trim() || TOP.test(L[i].trim()))) i++;
  return i;
};
export function after(p, text, id) {
  // 第几段译文后面，0 是正文开头
  if (!id) return topLine(text);
  const L = text.split('\n').map(l => l.trim()),
    z = p.zh[id];
  if (!z?.length) return -1;
  const i = L.lastIndexOf(z[z.length - 1].trim());
  if (i < 0) return -1;
  const f = figures(text).find(v => v.at === i + 1);
  return f ? f.end + 1 : i + 1;
}
export function spot(p, text, b) {
  const on = p.blocks,
    i = on.indexOf(b),
    has = o => !o.x && o.k !== 'pic' && o.k !== 'cap' && p.zh[o.id]?.length;
  for (let j = i - 1; j >= 0; j--)
    if (has(on[j])) {
      const at = after(p, text, on[j].id);
      if (at >= 0) return at;
    }
  const L = text.split('\n').map(l => l.trim());
  for (let j = i + 1; j < on.length; j++)
    if (has(on[j])) {
      let at = L.indexOf(p.zh[on[j].id][0].trim());
      if (at < 0) continue;
      while (at > 0 && /^(## |\[章号\])/.test(L[at - 1])) at--;
      return at;
    }
  return topLine(text);
}
// 现在排在第几段后面
export function placeOf(p, text, no) {
  const f = find(text, no);
  if (!f) return '';
  const L = text.split('\n').map(l => l.trim()),
    by = new Map();
  for (const b of p.blocks) if (!b.x && b.k !== 'cap') for (const l of p.zh[b.id] || []) by.set(l.trim(), b.id);
  for (let i = f.at - 1; i >= 0; i--) if (by.has(L[i])) return by.get(L[i]);
  return 0;
}

/* ---------- 存进 Notion ---------- */
// Notion 只收网址和文字。本机的图包成 SVG 就是文字，取回来再拆开
export const wrapSVG = (src, w, h) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="${src}"/></svg>`;
export const unwrapSVG = t => String(t || '').match(/data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/=]+/)?.[0] || '';
// 工具给回来的图，拼成能直接显示的样子
export function picIn(r) {
  const l = r?.content || [],
    b = l
      .map(c => (c.type === 'image' ? c : c.resource?.blob ? { data: c.resource.blob, mimeType: c.resource.mimeType } : null))
      .find(Boolean);
  return b?.data && /^image\/(jpeg|png|gif|webp|avif)$/.test(b.mimeType)
    ? `data:${b.mimeType};base64,${b.data}`
    : unwrapSVG(b?.data && /svg/.test(b.mimeType) ? atob(b.data) : l.map(c => c.text || c.resource?.text || '').join(''));
}
export async function shrink(src, max = 188000) {
  const im = new Image();
  im.src = src;
  await im.decode();
  for (const w of [1400, 1200, 1000, 800, 640])
    for (const q of [0.86, 0.76, 0.64]) {
      const k = Math.min(1, w / im.naturalWidth),
        c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k));
      c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      const s = wrapSVG(c.toDataURL('image/jpeg', q), c.width, c.height);
      if (s.length < max) return s;
    }
  return '';
}
// 页面里存着的图：图号 → Notion 的文件引用。同一个号有几张时，用最后那张
export const refsOf = page =>
  new Map(
    [...String(page || '').matchAll(/source="(notion-file-block:\/\/[^"]+)"/g)]
      .map(m => {
        let n = '';
        try {
          n = decodeURIComponent(m[1].match(/[?&]name=([^&]+)/)?.[1] || '');
        } catch {
          /* 名字认不出就跳过 */
        }
        return [n.match(/^pic-(\d+)\w*\./)?.[1], m[1].replace(/&amp;/g, '&')];
      })
      .filter(m => m[0]),
  );
