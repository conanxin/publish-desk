// 解读和对读两步的界面，以及从原文到排好的稿子这条线：
// 取原文 → 解读，停下等人决定 → 定译名 → 翻译 → 核对、排版 → 配图 → 存进台账。
import config from './config.js';
import * as Src from './source.js';
import * as T from './translate.js';
import * as R from './read.js';
import * as P from './pics.js';

export function setup(x) {
  const { $, put, esc, toast, store, prefs, keep, S, rowOf, docId, call, raw, write, inLine } = x,
    { topics: TOPICS, kinds: KINDS } = config;
  let claude = null,
    lim = null,
    rules = T.RULES;
  Object.assign(S, {
    pairs: new Map(),
    jobs: new Map(),
    stage: new Map(),
    art: new Map(),
    only: new Map(),
    kept: new Map(),
    lost: new Map(),
    force: new Map(),
    busy: new Set(),
  });
  const web = u => /^https?:\/\//i.test(u || ''),
    here = id => docId() === id;

  /* ---------- 存在本机：对读稿放 localStorage，图片放 IndexedDB。台账那份才是正本 ---------- */
  const pairOf = id => {
    if (!S.pairs.has(id)) {
      const d = store.get('pair:' + id, null);
      if (d?.blocks) S.pairs.set(id, T.retro(d));
    }
    return S.pairs.get(id) || null;
  };
  const savePair = (id, dirty = true) => {
    const p = S.pairs.get(id);
    if (p && dirty) {
      p.dirty = true;
      x.touch(id);
    }
    if (!store.set('pair:' + id, p || null) && !S.full) {
      S.full = 1;
      toast('这台浏览器存不下更多稿子了。改动会存进台账，先别关页面。');
    }
  };
  const idb = (mode, fn) =>
    new Promise(ok => {
      try {
        const o = indexedDB.open('desk', 1);
        o.onupgradeneeded = () => o.result.createObjectStore('art');
        o.onerror = () => ok(null);
        o.onsuccess = () => {
          const db = o.result;
          try {
            const t = db.transaction('art', mode),
              r = fn(t.objectStore('art'));
            t.oncomplete = () => {
              ok(r?.result ?? null);
              db.close();
            };
            t.onerror = t.onabort = () => {
              ok(null);
              db.close();
            };
          } catch {
            ok(null);
            db.close();
          }
        };
      } catch {
        ok(null);
      }
    });
  function saveArt(id) {
    const m = S.art.get(id);
    if (!m?.size) return;
    const list = [...store.get('arts', []).filter(k => k !== id), id],
      old = list.splice(0, Math.max(0, list.length - 25));
    store.set('arts', list);
    idb('readwrite', s => {
      for (const k of old) s.delete(k);
      return s.put([...m], id);
    });
  }
  // 图片按来处记：网址，或 local:1；从排版文件里带来的只有图号，记成 #01
  async function artOf(id) {
    if (!S.art.has(id)) {
      const v = await idb('readonly', s => s.get(id));
      if (!S.art.has(id)) S.art.set(id, new Map(Array.isArray(v) ? v : []));
    }
    return S.art.get(id);
  }
  // 没取到原文的稿子，记下原因，刷新以后还在
  const miss = new Map(Object.entries(store.get('miss', {}) || {}));
  const setMiss = (id, m) => {
    if (m) miss.set(id, m);
    else if (!miss.delete(id)) return;
    store.set('miss', Object.fromEntries([...miss].slice(-40)));
  };

  /* ---------- 问 Claude。同时最多两件，其余排队 ---------- */
  let busy = 0;
  const queue = [];
  const seat = signal =>
    new Promise((ok, no) => {
      const go = () => (signal?.aborted ? (no({ code: 'cancelled' }), false) : (busy++, ok(), true));
      if (busy < 2) go();
      else queue.push(go);
    });
  const leave = () => {
    busy--;
    while (busy < 2 && queue.length) queue.shift()();
  };
  const tierNow = () => (prefs.tier === 'complex' ? 'complex' : 'default'),
    other = () => (tierNow() === 'complex' ? 'default' : 'complex');
  async function ask(prompt, o = {}, json) {
    if (!claude) throw { code: 'not_granted' };
    await seat(o.signal);
    try {
      return await (json ? claude.json : claude)(prompt, { modelTier: tierNow(), ...o });
    } finally {
      leave();
    }
  }
  function why(e) {
    const c = e?.code;
    if (c === 'cancelled') return '停下来了，做好的都在。';
    if (c === 'not_granted') return '这次没有允许页面用 Claude。刷新页面再点一次，会重新问你。';
    if (c === 'rate_limited')
      return e.reason === 'usage_limit'
        ? 'Claude 用量到上限了。做好的都在，过一阵再接着来。'
        : '问得太密，Claude 让歇一会儿。过一两分钟再点。';
    if (c === 'refused') return 'Claude 没有接这一段。可以拆开重译，或者复制翻译指令到对话里译。';
    if (c === 'session_expired') return '登录过期了，重新登录再点。';
    if (['sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(c))
      return '这个账号在这里用不了 Claude。';
    if (['invalid_json', 'empty_completion'].includes(c)) return 'Claude 这次的回答读不出来，再点一次。';
    if (c === 'prompt_too_large') return '原文太长，一次放不下。分成两篇来做。';
    if (['images_unavailable', 'image_rejected'].includes(c)) return '截图没能交给 Claude。换成 PNG 或 JPG 再试。';
    if (c === 'say') return e.message;
    return '没有成功，做好的都在，再点一次接着来。' + (e?.message ? `原因：${String(e.message).slice(0, 90)}` : '');
  }
  const say = message => ({ code: 'say', message });
  const NOCLAUDE = '这里用不了 Claude。在 Claude 里打开这个页面，再点一次。';

  async function useRules() {
    if (rules.live || rules.tried || !config.rules) return;
    try {
      const r = await call('notion-fetch', { id: config.rules }),
        t = String(r?.text || '').match(/<content>\n?([\s\S]*?)\n?<\/content>/)?.[1];
      if (t) rules = T.readRules(t);
    } catch {
      /* 读不到就用页面里带的一份 */
    }
    rules = { ...rules, tried: true };
  }

  /* ---------- 手上的活。整篇的活最多同时两篇，后来的排队 ---------- */
  // want：view 取原文、做解读，做完停下；zh 翻译到排好
  let clock;
  const line = [];
  function begin(id, step, want) {
    const j = { ctl: new AbortController(), step, want, main: !!want, t0: Date.now(), part: new Map() };
    S.jobs.set(id, j);
    clock ??= setInterval(tick, 1000);
    redraw(id);
    return j;
  }
  function end(id) {
    S.jobs.delete(id);
    if (!S.jobs.size) {
      clearInterval(clock);
      clock = null;
    }
    pump();
    redraw(id);
    x.drawList();
  }
  function enqueue(id, from, want = 'view') {
    if (S.jobs.has(id) || line.some(w => w.id === id)) return;
    setMiss(id, '');
    line.push({ id, from, want });
    pump();
    redraw(id);
    x.drawList();
  }
  function pump() {
    while (line.length && [...S.jobs.values()].filter(j => j.main).length < 2) {
      const w = line.shift();
      run(w.id, w.from, w.want);
    }
  }
  const unqueue = id => {
    const i = line.findIndex(w => w.id === id);
    if (i >= 0) line.splice(i, 1);
    return i >= 0;
  };
  function halt(id, dead) {
    unqueue(id);
    const j = S.jobs.get(id);
    if (j) {
      j.dead = dead;
      j.ctl.abort();
    }
  }
  const alive = j => {
    if (j.ctl.signal.aborted) throw { code: 'cancelled' };
  };
  const told = (id, j, t) => {
    if (!j) return;
    j.say = t;
    if (here(id)) tick();
  };
  const STEPS = {
    view: [
      ['src', '取原文'],
      ['view', '解读'],
    ],
    zh: [
      ['read', '定译名'],
      ['zh', '翻译'],
      ['lay', '核对、排版'],
    ],
  };
  const doneOf = (p, j) => T.total(p) - T.todo(p).filter(b => ![...j.part.values()].some(s => s.has(b.id))).length;
  const spent = j => {
    const s = Math.round((Date.now() - j.t0) / 1000);
    return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`;
  };
  function lineOf(id) {
    const j = S.jobs.get(id),
      p = pairOf(id),
      i = line.findIndex(w => w.id === id);
    if (i >= 0) return `排队，前面还有 ${i + [...S.jobs.values()].filter(v => v.main).length} 篇`;
    if (!j) return '';
    if (j.step === 'zh' && p) return `正在译，${doneOf(p, j)}/${T.total(p)} 段`;
    return (
      {
        src: '正在取原文',
        view: '正在解读',
        read: '正在定译名',
        lay: '正在核对、排版',
        fix: '正在对读',
        web: '正在上网查',
        pic: '正在找图',
      }[j.step] || '正在处理'
    );
  }
  function bar(id) {
    const j = S.jobs.get(id),
      p = pairOf(id),
      steps = STEPS[j.want] || [],
      at = steps.findIndex(s => s[0] === j.step),
      part = j.step === 'zh' && p ? doneOf(p, j) / Math.max(1, T.total(p)) : 0.4;
    const text =
      j.say ||
      {
        view: '从头到尾读一遍，边读边写在下面',
        read: '通读全文，定下人名、地名和作品名',
        zh: p ? `译好 ${doneOf(p, j)} 段，共 ${T.total(p)} 段` : '',
        lay: '换一个模型核对译文，同时拟标题和摘要',
        fix: '换一个模型，逐段对照原文找译错的地方',
        web: '上网查，查到网页才算数',
        pic: '到原网页找配图',
      }[j.step] ||
      '';
    return `<div class="job">${at >= 0 ? `<ol>${steps.map(([k, n], i) => `<li class="${i < at ? 'ok' : i === at ? 'now' : ''}">${n}</li>`).join('')}</ol>` : ''}<div class="meter"><i style="width:${at < 0 ? 100 : Math.round(((at + part) / steps.length) * 100)}%"${at < 0 ? ' class="run"' : ''}></i></div><p><span>${esc(text)}</span><small>${spent(j)}</small><button type="button" class="quiet" data-act="stop">停下</button></p></div>`;
  }
  function tick() {
    const id = docId();
    if (S.jobs.has(id)) {
      for (const b of document.querySelectorAll('.jobslot')) put(b, bar(id));
      drawNav(id);
    }
    if (S.jobs.size) x.drawList();
  }

  /* ---------- 取原文 ---------- */
  const host = u => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const OTHER = '换一种办法把原文放进来，接着就读。';
  const scrape = (url, formats) =>
    raw('Firecrawl', 'firecrawl_scrape', {
      url,
      formats,
      onlyMainContent: true,
      domainTools: false,
      objective: 'Read the full text of an article the user saved, so he can decide whether to translate it into Chinese',
    });
  // 文章长的时候，Firecrawl 把全文放进随附的附件，回复里只有几行预览
  const attached = c => {
    const f = c.resource;
    if (typeof f?.text === 'string') return f.text;
    if (typeof f?.blob !== 'string' || /pdf|image|audio|video/.test(f.mimeType || '')) return null;
    try {
      return new TextDecoder().decode(Uint8Array.from(atob(f.blob), ch => ch.charCodeAt(0)));
    } catch {
      return null;
    }
  };
  const answerOf = r =>
    [r?.payload, r?.structuredContent, ...(r?.content || []).flatMap(c => [c.text, attached(c)])]
      .map(v => {
        if (typeof v !== 'string') return v;
        try {
          return JSON.parse(v);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .map(v => (v.markdown ? v : v.data))
      .find(v => v?.markdown);
  // 网页取两份：正文，和分得清图注、注释的网页代码。太大传不进来，就只要正文那一份
  async function readPage(url) {
    const far = r => !answerOf(r) && /accompanies this reply|full result is/i.test(JSON.stringify(r?.content || ''));
    let r = await scrape(url, ['markdown', 'html']).catch(e => (e?.code === 'response_too_large' ? null : Promise.reject(e)));
    if (!r || far(r)) r = await scrape(url, ['markdown']);
    const all = answerOf(r),
      base = all?.metadata?.url || url;
    return { all, base, far: far(r), blocks: all ? withLead(Src.fromPage(all.markdown, all.html, base), all.metadata, base) : [] };
  }
  // 正文里一张图都没有，就用网页登记的题图
  function withLead(blocks, meta, url) {
    if (blocks.some(b => b.k === 'pic')) return blocks;
    const u = [meta?.ogImage, meta?.['og:image'], meta?.['twitter:image']].flat().find(v => /^https:\/\//.test(v || ''));
    if (!u || /logo|default|placeholder|share[-_.]/i.test(P.fileOf(u))) return blocks;
    const at = Math.max(
      0,
      blocks.findIndex(b => b.k === 'p' && b.t.length > 120),
    );
    return [...blocks.slice(0, at), { k: 'pic', t: '', img: new URL(u, url).href, lead: 1 }, ...blocks.slice(at)];
  }
  const GATE =
    /(continue reading|to read the (full|rest)|already a (subscriber|member)|for (paid )?subscribers|subscribe to (read|continue|unlock)|create (a )?free account to|sign in to (read|continue)|订阅后|登录后(阅读|继续)|剩余.{0,8}%|付费阅读)/i;
  async function fromLink(id, url, j, again) {
    const h = host(url),
      shut = store.get('nofetch', []);
    if (shut.includes(h) && !again) throw say(`${h} 上次就取不到，这次没有再试。${OTHER}`);
    told(id, j, `从 ${h} 取原文`);
    if (/\.pdf($|[?#])/i.test(url)) {
      const r = await scrape(url, ['file']).catch(() => null),
        blob = (r?.content || []).map(c => c.resource?.blob || (c.type !== 'text' && c.data)).find(Boolean);
      if (blob)
        return fromPDF(
          id,
          Uint8Array.from(atob(blob), c => c.charCodeAt(0)),
          j,
          { from: 'link', name: h, url },
        );
    }
    const got = await readPage(url).catch(e => Promise.reject(say(fire(e, h, shut)))),
      { all, blocks } = got,
      code = all?.metadata?.statusCode;
    if (got.far) throw say(`全文取到了，但文章太长，Firecrawl 另附的那一份没能传进这个页面。${OTHER}`);
    if (!all || code >= 400) throw say(`${h} 没有给出正文${code >= 400 ? `（${code}）` : ''}。${OTHER}`);
    const n = Src.words(blocks).n;
    if (n < 60) throw say(`${h} 只给了几句话，多半要登录才看得到全文。${OTHER}`);
    if (shut.includes(h))
      store.set(
        'nofetch',
        shut.filter(v => v !== h),
      );
    const gate = blocks.find(b => b.t.length < 260 && GATE.test(b.t))?.t;
    return T.newPair(blocks, {
      from: 'link',
      name: h,
      url,
      web: Src.card(all.metadata),
      ...(gate
        ? {
            gate: gate
              .replace(/\]\([^)]*\)/g, ']')
              .replace(/[[\]_]/g, '')
              .slice(0, 90),
          }
        : {}),
    });
  }
  function fire(e, h, shut) {
    const c = e?.code;
    let m = '';
    try {
      m = JSON.stringify([e?.message, e?.result ?? '']);
    } catch {
      m = String(e?.message || '');
    }
    if (c === 'response_too_large') return `文章太长，没能传进这个页面。${OTHER}`;
    if (/not (currently )?supported|unsupported|can(?:['’]|\\u2019)?t scrape/i.test(m)) {
      store.set('nofetch', [...new Set([...shut, h])].slice(-60));
      return `Firecrawl 取不了 ${h} 的文章。${OTHER}`;
    }
    if (['server_not_connected', 'needs_reauth', 'server_not_found', 'selection_required'].includes(c))
      return '取网页要用你的 Firecrawl 连接器，现在没连上。到 Claude 设置里重新连接，或者换一种办法把原文放进来。';
    if (['not_in_manifest', 'consent_required', 'approval_required', 'cancelled', 'blocked_by_policy'].includes(c))
      return `这次没有允许页面用 Firecrawl。${OTHER}`;
    return `没有取到 ${h} 的原文${e?.message ? `（${String(e.message).slice(0, 80)}）` : ''}。${OTHER}`;
  }
  async function fromPDF(id, data, j, info) {
    const r = await Src.fromPDF(data, t => told(id, j, t));
    alive(j);
    if (r.scan) return fromShots(id, await Src.scanPages(r.pdf, t => told(id, j, t)), j, { ...info, from: 'scan' });
    S.art.set(id, r.art);
    saveArt(id);
    return T.newPair(r.blocks, info);
  }
  async function fromShots(id, images, j, info) {
    if (!lim?.images) throw say('这里不能把图片交给 Claude。换成 PDF，或者粘贴全文。');
    const tiles = await Src.cutShots(images, t => told(id, j, t)),
      per = Math.max(1, Math.min(4, lim.images.maxCount || 1)),
      groups = [],
      out = [],
      art = new Map();
    let done = 0;
    for (let i = 0; i < tiles.length; i += per) groups.push(tiles.slice(i, i + per));
    told(id, j, `认字，共 ${tiles.length} 段截图`);
    const read = async (g, i) => {
      const a = await ask(Src.SHOT(g.length, !i), { signal: j.ctl.signal, images: g.map(t => t.blob) });
      done += g.length;
      told(id, j, `认字，${done}/${tiles.length} 段截图`);
      return [a, g];
    };
    const got = await Promise.all(groups.map(read)),
      short = got.filter(([a]) => a.truncated).length;
    for (const [a, g] of got) out.push(Src.readShots(a.text, g, art));
    const blocks = Src.joinShots(out);
    if (Src.words(blocks).n < 30) throw say('截图里没认出成段的文字。换一张清楚些的，或者粘贴全文、拖入 PDF。');
    alive(j);
    S.art.set(id, art);
    saveArt(id);
    return T.newPair(blocks, { ...info, ...(short ? { cut: 1 } : {}) });
  }
  async function source(id, from, j) {
    j.step = 'src';
    redraw(id);
    let p;
    const r = rowOf(id),
      url = r?.p['原文链接'],
      base = web(url) ? { url } : {};
    if (from.pdf)
      p = await fromPDF(id, new Uint8Array(await from.pdf.arrayBuffer()), j, {
        from: 'pdf',
        name: from.pdf.name.replace(/\.pdf$/i, ''),
        ...base,
      });
    else if (from.shots)
      p = await fromShots(id, await Promise.all(from.shots.map(Src.loadImage)), j, {
        from: 'shot',
        name: `${from.shots.length} 张截图`,
        ...base,
      });
    else if (from.html || from.text) {
      const art = new Map(),
        b = from.html ? Src.fromHTML(from.html, url || '', art) : Src.fromText(from.text);
      if (Src.words(b).n < 30) throw say('文字太少，看不出是一篇文章。');
      if (art.size) {
        S.art.set(id, art);
        saveArt(id);
      }
      p = T.newPair(b, { from: 'text', name: from.name || (web(url) ? host(url) : '贴进来的文字'), ...base });
    } else if (web(url)) p = await fromLink(id, url, j, from.again);
    else throw say('这篇还没有原文。粘贴全文，或者拖入 PDF、长截图。');
    alive(j);
    if (r?.auto) p.auto = 1;
    S.pairs.set(id, p);
    savePair(id);
    return p;
  }

  /* ---------- 解读 ---------- */
  const HANS = /[\u4e00-\u9fff]/,
    AUTO = /^(新收的稿子|贴进来的|截屏|截图|屏幕截图|屏幕快照|微信|QQ|image\b|img[_ -]?\d|screenshot|screencapture|\d+$)/i;
  // 台账里的稿名：作者的姓加题名。姓只有一个字的写全名，不然看不出是谁
  function rowName(m) {
    const full = String(m?.author_zh || ''),
      last = full
        .split('·')
        .pop()
        .replace(/^(?:[A-Z]\.\s*)+/, ''),
      by = [...last].length > 1 ? last : full;
    return m?.title_zh
      ? `${HANS.test(by) ? by : ''}《${m.title_zh
          .replace(/^《([^《》]*)》$/, '$1')
          .replace(/《/g, '〈')
          .replace(/》/g, '〉')}》`
      : '';
  }
  // 题名后来改过，台账里还是当初自动起的名字，就跟着改
  function renameRow(id, was) {
    const r = rowOf(id),
      now = rowName(pairOf(id)?.meta);
    if (r && was && now && now !== was && x.nameOf(r) === was) write(r, { 稿件: now }, '稿名跟着题名改了', 'quiet');
  }
  async function study(id, p, j) {
    j.step = 'view';
    j.say = '';
    S.stage.set(id, 'src');
    redraw(id);
    const r = rowOf(id);
    const mine = S.rows
      .filter(v => v.id !== id && v.p['稿件'])
      .slice(0, 90)
      .map(v => [v.p['稿件'], [v.p['主题'], v.p['体裁']].filter(Boolean).join('、')].filter(Boolean).join('　'));
    let text = '',
      at = 0;
    try {
      const a = await ask(R.viewPrompt(p, { topics: TOPICS, kinds: KINDS, reader: config.reader, mine }), {
        signal: j.ctl.signal,
        onText: u => {
          text = u.text;
          if (Date.now() - at > 300) {
            at = Date.now();
            j.draft = R.parseView(text);
            if (here(id)) drawRead(id);
          }
        },
      });
      text = a.text;
    } catch (e) {
      if (e?.text) text = e.text;
      if (['cancelled', 'not_granted', 'refused'].includes(e?.code) || !R.parseView(text).worth) throw e;
    } // 只差最后几行的，也算读完
    R.applyView(p, R.parseView(text), { topics: TOPICS, kinds: KINDS });
    delete j.draft;
    savePair(id);
    if (!r) return;
    const q = {},
      m = p.meta,
      now = x.nameOf(r);
    if (m.title_zh && (p.auto || !HANS.test(now) || AUTO.test(now))) q['稿件'] = rowName(m);
    if (!r.p['主题'] && m.topic) q['主题'] = m.topic;
    if (!r.p['体裁'] && m.form) q['体裁'] = m.form;
    if (p.view.worth) q['值不值得译'] = p.view.worth;
    if (p.view.one) q['一句话'] = p.view.one.replace(/［[^］]*］/g, '');
    if (['收件', '', undefined].includes(r.p['稿件状态'])) q['稿件状态'] = '已解读';
    write(r, q, '解读记进台账了', 'quiet');
  }

  /* ---------- 定译名、翻译、核对、排版 ---------- */
  async function names(id, p, j) {
    j.step = 'read';
    j.say = '';
    redraw(id);
    const r = await ask(T.namePrompt(p, rules), { signal: j.ctl.signal }, true),
      was = rowName(p.meta);
    T.applyNames(p, r, rules);
    savePair(id);
    renameRow(id, was);
  }
  async function pool(list, n, fn) {
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(n, list.length) }, async () => {
        while (i < list.length) await fn(list[i++]);
      }),
    );
  }
  async function render(id, p, j, size) {
    let bad = null;
    await pool(T.chunks(p, size), 2, async list => {
      if (bad || j.ctl.signal.aborted) return;
      let text = '',
        cut = false;
      const ids = new Set(list.map(b => b.id));
      try {
        const a = await ask(T.zhPrompt(p, list, rules), {
          signal: j.ctl.signal,
          onText: u => {
            const s = new Set();
            for (const m of u.text.matchAll(/^\[?(\d+)\]?[^\n｜|]{0,12}[｜|]/gm)) if (ids.has(+m[1])) s.add(+m[1]);
            j.part.set(list, s);
          },
        });
        text = a.text;
        cut = a.truncated;
      } catch (e) {
        bad ||= e;
        if (e?.text && e.code !== 'refused') {
          text = e.text;
          cut = true;
        }
      }
      j.part.delete(list);
      if (text) {
        T.putLines(p, list, text, cut);
        savePair(id);
        if (here(id)) for (const b of list) drawRow(b.id);
      }
    });
    if (bad) throw bad;
  }
  // 丢了的链接、没按定好的译法写的关键词，自己补上。补不上的才留给人看
  async function patch(id, p, j) {
    const list = T.snags(p),
      parts = [];
    let n = Infinity;
    for (const v of list) {
      const size = v.b.t.length * 2;
      if (n + size > 9000) {
        parts.push([]);
        n = 0;
      }
      parts[parts.length - 1].push(v);
      n += size;
    }
    await pool(parts, 2, async l => {
      try {
        T.putPatch(p, l, (await ask(T.patchPrompt(p, l), { signal: j.ctl.signal, cache: false })).text);
      } catch (e) {
        if (['cancelled', 'not_granted'].includes(e?.code)) throw e;
        if (e?.text) T.putPatch(p, l, e.text);
      }
    });
    savePair(id);
    if (here(id)) for (const v of list) drawRow(v.b.id);
  }
  // 已经排好的稿子：理完连同排版稿一起换
  async function repair(id, p, j) {
    const was = { ...p.zh };
    for (const k of Object.keys(was)) p.zh[k] = [...was[k]];
    for (const [k, z] of T.tidy(p)) p.zh[k] = z;
    await patch(id, p, j);
    const now = p.zh,
      l = Object.keys(now).filter(k => now[k].join('\n') !== (was[k] || []).join('\n'));
    p.zh = was;
    for (const k of l) setZh(id, +k, now[k], true);
    return l.length;
  }
  const chinese = p =>
    Src.isChinese(
      T.live(p)
        .map(b => b.t)
        .join('')
        .slice(0, 4000),
    );
  async function translate(id, p, j) {
    j.step = 'zh';
    j.say = '';
    S.stage.set(id, 'zh');
    redraw(id);
    const r = rowOf(id);
    if (r && ['收件', '已解读', undefined].includes(r.p['稿件状态'])) write(r, { 稿件状态: '翻译中' }, '开始译', 'quiet');
    if (chinese(p)) {
      for (const b of T.todo(p)) p.zh[b.id] = [T.neat(p, b, b.t)];
      p.twice = 1;
      return;
    } // 原文就是中文，直接排版
    await render(id, p, j);
    if (T.todo(p).length) await render(id, p, j, 2600); // 漏掉的、被截断的，补一轮
    if (!p.twice) await patch(id, p, j);
  }
  // 换另一个模型逐段对照，建议先放着，用不用由人定。每一段都要有回话，没有回话的再问一次
  async function review(id, p, j) {
    const all = T.live(p).filter(b => p.zh[b.id] && b.k !== 'fn'),
      seen = new Set(),
      asks = [];
    let hit = 0,
      done = 0,
      sum = 0,
      bad = null;
    p.fix ||= {};
    p.hmm = [...(p.hmm || []), ...p.ask]; // 再核对一遍时，还没处理的疑点也一起定
    const go = async list => {
      const parts = T.groups(p, list);
      sum += parts.length;
      await pool(parts, 2, async g => {
        if (bad && bad.code !== 'refused') return;
        let a;
        try {
          a = await ask(T.reviewPrompt(p, g), { signal: j.ctl.signal, cache: false, modelTier: other() });
        } catch (e) {
          if (e?.code === 'cancelled') throw e;
          if (!e?.text || e.code === 'refused') return void (bad ||= e);
          a = { text: e.text, truncated: true };
        }
        const r = T.readReview(p, a.text, g, a.truncated);
        for (const n of r.seen) seen.add(n);
        for (const f of r.fix) {
          p.fix[f.p] = { why: f.why, zh: f.zh };
          hit++;
        }
        asks.push(...r.ask);
        if (++done < sum || !j.main) told(id, j, `核对了 ${done}/${sum} 部分`);
      });
    };
    await go(all);
    if (bad && bad.code !== 'refused') throw bad;
    const left = all.filter(b => !seen.has(b.id));
    if (left.length) await go(left);
    T.keepAsks(p, asks);
    p.chk = { n: seen.size, of: all.length, hit, yes: 0, no: 0, at: new Date().toISOString().slice(0, 10) };
    p.twice = 1;
    savePair(id);
    return hit;
  }
  // 题名、导题、摘要：排好以后单独核对一次
  async function reviewTop(id, p, j) {
    const q = T.topPrompt(p);
    if (!q) return 0;
    const r = T.readTop(p, (await ask(q, { signal: j.ctl.signal, cache: false, modelTier: other() })).text),
      doc = S.docs.get(id);
    p.fix ||= {};
    for (const f of r.fix) p.fix[f.p] = { why: f.why, zh: f.zh };
    if (r.digest && r.digest !== p.plan.digest) {
      if (doc && doc.digest === p.plan.digest) doc.digest = r.digest;
      p.plan.digest = r.digest;
    }
    p.plan.titles = p.plan.titles.map(t => r.titles.find(v => v[0] === t)?.[1] || t);
    if (doc) {
      doc.dirty = true;
      x.draftOut(id);
      x.reset(id, true);
    }
    savePair(id);
    return r.fix.length;
  }
  async function layout(id, j, then) {
    const p = pairOf(id);
    if (j.step !== 'lay') {
      j.step = 'lay';
      j.say = '';
      redraw(id);
    }
    if (S.docs.has(id)) {
      x.pull();
      T.resync(p, S.docs.get(id).text);
    }
    let r = {};
    try {
      r = await ask(T.layPrompt(p, rules), { signal: j.ctl.signal }, true);
    } catch (e) {
      if (['cancelled', 'not_granted', 'rate_limited'].includes(e?.code)) throw e;
      j.note = '标题和摘要没拟出来，先用原题。';
    }
    p.plan = T.readPlan(p, r);
    savePair(id);
    await build(id, true);
    then?.();
    await bring(id, j);
  }
  async function finish(id, p, j) {
    j.step = 'lay';
    j.say = '';
    redraw(id);
    const first = !p.twice;
    let top = 0;
    const [a, b] = await Promise.allSettled([
        first ? review(id, p, j) : 0,
        layout(id, j, () => {
          if (first) (top = reviewTop(id, p, j)).catch(() => {});
        }),
      ]),
      [c] = await Promise.allSettled([top]);
    if (b.status === 'rejected') throw b.reason;
    if (a.status === 'rejected') T.keepAsks(p);
    if (p.chk && c.status === 'fulfilled') p.chk.hit += c.value;
    const no = [a, c].find(v => v.status === 'rejected');
    if (no) {
      if (no.reason?.code === 'cancelled') throw no.reason;
      j.note = '核对没有做完，可以在“更多”里再对读一遍。';
    }
  }
  async function build(id, fresh) {
    const p = pairOf(id),
      art = await artOf(id),
      { text, pics } = T.assemble(p, p.plan),
      old = S.docs.get(id),
      m = p.meta;
    const doc = {
      ...x.blankDoc(),
      title: (!fresh && old?.title) || p.plan?.titles?.[0] || m.title_zh || m.title || x.nameOf(rowOf(id) || { p: {} }),
      digest: (!fresh && old?.digest) || p.plan?.digest || '',
      url: p.url || rowOf(id)?.p['原文链接'] || '',
      text,
      cover: old?.cover || null,
      opts: old?.opts || {},
    };
    const was = (p.pics || []).join(' ');
    p.pics = pics.map(b => b.img);
    if (was && was !== p.pics.join(' ')) again(id, ...p.pics.map((_, i) => P.picId(i + 1))); // 图号换过，台账里那几张要重放
    hang(id, doc, art);
    S.docs.set(id, Object.assign(doc, { dirty: true }));
    x.draftOut(id);
    savePair(id);
    x.reset(id);
  }

  /* ---------- 配图 ---------- */
  const keyOf = (id, f) => pairOf(id)?.pics?.[Number(f.no) - 1] || f.url || '';
  const seen = (doc, no) => /^data:/.test(doc.art.get(no)?.src || ''); // 手里真有这张图。只有网址的不算，页面里显示不出来
  const again = (id, ...nos) => S.force.set(id, new Set([...(S.force.get(id) || []), ...nos])); // 这几张换过，台账里那份要重放
  function hang(id, doc, art) {
    for (const f of P.figures(doc.text)) {
      const src = art.get(keyOf(id, f)) || art.get('#' + f.no);
      if (src && !seen(doc, f.no)) doc.art.set(f.no, { src, alt: f.caps[0]?.slice(0, 120) || '' });
    }
  }
  const lostOf = id => {
    if (!S.lost.has(id)) S.lost.set(id, new Map());
    return S.lost.get(id);
  };
  const reason = e => {
    let m = '';
    try {
      m = JSON.stringify([e?.message, e?.result ?? '']);
    } catch {
      m = String(e?.message || '');
    }
    return /redirect/i.test(m)
      ? '原站把图片转去了别的地址'
      : /40[13]|forbidden|denied/i.test(m)
        ? '原站不让外面取图'
        : /404|not found/i.test(m)
          ? '原站的图已经没有了'
          : /too large|exceed|MiB|size/i.test(m)
            ? '图片太大，Notion 不收'
            : ['needs_reauth', 'server_not_connected', 'not_in_manifest', 'consent_required', 'approval_required', 'cancelled'].includes(
                  e?.code,
                )
              ? 'Notion 没连上，或者这次没有允许'
              : '没有取到';
  };
  // 页面自己拿不到外站图片：先让 Notion 收进台账这一行，再从台账取回来。本机的图也存一份进台账
  async function bring(id, j) {
    const row = rowOf(id),
      doc = S.docs.get(id);
    if (!row || !doc || !P.figures(doc.text).length || S.busy.has(id)) return;
    const art = await artOf(id),
      lost = lostOf(id),
      all = P.figures(doc.text),
      figs = all.filter(f => !P.isGone(keyOf(id, f))),
      kept = () => S.kept.get(id) || new Map();
    hang(id, doc, art);
    for (const f of all) if (P.isGone(keyOf(id, f))) lost.set(f.no, P.GONE);
    const force = S.force.get(id) || new Set();
    if (figs.every(f => seen(doc, f.no) && kept().has(f.no) && !force.has(f.no))) return;
    S.busy.add(id);
    let n = 0;
    try {
      await inLine(id, async () => {
        let have = P.refsOf(await x.pageBody(id));
        for (const no of force) have.delete(no);
        const fresh = [],
          up = figs.filter(f => !have.has(f.no) && !(lost.has(f.no) && !j));
        await pool(up, 3, async f => {
          if (j?.ctl.signal.aborted) return;
          const own = doc.art.get(f.no)?.src || '',
            u = keyOf(id, f) || (/^https:/.test(own) ? own : '');
          try {
            let r = null;
            if (/^data:/.test(own) && !/^https:/.test(u)) {
              const svg = await P.shrink(own);
              if (svg) r = await call('notion-create-attachment', { content: svg, filename: `pic-${f.no}.svg` });
            } else if (/^https:/.test(u)) {
              const ext = (new URL(u).pathname.match(/\.(jpe?g|png|gif|webp|avif)$/i)?.[1] || 'jpg').toLowerCase(),
                load = e => call('notion-create-attachment', { source_url: u, filename: `pic-${f.no}.${e}` });
              r = await load(ext).catch(e => {
                const m = JSON.stringify([e?.message, e?.result ?? '']).match(/image\/(jpeg|png|gif|webp|avif)/);
                if (m && m[1] !== ext.replace('jpg', 'jpeg')) return load(m[1].replace('jpeg', 'jpg'));
                throw e;
              });
            }
            if (r?.markdown_source) {
              fresh.push([f.no, r.markdown_source]);
              lost.delete(f.no);
            } else if (!seen(doc, f.no)) lost.set(f.no, '没有取到');
          } catch (e) {
            if (!seen(doc, f.no)) lost.set(f.no, reason(e));
          }
          told(id, j, `取配图，${++n}/${up.length} 张`);
        });
        if (fresh.length) {
          fresh.sort((a, b) => a[0] - b[0]);
          await call('notion-update-page', {
            page_id: id,
            command: 'insert_content',
            content: `${/(^|\n)# 配图/.test(await x.pageBody(id)) ? '' : '# 配图\n\n'}${fresh.map(([, s]) => `<image source="${s}" />`).join('\n\n')}`,
            position: { type: 'end' },
            allow_async: false,
          });
          have = P.refsOf(await x.pageBody(id));
        }
        const down = figs.filter(f => have.has(f.no) && !seen(doc, f.no));
        n = 0;
        await pool(down, 3, async f => {
          const r = await raw('Notion', 'notion-get-file-content', { file: have.get(f.no) }).catch(() => null),
            l = r?.content || [],
            b = l
              .map(c => (c.type === 'image' ? c : c.resource?.blob ? { data: c.resource.blob, mimeType: c.resource.mimeType } : null))
              .find(Boolean);
          const src =
            b?.data && /^image\/(jpeg|png|gif|webp|avif)$/.test(b.mimeType)
              ? `data:${b.mimeType};base64,${b.data}`
              : P.unwrapSVG(b?.data && /svg/.test(b.mimeType) ? atob(b.data) : l.map(c => c.text || c.resource?.text || '').join(''));
          if (src) {
            art.set(keyOf(id, f) || '#' + f.no, src);
            lost.delete(f.no);
          } else lost.set(f.no, '存进了台账，没能取回来看');
          told(id, j, `放配图，${++n}/${down.length} 张`);
        });
        S.kept.set(id, have);
        if (fresh.length) S.stale.add(id);
        if (S.force.get(id) === force) S.force.delete(id);
      });
      saveArt(id);
      const now = S.docs.get(id);
      if (now) {
        x.pull();
        const k = figs.filter(f => seen(now, f.no)).length;
        hang(id, now, art);
        if (figs.filter(f => seen(now, f.no)).length !== k) x.reset(id);
      }
    } catch (e) {
      for (const f of figs) if (!seen(doc, f.no)) lost.set(f.no, reason(e));
      if (e?.code === 'cancelled') throw e;
    } finally {
      S.busy.delete(id);
      if (here(id)) x.drawFigs();
    }
    const bad = P.figures(doc.text).filter(f => lost.has(f.no) && !(S.docs.get(id) && seen(S.docs.get(id), f.no))).length;
    if (bad && j) j.note = `有 ${bad} 张配图没取到，发布那一步能补。`;
  }
  // 原文里有、排版里没有的图
  const spare = id => {
    const p = pairOf(id),
      doc = S.docs.get(id);
    if (!p || !doc) return [];
    const on = new Set(P.figures(doc.text).map(f => keyOf(id, f)));
    return p.blocks.filter(b => b.k === 'pic' && (!b.x || b.off) && !on.has(b.img));
  };
  const picsOf = (p, text) => {
    if (!p.pics) {
      p.pics = [];
      for (const f of P.figures(text)) p.pics[Number(f.no) - 1] = f.url;
    }
    for (let i = 0; i < p.pics.length; i++) p.pics[i] ??= '';
    return p.pics;
  };
  // 把原文里的一张图放进排版稿。后面那段像图注的，跟着变成图注
  function hangIn(id, b) {
    const p = pairOf(id),
      doc = S.docs.get(id);
    x.pull();
    delete b.off;
    delete b.x;
    b.u = 1;
    for (let i = p.blocks.indexOf(b) + 1; p.blocks[i]?.k === 'cap' && p.blocks[i].off; i++) {
      delete p.blocks[i].off;
      delete p.blocks[i].x;
    } // 拿掉时一起收走的图注
    const at = P.spot(p, doc.text, b);
    P.capsOf(p); // 先定位置，再认图注：图注那一行要挪到图下面
    const L = doc.text.split('\n'),
      on = p.blocks.filter(v => !v.x),
      caps = [];
    let up = 0;
    for (let k = on.indexOf(b) + 1; on[k]?.k === 'cap'; k++)
      p.zh[on[k].id] = (p.zh[on[k].id] || []).map(l => {
        const t = l.replace(/^\[图注\]\s*/, ''),
          n = L.findIndex(v => [l.trim(), t].includes(v.trim()));
        caps.push(t);
        if (n >= 0) {
          if (n < at - up) up++;
          L.splice(n, 1);
        }
        return '[图注] ' + t;
      });
    const pics = picsOf(p, doc.text),
      k = pics.indexOf(b.img),
      no = k >= 0 ? P.picId(k + 1) : P.nextNo(doc.text, pics.length);
    pics[Number(no) - 1] = b.img;
    x.setText(id, P.addFigure(L.join('\n'), at - up, { no, caps, url: /^https:/.test(b.img) ? b.img : '' }));
    savePair(id);
    return no;
  }
  // 旧稿打开时：当时误去掉的题图补进排版
  function mend(id) {
    const p = pairOf(id),
      doc = S.docs.get(id);
    if (!p?.found?.length || !doc || S.jobs.has(id)) return;
    const l = p.blocks.filter(b => p.found.includes(b.id) && !b.x),
      had = P.figures(doc.text).length;
    delete p.found;
    savePair(id, false);
    if (had || !l.length) return;
    const was = doc.text,
      zh = JSON.parse(JSON.stringify(p.zh));
    for (const b of l) hangIn(id, b);
    toast(`上次漏掉的 ${l.length} 张配图补进来了。`, () => {
      for (const b of l) {
        b.off = 1;
        b.x = 1;
      }
      p.zh = zh;
      x.setText(id, was);
      savePair(id);
    });
    bring(id).catch(() => {});
  }

  /* ---------- 一篇从头走到尾 ---------- */
  // from：新放进来的原文；不给就接着上次停下的地方
  async function run(id, from, want) {
    if (S.jobs.has(id)) return;
    if (!claude) {
      setMiss(id, NOCLAUDE);
      redraw(id);
      return toast(NOCLAUDE);
    }
    const j = begin(id, 'src', want);
    let bad = '',
      save = null;
    try {
      let p = from ? null : pairOf(id);
      if (!p) {
        S.stage.set(id, 'src');
        p = await source(id, from || {}, j);
      } else p.bad = '';
      if (want === 'view' || (!p.view && !p.read)) await study(id, p, j);
      if (want === 'zh') {
        await useRules();
        if (!p.read && !chinese(p)) await names(id, p, j);
        else p.read = 1;
        await translate(id, p, j);
        if (T.todo(p).length) {
          bad = `还有 ${T.todo(p).length} 段没有译出来，点“接着译”。`;
          return;
        }
        await finish(id, p, j);
      }
      alive(j);
      const r = rowOf(id),
        n = want === 'zh' ? lookOf(p) : 0,
        go = here(id) || !r ? null : { label: '去看', run: () => x.goto(id) };
      if (r) save = () => x.saveText(r, true, true);
      if (r && want === 'zh' && ['收件', '已解读', '翻译中', undefined].includes(r.p['稿件状态']))
        write(r, { 稿件状态: '待校' }, '译好了，等你对读', 'quiet');
      if (want === 'zh') toast(`${here(id) || !r ? '' : x.nameOf(r)}译好了，也排好了。${n ? `有 ${n} 处要你看。` : ''}${j.note || ''}`, go);
      else if (go) toast(`${x.nameOf(r)}解读好了${p.view?.worth ? `：${p.view.worth}` : ''}。`, go);
    } catch (e) {
      bad = why(e);
      if (e?.code !== 'cancelled') console.warn('发布台', e?.code || '', e?.message || e);
    } finally {
      const p = pairOf(id);
      if (p) {
        p.bad = bad;
        savePair(id, false);
      } else if (!j.dead) setMiss(id, bad);
      if (!j.dead && bad && !here(id))
        toast((rowOf(id) ? x.nameOf(rowOf(id)) + '：' : '') + bad, rowOf(id) ? { label: '去看', run: () => x.goto(id) } : null);
      if (j.dead) j.after?.();
      end(id);
      save?.();
    }
  }
  // 只跑其中一步
  async function only(id, step, fn) {
    if (S.jobs.has(id)) return;
    if (!claude) return toast(NOCLAUDE);
    const j = begin(id, step);
    try {
      await useRules();
      await fn(j);
      if (j.note) toast(j.note);
    } catch (e) {
      toast(why(e));
    } finally {
      savePair(id);
      end(id);
    }
  }

  /* ---------- 画：解读 ---------- */
  const queued = id => line.some(w => w.id === id);
  const FROMTEXT = { link: '来自 ', pdf: '来自 PDF ', scan: '来自扫描件 ', shot: '来自 ', text: '来自' };
  const sizeText = p => {
    const c = T.count(p),
      l = T.live(p),
      all = l.filter(b => b.k === 'pic').length,
      gone = l.filter(b => b.k === 'pic' && P.isGone(b.img)).length,
      fn = l.filter(b => b.k === 'fn').length;
    return `${c.n.toLocaleString()} ${c.u}，${l.length - all - fn} 段${fn ? `，${fn} 条注释` : ''}${all > gone ? `，${all - gone} 张图` : gone ? '' : '，没有图'}${gone ? `，另有 ${gone} 张图取不到` : ''}`;
  };
  // ［12］变成能点的段号，点了翻到原文那一段
  const linked = (p, s) =>
    esc(s).replace(
      /［(\d+(?:[、-]\d+)*)］/g,
      (_, n) =>
        `<span class="refs">${n
          .split('、')
          .map(
            v =>
              `<button type="button" data-act="ref" data-id="${v.split('-')[0]}" title="看原文第 ${v.replace('-', ' 到 ')} 段">${v}</button>`,
          )
          .join('')}</span>`,
    );
  function choices(id, p, end) {
    if (S.jobs.has(id) || queued(id)) return '';
    const r = rowOf(id),
      n = Object.keys(p.zh).length,
      left = T.todo(p).length,
      zh = chinese(p),
      stored = r?.p['稿件状态'] === '存档',
      short = p.view && ['part', 'head'].includes(p.view.full);
    const go =
      n && !left
        ? `<button type="button" class="go" data-act="stage" data-k="zh">看译文</button>`
        : `<button type="button" class="${p.view?.worth === R.WORTH[2] || short ? '' : 'go'}" data-act="zh">${n ? '接着译' : zh ? '不用译，直接排版' : short ? '照样翻译' : '翻译全文'}</button>`;
    return `<div class="lead decide">${end ? '<b class="ttl">读完了</b>' : ''}${go}${stored || !r ? '' : `<button type="button" class="${p.view?.worth === R.WORTH[2] && !n ? 'go' : ''}" data-act="store">存档${n ? '' : '，不译'}</button>`}${short ? '<button type="button" data-act="resrc">换一份完整的原文</button>' : ''}${!end && lim?.webSearch && p.view && !p.view.web ? '<button type="button" class="quiet" data-act="dig">查查有没有人译过</button>' : ''}</div>`;
  }
  function readHTML(id, p, v, live) {
    const m = live ? { ...p.meta, ...v.meta } : p.meta,
      e = !live && R.ends(p),
      h = (t, b) => (b ? `<h3>${t}</h3>${b}` : ''),
      ul = (l, c = '') => (l.length ? `<ul class="pts${c}">${l.map(t => `<li>${linked(p, t)}</li>`).join('')}</ul>` : '');
    const by = [m.author_zh || m.author, m.journal_zh || m.journal, m.date].filter(Boolean).join('　'),
      rowNamed = n => S.rows.find(r => x.nameOf(r) === n),
      w = v.web;
    const seal = v.worth
      ? `<div class="seal s${R.WORTH.indexOf(v.worth)}">${v.worth === R.WORTH[1] ? '可译<br>可不译' : v.worth}</div>`
      : `<div class="seal wait">${live ? '读完<br>再判断' : '没有判断'}</div>`;
    return `${m.title ? `<p class="orig-t">${esc(m.title)}${by ? `<span>${esc(by)}</span>` : ''}</p>` : ''}
      ${v.full || !live ? `<p class="full f-${v.full || 'none'}"><b>${R.FULL[v.full || '']}</b>${v.lack ? `<span>${linked(p, v.lack)}</span>` : ''}${live ? '' : `<span>${sizeText(p)}，${FROMTEXT[p.from] || ''}${esc(p.name || '')}。${e ? `正文从“${esc(e[0])}”到“${esc(e[1])}”。` : ''}${p.gate ? `网页上有订阅提示：“${esc(p.gate)}”，留意结尾。` : ''}${p.cut ? '截图有一部分太密，可能没认全，留意结尾。' : ''}</span>`}</p>` : ''}
      ${v.one ? `<p class="one">${linked(p, v.one)}</p>` : ''}
      <div class="verdict">${seal}<div>${v.why.length || v.but.length ? `${v.why.length ? `<div class="wb"><b>理由</b>${ul(v.why)}</div>` : ''}${v.but.length ? `<div class="wb"><b>顾虑</b>${ul(v.but)}</div>` : ''}` : live ? '<p class="tip">先读下面的，判断写在最后。</p>' : ''}${v.plat || v.fit ? `<p class="fit">${v.plat ? `适合${/^[A-Z]/.test(v.plat) ? ' ' : ''}${v.plat}` : ''}${v.fit ? `${v.plat ? '：' : ''}${linked(p, v.fit)}` : ''}${live || chinese(p) ? '' : `　译出来大约 ${R.guess(p).toLocaleString()} 字。`}</p>` : ''}</div></div>
      ${live ? '' : choices(id, p)}
      ${w ? `<div class="web"><b>上网查到的</b><ul class="pts">${w.zh.length ? w.zh.map(z => `<li>已有中文译文：<a href="${esc(z.u)}" target="_blank" rel="noopener">${esc(z.t)}</a></li>`).join('') : '<li>没有查到中文译文</li>'}${w.who ? `<li>${esc(w.who)}${w.who_u ? ` <a href="${esc(w.who_u)}" target="_blank" rel="noopener">来源</a>` : ''}</li>` : ''}${w.say ? `<li>${esc(w.say)}${w.say_u ? ` <a href="${esc(w.say_u)}" target="_blank" rel="noopener">来源</a>` : ''}</li>` : ''}</ul></div>` : ''}
      <div class="reading">${h('讲了什么', v.gist && `<p>${linked(p, v.gist)}</p>`)}
      ${h('怎么推进', v.flow.length && `<ol class="flow">${v.flow.map(f => `<li><b>${f.a ? (f.a === f.b ? f.a : `${f.a}–${f.b}`) : ''}</b><p>${linked(p, f.t)}</p></li>`).join('')}</ol>`)}
      ${h('要点', ul(v.points.map(q => q.t + (q.p && !/［\d/.test(q.t) ? `［${q.p}］` : ''))))}
      ${h('怎么读它', v.read.map(t => `<p>${linked(p, t)}</p>`).join(''))}
      ${h('要先知道的', v.know.length && `<dl>${v.know.map(k => `<div><dt>${esc(k.s)}</dt><dd>${linked(p, k.t)}</dd></div>`).join('')}</dl>`)}
      ${h('站得住的', ul(v.good))}${h('要打问号的', ul(v.weak, ' q'))}${h('翻译难在哪里', ul(v.hard))}
      ${h(
        '和你的稿子',
        v.kin.length &&
          `<ul class="pts">${v.kin
            .map(k => {
              const r = rowNamed(k.n);
              return `<li>${r ? `<button type="button" class="ln" data-act="pick" data-id="${r.id}">${esc(k.n)}</button>` : esc(k.n)}${k.t ? '：' + linked(p, k.t) : ''}</li>`;
            })
            .join('')}</ul>`,
      )}</div>
      ${live ? '' : `${choices(id, p, true)}<p class="tip">解读由 Claude 写成，段号能点开核对。背景用的是它自己的知识，没有逐条查证。</p>`}`;
  }
  const listHTML = p => {
    const off = p.blocks.filter(b => b.x && !b.j);
    return `${off.length ? `<details class="off"><summary>没有收进来的 ${off.length} 段，点开检查</summary><ol class="blk">${off.map(b => `<li class="x"><b>${b.id}</b><p>${esc(T.show(b.t).slice(0, 220) || (b.k === 'pic' ? '图 ' + P.fileOf(b.img) : '· · ·'))}</p><button type="button" class="quiet" data-act="back" data-id="${b.id}">要</button></li>`).join('')}</ol></details>` : ''}
      <ol class="blk">${T.live(p)
        .map(
          b =>
            `<li id="src-${b.id}"><b>${b.id}</b><p>${b.k !== 'p' ? `<i>${T.KIND[b.k]}</i>` : ''}${esc(T.show(b.t) || (b.k === 'pic' ? b.say || P.fileOf(b.img) : '· · ·'))}</p><button type="button" class="quiet" data-act="cut" data-id="${b.id}">不要</button></li>`,
        )
        .join('')}</ol>`;
  };
  function drawRead(id) {
    const p = pairOf(id),
      j = S.jobs.get(id),
      el = $('reading');
    if (el && p && j?.draft) put(el, readHTML(id, p, j.draft, true));
  }
  function drawSrc(id) {
    const p = pairOf(id),
      r = rowOf(id),
      j = S.jobs.get(id),
      url = r?.p['原文链接'],
      bad = miss.get(id) || '';
    if (queued(id)) {
      put(
        $('orig'),
        `<div class="lead"><b class="ttl">${esc(lineOf(id))}</b><button type="button" class="quiet" data-act="stop">先不做</button></div><p class="tip">前面的做完就轮到这篇。这时可以去看别的稿子。</p>`,
      );
      return;
    }
    if (!p) {
      put(
        $('orig'),
        j
          ? '<div class="jobslot"></div><p class="tip">中途可以去看别的稿子，读完会告诉你。</p>'
          : `${bad ? `<p class="hold">${esc(bad)}</p>` : ''}${web(url) && !bad ? '<div class="lead"><button type="button" class="go" data-act="go">取原文，先解读</button></div><p class="tip">读完由你决定译不译。取不到的网站，用下面的办法。</p>' : ''}
        <div class="well" id="well" tabindex="0"><b>粘贴全文，或者拖入 PDF、长截图</b><span>粘贴最准。<span class="keys">在原网页按 <kbd>Ctrl A</kbd> <kbd>Ctrl C</kbd>，回来点一下这个框，按 <kbd>Ctrl V</kbd>。</span><span class="touch">在原网页全选、拷贝，回来粘贴到最上面的框里。</span>文字、链接和配图的位置都会带过来，菜单和推荐阅读会自动去掉。</span><div class="lead"><button type="button" data-act="file">选文件</button>${web(url) && bad ? '<button type="button" class="quiet" data-act="again">再从网页取一次</button>' : ''}</div></div>`,
      );
      if (j) put($('orig').querySelector('.jobslot'), bar(id));
      return;
    }
    const v = p.view,
      run = j?.step === 'view',
      open = $('fulltext')?.open;
    put(
      $('orig'),
      `${j ? '<div class="jobslot"></div>' : p.bad ? `<p class="hold">${esc(p.bad)}</p>` : ''}<div id="reading"></div>
      ${!v && !run && !j ? `<div class="lead"><button type="button" class="go" data-act="reread">${p.read ? '补一份解读' : '解读这篇'}</button>${Object.keys(p.zh).length ? '' : '<button type="button" data-act="zh">不解读，直接翻译</button>'}<button type="button" class="quiet" data-act="resrc">换一份原文</button></div><p class="tip">${sizeText(p)}，${FROMTEXT[p.from] || ''}${esc(p.name || '')}。${p.meta.gist ? esc(p.meta.gist) : ''}</p>` : ''}
      ${run ? '' : `<details id="fulltext"${open ? ' open' : ''}><summary>原文 ${T.live(p).length} 段</summary>${listHTML(p)}</details>`}`,
    );
    if (j) put($('orig').querySelector('.jobslot'), bar(id));
    const el = $('reading');
    if (run) drawRead(id);
    else if (v) put(el, readHTML(id, p, v));
    else put(el, '');
  }

  /* ---------- 画：对读 ---------- */
  let flags = new Map();
  const lined = z => (z || []).join('\n');
  const tagged = l => {
    const m = l.match(/^(\[[^\]\s]{1,6}\] |## |> )([\s\S]*)$/);
    return m ? `<span class="tag">${esc(m[1])}</span>${esc(m[2])}` : esc(l);
  }; // 版式标记画淡一点，字还是那些字
  const mustLook = (p, b, f = flags) => !!((f.get(b.id) && p.zh[b.id]) || p.fix?.[b.id]);
  const lookOf = p => {
    const f = T.check(p);
    return T.tops(p).filter(b => p.fix?.[b.id]).length + T.live(p).filter(b => p.zh[b.id] && mustLook(p, b, f)).length;
  };
  const fixesOf = p => Object.keys(p.fix || {}).filter(k => T.zhOf(p, +k));
  function rowHTML(p, b, id) {
    const zh = T.zhOf(p, b.id),
      top = b.id <= 0,
      has = !!zh,
      f = has ? flags.get(b.id) || [] : [],
      fix = has && p.fix?.[b.id],
      busyRow = S.redo === id + ':' + b.id;
    const diff =
      fix &&
      T.near(T.changes(lined(zh), lined(fix.zh)))
        .map(o => (o.k ? `<${o.k}>${esc(o.t)}</${o.k}>` : esc(o.t)))
        .join('');
    return `<b>${top ? '' : b.id}</b><div class="s${b.k === 'head' ? ' h' : ''}">${b.k !== 'p' && b.k !== 'head' ? `<i>${top ? b.n : T.KIND[b.k]}</i>` : ''}${esc(T.show(b.t))}</div>
      <div class="t"><div class="z${b.k === 'head' ? ' h' : ''}" contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="${top ? b.n : `第 ${b.id} 段`}译文" data-id="${b.id}">${(zh || []).map(l => `<div>${tagged(l)}</div>`).join('')}</div>
      ${fix ? `<div class="fix"><p>${esc(fix.why)}</p><p>${diff}</p><button type="button" data-act="fixon" data-id="${b.id}">照改</button><button type="button" class="quiet" data-act="fixoff" data-id="${b.id}">不改</button></div>` : ''}
      ${f.length ? `<ul>${f.map((t, i) => `<li>${esc(t)}${i === f.length - 1 ? `<button type="button" data-act="fine" data-id="${b.id}">没问题</button>` : ''}</li>`).join('')}</ul>` : ''}
      ${!has && !S.jobs.has(id) ? '<ul><li>这一段还没有译文</li></ul>' : ''}
      <div class="ops">${top ? '' : busyRow ? '<span>正在重译</span>' : S.jobs.get(id)?.main ? '' : `<button type="button" class="quiet" data-act="redo" data-id="${b.id}">重译这一段</button><button type="button" class="quiet" data-act="lose" data-id="${b.id}">不要这一段</button>`}</div></div>`;
  }
  function drawRow(bid) {
    const id = docId(),
      p = pairOf(id),
      el = $('row-' + bid),
      b = p && [...T.tops(p), ...p.blocks].find(v => v.id === bid);
    if (!el || !b) return;
    if (el.contains(document.activeElement) && document.activeElement.classList.contains('z')) return;
    flags = T.check(p);
    el.className = 'pr' + rowClass(p, b);
    el.innerHTML = rowHTML(p, b, id);
  }
  const rowClass = (p, b) => (mustLook(p, b) ? ' look' : '') + (T.zhOf(p, b.id) ? '' : ' wait');
  // 核对的记录：核对了几段、提了几条、你怎么处理的
  const checked = p => {
    const c = p.chk;
    if (!c) return p.twice ? '另一个模型也核对过。' : '';
    return `另一个模型核对了${c.n < c.of ? ` ${c.of} 段里的 ${c.n} 段` : `全部 ${c.n} 段`}，${c.hit ? `提了 ${c.hit} 条${c.yes || c.no ? `，你照改 ${c.yes} 条，没改 ${c.no} 条` : ''}` : '没有要改的'}。`;
  };
  const tally = (p, k, n = 1) => {
    if (p.chk) p.chk[k] += n;
  };
  function drawZh(id) {
    const p = pairOf(id),
      j = S.jobs.get(id);
    if (!p) return;
    flags = T.check(p);
    const left = T.todo(p).length,
      all = [...T.tops(p), ...T.live(p).filter(b => /\p{L}/u.test(b.t))],
      look = all.filter(b => T.zhOf(p, b.id) && mustLook(p, b)),
      fixes = fixesOf(p).length;
    const few = !j && !left && look.length > 0 && (S.only.get(id) ?? true),
      list = few ? look : all;
    const title = left ? `还有 ${left} 段没有译` : look.length ? `${look.length} 处要看` : p.seen ? '标红的都看过了' : '没有查出问题';
    put(
      $('zhTop'),
      j
        ? `<div class="jobslot">${bar(id)}</div>`
        : queued(id)
          ? `<div class="lead"><b class="ttl">${esc(lineOf(id))}</b></div>`
          : `${p.bad ? `<p class="hold">${esc(p.bad)}</p>` : ''}<div class="lead"><b class="ttl">${title}</b>${look.length && !left ? `<div class="seg"><button type="button" data-act="only" data-k="1" aria-pressed="${few}">只看这 ${look.length} 处</button><button type="button" data-act="only" data-k="" aria-pressed="${!few}">看全文</button></div>` : ''}${fixes > 1 ? `<button type="button" data-act="fixall">${fixes} 条建议全部照改</button>` : ''}
      ${left ? '<button type="button" class="go end" data-act="zh">接着译</button>' : `<button type="button" class="end${look.length ? '' : ' go'}" data-act="final">${look.length ? '先去发布' : '看完了，去发布'}</button>${rowOf(id) && rowOf(id).p['稿件状态'] !== '存档' ? '<button type="button" data-act="store">存档，不发</button>' : ''}`}</div>
      <p class="tip">${left ? '译好的都在，接着译只补没有译的。' : look.length ? '有的是另一个模型建议改的，有的是数字、链接、译名对不上。右边的字也可以直接改。' : `漏段、漏数字、漏链接都查过了。${checked(p)}准不准还要你读一遍，右边的字可以直接改。`}</p>`,
    );
    put(
      $('names'),
      p.names.length && !few
        ? `<summary>译名 ${p.names.length} 个</summary><p class="tip">改了译名，全文跟着换。点“记住”，以后的稿子都这样译。</p><div class="nm2"><table><thead><tr><th>原名</th><th>译名</th><th>说明</th><th></th></tr></thead><tbody>${p.names.map((n, i) => `<tr><td>${esc(n.s)}${n.y ? ` <small>${esc(n.y)}</small>` : ''}</td><td><input id="nm-${i}" value="${esc(n.z)}" aria-label="${esc(n.s)} 的译名"></td><td>${esc(n.n || n.t || '')}${/^https:\/\//.test(n.u || '') ? ` <a href="${esc(n.u)}" target="_blank" rel="noopener">来源</a>` : ''}</td><td>${rules.fixed.some(f => f.s === n.s && f.z === n.z) ? '<small>已记住</small>' : `<button type="button" class="quiet" data-act="learn" data-id="${i}">记住</button>`}</td></tr>`).join('')}</tbody></table></div>${lim?.webSearch && !j ? '<div class="lead"><button type="button" data-act="look">上网核对作品和人名</button></div>' : ''}`
        : '',
    );
    $('names').hidden = !p.names.length || few;
    const a = document.activeElement,
      inside = $('pairs').contains(a);
    if (inside && a.classList.contains('z') && list.every(b => $('row-' + b.id))) {
      for (const b of list) drawRow(b.id);
      return;
    } // 正在打字，不整块重画
    put($('pairs'), list.map(b => `<div class="pr${rowClass(p, b)}" id="row-${b.id}">${rowHTML(p, b, id)}</div>`).join(''));
    if (inside && !$('pairs').contains(document.activeElement))
      $('pairs').querySelector('.look [data-act=fixon],.look [data-act=fine]')?.focus({ preventScroll: true });
  }

  /* ---------- 三步的标签 ---------- */
  const fresh = r => r && ['收件', '已解读', '翻译中', '', undefined].includes(r.p['稿件状态']);
  const stageOf = id => {
    const p = pairOf(id),
      r = rowOf(id),
      n = p ? Object.keys(p.zh).length : 0,
      s =
        S.stage.get(id) ||
        (n && ['翻译中', '待校'].includes(r?.p['稿件状态'])
          ? 'zh'
          : S.docs.has(id)
            ? 'lay'
            : p
              ? n
                ? 'zh'
                : 'src'
              : fresh(r) || r?.p['稿件状态'] === '存档'
                ? 'src'
                : 'lay');
    return s === 'zh' && !p ? 'src' : s;
  };
  function drawNav(id) {
    const at = stageOf(id),
      p = pairOf(id),
      j = S.jobs.get(id),
      r = rowOf(id),
      n = p ? Object.keys(p.zh).length : 0,
      left = p ? T.todo(p).length : 0,
      look = p && !left ? lookOf(p) : 0;
    const src = queued(id)
      ? '排队'
      : j?.step === 'src'
        ? '正在取原文'
        : j?.step === 'view'
          ? '正在解读'
          : p?.view
            ? p.view.full && p.view.full !== 'all'
              ? R.FULL[p.view.full]
              : p.view.worth || '读过了'
            : p
              ? '还没解读'
              : miss.has(id)
                ? '没取到'
                : '还没有原文';
    const zh =
      j?.want === 'zh'
        ? j.step === 'zh'
          ? `正在译 ${doneOf(p, j)}/${T.total(p)}`
          : j.step === 'read'
            ? '正在定译名'
            : j.step === 'lay'
              ? '正在核对'
              : ''
        : !n
          ? '等你决定'
          : left
            ? `还差 ${left} 段`
            : look
              ? `${look} 处要看`
              : p.seen
                ? '看过了'
                : '没查出问题';
    $('stages').hidden = !p && !fresh(r) && !j && at === 'lay';
    put(
      $('stages'),
      [
        ['src', '解读', src, true, !p && miss.has(id)],
        ['zh', '对读', zh, !!p && (n > 0 || j?.want === 'zh'), look],
        ['lay', '发布', x.sentLine(r), true, 0],
      ]
        .map(
          ([k, t, s, on, hot], i) =>
            `<button type="button" data-act="stage" data-k="${k}" aria-pressed="${at === k}" class="${hot ? 'hot' : ''}"${on ? '' : ' disabled'}><i>${i + 1}</i><b>${t}</b><small>${esc(s)}</small></button>`,
        )
        .join(''),
    );
    return at;
  }
  function drawStages() {
    const id = docId(),
      at = drawNav(id);
    $('orig').hidden = at !== 'src';
    $('zh').hidden = at !== 'zh';
    $('lay').hidden = at !== 'lay';
    if (at === 'src') drawSrc(id);
    if (at === 'zh') drawZh(id);
    return at;
  }
  function redraw(id) {
    if (here(id)) x.drawDraft();
  }

  /* ---------- 改动 ---------- */
  const textOf = el =>
    el.innerText
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
  // 题名、导题：排版稿、备选标题和台账里的稿名一起换
  function setHead(id, bid, now) {
    const p = pairOf(id),
      b = T.tops(p).find(v => v.id === bid),
      z = T.bareTitle(now);
    if (!b || !z || z === b.z) return false;
    const was = rowName(p.meta),
      doc = S.docs.get(id),
      tag = bid ? '[导题] ' : '[小题] ';
    T.setTop(p, bid, z);
    if (!bid && p.plan) p.plan.titles = p.plan.titles.map(t => (t === b.z ? z : t));
    if (doc) {
      x.pull();
      const L = doc.text.split('\n'),
        at = L.indexOf(tag + b.z);
      if (at >= 0) L[at] = tag + z;
      else if (bid) toast('排版稿里的导题改过，没有跟着换。到“改版式”里再改一次。');
      doc.text = L.join('\n');
      if (!bid && T.bareTitle(doc.title) === b.z) doc.title = z;
      doc.dirty = true;
      x.draftOut(id);
      x.recopy(id, 'title', 'body', 'full');
      x.reset(id, true);
    }
    if (!bid) renameRow(id, was);
    savePair(id);
    return true;
  }
  function setZh(id, bid, now, quiet) {
    if (bid <= 0) return setHead(id, bid, now.join(''));
    const p = pairOf(id),
      old = p.zh[bid] || [];
    if (old.join('\n') === now.join('\n')) return false;
    if (now.length) p.zh[bid] = now;
    else delete p.zh[bid];
    const doc = S.docs.get(id);
    if (doc && old.length) {
      x.pull();
      const t = T.swapLines(doc.text, old, now);
      if (t == null) {
        if (!quiet) toast('排版稿里这一段改过，没有跟着换。到“改版式”里再改一次。');
      } else {
        doc.text = t;
        doc.dirty = true;
        x.draftOut(id);
        x.reset(id, true);
      }
    }
    savePair(id);
    return true;
  }
  function renameAt(id, i, to) {
    const p = pairOf(id),
      n = p.names[i],
      from = n.z;
    if (!to || to === from) return 0;
    const f = T.rename(from, to);
    let hit = 0;
    n.z = to;
    for (const k of Object.keys(p.zh)) {
      const z = p.zh[k].map(f);
      if (z.join('\n') !== p.zh[k].join('\n')) {
        hit++;
        p.zh[k] = z;
      }
    }
    for (const k of Object.keys(p.fix || {})) p.fix[k].zh = p.fix[k].zh.map(f);
    if (p.plan) {
      p.plan.titles = p.plan.titles.map(f);
      p.plan.digest = f(p.plan.digest);
    }
    const doc = S.docs.get(id);
    if (doc) {
      x.pull();
      doc.text = f(doc.text);
      doc.title = f(doc.title);
      doc.digest = f(doc.digest);
      doc.dirty = true;
      x.draftOut(id);
      x.reset(id, true);
    }
    savePair(id);
    return hit;
  }
  // 自己动手改过的一段，就算看过了：疑点和建议都收起来，自动查的照查
  document.addEventListener('focusout', e => {
    const z = e.target.closest?.('.z');
    if (!z) return;
    const id = docId(),
      bid = Number(z.dataset.id),
      p = pairOf(id);
    if (!p) return;
    if (setZh(id, bid, textOf(z))) {
      p.ask = p.ask.filter(a => a.id !== bid);
      if (p.fix?.[bid]) {
        delete p.fix[bid];
        tally(p, 'yes');
      }
      p.seen = 1;
      savePair(id);
    }
    setTimeout(() => {
      if (here(id) && !$('zh').hidden && !document.activeElement?.closest?.('#pairs .z')) {
        drawZh(id);
        drawNav(id);
        x.drawSaid();
      }
    }, 0);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && e.target.classList?.contains('z')) e.target.blur();
  });
  document.addEventListener('change', e => {
    const id = docId();
    if (e.target.id === 'tier') {
      prefs.tier = e.target.value;
      keep();
      toast(prefs.tier === 'complex' ? '以后用更强的模型，会慢一些。' : '以后用均衡的模型。');
    }
    const m = e.target.id.match(/^nm-(\d+)$/);
    if (m) {
      const n = renameAt(id, +m[1], e.target.value.trim());
      toast(n ? `换好了，改了 ${n} 段。` : '译名记下了，译文里没有要换的地方。');
      drawZh(id);
    }
  });
  // 放进某一篇的文件：PDF、图片当原文，网页和文字看语言
  async function files_(files, id = docId()) {
    const list = [...files].sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true })),
      pdf = list.find(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf'),
      shots = list.filter(f => /^image\/(png|jpe?g|webp|gif)$/.test(f.type));
    if (S.jobs.has(id)) return toast('这一篇正在处理，先停下再换。');
    if (shots.length && !pdf && S.docs.has(id) && stageOf(id) === 'lay') return x.addPics(shots);
    if (pdf || shots.length) {
      if (pairOf(id)) return toast('这篇已经有原文。要换，点“更多”里的“换一份原文”。');
      S.stage.set(id, 'src');
      return enqueue(id, pdf ? { pdf } : { shots });
    }
    const f = list[0];
    if (!f) return;
    if (f.size > 60e6) return toast('文件太大，超过 60 MB。');
    if (!/\.(html?|txt|md|markdown)$/i.test(f.name) && !/^text\//.test(f.type))
      return toast('这种文件读不了。可以用 PDF、图片、网页文件或文字。');
    const t = await f.text(),
      html = /<(html|body|article|p|h1)[\s>]/i.test(t),
      body = html ? new DOMParser().parseFromString(t, 'text/html').body : null;
    body?.querySelectorAll('script,style').forEach(n => n.remove());
    if (/id=["']edit["']/.test(t) || Src.isChinese(body ? body.textContent : t) || pairOf(id)) return x.fromFile(f, t, id);
    S.stage.set(id, 'src');
    enqueue(id, html ? { html: t, name: f.name } : { text: t, name: f.name });
  }
  function text(html, plain, id) {
    if (Src.isChinese(plain)) return x.takeText(plain, id);
    S.stage.set(id, 'src');
    enqueue(id, html && /<(p|div|h1|article)\b/i.test(html) ? { html } : { text: plain });
  }
  function clear(id) {
    for (const m of [S.pairs, S.art, S.only, S.kept, S.lost]) m.delete(id);
    store.set('pair:' + id, null);
    setMiss(id, '');
  }
  // 排版文件里带来的图，记下来，也存一份进台账
  async function adopt(id, doc) {
    const art = await artOf(id);
    for (const [no, v] of doc.art) if (/^data:/.test(v.src)) art.set('#' + no, v.src);
    saveArt(id);
    S.kept.delete(id);
    if (doc.art.size) bring(id).catch(() => {});
  }

  const act = {
    stage({ k }) {
      const id = docId();
      if (k !== 'lay') {
        x.pull();
        const p = pairOf(id),
          d = S.docs.get(id);
        if (p && d && k === 'zh' && T.resync(p, d.text)) savePair(id);
      }
      S.stage.set(id, k);
      x.drawDraft();
      if (k === 'lay') {
        mend(id);
        bring(id).catch(() => {});
      }
    },
    go() {
      enqueue(docId());
    }, // 取原文，做解读，做完停下
    zh() {
      const id = docId(),
        p = pairOf(id);
      if (p) p.bad = '';
      if (rowOf(id)?.p['稿件状态'] === '存档') write(rowOf(id), { 稿件状态: '翻译中' }, '从存档里拿出来了', 'quiet');
      S.stage.set(id, 'zh');
      enqueue(id, null, 'zh');
      $('slip').scrollIntoView({ block: 'start' });
    },
    again() {
      enqueue(docId(), { again: 1 });
    },
    stop() {
      const id = docId();
      if (unqueue(id)) {
        redraw(id);
        x.drawList();
      } else S.jobs.get(id)?.ctl.abort();
    },
    resrc(d, b) {
      const id = docId(),
        p = pairOf(id);
      if (p && Object.keys(p.zh).length && b && b.dataset.sure !== '1') {
        b.dataset.sure = '1';
        b.textContent = '译文会一起清掉，再点一次';
        return;
      }
      clear(id);
      S.stage.set(id, 'src');
      x.draw();
      x.drawDraft();
    },
    reread() {
      const id = docId(),
        p = pairOf(id);
      if (!p) return;
      S.stage.set(id, 'src');
      only(id, 'view', async j => {
        await study(id, p, j);
        if (rowOf(id)) await x.saveText(rowOf(id), true, true);
      });
    },
    dig() {
      const id = docId(),
        p = pairOf(id);
      only(id, 'web', async j => {
        p.view.web = R.readWeb(await ask(R.webPrompt(p), { signal: j.ctl.signal, webSearch: true, cache: false }, true));
        j.note = p.view.web.zh.length ? `查到 ${p.view.web.zh.length} 篇中文译文。` : '没有查到中文译文。';
        savePair(id);
        if (rowOf(id)) x.saveText(rowOf(id), true, true);
      });
    },
    ref({ id: n }) {
      const d = $('fulltext');
      if (!d) return;
      d.open = true;
      const el = $('src-' + n);
      if (!el) return toast('这一段没有收进来，在“没有收进来的”里。');
      el.scrollIntoView({ block: 'center' });
      el.classList.remove('lit');
      void el.offsetWidth;
      el.classList.add('lit');
    },
    cut({ id: n }) {
      const id = docId(),
        b = pairOf(id).blocks.find(v => v.id === +n);
      b.x = 1;
      b.u = 1;
      savePair(id);
      x.drawDraft();
    },
    back({ id: n }) {
      const id = docId(),
        b = pairOf(id).blocks.find(v => v.id === +n);
      delete b.x;
      b.u = 1;
      savePair(id);
      x.drawDraft();
    },
    // 对读时去掉一段：排版里也去掉，能撤销
    lose({ id: n }) {
      const id = docId(),
        p = pairOf(id),
        b = p.blocks.find(v => v.id === +n),
        z = p.zh[n],
        doc = S.docs.get(id),
        was = doc?.text;
      x.pull();
      b.x = 1;
      b.u = 1;
      if (doc && z) {
        const t = T.swapLines(doc.text, z, []);
        if (t != null) x.setText(id, t);
      }
      savePair(id);
      redraw(id);
      toast(`第 ${n} 段去掉了，原文里还留着。`, () => {
        delete b.x;
        if (doc && was != null) x.setText(id, was);
        savePair(id);
        redraw(id);
      });
    },
    only({ k }) {
      S.only.set(docId(), !!k);
      drawZh(docId());
    },
    fine({ id: n }) {
      const id = docId(),
        p = pairOf(id);
      (p.ok ||= []).push(+n);
      p.seen = 1;
      savePair(id);
      redraw(id);
    },
    fixon({ id: n }) {
      const id = docId(),
        p = pairOf(id),
        f = p.fix[n];
      delete p.fix[n];
      tally(p, 'yes');
      p.seen = 1;
      setZh(id, +n, f.zh);
      savePair(id);
      redraw(id);
    },
    fixoff({ id: n }) {
      const id = docId(),
        p = pairOf(id);
      delete p.fix[n];
      tally(p, 'no');
      p.seen = 1;
      savePair(id);
      redraw(id);
    },
    fixall() {
      const id = docId(),
        p = pairOf(id),
        was = {},
        fix = p.fix,
        l = fixesOf(p);
      for (const k of l) {
        was[k] = T.zhOf(p, +k);
        setZh(id, +k, fix[k].zh, true);
      }
      tally(p, 'yes', l.length);
      p.fix = {};
      p.seen = 1;
      savePair(id);
      redraw(id);
      toast(`改了 ${l.length} 段。`, () => {
        for (const k of l) setZh(id, +k, was[k], true);
        tally(p, 'yes', -l.length);
        p.fix = fix;
        savePair(id);
        redraw(id);
      });
    },
    // 看完了：稿子算定稿，去发布那一步
    final() {
      const id = docId(),
        p = pairOf(id),
        r = rowOf(id);
      if (r && p && !lookOf(p) && r.p['稿件状态'] === '待校') write(r, { 稿件状态: '已定稿' }, '算定稿了', 'quiet');
      act.stage({ k: 'lay' });
      $('slip').scrollIntoView({ block: 'start' });
    },
    async redo({ id: n }) {
      const id = docId(),
        p = pairOf(id),
        b = p.blocks.find(v => v.id === +n);
      if (S.redo) return toast('一次重译一段，等这段回来。');
      if (!claude) return toast(NOCLAUDE);
      S.redo = id + ':' + n;
      drawRow(+n);
      await useRules();
      try {
        const a = await ask(T.zhPrompt(p, [b], rules), { cache: false }),
          q = { ...p, zh: {}, ask: [], hmm: [] };
        T.putLines(q, [b], a.text);
        if (!q.zh[n]) throw { code: 'invalid_json' };
        T.snags({ ...q, blocks: [b] }); // 链接能直接挂上的先挂上
        T.keepAsks(q);
        if (p.fix) delete p.fix[n];
        setZh(id, +n, q.zh[n]);
        p.ask = p.ask.filter(v => v.id !== +n).concat(q.ask);
        p.ok = (p.ok || []).filter(v => v !== +n);
        toast(`第 ${n} 段重译好了。`);
      } catch (e) {
        toast(why(e));
      }
      S.redo = '';
      savePair(id);
      redraw(id);
    },
    lay() {
      const id = docId();
      only(id, 'lay', async j => {
        await layout(id, j);
        S.stage.set(id, 'lay');
        if (rowOf(id)) await x.saveText(rowOf(id), true, true);
      });
    },
    review() {
      const id = docId(),
        p = pairOf(id);
      S.stage.set(id, 'zh');
      S.only.delete(id);
      only(id, 'fix', async j => {
        const fixed = await repair(id, p, j);
        let n = await review(id, p, j);
        if (p.plan) {
          const t = await reviewTop(id, p, j);
          p.chk.hit += t;
          n += t;
        }
        j.note = `${fixed ? `先自己理顺了 ${fixed} 段的链接、编号和年份。` : ''}${n ? `对读完了，有 ${n} 处建议改。` : '对读完了，没有找到要改的地方。'}`;
      });
    },
    look() {
      const id = docId(),
        p = pairOf(id),
        l = p.names.filter(n => ['作品', '人'].includes(n.t) && n.n !== '固定译名').slice(0, 40);
      only(id, 'web', async j => {
        const r = await ask(T.webPrompt(l), { signal: j.ctl.signal, webSearch: true, cache: false }, true);
        let n = 0;
        for (const v of [].concat(r || [])) {
          const i = p.names.findIndex(q => q.s === String(v?.s || '').trim()),
            z = String(v?.z || '').trim();
          if (i < 0) continue;
          p.names[i].n = String(v.n || '').slice(0, 80) || p.names[i].n;
          p.names[i].u = web(v.u) ? v.u : '';
          if (z && z !== p.names[i].z) {
            renameAt(id, i, z);
            n++;
          }
        }
        j.note = n ? `查完了，改了 ${n} 个译名，全文跟着换了。` : '查完了，译名都不用改。';
      });
    },
    async learn({ id: i }) {
      const n = pairOf(docId()).names[+i];
      try {
        await call('notion-update-page', {
          page_id: config.rules,
          command: 'insert_content',
          content: `- ${n.s}｜${n.z}`,
          position: { type: 'end' },
          allow_async: false,
        });
        rules = { ...rules, fixed: [...rules.fixed.filter(f => f.s !== n.s), { s: n.s, z: n.z }] };
        toast(`记住了，以后都译作${n.z}。`);
        drawZh(docId());
      } catch (e) {
        toast('没有记进 Notion。' + x.explain(e));
      }
    },
    title({ t }) {
      const id = docId(),
        doc = S.docs.get(id),
        p = pairOf(id);
      x.pull();
      doc.title = t;
      const z = p.meta.title_zh,
        lead = '[小题] ' + z;
      const L = doc.text.split('\n'),
        at = L.indexOf(lead);
      if (z && t !== z && at < 0) L.splice(L[0]?.startsWith('[栏目]') ? 1 : 0, 0, lead);
      else if (t === z && at >= 0) L.splice(at, 1);
      doc.text = L.join('\n');
      doc.dirty = true;
      x.draftOut(id);
      x.recopy(id, 'title', 'body', 'full');
      x.reset(id);
    },
    // 配图：放进来、再取一次、到原网页找
    figin({ id: n }) {
      const id = docId(),
        b = pairOf(id).blocks.find(v => v.id === +n);
      hangIn(id, b);
      bring(id).catch(() => {});
      x.drawDraft();
    },
    figtry({ no }) {
      const id = docId();
      no ? lostOf(id).delete(no) : lostOf(id).clear();
      only(id, 'pic', async j => {
        j.say = '再取一次配图';
        await bring(id, j);
        if (!j.note) j.note = '配图取到了。';
        if (rowOf(id)) await x.saveText(rowOf(id), true, true);
      });
    },
    hunt() {
      const id = docId(),
        url = S.docs.get(id)?.url || rowOf(id)?.p['原文链接'];
      only(id, 'pic', async j => {
        const page = await readPage(url).catch(e => Promise.reject(say(fire(e, host(url), store.get('nofetch', [])))));
        if (!page.all) throw say('原网页没有给出内容。');
        const got = T.newPair(page.blocks.filter(b => !P.isGone(b.img)));
        let p = pairOf(id),
          n = 0;
        const doc = S.docs.get(id);
        x.pull();
        if (!p) {
          P.pickPics(got);
          for (const b of got.blocks.filter(v => v.k === 'pic' && !v.x).slice(0, 1)) {
            x.setText(id, P.addFigure(doc.text, P.topLine(doc.text), { no: P.nextNo(doc.text), url: b.img }));
            n++;
          }
        } // 没有对读稿，只能放题图
        else {
          const key = t =>
              (
                t
                  .toLowerCase()
                  .replace(/\]\([^)]*\)/g, '')
                  .match(/[\p{L}\p{N}]+/gu) || []
              )
                .join('')
                .slice(0, 60),
            mine = new Map(p.blocks.filter(b => b.t).map(b => [key(b.t), b])),
            known = new Set(p.blocks.filter(b => b.k === 'pic').map(b => P.samePic(b.img)));
          const on = got.blocks.map(b => (b.k !== 'pic' && b.t ? mine.get(key(b.t)) : null)),
            first = on.findIndex(b => b && !b.x),
            last = on.findLastIndex(b => b && !b.x);
          if (first >= 0) for (const [i, b] of got.blocks.entries()) if (b.k !== 'pic' && (i < first || i > last)) b.x = 1;
          P.pickPics(got, new Set(got.blocks.filter((b, i) => b.k === 'pic' && i > last).map(b => b.id)));
          let id2 = Math.max(...p.blocks.map(b => b.id));
          if (first < 0)
            got.blocks
              .filter(b => b.k === 'pic' && !b.x)
              .slice(1)
              .forEach(b => {
                b.x = 1;
              }); // 文字对不上，只要题图
          for (const [i, b] of got.blocks.entries()) {
            if (b.k !== 'pic' || b.x || known.has(P.samePic(b.img))) continue;
            let prev = null;
            for (let k = i - 1; k >= 0 && !prev; k--) prev = on[k];
            const nb = { id: ++id2, k: 'pic', t: '', img: b.img, u: 1 };
            p.blocks.splice(prev ? p.blocks.indexOf(prev) + 1 : 0, 0, nb);
            hangIn(id, nb);
            n++;
          }
        }
        if (n) await bring(id, j);
        j.note ||= n ? `找到 ${n} 张，放进来了。` : '原网页里没有找到别的配图。';
        if (n && rowOf(id)) await x.saveText(rowOf(id), true, true);
      });
    },
  };
  return {
    act,
    files: files_,
    text,
    enqueue,
    halt,
    clear,
    pairOf,
    savePair,
    stageOf,
    drawStages,
    drawNav,
    lineOf,
    artOf,
    saveArt,
    fresh,
    queued,
    bring,
    mend,
    spare,
    adopt,
    again,
    lostOf,
    keyOf,
    sizeText,
    looks: id => {
      const p = pairOf(id);
      return p ? lookOf(p) : 0;
    },
    ready: () => !!claude,
    ask,
    why,
    rules: async () => {
      await useRules();
      return rules;
    },
    eyes: () => (claude && lim?.images ? lim.images.maxCount || 1 : 0), // 一次能看几张图
    missOf: id => miss.get(id) || '',
    tier: () =>
      `<label>用的模型<select id="tier"><option value="default"${prefs.tier === 'complex' ? '' : ' selected'}>均衡</option><option value="complex"${prefs.tier === 'complex' ? ' selected' : ''}>更强，慢一些</option></select></label>`,
    titlesOf: (id, now) => (pairOf(id)?.plan?.titles || []).filter(t => t && t !== now),
    async boot() {
      try {
        claude = (await window.claude?.use?.('sample')) ?? null;
      } catch {
        claude = null;
      }
      lim = claude ? await claude.limits().catch(() => null) : null;
      x.drawDraft();
    },
    pack: id => {
      const p = S.pairs.get(id);
      return p ? T.packPair(p) : null;
    },
    // 从台账读回来的对读稿
    async load(id, body) {
      const p = T.unpackPair(body);
      if (!p) return false;
      p.dirty = false;
      S.pairs.set(id, p);
      savePair(id, false);
      return true;
    },
    async dress(id, doc) {
      if (doc) hang(id, doc, await artOf(id));
    },
    changed: id => !!S.pairs.get(id)?.dirty, // 存进台账以后，本机只留最近 8 篇，更早的打开时从台账读
    clean: id => {
      const p = S.pairs.get(id);
      if (!p) return;
      p.dirty = false;
      savePair(id, false);
      const l = [...store.get('pairs', []).filter(k => k !== id), id];
      while (l.length > 8) {
        const k = l.shift();
        if (!pairOf(k)?.dirty) store.set('pair:' + k, null);
      }
      store.set('pairs', l);
    },
  };
}
