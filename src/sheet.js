// 读表格：后台导出的 Excel（.xls、.xlsx）、CSV，和网页上复制来的表。只读成一行一行的格子，不管是什么意思。
const say = message => ({ code: 'say', message });
const OPEN = '这份表格打不开，可能没有下载完。重新导出一次，或者用 Excel 另存为 .xlsx 再拖进来。';

export const isSheet = f => /\.(xlsx?|xlsm|csv|tsv)$/i.test(f.name);

// 返回几张表，每张表是一行一行，每行是一个个格子：文字或数字
export async function readSheet(data) {
  try {
    return await read(data instanceof Uint8Array ? data : new Uint8Array(data));
  } catch (e) {
    throw e?.code ? e : say(OPEN);
  }
}
async function read(b) {
  let out;
  if (b[0] === 0x50 && b[1] === 0x4b) out = await readXLSX(b);
  else if (b[0] === 0xd0 && b[1] === 0xcf) out = readBIFF(bookOf(b));
  else if (b[0] === 0x09 && b[1] <= 0x08 && b[2] <= 0x10) out = readBIFF(b);
  else {
    const t = decode(b);
    if (/<(\w+:)?Workbook\b/.test(t.slice(0, 3000))) out = readXML(t);
    else out = /<(table|tr)\b/i.test(t) ? tablesIn(t) : [readText(t)];
  }
  return out.map(rows => rows.filter(r => r && r.some(c => c !== '' && c != null))).filter(rows => rows.length);
}

/* ---------- 文字：CSV、制表符隔开的 ---------- */
export function decode(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('gb18030').decode(b);
  }
}
export function readText(text) {
  const s = String(text || '').replace(/^\ufeff/, ''),
    by = /^[^\n"]*\t/m.test(s) ? '\t' : ',',
    rows = [];
  let row = [],
    cell = '',
    q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') cell += s[++i];
      else q = false;
    } else if (c === '"' && !cell.trim()) {
      q = true;
      cell = '';
    } else if (c === by) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n') {
      rows.push([...row, cell.trim()]);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell.trim() || row.length) rows.push([...row, cell.trim()]);
  return rows;
}

/* ---------- 网页上的表 ---------- */
const plain = s =>
  s
    .replace(/<(br|\/p|\/div)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
// 每行另记一个 href：这一行里头一个网址
export function tablesIn(html) {
  const s = String(html || '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  return [...s.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map(([, t]) =>
    [...t.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tr>|$)/gi)].map(([, r]) => {
      const row = [...r.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)(?=<t[dh]\b|<\/t[dh]>|$)/gi)].map(m => plain(m[2]));
      row.href = r.match(/href="(https?:[^"]+)"/i)?.[1].replace(/&amp;/g, '&') || '';
      return row;
    }),
  );
}

/* ---------- .xlsx：一个压缩包，里面是 XML ---------- */
const inflate = async raw =>
  new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
