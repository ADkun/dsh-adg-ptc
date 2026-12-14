// adg-effort-scrub 的浏览器半边：在 composer 的模型位上接住指针手势 ——
// 按住左键左右拖，连续改当前会话的推理等级（填充条 1:1 跟手，档位按最近档判定），模型位上方浮出
// 一条星云滑块；松手才提交一次，未达 6px 位移阈值时完全让位给原生点击（照旧开菜单）。
//
// 为什么是 DOM 手势而不是官方槽位：官方只公开了 conversation.input.model.label（换模型名内联内容），
// 按钮的点击、aria、档位文案仍归它自己管，那里加不了手势；也没有"包裹触发按钮"的槽。所以本插件
// 只认**公开 DOM 契约**定位那个按钮（按钮内含 [data-provider-id]/[data-model-id] 的模型名 span，
// 且按钮带 aria-haspopup="menu"），不碰构建期哈希类名、不读别的插件的内部。
//
// 档位与当前值不解析任何显示文本（模型名里本身就带「 · 」，切开必错），一律来自公开客户端服务
// ctx.modelDirectories 的会话目录（与 /model 弹窗、模型位菜单同一份数据），提交走同一个
// ModelDirectory.select —— 和菜单点选是同一条路，界面自然跟着更新。
//
// 锚点找不到 / 模型没声明档位 / 服务不在 → 一律静默失效：一个监听不挂、一个像素不画。
window.__ModuleLoader__.load({
  id: 'adg-effort-scrub',
  factory: () => {
    const module = { exports: {} };
    const exports = module.exports;

    const NAME = 'adg-effort-scrub';
    // 手势与生命周期的数值：阈值 6px（点开菜单的误触边界）、两端橡皮筋 0.35、成功停留 620ms、
    // 失败停留 2600ms（失败必须自己收，不能卡在屏幕上）、一次性提示延迟 800ms。
    const THRESHOLD = 6;
    const RUBBER = 0.35;
    const OVER_LIMIT = 0.06;
    // 填充条的最小宽度：p=0 时也要留一小段可见的色块。标签中心与填充条右缘共用它做端点留白，
    // 两边必须一致（CSS 里那两处 calc 的 9px 也是它），否则端点会错开。
    const NUB = 9;
    const LINGER = 620;
    const ERR_HOLD = 2600;
    const HINT_DELAY = 800;
    const HINT_KEY = 'adg-effort-scrub.hint';
    const PROBE_MS = 800;

    // 「思考强度」色板：一条连续色带（冷灰 → 青绿 → 青 → 天蓝 → 靛 → 紫 → 品红），锚点用 HSL 写，
    // 取值时在相邻锚点之间插值。三种用法共用这一条：
    //   · 拖动中按连续位置取色 → 换色没有跳变（无级）；
    //   · 档位 i 取 colorAt(i/(n-1)) → 只要有几档就有几种颜色（8 档就是 8 种，2 档就是两端）；
    //   · 浮层背景取当前色的低透明版本 → 光晕随档位一起走。
    const PALETTE = [
      { t: 0.0, h: 205, s: 0.14, l: 0.52 },
      { t: 0.2, h: 190, s: 0.62, l: 0.52 },
      { t: 0.42, h: 187, s: 0.85, l: 0.55 },
      { t: 0.6, h: 200, s: 0.93, l: 0.62 },
      { t: 0.78, h: 235, s: 0.89, l: 0.7 },
      { t: 1.0, h: 288, s: 0.91, l: 0.72 },
    ];

    /** HSL(0..360, 0..1, 0..1) → #rrggbb。 */
    function hslToHex(h, s, l) {
      const hh = ((Number(h) % 360) + 360) % 360;
      const ss = clamp(s, 0, 1);
      const ll = clamp(l, 0, 1);
      const c = (1 - Math.abs(2 * ll - 1)) * ss;
      const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
      const m = ll - c / 2;
      let r = 0, g = 0, b = 0;
      if (hh < 60) { r = c; g = x; } else if (hh < 120) { r = x; g = c; } else if (hh < 180) { g = c; b = x; } else if (hh < 240) { g = x; b = c; } else if (hh < 300) { r = x; b = c; } else { r = c; b = x; }
      const to = v => Math.round(clamp(v + m, 0, 1) * 255).toString(16).padStart(2, '0');
      return '#' + to(r) + to(g) + to(b);
    }

    /** #rgb / #rrggbb → [r,g,b]。 */
    function rgbOf(hex) {
      const s = String(hex === undefined || hex === null ? '' : hex).replace('#', '');
      const full = s.length === 3 ? s.split('').map(ch => ch + ch).join('') : s;
      const n = parseInt(full, 16);
      if (!Number.isFinite(n)) return [0, 0, 0];
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    /** 色带取样：t=0 是最弱档的冷灰，t=1 是最强档的品红；中点连续，没有跳档。 */
    function colorAt(t) {
      const x = clamp(t, 0, 1);
      let a = PALETTE[0], b = PALETTE[PALETTE.length - 1];
      for (let i = 0; i < PALETTE.length - 1; i++) {
        if (x >= PALETTE[i].t && x <= PALETTE[i + 1].t) { a = PALETTE[i]; b = PALETTE[i + 1]; break; }
      }
      const span = b.t - a.t;
      const f = span > 0 ? (x - a.t) / span : 0;
      return hslToHex(a.h + (b.h - a.h) * f, a.s + (b.s - a.s) * f, a.l + (b.l - a.l) * f);
    }

    /** 档位色 → 带透明度的 rgba（浮层背景那团光晕用）。 */
    function glowOf(hex, alpha) {
      const rgb = rgbOf(hex);
      return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + Number(alpha) + ')';
    }

    const CSS = [
      '[data-adg-es-root]{position:fixed;z-index:1200;width:300px;box-sizing:border-box;padding:11px 13px 9px;',
      'border-radius:14px;',
      // 两层：上面那层是当前档位色的低饱和光晕（--glow，每帧更新），下面那层是深色底；
      // 光晕到 72% 处完全透明，所以只在中间一片发亮、四周回到深色。
      'background:radial-gradient(135% 120% at 50% 38%,var(--glow,rgba(120,140,175,.10)) 0%,rgba(18,23,33,0) 72%),',
      'linear-gradient(180deg,rgba(28,34,48,.97),rgba(19,24,34,.97));',
      'border:1px solid rgba(120,140,175,.24);box-shadow:0 22px 50px -20px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.05);',
      'font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#cfd6e4;pointer-events:none;',
      'opacity:0;transform:translateY(6px);transition:opacity .16s ease,transform .18s cubic-bezier(.22,1,.36,1)}',
      '[data-adg-es-root][data-on="1"]{opacity:1;transform:translateY(0)}',
      // 没有标题行：档位看下面那排标签，落点看填充条 —— 少掉那一片空间，滑条本身加厚到 21px（原 14 的 1.5 倍）。
      '[data-adg-es-rail]{position:relative;height:21px;border-radius:11px;background:#141a24;box-shadow:inset 0 1px 3px rgba(5,7,12,.9)}',
      '[data-adg-es-fill]{position:absolute;left:0;top:0;height:21px;border-radius:11px;overflow:hidden;',
      'width:calc(' + NUB + 'px + var(--p,0) * (100% - ' + NUB + 'px));background:linear-gradient(90deg,var(--c1,#64748b),var(--c2,#94a3b8))}',
      // 只在"松手之后"给宽度加过渡（平滑吸到档位坐标）；拖动中 data-snap=0，一点过渡都没有 —— 那才是跟手的保证。
      '[data-adg-es-root][data-snap="1"] [data-adg-es-fill]{transition:width .19s cubic-bezier(.22,1,.36,1)}',
      '[data-adg-es-fill]:after{content:"";position:absolute;inset:0;background-image:var(--stars,none);',
      'background-repeat:no-repeat;opacity:.85;animation:adgEsTwinkle 3.4s ease-in-out infinite}',
      '@keyframes adgEsTwinkle{0%,100%{opacity:.7}50%{opacity:1}}',
      // 标签逐个绝对定位到自己的刻度上并居中：以前用 space-between，那是按文字宽度摊的，
      // 于是 Low / Off / Minimal 这些短标签的中心并不在刻度上，滑条停在那儿就对不齐。
      '[data-adg-es-labels]{position:relative;height:13px;margin-top:7px;font-size:9px;letter-spacing:.03em;color:#4a5568}',
      '[data-adg-es-label]{position:absolute;top:0;white-space:nowrap;transform:translateX(-50%)}',
      '[data-adg-es-label][data-on="1"]{font-weight:600}',
      '[data-adg-es-err]{display:none;margin-top:7px;font-size:10px;color:#e2703a;line-height:1.45}',
      '[data-adg-es-root][data-err="1"]{border-color:rgba(226,112,58,.55)}',
      '[data-adg-es-root][data-err="1"] [data-adg-es-err]{display:block}',
      '[data-adg-es-dragging="1"]{transform:translateY(1px);box-shadow:inset 0 1px 0 rgba(10,14,21,.9),0 0 0 3px rgba(143,183,255,.10)}',
      '[data-adg-es-hint]{position:fixed;z-index:1199;padding:6px 10px;border-radius:8px;white-space:nowrap;',
      'font:10.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#c8d3dd;background:rgba(14,19,27,.96);',
      'border:1px solid rgba(120,140,175,.28);box-shadow:0 12px 28px -14px rgba(0,0,0,.8);',
      'opacity:0;transition:opacity .18s linear;pointer-events:none}',
      '[data-adg-es-hint][data-on="1"]{opacity:1}',
    ].join('');

    // ─────────────────────────── 纯函数（无 DOM，导出给单测） ───────────────────────────

    /** 把任意数夹到 [lo, hi]。 */
    function clamp(v, lo, hi) {
      const n = Number(v);
      if (!Number.isFinite(n)) return lo;
      return n < lo ? lo : n > hi ? hi : n;
    }

    /** 轨道位置 0..1 → 档位下标（最近档；恰在中点取较高档；两端夹住）。 */
    function bandIndex(p, n) {
      const count = Math.floor(Number(n) || 0);
      if (count <= 1) return 0;
      return clamp(Math.round(clamp(p, 0, 1) * (count - 1)), 0, count - 1);
    }

    /**
     * 第 i 个档位的刻度在滑条上的位置，直接给标签当 left 用。
     * 映射与填充条右缘完全相同：右缘 = NUB + p * (100% - NUB)，所以 p=i/(n-1) 时两者必然重合。
     */
    function tickLeft(i, n) {
      return 'calc(' + NUB + 'px + ' + positionFor(i, n).toFixed(6) + ' * (100% - ' + NUB + 'px))';
    }

    /** 档位下标 → 轨道位置 0..1（首尾正好落在两端）。 */
    function positionFor(i, n) {
      const count = Math.floor(Number(n) || 0);
      if (count <= 1) return 0;
      return clamp(Math.floor(Number(i) || 0), 0, count - 1) / (count - 1);
    }

    /** 连续拖动：从起点位置出发 1:1 跟手；越过两端只多走一点点（橡皮筋），再夹在 ±0.06。 */
    /**
     * 手指从一档拖到下一档所对应的像素行程：轨道宽减去两端留白。
     * 必须是这一个数 —— 映射用它、填充条右缘的行程 100% - NUB 也是它，两者相等才叫 1:1 跟手。
     */
    function travelOf(railWidth) {
      return Math.max(1, (Number(railWidth) || 0) - NUB);
    }

    function dragPosition(startPos, dx, innerWidth, rubber) {
      const width = Number(innerWidth);
      const base = clamp(startPos, 0, 1);
      if (!(width > 0)) return base;
      const raw = base + (Number(dx) || 0) / width;
      const factor = Number.isFinite(Number(rubber)) ? Number(rubber) : RUBBER;
      const bent = raw < 0 ? raw * factor : raw > 1 ? 1 + (raw - 1) * factor : raw;
      return clamp(bent, -OVER_LIMIT, 1 + OVER_LIMIT);
    }

    /**
     * 模型元数据 → 可拖的档位列表。与官方模型位菜单同口径：
     * 模型没声明 reasoning 就没有档位；只有没声明 defaultEffort 时，才在最前面补一行「Default」
     * （它的 effort 是 undefined —— 提交时不带这个字段，交给适配器默认）。
     */
    function levelsOf(model) {
      const reasoning = model && model.reasoning;
      if (!reasoning) return [];
      const out = [];
      if (reasoning.defaultEffort === undefined) out.push({ id: 'provider-default', name: 'Default', value: undefined });
      for (const e of reasoning.efforts || []) {
        if (!e || e.id === undefined) continue;
        out.push({ id: String(e.id), name: e.name || String(e.id), value: e.id });
      }
      return out;
    }

    /** 当前 effort → 档位下标；认不出就是 -1（调用方据此从第一档开始）。 */
    function currentIndexOf(levels, effort) {
      const list = levels || [];
      for (let i = 0; i < list.length; i++) if (list[i].value === effort) return i;
      return -1;
    }

    /** 档位 → 提交体片段；Default 档不写 reasoningEffort 这个键（不能写 undefined）。 */
    function choiceFor(levels, i) {
      const level = (levels || [])[Math.floor(Number(i) || 0)];
      if (!level || level.value === undefined) return {};
      return { reasoningEffort: level.value };
    }

    /**
     * 浮层文案的唯一推导点。outcome 是提交结果对象（{ok:true} / {ok:false,text}）或 null，
     * **不是文本** —— 以前这里直接把它塞进 textContent，页面上就成了「[object Object]」。
     */
    function errorText(outcome) {
      if (!outcome || outcome.ok) return '';
      return textOf(outcome.text, '档位切换失败');
    }

    /**
     * 只有字符串/有限数字能变成屏幕上的字；别的一律用兜底句。
     * 这是把「[object Object]」从根上堵掉的地方（对象/数组/undefined 都不许被 String() 拼进 UI）。
     */
    function textOf(value, fallback) {
      if (typeof value === 'string' && value.length > 0) return value;
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      return fallback;
    }

    /** 档位 i 的代表色：色带在该档位的坐标上取样 —— 有几档就有几种颜色。 */
    function rampFor(i, n) {
      return colorAt(positionFor(i, n));
    }

    /** 星尘层：确定性 LCG 生成 n 颗小星，拼成一串 radial-gradient（作 background-image，零脚本开销）。 */
    function starField(seed, n) {
      let s = Math.floor(Number(seed) || 0) >>> 0;
      const count = Math.max(0, Math.floor(Number(n) || 0));
      const rnd = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      const parts = [];
      for (let i = 0; i < count; i++) {
        const x = (rnd() * 100).toFixed(2);
        const y = (rnd() * 100).toFixed(1);
        const r = (0.8 + rnd() * 1.1).toFixed(2);
        const a = (0.5 + rnd() * 0.5).toFixed(2);
        parts.push('radial-gradient(' + r + 'px ' + r + 'px at ' + x + '% ' + y + '%, rgba(255,255,255,' + a + ') 50%, rgba(255,255,255,0) 51%)');
      }
      return parts.join(',');
    }

    const STARS = starField(7, 34);

    /**
     * 从事件目标往上找「模型位按钮」：一路记着有没有路过的 [data-model-id]（官方把模型名 span
     * 放在按钮里，带 data-provider-id / data-model-id），撞到的第一个 button 若是它（或带
     * aria-haspopup="menu"）就认。找不到就返回 null —— 本插件一个监听都不挂。
     */
    function triggerOf(node) {
      let el = node;
      let sawModelId = false;
      for (let depth = 0; el && depth < 8; depth++) {
        if (el.hasAttribute && (el.hasAttribute('data-model-id') || el.hasAttribute('data-provider-id'))) sawModelId = true;
        if (el.tagName && String(el.tagName).toLowerCase() === 'button') {
          if (sawModelId || (el.getAttribute && el.getAttribute('aria-haspopup') === 'menu')) return el;
          return null;
        }
        el = el.parentNode;
      }
      return null;
    }

    /** 会话 id：只认公开契约 data-conversation-session（在祖先上）。 */
    function sessionIdOf(node) {
      let el = node;
      for (let depth = 0; el && depth < 40; depth++) {
        if (el.getAttribute) {
          const sid = el.getAttribute('data-conversation-session');
          if (sid) return sid;
        }
        el = el.parentNode;
      }
      return null;
    }

    // ─────────────────────────── 状态读取 / 提交（对官方服务的薄适配） ───────────────────────────

    /**
     * 从 store 读快照。真身是 SnapshotStore：**只有 getSnapshot**（同步、无参、返回同一对象），
     * 没有 get / peek；后面两种只是给未来换实现留的容错。
     */
    function snapshotOf(store) {
      if (!store) return null;
      if (typeof store.getSnapshot === 'function') return store.getSnapshot();
      if (typeof store.get === 'function') return store.get();
      if (typeof store.peek === 'function') return store.peek();
      if ('value' in store) return store.value;
      return null;
    }

    /** 在当前目录里找到被选中的那个模型条目（groups → provider → models）。 */
    function modelOf(state) {
      const current = state && state.current;
      if (!current) return null;
      for (const g of (state && state.groups) || []) {
        if (!g || g.id !== current.provider) continue;
        for (const m of g.models || []) if (m && m.id === current.model) return m;
      }
      return null;
    }

    /** 提交失败的文案：优先用服务给的说明，其次按已知错误码翻译。 */
    function failureText(result) {
      const err = (result && (result.error || result)) || {};
      const code = err.code || (result && result.code);
      if (code === 'session/writer-held') return '会话被其他写句柄占用，请稍后重试';
      return textOf(err.message, textOf(result && result.message, '档位切换失败，请稍后重试'));
    }

    // ─────────────────────────── 浮层（DOM） ───────────────────────────

    function mount(deps) {
      const doc = deps.doc;
      const win = deps.win;
      const source = deps.source;
      const commit = deps.commit;

      let styleEl = null;
      let root = null;
      let hint = null;
      let hintTimer = 0;
      let hideTimer = 0;
      let swallowTimer = 0;
      let armed = null;      // 按下后、还没成为拖动之前的手势现场
      let drag = null;       // 已经成为拖动之后的手势现场
      let swallowClick = false;
      let swallowTarget = null;   // 只吞「刚刚被拖的那个模型位」上的 click，别误伤页面其它点击
      let disposed = false;

      function ensureStyle() {
        if (styleEl) return;
        styleEl = doc.createElement('style');
        styleEl.setAttribute('data-adg-es-style', '');
        styleEl.textContent = CSS;
        (doc.head || doc.body).appendChild(styleEl);
      }

      function ensureRoot() {
        if (root) return root;
        root = doc.createElement('div');
        root.setAttribute('data-adg-es-root', '');
        root.setAttribute('data-on', '0');
        root.setAttribute('data-snap', '0');
        const rail = doc.createElement('div'); rail.setAttribute('data-adg-es-rail', '');
        // 位置只由填充条的右缘表示：旋钮会跟 CSS 过渡打架（拖动中它比填充条慢半拍），去掉。
        const fill = doc.createElement('div'); fill.setAttribute('data-adg-es-fill', '');
        rail.appendChild(fill);
        const labels = doc.createElement('div'); labels.setAttribute('data-adg-es-labels', '');
        const err = doc.createElement('div'); err.setAttribute('data-adg-es-err', '');
        root.appendChild(rail); root.appendChild(labels); root.appendChild(err);
        doc.body.appendChild(root);
        return root;
      }

      function part(attr) {
        if (!root) return null;
        for (const child of root.childNodes || []) {
          if (child.getAttribute && child.getAttribute(attr) !== null) return child;
          for (const grand of child.childNodes || []) if (grand.getAttribute && grand.getAttribute(attr) !== null) return grand;
        }
        return null;
      }

      function buildLabels(levels) {
        const labels = part('data-adg-es-labels');
        if (!labels) return;
        // 真 DOM 里 childNodes 是只读 NodeList：不能整体赋值，只能逐个摘。
        while (labels.childNodes && labels.childNodes.length) labels.removeChild(labels.childNodes[0]);
        for (let i = 0; i < levels.length; i++) {
          const s = doc.createElement('span');
          s.setAttribute('data-adg-es-label', String(i));
          s.textContent = String(levels[i].name);
          s.style.left = tickLeft(i, levels.length);
          labels.appendChild(s);
        }
      }

      /**
       * 端点标签的兜底：中间档位的标签永远严格居中在自己的刻度上，但**首末两个**在名字很长时
       * 会被推到面板圆角外面去（面板没有 overflow:hidden，那就直接画在页面内容上）。
       * 所以只对首末两个判一次：居中放不下就退回贴边（左对齐 / 右对齐），宁可让位"中心对齐"，
       * 也不许出界。取不到布局（假 DOM / 未渲染）时一律跳过，保持纯居中。
       */
      function clampEndLabels(labels) {
        if (!labels || !labels.childNodes || labels.childNodes.length === 0) return;
        if (!labels.getBoundingClientRect || !labels.getBoundingClientRect().width) return;
        // 边界取**面板**（不是标签行）：面板还有 13px 内边距可以借用，借完了才算出界。
        const box = root.getBoundingClientRect ? root.getBoundingClientRect() : null;
        if (!box || !box.width) return;
        const first = labels.childNodes[0];
        const last = labels.childNodes[labels.childNodes.length - 1];
        const one = first.getBoundingClientRect();
        if (one.width > 0 && one.left < box.left + 1) {
          first.style.left = '0px';
          first.style.transform = 'none';
        }
        const two = last.getBoundingClientRect();
        if (two.width > 0 && two.right > box.right - 1) {
          last.style.left = 'auto';
          last.style.right = '0px';
          last.style.transform = 'none';
        }
      }

      function paint(levels, index, position, outcome) {
        if (disposed) return null;
        const el = ensureRoot();
        // 填充条与光晕按**连续位置**取色（拖动中每帧都在变，所以看不出换色）；
        // 档位标签按**档位坐标**取色（每个档位一种颜色）。
        const p = clamp(position, 0, 1);
        const nowColor = colorAt(p);
        const fill = part('data-adg-es-fill');
        const labels = part('data-adg-es-labels');
        const err = part('data-adg-es-err');
        if (fill) {
          fill.style.setProperty('--p', String(p));
          fill.style.setProperty('--c1', colorAt(p - 0.35));
          fill.style.setProperty('--c2', nowColor);
          fill.style.setProperty('--stars', STARS);
        }
        if (labels) for (let i = 0; i < labels.childNodes.length; i++) {
          const s = labels.childNodes[i];
          // 每个档位都显示自己那一种颜色（未选中的压暗到 0.45），这样档位一多也能一眼看出配色分布。
          s.setAttribute('data-on', i === index ? '1' : '0');
          s.style.color = rampFor(i, levels.length);
          s.style.opacity = i === index ? '1' : '0.45';
        }
        const text = errorText(outcome);
        if (err) err.textContent = text;
        el.setAttribute('data-err', text ? '1' : '0');
        el.style.setProperty('--glow', glowOf(nowColor, 0.2));
        el.style.setProperty('--stars', STARS);
        return el;
      }

      function place(trigger) {
        const el = ensureRoot();
        const r = trigger.getBoundingClientRect();
        const width = 300;
        const left = clamp(r.left - 6, 12, Math.max(12, (win.innerWidth || r.right + 40) - width - 12));
        // 高度现量：档位多的模型标签在，档位少的就不在；固定偏移量迟早对不准。
        const box = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        const height = (box && box.height) || 62;
        el.style.left = left + 'px';
        el.style.top = Math.max(12, r.top - height - 10) + 'px';
        return el;
      }

      function show(trigger, levels, index, position) {
        // 上一次松手排的那次「到点自动收起」到此作废：新的手势已经接上了，
        // 否则用户松手后在 620ms 内再拖，浮层会在拖动中途自己消失。
        clearTimeout(hideTimer);
        hideTimer = 0;
        ensureStyle();
        const el = ensureRoot();
        // 先摆内容再量高度，最后才让它浮上来（否则第一帧会量到没有标签的空壳）。
        buildLabels(levels);
        clampEndLabels(part('data-adg-es-labels'));
        paint(levels, index, position, null);
        el.setAttribute('data-snap', '0');
        place(trigger);
        el.setAttribute('data-on', '1');
        return el;
      }

      function close() {
        clearTimeout(hideTimer);
        hideTimer = 0;
        // 拖动中不许自己消失：计时器可能卡在两次手势交界处才到期，那一次收起已经过期。
        if (drag) return;
        if (root) root.setAttribute('data-on', '0');
      }

      function arm(target) {
        armed = null;
        const trigger = triggerOf(target);
        if (!trigger) return;
        const info = source(target) || {};
        const levels = info.levels || [];
        // 没有两档以上就没有可拖的东西：一个监听都别挂（点击照旧开菜单）。
        if (levels.length < 2) return;
        const index = clamp(Number.isFinite(info.index) && info.index >= 0 ? info.index : 0, 0, levels.length - 1);
        armed = {
          trigger,
          target,
          levels,
          index,
          pointerId: null,
          startX: 0,
          startPos: positionFor(index, levels.length),
          innerWidth: 0,
          position: positionFor(index, levels.length),
        };
      }

      function beginDrag(ev) {
        show(armed.trigger, armed.levels, armed.index, armed.position);
        armed.trigger.setAttribute('data-adg-es-dragging', '1');
        drag = armed;   // 起点从按下那一刻算起（不是从越过阈值那一刻），否则头 6px 会被吃掉
        const rail = part('data-adg-es-rail');
        const rect = rail && rail.getBoundingClientRect ? rail.getBoundingClientRect() : null;
        // 手指走 1px、填充条右缘也走 1px：映射宽度必须等于填充条的行程（轨道宽 - 端点留白）。
        // 这里曾经写的是 -24（NUB 出现之前的遗留常量），比行程大 15px，于是边缘一直领先手指约 6%，
        // 拖到某档刻度上停住时边缘已经越过去了 —— 松手吸到的档可能不是手指指的那一档。
        drag.innerWidth = travelOf(rect ? rect.width : 280);
        moveTo(ev);
      }

      function moveTo(ev) {
        const dx = ev.clientX - drag.startX;
        drag.position = dragPosition(drag.startPos, dx, drag.innerWidth);
        drag.index = bandIndex(drag.position, drag.levels.length);
        paint(drag.levels, drag.index, drag.position, null);
      }

      async function finish() {
        const scene = drag;
        drag = null;
        scene.trigger.removeAttribute('data-adg-es-dragging');
        if (root) root.setAttribute('data-snap', '1');   // 从这里开始，宽度是 190ms 的平滑吸附
        // 拖动之后紧跟的那一次 click 必须吞掉，否则官方菜单会弹出来；只吞这一个按钮上的。
        swallowClick = true;
        swallowTarget = scene.trigger;
        clearTimeout(swallowTimer);
        swallowTimer = win.setTimeout(() => { swallowClick = false; swallowTarget = null; }, PROBE_MS);
        paint(scene.levels, scene.index, positionFor(scene.index, scene.levels.length), null);
        let result;
        try {
          result = await commit(choiceFor(scene.levels, scene.index), scene.target, scene.levels[scene.index]);
        } catch (e) {
          result = { ok: false, message: e && e.message ? String(e.message) : '档位切换失败' };
        }
        if (disposed) return;
        if (!result || result.ok !== false) {
          rememberHint();
          paint(scene.levels, scene.index, positionFor(scene.index, scene.levels.length), { ok: true });
          clearTimeout(hideTimer);
          hideTimer = win.setTimeout(close, LINGER);
          return;
        }
        // 失败：就地转橙 + 一行原因，档位与胶囊都不动；**必须自己收**，不能卡在屏幕上。
        paint(scene.levels, scene.index, positionFor(scene.index, scene.levels.length), { ok: false, text: result.message || failureText(result) });
        clearTimeout(hideTimer);
        hideTimer = win.setTimeout(close, ERR_HOLD);
      }

      function cancel() {
        const scene = drag;
        if (scene && scene.trigger) {
          scene.trigger.removeAttribute('data-adg-es-dragging');
          // 取消之后紧跟的那次 click 也不能落到官方按钮上 —— 否则按 Esc 反而把菜单弹出来。
          swallowClick = true;
          swallowTarget = scene.trigger;
          clearTimeout(swallowTimer);
          swallowTimer = win.setTimeout(() => { swallowClick = false; swallowTarget = null; }, PROBE_MS);
        }
        drag = null;
        armed = null;
        close();
      }

      function onPointerDown(ev) {
        if (disposed || (ev.button !== undefined && ev.button !== 0)) return;
        swallowClick = false;
        swallowTarget = null;
        hideHint();
        drag = null;
        arm(ev.target);
        if (armed) {
          armed.startX = Number(ev.clientX) || 0;
          armed.pointerId = ev.pointerId === undefined ? null : ev.pointerId;
        }
      }

      function onPointerMove(ev) {
        if (disposed) return;
        if (ev.buttons !== undefined && ev.buttons === 0) { armed = null; drag = null; return; }
        if (armed && armed.pointerId !== null && ev.pointerId !== undefined && ev.pointerId !== armed.pointerId) return;
        if (drag) { moveTo(ev); return; }
        if (!armed) return;
        if (Math.abs((Number(ev.clientX) || 0) - armed.startX) < THRESHOLD) return;
        beginDrag(ev);
      }

      function onPointerUp() {
        if (disposed) return;
        armed = null;
        if (!drag) return;
        finish();
      }

      function onPointerCancel() {
        if (disposed) return;
        if (drag) cancel();
        armed = null;
      }

      function onKeyDown(ev) {
        if (disposed) return;
        if (ev && (ev.key === 'Escape' || ev.key === 'Esc') && drag) cancel();
      }

      function onClick(ev) {
        if (disposed) return;
        const inside = swallowTarget && ev.target && swallowTarget.contains && swallowTarget.contains(ev.target);
        if (swallowClick && inside) {
          swallowClick = false;
          swallowTarget = null;
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        }
      }

      // 一次性可发现性提示：鼠标停在模型位上 0.8s，浮一句就够；成功拖过一次后永不再现。
      function hintUsed() {
        try { return (win.localStorage && win.localStorage.getItem(HINT_KEY)) === '1'; } catch (e) { return true; }
      }
      function rememberHint() {
        try { if (win.localStorage) win.localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* 隐私模式：忽略 */ }
      }
      function showHint(trigger) {
        if (!hint) {
          hint = doc.createElement('div');
          hint.setAttribute('data-adg-es-hint', '');
          hint.textContent = '按住左右拖，改思考强度';
          doc.body.appendChild(hint);
        }
        const r = trigger.getBoundingClientRect();
        hint.style.left = (r.left) + 'px';
        hint.style.top = Math.max(12, r.top - 34) + 'px';
        hint.setAttribute('data-on', '1');
      }
      function hideHint() {
        clearTimeout(hintTimer);
        hintTimer = 0;
        if (hint) hint.setAttribute('data-on', '0');
      }

      function onOver(ev) {
        if (disposed || hintUsed()) return;
        const trigger = triggerOf(ev.target);
        if (!trigger) { hideHint(); return; }
        clearTimeout(hintTimer);
        hintTimer = win.setTimeout(() => showHint(trigger), HINT_DELAY);
      }

      function onOut(ev) {
        if (disposed) return;
        if (triggerOf(ev.target)) hideHint();
      }

      doc.addEventListener('pointerdown', onPointerDown, true);
      doc.addEventListener('pointermove', onPointerMove, true);
      doc.addEventListener('pointerup', onPointerUp, true);
      doc.addEventListener('pointercancel', onPointerCancel, true);
      doc.addEventListener('click', onClick, true);
      doc.addEventListener('keydown', onKeyDown, true);
      doc.addEventListener('mouseover', onOver, true);
      doc.addEventListener('mouseout', onOut, true);

      return {
        dispose() {
          disposed = true;
          clearTimeout(hideTimer);
          clearTimeout(hintTimer);
          clearTimeout(swallowTimer);
          doc.removeEventListener('pointerdown', onPointerDown, true);
          doc.removeEventListener('pointermove', onPointerMove, true);
          doc.removeEventListener('pointerup', onPointerUp, true);
          doc.removeEventListener('pointercancel', onPointerCancel, true);
          doc.removeEventListener('click', onClick, true);
          doc.removeEventListener('keydown', onKeyDown, true);
          doc.removeEventListener('mouseover', onOver, true);
          doc.removeEventListener('mouseout', onOut, true);
          armed = null;
          drag = null;
          if (root && root.parentNode) root.parentNode.removeChild(root);
          if (hint && hint.parentNode) hint.parentNode.removeChild(hint);
          if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
          root = null;
          hint = null;
          styleEl = null;
        },
      };
    }

    // ─────────────────────────── 接线 ───────────────────────────

    /** 从根上下文取模型选择服务（不同客户端版本小改：属性或 ctx.get 都容忍）。 */
    function resolverOf(ctx) {
      if (!ctx) return null;
      try {
        if (ctx.modelDirectories) return ctx.modelDirectories;
      } catch (e) { /* inject 的服务已经撤了：当作不可用 */ }
      if (typeof ctx.get === 'function') {
        try { return ctx.get('modelDirectories') || null; } catch (e) { return null; }
      }
      return null;
    }

    function directoryOf(ctx, sessionId) {
      const resolver = resolverOf(ctx);
      if (!resolver || !sessionId || typeof resolver.directoryFor !== 'function') return null;
      try { return resolver.directoryFor(sessionId); } catch (e) { return null; }
    }

    function apply(ctx) {
      const run = () => {
        const m = mount({
          doc: document,
          win: window,
          source(target) {
            const dir = directoryOf(ctx, sessionIdOf(target));
            const state = snapshotOf(dir && dir.store);
            const model = modelOf(state);
            const levels = levelsOf(model);
            const index = currentIndexOf(levels, state && state.current ? state.current.reasoningEffort : undefined);
            return { levels, index, model };
          },
          async commit(choice, target) {
            const sessionId = sessionIdOf(target);
            const dir = directoryOf(ctx, sessionId);
            const state = snapshotOf(dir && dir.store);
            const current = state && state.current;
            if (!dir || !current) return { ok: false, message: '读不到当前模型选择，请刷新后重试' };
            const selection = { provider: current.provider, model: current.model };
            if (choice && choice.reasoningEffort !== undefined) selection.reasoningEffort = choice.reasoningEffort;
            try {
              const result = await dir.select(selection);
              if (result && result.ok === false) return { ok: false, message: failureText(result) };
              return { ok: true };
            } catch (e) {
              return { ok: false, message: e && e.message ? String(e.message) : '档位切换失败' };
            }
          },
        });
        return () => m.dispose();
      };
      if (ctx && typeof ctx.effect === 'function') ctx.effect(run, 'adg-effort-scrub: effort drag');
      else run();
    }

    exports.name = NAME;
    exports.inject = ['modelDirectories'];
    exports.apply = apply;
    exports.mount = mount;
    exports.bandIndex = bandIndex;
    exports.positionFor = positionFor;
    exports.tickLeft = tickLeft;
    exports.NUB = NUB;
    exports.travelOf = travelOf;
    exports.CSS = CSS;
    exports.dragPosition = dragPosition;
    exports.levelsOf = levelsOf;
    exports.currentIndexOf = currentIndexOf;
    exports.choiceFor = choiceFor;
    exports.rampFor = rampFor;
    exports.starField = starField;
    exports.triggerOf = triggerOf;
    exports.sessionIdOf = sessionIdOf;
    exports.snapshotOf = snapshotOf;
    exports.errorText = errorText;
    exports.textOf = textOf;
    exports.PALETTE = PALETTE;
    exports.colorAt = colorAt;
    exports.glowOf = glowOf;
    exports.rgbOf = rgbOf;
    return module.exports;
  },
});
