// “阅读数据”那一页：收一份后台的数据，认好给人看，点了才存。每篇存成“发布数据”表里的一行。
import config from './config.js';
import { isSheet, readSheet, readText, tablesIn } from './sheet.js';
import { cutShots, loadImage } from './source.js';
import * as N from './stats.js';

export function setup(x) {
  const { $, put, esc, S, PLATS, PL, call, toast, hex, rowOf, nameOf, stOf, dateOf, dayText, today, work } = x,
    D = config.data || {},
    on = !!D.source,
    say = message => ({ code: 'say', message }),
    amid = p => (/^[A-Z]/.test(p.n) ? ` ${p.n} ` : p.n); // 夹在汉字中间，西文名字两边空一格
  let list = [], // 存好的，一条是一篇在一个平台上的数
    state = '', // 空着是还没读到，ok，bad
    fail = '',
    open = false,
    got = null, // 刚认出来，还没存的一份
    busy = '',
    miss = '', // 没认出来，为什么
    run = 0,
    memo = null;

  /* ---------- 存在 Notion 的那张表 ---------- */
  const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const fromRow = v => ({
    id: hex(v.url),
    k: PLATS.find(p => p.n === v['平台'])?.k,
    row: hex(v['台账那一行'] || ''),
    t: v['标题'] || '',
    d: String(v['date:发布日期:start'] || '').slice(0, 10),
    at: String(v['date:记录日期:start'] || '').slice(0, 10),
    read: num(v['阅读']),
    done: num(v['读完率']),
    share: num(v['分享']),
    like: num(v['收藏或点赞']),
    fans: num(v['新增关注']),
    by: v['口径'] || '',
    url: v['文章链接'] || '',
    base: /^平常值/.test(v['标题'] || ''),
  });
  const toProps = v =>
    Object.fromEntries(
      Object.entries({
        标题: v.t,
        平台: PL[v.k].n,
        'date:发布日期:start': v.d,
        阅读: v.read,
        读完率: v.done,
        分享: v.share,
        收藏或点赞: v.like,
        新增关注: v.fans,
        'date:记录日期:start': v.at,
        口径: v.by,
        文章链接: v.url,
        台账那一行: v.row && 'https://app.notion.com/p/' + v.row,
      }).filter(([, q]) => q != null && q !== ''),
    );
  async function load() {
    if (!on) return;
    try {
      list = (await x.rowsIn(D.view)).map(fromRow).filter(v => v.k && v.read != null);
      state = 'ok';
    } catch (e) {
      state = 'bad';
      fail = x.explain(e);
    }
    fresh();
  }
  const fresh = () => {
    memo = null;
    x.draw();
    draw();
  };
  const look = () => (memo ??= N.gauge(list, S.rows));

  /* ---------- 给清单和草案用的 ---------- */
  const days = s => Date.parse(s + 'T00:00:00Z') / 864e5;
  // 发出去满七天、还没有数的
  function due() {
    const t = days(today()),
      have = new Set(list.filter(N.ripe).map(v => v.k + v.row));
    return S.rows.flatMap(r =>
      PLATS.filter(p => {
        const d = dateOf(r, p.k);
        return stOf(r, p.k) === '已发布' && !(d && t - days(d) < N.RIPE) && !have.has(p.k + r.id);
      }).map(p => [r, p]),
    );
  }
  const readOf = (r, k) => look().of.get(r.id)?.[k];
  // 清单里用的短句
  const brief = r =>
    PLATS.filter(p => readOf(r, p.k))
      .map(p => {
        const v = readOf(r, p.k);
        return `${p.n} ${v.read.toLocaleString()} 人读${v.x == null ? '' : `，${v.x.toFixed(1)} 倍`}`;
      })
      .join('，');
  // 这一篇在别的平台上怎么样，这一类在这个平台上怎么样
  function why(r, k) {
    if (!list.length) return '';
    const g = look(),
      one = PLATS.filter(p => p.k !== k && readOf(r, p.k)).map(p => {
        const v = readOf(r, p.k);
        return `${p.n} ${v.read.toLocaleString()} 人读，${v.young ? '发出还不满七天' : v.x == null ? '还没有平常值可比' : N.times(v.x)}。`;
      }),
      l = (g.groups[k] || []).filter(q => r.p[q.col] === q.name && (q.x >= 1.25 || q.x <= 0.8));
    return one.join('') + (l.length ? `${l[0].name}在${amid(PL[k])}上${N.times(l[0].x)}。` : '');
  }
  function block() {
    if (!on || (!state && !list.length)) return '';
    const n = due().length,
      last = list.reduce((m, v) => (v.at > m ? v.at : m), ''),
      t =
        state === 'bad' && !list.length
          ? `没有读到“发布数据”那张表。${fail}`
          : !last
            ? '还没有记过。放一份后台的数据进来，草案会让读的人多的先发。'
            : `${dayText(last)}记过。${n ? `还有 ${n} 篇发满七天，没有数。` : '发满七天的都有数了。'}`;
    return `<p class="nb"><b>阅读数据</b>${esc(t)}　<button type="button" class="ln" data-act="nums">${last ? '看数据，再放一份' : '放一份进来'}</button></p>`;
  }

  /* ---------- 收一份：表格、复制来的一页、截图 ---------- */
  const merge = l => {
    const items = [],
      seen = new Set();
    for (const r of l)
      for (const v of r.items) {
        const k = v.url || N.key(v.t) + v.d;
        if (seen.has(k)) continue;
        seen.add(k);
        items.push(v);
      }
    return items.length
      ? {
          k: l.find(r => r.k)?.k || '',
          items,
          by: l.find(r => r.by)?.by || '',
          sum: l.reduce((n, r) => n + (r.sum || 0), 0),
          lost: l.reduce((n, r) => n + (r.lost || 0), 0),
        }
      : null;
  };
  const via = (r, how) => r && { ...r, via: how };
  async function fromTables(tables, tell) {
    for (const t of tables) {
      const r = N.readTable(t, today());
      if (r) return r;
    }
    const t = [...tables].sort((a, b) => b.length - a.length)[0];
    if (t?.length > 1 && work.ready()) {
      tell('表头和见过的不一样，请 Claude 认一下');
      const r = N.readHead((await work.ask(N.headPrompt(t))).text, t, today());
      if (r) return r;
    }
    const h = (tables[0]?.[0] || []).filter(v => v !== '').slice(0, 8);
    throw say(
      `没认出哪一列是标题、哪一列是阅读数。${h.length ? `读到的头一行是：${h.join('、')}。` : ''}可以改成截图，或者在后台全选、复制。`,
    );
  }
  async function fromPics(pics, tell) {
    const max = work.eyes();
    if (!max) throw say('这里不能把图片交给 Claude。换成导出的表格，或者在后台全选、复制。');
    const tiles = await cutShots(await Promise.all(pics.map(loadImage)), tell),
      per = Math.min(4, max),
      groups = [];
    for (let i = 0; i < tiles.length; i += per) groups.push(tiles.slice(i, i + per));
    tell('正在从截图里认数字');
    const l = await Promise.all(
      groups.map(async g =>
        N.readList(
          (await work.ask(N.listPrompt(`下面 ${g.length} 张图是同一个页面的截图，从上到下。`), { images: g.map(t => t.blob) })).text,
          today(),
        ),
      ),
    );
    return via(merge(l.filter(Boolean)), '从截图认的');
  }
  async function fromText(html, text, tell) {
    for (const t of html ? tablesIn(html) : []) {
      const r = N.readTable(t, today());
      if (r) return r;
    }
    const r = /\t/.test(text) && N.readTable(readText(text), today());
    if (r) return r;
    if (!work.ready()) throw say('复制来的这一页没有表格，要请 Claude 认，这里用不了 Claude。换成导出的表格再试。');
    // 太长的分开认，接头处多带几行，同一篇只留一次
    const L = text
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean),
      parts = [];
    for (let i = 0, n = 0, a = 0; i <= L.length; i++) {
      if (i < L.length && n < 8000) n += L[i].length + 1;
      else {
        parts.push(L.slice(Math.max(0, a - 6), i));
        a = i;
        n = L[i]?.length || 0;
      }
    }
    tell('正在从复制来的文字里认数字');
    const all = await Promise.all(
      parts.slice(0, 8).map(async p => {
        const s = p.join('\n');
        return N.readList((await work.ask(N.listPrompt(`下面是从网页上复制来的文字。\n\n<复制来的>\n${s}\n</复制来的>`))).text, today(), s);
      }),
    );
    return via(merge(all.filter(Boolean)), '从复制来的文字认的');
  }
  async function take(job) {
    if (!on) return toast('这像是一份后台数据。要记阅读数，先在 config.js 里接上“发布数据”表。');
    if (S.loading) return toast('还没连上台账，等一下再放。');
    const me = ++run;
    show();
    got = null;
    miss = '';
    busy = '正在读';
    draw();
    const tell = t => {
      if (me !== run) return;
      busy = t;
      draw();
    };
    try {
      const r = await job(tell);
      if (me !== run) return;
      if (!r) throw say('这一份里没认出带阅读数的文章。换成后台导出的表格最准。');
      got = r;
      if (got.k) await pair(tell, me);
    } catch (e) {
      if (me === run) miss = e?.code === 'say' ? e.message : e?.code ? work.why(e) : '没有读出来。' + String(e?.message || '').slice(0, 80);
    }
    if (me !== run) return;
    busy = '';
    draw();
    if (open) $('slip').scrollIntoView({ block: 'nearest' });
  }
  const files = l => {
    const sheets = l.filter(isSheet),
      pics = l.filter(f => /^image\//.test(f.type));
    if (!sheets.length && !pics.length) return toast('阅读数据收 Excel、CSV 和截图。');
    return take(async tell => {
      if (!sheets.length) return fromPics(pics, tell);
      const all = [];
      for (const f of sheets) {
        tell(`正在读${f.name}`);
        all.push(await fromTables(await readSheet(await f.arrayBuffer()), tell));
      }
      return merge(all);
    });
  };
  // 粘贴：这一页开着就归它。没开着时，认得出表头的才接
  function paste(html, text, pics, field) {
    if (open && !field) {
      if (pics.length && !text.trim()) files(pics);
      else if (text.trim() && !/^https?:\/\/\S+$/.test(text.trim())) take(tell => fromText(html, text, tell));
      else return false;
      return true;
    }
    const t = [...(html ? tablesIn(html) : []), ...(/\t/.test(text) ? [readText(text)] : [])].find(
      q => q.length > 1 && q.flat().join('').length * 2 > text.replace(/\s/g, '').length && N.readTable(q, today()), // 文章里顺带的表格不算
    );
    if (!t) return false;
    take(tell => fromText(html, text, tell));
    return true;
  }
  // 和台账对：先比网址和名字，发过却没对上的再请 Claude 配
  async function pair(tell, me) {
    const p = PL[got.k],
      rows = S.rows.map(r => ({
        id: r.id,
        name: nameOf(r),
        date: dateOf(r, p.k),
        link: r.p[p.ln],
        topic: r.p['主题'],
        kind: r.p['体裁'],
        sent: stOf(r, p.k) === '已发布',
      }));
    N.match(got.items, rows);
    // 台账里没记过在这个平台发过的，只凭名字对上的也算猜的
    const sent = new Set(rows.filter(r => r.sent).map(r => r.id)),
      firm = v => v.how === 'url' || (v.how === 'name' && sent.has(v.row)),
      have = new Set(got.items.filter(firm).map(v => v.row)),
      need = rows.filter(r => r.sent && !have.has(r.id)),
      rest = got.items.filter(v => !firm(v)).sort((a, b) => (a.d < b.d ? 1 : -1)),
      mine = new Map(rest.map(v => [v, v.row]));
    for (const v of rest) Object.assign(v, { row: '', how: '' });
    if (need.length && rest.length && work.ready()) {
      tell(`${got.items.length - rest.length} 篇对上了，剩下的请 Claude 配一下`);
      const left = rest.slice(0, 80);
      try {
        N.readMatch((await work.ask(N.matchPrompt(left, need))).text, left, need);
      } catch {
        /* 配不成就用自己猜的 */
      }
      if (me !== run) return;
    }
    // Claude 没配的，用自己猜的，那一篇已经有主就算了
    const taken = new Set(got.items.map(v => v.row).filter(Boolean));
    for (const v of rest) {
      const id = !v.row && mine.get(v);
      if (!id || taken.has(id)) continue;
      Object.assign(v, { row: id, how: 'guess' });
      taken.add(id);
    }
    for (const v of got.items) v.sec = !v.row ? 'none' : v.how === 'guess' ? 'guess' : 'sure';
  }

  /* ---------- 台账里缺的，拿后台的补。只补空着的，写了的不动 ---------- */
  function holes() {
    const p = PL[got.k],
      by = new Map(),
      out = [],
      n = { s: 0, d: 0, l: 0 };
    for (const v of got.items) if (v.row) by.set(v.row, [...(by.get(v.row) || []), v]);
    for (const [id, l] of by) {
      const r = rowOf(id),
        s = r && stOf(r, p.k),
        v = [...l].sort((a, b) => ((a.d || '9') < (b.d || '9') ? -1 : 1))[0], // 分几次发的，记头一次
        props = {};
      if (!r || s === '不发') continue;
      if (s !== '已发布') {
        props[p.st] = '已发布';
        n.s++;
        if (v.d) props[p.dt] = v.d;
      } else if (!dateOf(r, p.k) && v.d) {
        props[p.dt] = v.d;
        n.d++;
      }
      if (!r.p[p.ln] && v.url) {
        props[p.ln] = v.url;
        n.l++;
      }
      if (Object.keys(props).length) out.push({ row: r, props });
    }
    return { out, say: [n.s && `${n.s} 篇记成已发布`, n.d && `发布日期 ${n.d} 篇`, n.l && `链接 ${n.l} 篇`].filter(Boolean).join('，') };
  }

  /* ---------- 存 ---------- */
  async function keep() {
    if (busy || !got?.k) return;
    const { k, items } = got,
      at = today(),
      by = got.via || got.by,
      hit = items.filter(v => v.row).map(v => ({ ...v, k, at, by })),
      fill = $('numfill')?.checked ? holes().out : [],
      base = hit.length < items.length ? N.usual(items, at) : null,
      make = [],
      edit = [];
    if (base) hit.push({ t: `平常值（后台 ${base.n} 篇的中位数）`, k, at, by, read: base.v, base: true, d: '', url: '', row: '' });
    if (!hit.length) return toast('没有一篇对上台账，也不够算平常值，先不记。');
    // 以前记过的改原来那一行。先认网址，再认标题；两边都只有一条、日子也对得上的，标题不一样也算同一条
    const only = (l, v) => l.filter(q => q.k === k && !q.base && q.row === v.row).length === 1,
      near = (a, b) => !a.d || !b.d || Math.abs(days(a.d) - days(b.d)) < 2;
    for (const v of hit) {
      const l = list.filter(q => q.k === k && !!q.base === !!v.base && !edit.some(e => e.o === q)),
        o = v.base
          ? l[0]
          : l.find(q => N.sameLink(q.url, v.url)) ||
            l.find(q => q.row === v.row && N.key(q.t) === N.key(v.t) && near(q, v)) ||
            l.find(q => q.row === v.row && near(q, v) && only(list, v) && only(hit, v));
      o ? edit.push({ o, v }) : make.push(v);
    }
    const total = make.length + edit.length + fill.length,
      ids = [],
      was = [];
    let n = 0,
      bad = null;
    const tell = m => {
      n += m;
      busy = `正在记，${n}/${total}`;
      draw();
    };
    tell(0);
    try {
      for (let i = 0; i < make.length; i += 100) {
        const part = make.slice(i, i + 100),
          r = await x.again(() =>
            call('notion-create-pages', {
              parent: { type: 'data_source_id', data_source_id: D.source },
              pages: part.map(v => ({ properties: toProps(v) })),
              allow_async: false,
            }),
          );
        part.forEach((v, m) => {
          const id = hex(r?.pages?.[m]?.id || r?.pages?.[m]?.url || '');
          list.push({ ...v, id });
          if (id) ids.push(id);
        });
        tell(part.length);
      }
    } catch (e) {
      bad = e;
    }
    if (!bad)
      bad = await x.each(edit, async ({ o, v }) => {
        const old = { ...o };
        await call('notion-update-page', { page_id: o.id, command: 'update_properties', properties: toProps(v) });
        was.push(old);
        Object.assign(o, Object.fromEntries(Object.entries(v).filter(([, q]) => q != null && q !== '')));
        tell(1);
      });
    const f = bad ? { many: [] } : await x.fill(fill, () => tell(1));
    bad ||= f.fail;
    busy = '';
    memo = null;
    state = 'ok';
    const label = `${PL[k].n} ${hit.length - (base ? 1 : 0)} 篇的阅读数记下了${f.many.length ? `，台账补了 ${f.many.length} 篇` : ''}`;
    if (ids.length || was.length || f.many.length) x.remember({ many: f.many, label, then: () => unkeep(ids, was) });
    if (bad) {
      fresh();
      return toast(`记到一半断了，记了 ${n}/${total}。再点一次“记下来”，会接着记。${x.explain(bad)}`);
    }
    got = null;
    fresh();
    toast(label + '。', x.undo);
    $('slip').scrollIntoView({ block: 'nearest' });
  }
  async function unkeep(ids, was) {
    list = list.filter(v => !ids.includes(v.id));
    for (const o of was) {
      const i = list.findIndex(v => v.id === o.id);
      if (i >= 0) list[i] = o;
    }
    fresh();
    try {
      if (ids.length) await x.again(() => call('notion-delete-pages', { page_ids: ids, user_confirmed: true }));
      const e = await x.each(was, o => call('notion-update-page', { page_id: o.id, command: 'update_properties', properties: toProps(o) }));
      if (e) throw e;
    } catch (e) {
      toast('阅读数没有撤干净，点刷新看看还剩哪些。' + x.explain(e));
    }
  }

  /* ---------- 画 ---------- */
  const fmt = n => (n == null ? '' : n.toLocaleString()),
    pct = n => (n == null ? '' : Math.round(n * 100) + '%'),
    COL = [
      ['read', '阅读', fmt],
      ['done', '读完', pct],
      ['share', '分享', fmt],
      ['like', '收藏', fmt],
      ['fans', '关注', fmt],
    ];
  const well = () =>
    `<div class="well" id="numwell" tabindex="0"><b>${list.length ? '再放一份' : '把后台的数据放进来'}</b><span>导出的表格最准，拖到这里就行。没有导出的，<span class="keys">在后台那一页按 <kbd>Ctrl A</kbd> <kbd>Ctrl C</kbd>，回来点一下这个框，按 <kbd>Ctrl V</kbd>；</span>截图也可以。</span><div class="lead"><button type="button" data-act="numsfile">选表格或截图</button></div></div>
    <details${list.length ? '' : ' open'}><summary>到哪里取</summary><ul class="pts"><li><b>公众号</b>　后台左边“数据分析”，进“内容分析”，在“已发表内容”里选“已通知内容”，导出表格。有的文章不在里面，就到“全部”那一页全选、复制，或者截图。发出满七天再取。</li><li><b>Medium</b>　左上角菜单里的 Stats。往下滚，等要的几篇都出来了，再全选、复制。</li><li><b>Substack</b>　后台的 Posts，全选、复制，或者截图。</li></ul></details>`;
  const table = (l, cells, heads, tall) => {
    const cols = COL.filter(([k]) => l.some(v => v[k] != null));
    return `<div class="nt${tall ? ' tall' : ''}"><table><tr>${heads}${cols.map(([, n]) => `<th class="n">${n}</th>`).join('')}</tr>${l
      .map(v => `<tr>${cells(v)}${cols.map(([k, , f]) => `<td class="n">${f(v[k])}</td>`).join('')}</tr>`)
      .join('')}</table></div>`;
  };
  function preview() {
    const { items, k } = got;
    if (!k)
      return `<p class="gist"><b>认出 ${items.length} 篇。</b>没看出是哪个平台的，选一下。</p><div class="lead">${PLATS.map(p => `<button type="button" data-act="numsplat" data-k="${p.k}">${p.n}</button>`).join('')}<button type="button" class="quiet" data-act="numsdrop">不要这一份</button></div>`;
    const p = PL[k],
      hit = items.filter(v => v.row).length,
      h = holes(),
      opts = [...S.rows].sort((a, b) => (b.p['序号'] || 0) - (a.p['序号'] || 0)),
      note = [
        got.via && `数字是${got.via}，扫一眼对不对。`,
        got.sum && '同一篇有好几行的，加在一起了。',
        got.lost && `有 ${got.lost} 个数在复制来的文字里找不到，没有要。`,
      ]
        .filter(Boolean)
        .join('');
    const cells = v => {
      const i = items.indexOf(v),
        r = rowOf(v.row);
      const odd = r && stOf(r, k) !== '已发布' ? `<small>台账里还没记它在${amid(p)}发过</small>` : '';
      return `<td>${esc(v.t)}<small>${v.d ? dayText(v.d) : '没有日期'}</small></td><td>${
        v.sec === 'sure' && !v.fix
          ? `<button type="button" class="ln" data-act="numsfix" data-i="${i}" title="对得不对，点一下另选">${esc(r ? nameOf(r) : '')}</button>`
          : `<select data-nums="${i}" aria-label="对到台账里的哪一篇"><option value="">台账里没有</option>${opts.map(o => `<option value="${o.id}"${o.id === v.row ? ' selected' : ''}>${esc(nameOf(o))}</option>`).join('')}</select>`
      }${odd}</td>`;
    };
    const part = (sec, t) => {
      const l = items.filter(v => v.sec === sec);
      return l.length ? `<h3>${t(l.length)}</h3>${table(l, cells, `<th>${p.s}上的标题</th><th>台账里的哪一篇</th>`, sec !== 'sure')}` : '';
    };
    return `<p class="gist"><b>${p.s}认出 ${items.length} 篇，对上台账 ${hit} 篇。</b>${hit < items.length ? `剩下的 ${items.length - hit} 篇台账里没有，不单独记${N.usual(items, today()) ? '，只拿来算平常有多少人读' : ''}。` : ''}${note}</p>
      <div class="lead"><button type="button" class="go" data-act="numskeep">记下来</button>${h.say ? `<label class="tick"><input type="checkbox" id="numfill"${got.nofill ? '' : ' checked'}>台账里空着的一起补上：${h.say}</label>` : ''}<button type="button" class="quiet end" data-act="numsdrop">不要这一份</button></div>
      ${part('guess', n => `${n} 篇是猜的，看一眼对不对`)}${part('none', n => `${n} 篇在台账里没找到，有的话选一下`)}${part('sure', n => `${n} 篇对上了`)}`;
  }
  function summary() {
    const g = look(),
      small = v => `${v.toFixed(1)} 倍`;
    return PLATS.map(p => {
      const b = g.base[p.k],
        l = list.filter(v => v.k === p.k && !v.base && rowOf(v.row)).sort((a, c) => c.read - a.read);
      if (!b) return '';
      const kinds = col =>
        g.groups[p.k]
          .filter(q => q.col === col)
          .map(q => `${q.name} ${small(q.x)}（${q.n} 篇）`)
          .join('，');
      return `<h3 class="ph3">${p.n}</h3><p class="gist">${b.v ? `平常 <b>${fmt(b.v)}</b> 人读，${b.from === 'old' ? '照后台的旧稿算。' : `按发满七天的 ${b.n} 篇算。`}` : `记了 ${l.length} 篇。发满七天的够 5 篇，才算得出平常值。`}${dayText(b.at)}记的。</p>${[
        '体裁',
        '主题',
      ]
        .filter(kinds)
        .map(c => `<div class="wb"><b>${c}</b><span>${esc(kinds(c))}</span></div>`)
        .join('')}${
        l.length
          ? table(
              l,
              v =>
                `<td><button type="button" class="ln" data-act="pick" data-id="${v.row}" data-k="${p.k}">${esc(nameOf(rowOf(v.row)))}</button><small>${[v.d && dayText(v.d), N.key(v.t) !== N.key(nameOf(rowOf(v.row))) && esc(v.t)].filter(Boolean).join('　')}</small></td><td class="n">${!N.ripe(v) ? '不满七天' : b.v ? small(v.read / b.v) : ''}</td>`,
              '<th>稿件</th><th class="n">和平常比</th>',
            )
          : ''
      }`;
    }).join('');
  }
  function html() {
    const top = `<div class="lead"><b class="ttl">阅读数据</b>${D.url ? `<a class="b quiet end" href="${esc(D.url)}" target="_blank" rel="noopener">在 Notion 看这张表</a>` : ''}<button type="button" class="${D.url ? '' : 'end'}" data-act="numsoff">关上</button></div>`;
    if (busy)
      return `${top}<div class="job numjob"><p>${esc(busy)}</p><div class="meter"><i class="run" style="width:40%"></i></div></div>`;
    if (got) return top + preview();
    return `${top}${miss ? `<p class="hold">${esc(miss)}</p>` : ''}${list.length ? summary() : '<p class="tip">看哪篇、哪类读的人多。以后排草案，读的人多的先来。</p>'}${well()}`;
  }
  function draw() {
    $('slip').classList.toggle('nums', open);
    $('nums').hidden = !open;
    if (open) put($('nums'), html());
  }
  function show() {
    open = true;
    document.body.classList.add('open');
    draw();
  }
  function close() {
    if (!open) return;
    open = false;
    draw();
  }

  return {
    on,
    load,
    due,
    why,
    brief,
    block,
    readOf,
    files,
    paste,
    close,
    pull: (r, k) => (list.length ? N.pull(look(), r, k) : 7),
    isOpen: () => open,
    // 选了台账里的哪一篇，或者不补台账
    change(t) {
      if (t.id === 'numfill') got.nofill = !t.checked;
      else {
        const v = got.items[t.dataset.nums];
        v.row = t.value || '';
        v.how = 'hand';
        draw();
      }
    },
    act: {
      nums() {
        miss = '';
        show();
        $('slip').scrollIntoView({ block: 'nearest' });
      },
      numsoff() {
        run++;
        busy = '';
        got = null;
        miss = '';
        close();
        if (!S.rows.some(r => r.id === x.now())) document.body.classList.remove('open');
      },
      numsfile() {
        $('numfile').click();
      },
      numsdrop() {
        got = null;
        draw();
      },
      async numsplat({ k }) {
        got.k = k;
        const me = ++run;
        busy = '正在和台账对';
        draw();
        await pair(t => ((busy = t), draw()), me);
        if (me !== run) return;
        busy = '';
        draw();
      },
      numsfix({ i }) {
        got.items[i].fix = 1;
        draw();
      },
      numskeep: keep,
    },
  };
}