async function unzip(b, want) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    out = new Map();
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw say(OPEN);
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
    const n = v.getUint16(p + 28, true),
      name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + n));
    if (want.test(name)) {
      const at = v.getUint32(p + 42, true),
        from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true),
        raw = b.subarray(from, from + v.getUint32(p + 20, true));
      out.set(name, new TextDecoder().decode(v.getUint16(p + 10, true) ? await inflate(raw) : raw));
    }
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
const colOf = ref => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const words = x =>
  [...x.replace(/<(\w+:)?rPh\b[\s\S]*?<\/(\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)]
    .map(m => plain(m[1]))
    .join('');
async function readXLSX(b) {
  const files = await unzip(b, /^xl\/(sharedStrings|worksheets\/[^/]+)\.xml$/i),
    names = [...files.keys()]
      .filter(n => /worksheets/i.test(n))
      .sort((x, y) => (parseInt(x.match(/\d+/)?.[0] || 0) || 0) - (parseInt(y.match(/\d+/)?.[0] || 0) || 0)),
    shared = [...(files.get('xl/sharedStrings.xml') || '').matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(m =>
      words(m[1] || ''),
    );
  if (!names.length) throw say(OPEN);
  return names.map(n =>
    [...files.get(n).matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)].map(([, r]) => {
      const row = [];
      for (const [, a, c = ''] of (r || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = a.match(/\br="([A-Z]+\d+)"/)?.[1],
          t = a.match(/\bt="(\w+)"/)?.[1],
          v = c.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        row[ref ? colOf(ref) : row.length] =
          t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? words(c) : v == null ? '' : t && t !== 'n' ? plain(v) : Number(v);
      }
      return Array.from(row, x => x ?? '');
    }),
  );
}

/* ---------- Excel 2003 的 XML ---------- */
const readXML = t =>
  [...t.matchAll(/<(?:\w+:)?Table\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Table>/g)].map(([, s]) =>
    [...s.matchAll(/<(?:\w+:)?Row\b[^>]*?>([\s\S]*?)<\/(?:\w+:)?Row>/g)].map(([, r]) => {
      const row = [];
      for (const [, a, c = ''] of r.matchAll(/<(?:\w+:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/g)) {
        const at = a.match(/Index="(\d+)"/)?.[1],
          m = c.match(/<(?:\w+:)?Data\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Data>/);
        row[at ? at - 1 : row.length] = !m ? '' : /Number/.test(m[1]) ? Number(m[2]) : plain(m[2]);
      }
      return Array.from(row, x => x ?? '');
    }),
  );

/* ---------- .xls：先从外壳里取出工作簿，再一条一条读记录 ---------- */
function bookOf(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    u32 = p => (p + 4 <= b.length ? v.getUint32(p, true) : 0xffffffff),
    END = 0xfffffffa,
    size = 1 << v.getUint16(30, true),
    small = 1 << v.getUint16(32, true),
    per = size / 4,
    at = s => (s + 1) * size,
    fats = [];
  for (let i = 0; i < 109; i++) if (u32(76 + i * 4) < END) fats.push(u32(76 + i * 4));
  for (let d = u32(68), n = 0; d < END && n < 5000; d = u32(at(d) + size - 4), n++)
    for (let i = 0; i < per - 1; i++) if (u32(at(d) + i * 4) < END) fats.push(u32(at(d) + i * 4));
  const chain = s => {
    const parts = [];
    for (let n = 0; s < END && n < 2e5; n++) {
      parts.push(b.subarray(at(s), at(s) + size));
      const f = fats[Math.floor(s / per)];
      s = f == null ? END : u32(at(f) + (s % per) * 4);
    }
    return join(parts);
  };
  const dir = chain(u32(48)),
    dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength),
    list = [];
  for (let p = 0; p + 128 <= dir.length; p += 128)
    list.push({
      name: new TextDecoder('utf-16le').decode(dir.subarray(p, p + Math.max(0, Math.min(64, dv.getUint16(p + 64, true)) - 2))),
      type: dir[p + 66],
      start: dv.getUint32(p + 116, true),
      size: dv.getUint32(p + 120, true),
    });
  const book = list.find(x => x.type === 2 && /^(workbook|book)$/i.test(x.name)),
    root = list.find(x => x.type === 5);
  if (!book) throw say('这份 Excel 里没有找到表格。用 Excel 另存为 .xlsx 再拖进来。');
  const whole = x => {
    if (x.length < book.size) throw say(OPEN);
    return x.subarray(0, book.size);
  };
  if (book.size >= u32(56) || !root) return whole(chain(book.start));
  // 小文件放在另一处，按 64 字节一格存
  const pool = chain(root.start),
    fat = chain(u32(60)),
    fv = new DataView(fat.buffer, fat.byteOffset, fat.byteLength),
    parts = [];
  for (let s = book.start, n = 0; s < END && n < 5000; n++) {
    parts.push(pool.subarray(s * small, (s + 1) * small));
    s = s * 4 + 4 <= fat.length ? fv.getUint32(s * 4, true) : END;
  }
  return whole(join(parts));
}
function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const letters = (b, p, n, wide) =>
  wide
    ? new TextDecoder('utf-16le').decode(b.subarray(p, p + n * 2))
    : Array.from(b.subarray(p, p + n), c => String.fromCharCode(c)).join('');
// 共用的文字表。太长时断成几段，字符断开的地方，下一段开头会重写一个标志
function shareds(segs) {
  let i = 0,
    p = 0;
  const byte = () => {
      while (segs[i] && p >= segs[i].length) {
        i++;
        p = 0;
      }
      return segs[i] ? segs[i][p++] : 0;
    },
    two = () => byte() | (byte() << 8),
    four = () => two() + two() * 65536;
  four();
  const n = Math.min(four(), 2e6),
    out = [];
  for (let k = 0; k < n && segs[i]; k++) {
    let left = two(),
      flag = byte(),
      s = '';
    const runs = flag & 8 ? two() : 0,
      more = flag & 4 ? four() : 0;
    while (left > 0) {
      if (p >= segs[i].length) {
        i++;
        p = 0;
        if (!segs[i]) return out;
        flag = segs[i][p++];
      }
      const w = flag & 1 ? 2 : 1,
        m = Math.min(left, Math.floor((segs[i].length - p) / w));
      if (m <= 0) return out;
      s += letters(segs[i], p, m, w === 2);
      p += m * w;
      left -= m;
    }
    for (let q = runs * 4 + more; q > 0 && segs[i]; q--) byte();
    out.push(s);
  }
  return out;
}
function readBIFF(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    sheets = [],
    u16 = p => v.getUint16(p, true);
  let old = false, // Excel 95 和更早的，文字按代码页存
    page = 'gb18030',
    shared = [],
    rows = null,
    wait = null;
  const put = (r, c, x) => {
    if (!rows || r > 2e5 || c > 500) return;
    (rows[r] ??= [])[c] = typeof x === 'string' ? x.trim() : x;
  };
  const textAt = p => {
    const n = u16(p);
    if (!old) return letters(b, p + 3, n, b[p + 2] & 1);
    const s = b.subarray(p + 2, p + 2 + n);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(s);
    } catch {
      return new TextDecoder(page).decode(s);
    }
  };
  const rk = p => {
    const n = v.getInt32(p, true);
    let x = n >> 2;
    if (!(n & 2)) {
      const d = new DataView(new ArrayBuffer(8));
      d.setInt32(4, n & ~3, true);
      x = d.getFloat64(0, true);
    }
    return n & 1 ? x / 100 : x;
  };
  for (let p = 0; p + 4 <= b.length;) {
    const type = u16(p),
      len = u16(p + 2),
      d = p + 4;
    p = d + len;
    if (p > b.length) break;
    if (type === 0x809) {
      old = u16(d) !== 0x600;
      rows = null;
      if (len < 4 || u16(d + 2) === 0x10) sheets.push((rows = []));
    } else if (type === 0x0a) rows = null;
    else if (type === 0x42) page = { 936: 'gb18030', 950: 'big5', 1252: 'windows-1252', 65001: 'utf-8' }[u16(d)] || page;
    else if (type === 0xfc) {
      const segs = [b.subarray(d, p)];
      while (p + 4 <= b.length && u16(p) === 0x3c) {
        const n = u16(p + 2);
        segs.push(b.subarray(p + 4, p + 4 + n));
        p += 4 + n;
      }
      shared = shareds(segs);
    } else if (type === 0x2f) throw say('这份 Excel 加了密码，打不开。去掉密码另存一份，再拖进来。');
    else if (!rows) continue;
    else if (type === 0xfd) put(u16(d), u16(d + 2), shared[v.getUint32(d + 6, true)] ?? '');
    else if (type === 0x204 || type === 0xd6) put(u16(d), u16(d + 2), textAt(d + 6));
    else if (type === 0x203) put(u16(d), u16(d + 2), v.getFloat64(d + 6, true));
    else if (type === 0x27e) put(u16(d), u16(d + 2), rk(d + 6));
    else if (type === 0xbd) for (let q = d + 4, c = u16(d + 2); q + 6 <= p - 2; q += 6, c++) put(u16(d), c, rk(q + 2));
    else if (type === 0x06) {
      if (u16(d + 12) !== 0xffff) put(u16(d), u16(d + 2), v.getFloat64(d + 6, true));
      else wait = b[d + 6] === 0 ? [u16(d), u16(d + 2)] : null;
    } else if (type === 0x207 && wait) {
      put(...wait, textAt(d));
      wait = null;
    }
  }
  if (!sheets.length) throw say(OPEN);
  return sheets.map(l => Array.from(l, r => Array.from(r || [], c => c ?? '')));
}
