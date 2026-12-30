/**
 * adg-pinned-sessions — 浏览器半边。
 *
 * 在侧边栏的会话树最上方加一个「关注」目录：把**所有工作区**里被置顶的会话，加上
 * 没置顶但此刻有事的会话（正在跑 / 等你答复 / 输出结束了你还没看）聚到一起。组头像
 * 工作区分组一样可折叠（折叠状态记在浏览器本地），行点一下就打开那个会话，但不能删除
 * —— 它不是一个真工作区，只是「我在关心哪些会话」的一份视图。悬停时行右侧会露出与原生
 * 会话行同款的那颗图钉：置顶行上是**取消置顶**、只因状态进来的行上是**置顶**（钉住就
 * 不再随状态消失）。这两个是仅有的写入口，判据与原生行同一条资源权限。
 *
 * 为什么是 DOM 注入而不是注册一个槽：左侧边栏只有一个 sidebar.workspaces（single）
 * 槽，由 dsh 自己的 WorkspaceBrowser 独占，槽契约里没有"再插一个分组"的位置。所以
 * 这里在会话树 [role="tree"] 的第一个子节点位置插一个自建节点，并且只依赖公开契约：
 * data-sidebar-list-area / data-row-key / role=tree 与主题变量。类名是构建期哈希
 * （YDXeBa_sessionRow 之类），一次都不碰。
 *
 * 数据全是现成的：workspaces.list 的 pinnedSessionIds（最近置顶在前）与
 * archivedSessionIds、sessions.list 的会话摘要、uiSession.sessionStatus 的
 * 运行/待处理状态、layout.panelInfo 的当前面板；空白会话的未发送草稿只读自宿主
 * localStorage 的 dsh.conversation.<id>（JSON.draft），本插件绝不改写它。文案复用 dsh 的
 * workspace 命名空间，相对时间与 dsh 自己的刻度完全一致 —— 所以聚合里与原生行上跳字是同一时刻。
 *
 * 行上不写工作区（一列只有 264px，标题与相对时间要位置），可一份"置顶"混着好几个
 * 工作区，光看标题不知道该去哪找它。所以悬停给一张浮窗：会话标题 / 工作区名 / 工作区
 * 路径，与 dsh 自己的工作区悬停卡片同款（--dsw-alias-hovercard-bg + --dsw-shadow-lv3 +
 * 16px 圆角 + 12/16 内边距），并且**只出现在行的右边缘之外** —— 一个会话标题都不压住。
 * 它是 position:fixed 挂在 body 上的单例节点：放在会话树里会被侧边栏的滚动容器裁掉。
 */
window.__ModuleLoader__.load({
  id: 'adg-pinned-sessions',
  factory: require => {
    const module = { exports: {} };
    const exports = module.exports;

    /**
     * 我们自己的行键：**故意不叫 data-row-key** —— dsh 的 AnimatedRows 用
     * `querySelectorAll('[data-row-key]')` 建 FLIP 位置表，把不在它这次渲染集合里的键
     * 克隆一份当「离场覆盖层」淡出；我们的组永远不在它的集合里，用同名属性会被它整块复制。
     * 只写自己的属性，dsh 的 data-row-key 留给它自己的行。
     */
    const KEY_ATTR = 'data-adg-key';
    const GROUP_ROW_KEY = 'workspace:adg-following';
    const SESSION_PREFIX = 'session:';
    /** 折叠状态存浏览器本地：这是每个用户的界面偏好，不该写进项目的设置文件。 */
    const COLLAPSED_KEY = 'adg.following.collapsed';
    /** 面板自己的「手动标记未读」集合：在关注里标记 / 取消都落这一份，绝不写别的插件。 */
    const UNREAD_KEY = 'adg.following.unread';
    /**
     * dsh-sessions-manager 的「手动标记未读」集合（浏览器本地，蓝色圆点的来源）。只**读**：
     * 让关注面板与原生侧栏显示同一批蓝点；清理由点它自己的圆点完成（见 clearDsmUnread）。
     */
    const DSM_UNREAD_KEY = 'dsm-manual-unread-v1';
    /**
     * 关注列表的本地显式顺序（拖动排序 / 上移下移的落点）：一条 JSON 数组，元素是原始会话 id
     * （不带 session: 前缀，与 row.id 同形）。和折叠、手动未读一样是纯界面偏好 —— 不落盘文件、
     * 不改宿主任何东西；为空或缺省就用默认顺序（置顶段 + 活跃段，见 followMembers）。
     */
    const ORDER_KEY = 'adg.following.order';
    /** 宿主的会话记录键前缀：里面的 JSON.draft 只在 readDrafts 里只读，绝不写、不清。 */
    const DRAFT_KEY_PREFIX = 'dsh.conversation.';
    const STYLE_TAG = 'adg-pinned-sessions';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    /** 图标直接取 dsh 自己的 sprite（页面里的 <symbol id="...">），不另带图形资源。 */
    const ICON_FOLLOW = 'dsw-icon-eye-outline-regular';
    /** 与原生 PinSession 同一对字形：已置顶是实心钉，可置顶是空心钉。 */
    const ICON_PIN_FILL = 'dsw-icon-pin-fill-regular';
    const ICON_PIN_OUTLINE = 'dsw-icon-pin-outline-regular';
    const ICON_ARROW = 'dsw-icon-triangle-right-fill-regular';
    /** 本插件自己的文案：只放 dsh 没有的键（「关注」这个组名）；语言回退链都落在 en。 */
    const LOCALE_NS = 'adg-pinned-sessions';
    const DICT = {
      zh: { group: '关注', markRead: '标记已读', markUnread: '标记未读', moveUp: '上移', moveDown: '下移', renameFailed: '重命名失败', unread: '未读', locate: '定位', locateFailed: '无法定位到原工作区', draft: '草稿', newPrefix: '新-' },
      en: { group: 'Following', markRead: 'Mark as read', markUnread: 'Mark as unread', moveUp: 'Move up', moveDown: 'Move down', renameFailed: 'Rename failed', unread: 'Unread', locate: 'Locate', locateFailed: 'Unable to locate in its workspace', draft: 'Draft', newPrefix: 'New-' },
      ja: { group: 'フォロー中', markRead: '既読にする', markUnread: '未読にする', moveUp: '上へ移動', moveDown: '下へ移動', renameFailed: '名前の変更に失敗しました', unread: '未読', locate: '場所を表示', locateFailed: '元のワークスペースで見つかりません', draft: '下書き', newPrefix: '新規-' },
      es: { group: 'Siguiendo', markRead: 'Marcar como leído', markUnread: 'Marcar como no leído', moveUp: 'Subir', moveDown: 'Bajar', renameFailed: 'Error al cambiar el nombre', unread: 'No leído', locate: 'Ubicar', locateFailed: 'No se pudo ubicar en su espacio de trabajo', draft: 'Borrador', newPrefix: 'Nuevo-' },
      fr: { group: 'Suivi', markRead: 'Marquer comme lu', markUnread: 'Marquer comme non lu', moveUp: 'Monter', moveDown: 'Descendre', renameFailed: 'Échec du renommage', unread: 'Non lu', locate: 'Localiser', locateFailed: 'Introuvable dans son espace de travail', draft: 'Brouillon', newPrefix: 'Nouveau-' },
      de: { group: 'Gefolgt', markRead: 'Als gelesen markieren', markUnread: 'Als ungelesen markieren', moveUp: 'Nach oben', moveDown: 'Nach unten', renameFailed: 'Umbenennen fehlgeschlagen', unread: 'Ungelesen', locate: 'Verorten', locateFailed: 'Im Arbeitsbereich nicht auffindbar', draft: 'Entwurf', newPrefix: 'Neu-' },
      ru: { group: 'Отслеживаемые', markRead: 'Отметить прочитанным', markUnread: 'Отметить непрочитанным', moveUp: 'Вверх', moveDown: 'Вниз', renameFailed: 'Не удалось переименовать', unread: 'Непрочитано', locate: 'Показать', locateFailed: 'Не удалось найти в рабочей области', draft: 'Черновик', newPrefix: 'Новый-' },
      pt: { group: 'Seguindo', markRead: 'Marcar como lido', markUnread: 'Marcar como não lido', moveUp: 'Mover para cima', moveDown: 'Mover para baixo', renameFailed: 'Falha ao renomear', unread: 'Não lido', locate: 'Localizar', locateFailed: 'Não foi possível localizar no espaço de trabalho', draft: 'Rascunho', newPrefix: 'Novo-' },
    };
    /** 权限动作名：与原生行同一对（挂在 session 资源上的置顶 / 取消置顶）。 */
    const ACTION_PIN = 'workspace/pinSession';
    const ACTION_UNPIN = 'workspace/unpinSession';
    const MINUTE = 6e4;
    const HOUR = 36e5;
    const DAY = 864e5;
    /** 相对时间自己走的节拍：一分钟一次就够，最小刻度本来就是分钟。 */
    const TICK_MS = 6e4;
    const inject = ['workspaces', 'sessions', 'uiWorkspace', 'uiSession', 'layout', 'locale'];

    /**
     * 相对时间：与 dsh 自己的刻度完全一致（ui-primitives 的同一套阈值），
     * 所以聚合里的「8分钟」与原生行上的「8分钟」在同一刻跳字。
     */
    function relativeTime(at, now) {
      const diff = Math.max(0, now - (at || 0));
      if (diff < MINUTE) return { unit: 'now', n: 0 };
      if (diff < HOUR) return { unit: 'minutes', n: Math.floor(diff / MINUTE) };
      if (diff < DAY) return { unit: 'hours', n: Math.floor(diff / HOUR) };
      if (diff < 30 * DAY) return { unit: 'days', n: Math.floor(diff / DAY) };
      if (diff < 365 * DAY) return { unit: 'months', n: Math.floor(diff / (30 * DAY)) };
      return { unit: 'years', n: Math.floor(diff / (365 * DAY)) };
    }

    /**
     * 会话 → 所属工作区：就是 dsh 的 owningGroupKey 那份判定（会话 id 在那个工作区的
     * sessionIds 里，它就属于那个工作区），只是反过来做成一张表。不在任何工作区里的
     * 会话（未分组）表里没有它 —— 返回 undefined，由调用方补"未分组"的本地化名字。
     */
    function workspaceIndex(snapshot) {
      const index = new Map();
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
      for (const item of items) {
        if (!item || !Array.isArray(item.sessionIds)) continue;
        const view = {
          title: String(item.title || ''),
          path: String(item.path || ''),
        };
        for (const raw of item.sessionIds) {
          const key = String(raw);
          if (!index.has(key)) index.set(key, view);
        }
      }
      return index;
    }

    /** 会话状态表就是 uiSession.sessionStatus 的快照（Map）；拿不到那个服务时它不存在。 */
    function statusFor(statuses, id) {
      if (!statuses || typeof statuses.get !== 'function') return undefined;
      return statuses.get(id);
    }

    /**
     * 一个会话自己的运行状态。`running` 与原生同一条回落链：状态表里没写（`undefined`）就看会话
     * 摘要自己的 `running` —— 原生的树节点是 `running: status?.running ?? s.running`。少了这一跳，
     * 宿主还没推到状态表的那一刻，一个真在跑的会话在关注里会既没有转环、也可能根本不进来。
     * `subagentCount` 是**直接子代理里还在跑的个数**（原生 `runningSubagentCount`，由
     * `runningChildCount` 从 `sessions.list.projectionsBySession` 现算）。父会话自己停下来、子代理
     * 还在跑时，状态仍是「进行中」（原生 `sessionStatuses` 把 `runningSubagentCount > 0` 也画成
     * ongoing）—— 少了这一档，跑了很久的子代理会在「关注」里凭空消失。
     */
    function effectiveStatus(status, summary, subagentCount) {
      const base = status || {};
      const running = base.running === undefined
        ? (summary !== undefined && summary !== null && summary.running === true)
        : base.running === true;
      const subagents = typeof subagentCount === 'number' && Number.isFinite(subagentCount) && subagentCount > 0
        ? Math.floor(subagentCount)
        : 0;
      return {
        running,
        subagentCount: subagents,
        subagentRunning: subagents > 0,
        pendingInteraction: base.pendingInteraction,
        completionUnread: base.completionUnread === true,
      };
    }

    /**
     * 一个会话有几个直接子代理正在跑 —— 与原生 `tree.ts` 的 `runningChildCount` 逐字同源：
     * 取 `sessions.list.projectionsBySession[parentId].values.subagentCatalog`（父会话直接子代理的
     * 目录），逐个看子会话的在跑状态 `statuses.get(child.id)?.running ?? byId[child.id]?.running`。
     * 数据本来就是同一份客户端快照，所以子代理一起一停，`sessions.list` / `sessionStatus` 通知一到
     * 就重算，不需要另建订阅。缺 `projectionsBySession`（旧宿主 / 假服务）时当作没有，返回 0。
     */
    function runningChildCount(list, parentId, statuses) {
      const snapshot = list && list.projectionsBySession ? list.projectionsBySession[parentId] : undefined;
      const catalog = snapshot && snapshot.values ? snapshot.values.subagentCatalog : undefined;
      if (!catalog || typeof catalog.length !== 'number') return 0;
      let count = 0;
      for (const child of catalog) {
        const childId = child === null || child === undefined ? undefined : child.id;
        if (childId === undefined || childId === null) continue;
        const status = statusFor(statuses, childId);
        const fromStatus = status ? status.running : undefined;
        const fromSummary = list && list.byId && list.byId[childId] ? list.byId[childId].running : undefined;
        const running = fromStatus === undefined || fromStatus === null ? fromSummary : fromStatus;
        if (running === true) count += 1;
      }
      return count;
    }

    /**
     * 待处理的三种 kind（与原生 tree.ts 的 sessionStatuses 同一张白名单）→ 各自的读屏文案。
     * 不在这张表里的 kind 一律不算待处理：`SessionPendingInteractionBase.kind` 是开放字符串
     * （将来的新交互类型由 declaration merging 贡献），凭空认领会让一行排到最上面却既画不出
     * 点、也没有标签。
     */
    const PENDING = {
      approval: 'status.waitingApproval',
      'plan-review': 'status.planReview',
      question: 'status.waitingAnswer',
    };
    function pendingKind(status) {
      const kind = status && status.pendingInteraction ? status.pendingInteraction.kind : undefined;
      return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(PENDING, kind) ? kind : null;
    }

    /** 只有未发送草稿的行排在未读完成之后、点开暂留之前。 */
    const DRAFT_RANK = 4;
    /** 点开后暂留的那一行（可能已经 idle）排在活跃段最末：它不属于任何状态档位，只是还没走。 */
    const RETAINED_RANK = 5;

    /**
     * 状态档位：等待答复 0、运行中 1、子代理运行中 2、未读完成 3、其余（idle）null —— 与原生
     * `Rows.tsx` 的 `sessionStatuses` 同一套先后（`pending > running > subagents > completed`）。
     */
    function statusRank(status) {
      if (!status) return null;
      if (pendingKind(status) !== null) return 0;
      if (status.running) return 1;
      if (status.subagentRunning) return 2;
      if (status.completionUnread) return 3;
      return null;
    }

    /**
     * 关注成员 = 置顶集合 ∪ 只因状态或草稿进来的会话。
     *   置顶的在前，顺序就是 pinnedSessionIds 的顺序（最近置顶在最上面）；
     *   其余按 等待答复 > 运行中 > 子代理运行中 > 未读完成 > 只有草稿 > 点开暂留，同一档最近
     *   更新在前 —— 状态先后与 dsh 自己画指示同源，也与原生 "pending > running > subagents >
     *   completed" 一致。drafts 是 Map<id, 折叠后的草稿文本>，键存在即表示有草稿；缺席 / 空表
     *   保持旧行为。
     * 两种行都要过同一道筛：已归档、子代理起源、摘要不在客户端目录里的都不算；空白占位(blank)
     * 只有带草稿时才准入（置顶也一样），没有草稿的 blank 照旧剔除。
     */
    function followMembers(list, snapshot, statuses, retainedId, drafts = new Map()) {
      const out = [];
      if (!list || !list.byId || !snapshot) return out;
      const draftMap = drafts && typeof drafts.has === 'function' && typeof drafts.get === 'function' ? drafts : new Map();
      const archived = new Set((snapshot.archivedSessionIds || []).map(String));
      const owners = workspaceIndex(snapshot);
      const seen = new Set();
      const usable = id => {
        if (seen.has(id) || archived.has(id)) return null;
        const summary = list.byId[id];
        if (!summary || (summary.blank === true && !draftMap.has(id)) || summary.origin === 'subagent') return null;
        return summary;
      };
      // 刚被点开、还留在主视图里的那一行（见 read()）：它可能已经 idle，也要能进活跃段。
      const keep = retainedId === null || retainedId === undefined ? null : String(retainedId);
      const rowOf = (id, summary, pinned, subagentCount) => ({
        id,
        title: (summary.title || '').trim(),
        updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : 0,
        workspace: owners.get(id) || null,
        pinned,
        draft: draftMap.has(id),
        draftText: draftMap.get(id) || '',
        blank: summary.blank === true,
        // 直接子代理里在跑的个数：这里算一次，read() 直接复用，不必每行扫两遍子代理目录
        subagentCount,
      });

      for (const raw of snapshot.pinnedSessionIds || []) {
        const id = String(raw);
        const summary = usable(id);
        if (summary === null) continue;
        seen.add(id);
        out.push(rowOf(id, summary, true, runningChildCount(list, id, statuses)));
      }

      // 活跃行：目录成员（`list.ids`，即 dsh 侧边栏真正会画的那一批）逐个看状态 —— 客户端收到的
      // 状态是全量的，所以跨工作区也能看见。**不遍历 byId**：那里还留着只作保留用的行（原生
      // 不画它们），从那里捞人会让关注里多出在各自工作区分组里找不到对应行的成员。
      const active = [];
      for (const id of list.ids || Object.keys(list.byId)) {
        const summary = usable(id);
        if (summary === null) continue;
        const subagentCount = runningChildCount(list, id, statuses);
        const statusTier = statusRank(effectiveStatus(statusFor(statuses, id), summary, subagentCount));
        // 状态档位最高；其次只有草稿的行；点开暂留的那一行即使已经 idle（点开即清掉未读完成）
        // 也留在活跃段末尾，直到用户切到别的会话 —— 否则「点一下就不见了」。
        const rank = statusTier !== null ? statusTier : draftMap.has(id) ? DRAFT_RANK : id === keep ? RETAINED_RANK : null;
        if (rank === null) continue;
        seen.add(id);
        active.push({ rank, row: rowOf(id, summary, false, subagentCount) });
      }
      // 暂留行不在目录快照里（刚点开、列表还没跟上）时也留下它；若有草稿仍归草稿档。
      if (keep !== null && !seen.has(keep)) {
        const summary = usable(keep);
        if (summary !== null) {
          seen.add(keep);
          const subagentCount = runningChildCount(list, keep, statuses);
          const statusTier = statusRank(effectiveStatus(statusFor(statuses, keep), summary, subagentCount));
          const rank = statusTier !== null ? statusTier : draftMap.has(keep) ? DRAFT_RANK : RETAINED_RANK;
          active.push({ rank, row: rowOf(keep, summary, false, subagentCount) });
        }
      }
      active.sort((a, b) =>
        a.rank - b.rank
        || b.row.updatedAt - a.row.updatedAt
        || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));
      for (const item of active) out.push(item.row);
      return out;
    }

    /**
     * 把默认顺序（followMembers 给的「置顶段 + 活跃段」）按用户本地保存的显式顺序重排。
     * order 是**稀疏的**（只含用户手动排过的会话 id）：在 order 里的行按 order 的相对次序排；
     * 不在 order 里的行，插在「它在默认顺序里前面最近的一个已在 order 里的行」之后（前面没有
     * 就排最前）—— 这样新置顶 / 新起状态的会话仍落在它默认该在的位置附近，不会被一律甩到末尾。
     * 纯函数，不读存储；坏输入（非数组 / 空）原样返回。重复 id 只认第一次。
     */
    function applyOrder(members, order) {
      if (!Array.isArray(members) || members.length === 0 || !Array.isArray(order) || order.length === 0) return members;
      const pos = new Map();
      for (const raw of order) {
        const id = String(raw);
        if (!pos.has(id)) pos.set(id, pos.size);
      }
      const defaultIndex = new Map();
      for (let i = 0; i < members.length; i += 1) defaultIndex.set(members[i].id, i);
      const known = [];
      const anchored = new Map();
      for (const row of members) {
        if (pos.has(row.id)) { known.push(row); continue; }
        let anchor = '';
        for (let i = defaultIndex.get(row.id) - 1; i >= 0; i -= 1) {
          if (pos.has(members[i].id)) { anchor = members[i].id; break; }
        }
        if (!anchored.has(anchor)) anchored.set(anchor, []);
        anchored.get(anchor).push(row);
      }
      known.sort((a, b) => pos.get(a.id) - pos.get(b.id));
      const out = [];
      for (const row of anchored.get('') || []) out.push(row);
      for (const row of known) {
        out.push(row);
        for (const extra of anchored.get(row.id) || []) out.push(extra);
      }
      return out;
    }

    /**
     * 「定位」要按顺序展开的组键：从最外层注册祖先到会话所属工作区。规则与 dsh 的
     * owningGroupKey + 工作区树嵌套（按注册目录取最近祖先）一致 —— 只是反过来给出「从根到叶」
     * 的展开次序，好让被折叠祖先挡住的会话也能被逐层展开、显出来。会话不属于任何工作区时
     * 返回 ['']（Ungrouped 组的行键是空串）。纯函数，坏输入返回 []，绝不抛。
     */
    function revealGroupPath(items, sessionId) {
      if (!Array.isArray(items)) return [];
      const norm = p => {
        const text = String(p === undefined || p === null ? '' : p);
        const bs = String.fromCharCode(92);
        // 对齐 dsh 的 folderPath：只有 Windows 形态（盘符或 UNC）才把反斜杠当分隔符；
        // POSIX 路径里的反斜杠是合法文件名字符，原样保留，免得把不相干目录误判成父子。
        const windows = /^[A-Za-z]:/.test(text)
          || (text.length > 1 && text.charCodeAt(0) === 92 && text.charCodeAt(1) === 92);
        return (windows ? text.split(bs).join('/') : text).replace(/\/+$/, '');
      };
      const owner = items.find(item => item && Array.isArray(item.sessionIds)
        && item.sessionIds.some(raw => String(raw) === String(sessionId)));
      if (!owner) return [''];
      const chain = [];
      const seen = new Set();
      let current = owner;
      while (current && !seen.has(String(current.workspaceId))) {
        seen.add(String(current.workspaceId));
        chain.unshift(String(current.workspaceId));
        const currentPath = norm(current.path);
        let parent = null;
        let longest = -1;
        if (currentPath !== '') {
          for (const item of items) {
            if (!item || typeof item.path !== 'string' || item.path === '') continue;
            const candidate = norm(item.path);
            if (candidate !== '' && candidate !== currentPath
              && currentPath.startsWith(candidate + '/') && candidate.length > longest) {
              parent = item;
              longest = candidate.length;
            }
          }
        }
        current = parent;
      }
      return chain;
    }

    /**
     * 样式：尺寸与间距全部取自 dsh 自己的主题变量（行高 32、行内边距 12 − 3 的绘制内缩、
     * 圆角 --dsw-radius-md、分组间距 4、组内行距 2），所以这个目录看起来就是原生分组，
     * 与主题（深/浅/自定义色）同进同退。颜色只走变量，一个常量色都没有。
     */
    const STYLE = `
/* 整组套一圈淡色圆角边框：把「关注」与它下面的原生工作区分组用「公共区域」括起来 ——
   两者都是一列会话，没有边界时容易糊成一组；边框取设计系统里淡而清晰的一档（border-l2，
   与设置卡 .as_card 同源），且不加底色，只负责分组、不抢内容。内边距 4 让行不贴边、
   外层 margin 4 与原生组距一致；16 圆角 = 行 12 圆角 + 4 内边距，内外同心。 */
.adg-ps-group{margin-bottom:4px;box-sizing:border-box;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,16px)}
.adg-ps-head,.adg-ps-row{display:flex;align-items:center;box-sizing:border-box;height:32px;gap:var(--dsh-sidebar-label-gap,6px);border-radius:var(--dsw-radius-md,12px);border-inline:var(--dsh-sidebar-paint-inset,3px) solid transparent;background-clip:padding-box;padding:0 var(--dsh-sidebar-inline-padding,8px);padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px));color:var(--dsw-alias-label-primary);cursor:pointer;-webkit-user-select:none;user-select:none}
/* 悬停底色与原生一样门控在 hover:hover 里：触屏没有真 hover，不门控就会「点一下粘住一行」。 */
@media (hover:hover){.adg-ps-head:hover,.adg-ps-row:hover{background-color:var(--dsw-alias-interactive-bg-hover)}}
.adg-ps-row[aria-selected="true"]{background-color:var(--dsw-alias-interactive-bg-hover)}
/* 拖动中的那一行淡出，给「正在搬动它」一个即时反馈；松手后重画即复原。 */
.adg-ps-row[data-adg-dragging]{opacity:.45}
.adg-ps-head:focus-visible,.adg-ps-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.adg-ps-slot{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;color:var(--dsw-alias-label-tertiary)}
.adg-ps-chevron{display:none;color:var(--dsw-alias-label-caption)}
.adg-ps-head:hover .adg-ps-chevron{display:inline-flex}
.adg-ps-head:hover .adg-ps-folder{display:none}
.adg-ps-arrow{transition:transform 150ms var(--ds-ease-in-out);transform-box:fill-box;transform-origin:center}
.adg-ps-head[aria-expanded="true"] .adg-ps-arrow{transform:rotate(90deg)}
.adg-ps-label,.adg-ps-title{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;line-height:20px}
/* 行右半：与原生 .rowResting 同形的一条固定带（带内 gap 6），悬停时整条让位给那颗图钉。 */
.adg-ps-resting{flex:none;display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary)}
.adg-ps-badge,.adg-ps-time{flex:none;font-size:10px;line-height:16px}
.adg-ps-time{margin-inline-end:-1px}
/* 置顶行那颗静止常显的钉：16×20 的框，颜色走 caption（与原生 .pinIndicator 同值）。 */
.adg-ps-pinned{display:inline-flex;flex:none;width:16px;height:20px;align-items:center;justify-content:center;color:var(--dsw-alias-label-caption)}
/* 那颗图钉（置顶 / 取消置顶两个方向）：与原生会话行的 hover 按钮同一套尺寸（24×24 的点击框、-4 的负边距
   把视觉缩到 16、--dsw-radius-xs 的圆角、tertiary 的图标色）。静止时不占位、不显示。 */
.adg-ps-pin{display:none;flex:none;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;padding:0;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;cursor:pointer;color:var(--dsw-alias-label-tertiary)}
/* 悬停的节奏与原生一致：静止时右侧那格是时间，指针一进就把那格让给按钮。键盘走进来时
   同样要露出来（:focus-visible 只有键盘才命中，鼠标点完行不会把图钉留在那里）。 */
.adg-ps-row:hover:has(.adg-ps-pin) .adg-ps-resting,.adg-ps-row:focus-visible:has(.adg-ps-pin) .adg-ps-resting{display:none}
.adg-ps-row:hover .adg-ps-pin,.adg-ps-row:focus-visible .adg-ps-pin{display:inline-flex}
/* :has() 单列一条：它不被支持时只会让这一条失效，不会连累上面那条 hover 规则整条作废。 */
.adg-ps-row:has(.adg-ps-pin:focus-visible) .adg-ps-pin{display:inline-flex}
/* 没有 hover 的设备（触屏）上不存在"悬停才露"这回事：与原生行同款退化 —— 按钮常显、时间让位。
   :has 守卫是为了"不该有按钮的那一行"：那时时间必须还在，否则右边只剩一个空洞。 */
/* 触屏：与原生同款 —— 只藏时间，**待处理标签留着**；有图钉时那颗静止钉让位给动作按钮。 */
@media (hover:none){.adg-ps-row:has(.adg-ps-pin) .adg-ps-pin{display:inline-flex}.adg-ps-row:has(.adg-ps-pin) .adg-ps-time,.adg-ps-row:has(.adg-ps-pin) .adg-ps-pinned{display:none}}
@media (hover:hover){.adg-ps-pin:hover{color:var(--dsw-alias-label-primary)}}
/* 写失败的行：那一行短暂染成错误色（原生那条 toast 拿不到，就在这里就地回应）。 */
.adg-ps-row[data-adg-pin-failed] .adg-ps-pin,.adg-ps-row[data-adg-pin-failed] .adg-ps-badge{color:var(--dsw-alias-state-error-primary)}
.adg-ps-pin:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
/* 行首那颗状态指示：与 dsh 原生会话行同一套 —— 运行中是 14px 的转环（轨道 25% 不透明、
   12/150 的弧、1.5s 一圈），待处理与"停在你没看的会话里"是 10px 的实心圆点，其余留空。 */
.adg-ps-dot{position:relative;display:inline-block;flex:0 0 auto;width:10px;height:10px}
.adg-ps-dot::after{content:"";position:absolute;inset:20%;border-radius:50%;background:currentcolor}
.adg-ps-dot[data-state="done"]{color:var(--dsw-alias-state-success-primary)}
.adg-ps-dot[data-state="warning"]{color:var(--dsw-alias-state-warn-primary)}
.adg-ps-spin-svg{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.adg-ps-draft-svg{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.adg-ps-spin-motion{transform-origin:center center;animation:adg-ps-spin 1.5s linear infinite}
.adg-ps-spin-track,.adg-ps-spin-arc{fill:none;stroke:currentcolor;stroke-width:2;stroke-linecap:round}
.adg-ps-spin-track{opacity:.25}
.adg-ps-spin-arc{stroke-dasharray:12 150;animation:adg-ps-dash 1.5s ease-in-out infinite}
@keyframes adg-ps-spin{to{transform:rotate(360deg)}}
@keyframes adg-ps-dash{0%{stroke-dasharray:12 150;stroke-dashoffset:0}50%{stroke-dasharray:24 150;stroke-dashoffset:-6}100%{stroke-dasharray:12 150;stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){.adg-ps-spin-motion,.adg-ps-spin-arc{animation:none}.adg-ps-spin-arc{stroke-dasharray:18 150;stroke-dashoffset:-3}}
/* 原生是 .groupSection > * + *{margin-top:2px}，管的是「组头 → 第一行」与行与行；
   我们的组不是 .groupSection，所以这两处各自补上（少了第一条，组头与第一行会矮 2px）。 */
.adg-ps-rows{margin-top:2px}
.adg-ps-rows>*+*{margin-top:2px}
.adg-ps-rows:empty{display:none}
/* 悬停浮窗：与 dsh 自己的工作区悬停卡片同款 —— 244 宽（内容 212）、12/16 内边距、
   16 圆角、lv3 阴影、14/20 标题 + 12/16 副行、8 的行距。pointer-events:none 让它
   只是"看"，不抢任何指针事件；只往行的右边长，因此永远不压住侧边栏的会话标题。 */
.adg-ps-tip{position:fixed;top:0;left:0;z-index:100;box-sizing:border-box;width:244px;max-width:244px;padding:12px 16px;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-hovercard-bg,var(--dsw-alias-bg-overlay));box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-hovercard-label-primary,var(--dsw-alias-label-primary));display:none;flex-direction:column;gap:8px;pointer-events:none;overflow-wrap:anywhere}
.adg-ps-tip[data-show="true"]{display:flex;animation:adg-ps-tip-in 100ms var(--ds-ease-in-out)}
@keyframes adg-ps-tip-in{from{opacity:0}to{opacity:1}}
.adg-ps-tip-title{font-size:14px;line-height:20px}
.adg-ps-tip-ws{font-size:12px;line-height:16px;color:var(--dsw-alias-hovercard-label-secondary,var(--dsw-alias-label-secondary))}
.adg-ps-tip-path{font-size:12px;line-height:16px;color:var(--dsw-alias-hovercard-label-tertiary,var(--dsw-alias-label-caption))}
/* 手动「标记未读」的蓝点：占行首同一个状态槽（原生 StateDot 让位）；与 dsm 同色，尺寸随本状态槽（10px 槽内实心点，dsm 是 8px 实心）。 */
.adg-ps-dot[data-state="unread"]{color:var(--dsw-alias-state-business-primary)}
/* 行右键菜单：与 dsh 自带 portal 菜单同一套材质 —— 半透明菜单面（--dsw-menu-surface-fill）
   + 背景模糊（--dsw-menu-backdrop-filter）+ 面板投影（--dsw-elevation-panel，与原生浮层同族），文字走 label 令牌；
   fixed 挂在 body 上，免得被侧栏滚动容器裁掉。整体再叠 80% 不透明度，做出玻璃感的半透效果。
   圆角取 radius-lg（16，与原生菜单面一致），不再自带描边（分离靠投影里的发丝描边）。 */
.adg-ps-menu{position:fixed;top:0;left:0;z-index:101;box-sizing:border-box;min-width:168px;padding:4px;display:flex;flex-direction:column;gap:0;border:0;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-menu-surface-fill,var(--dsw-alias-bg-overlay));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));box-shadow:var(--dsw-elevation-panel,var(--dsw-shadow-lv3));opacity:.8}
.adg-ps-menu-item{display:flex;align-items:center;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;text-align:left;cursor:pointer;white-space:nowrap}
.adg-ps-menu-item:hover,.adg-ps-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.adg-ps-menu-item[aria-disabled="true"]{opacity:.4;cursor:default}
.adg-ps-menu-item[aria-disabled="true"]:hover,.adg-ps-menu-item[aria-disabled="true"]:focus-visible{background:transparent}
/* 复制反馈：底部居中气泡，1.6s 自动消失（单例）。 */
.adg-ps-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:102;box-sizing:border-box;max-width:min(80vw,360px);padding:8px 14px;border-radius:999px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv3);font-size:12px;line-height:16px;cursor:pointer}
/* 重命名弹窗：居中遮罩 + 卡片，输入框与按钮全走主题令牌。 */
.adg-ps-modal{position:fixed;inset:0;z-index:103;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--dsw-alias-bg-mask)}
.adg-ps-modal-dialog{box-sizing:border-box;width:min(420px,92vw);display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-shadow-lv3)}
.adg-ps-modal-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary)}
.adg-ps-modal-input{box-sizing:border-box;width:100%;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-overlay));color:var(--dsw-alias-label-primary);font-size:13px}
.adg-ps-modal-input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.adg-ps-modal-error{font-size:12px;line-height:16px;color:var(--dsw-alias-state-error-primary)}
.adg-ps-modal-actions{display:flex;justify-content:flex-end;gap:8px}
.adg-ps-modal-btn{min-height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
.adg-ps-modal-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.adg-ps-modal-primary{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-label-primary))}
.adg-ps-modal-primary:hover{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-label-primary))}
/* 「定位」高亮：给宿主会话行临时描一圈业务色，1.3s 淡出后由脚本摘掉属性、不留痕（只加在原生行上的自有属性，不碰 data-row-key）。 */
[data-adg-reveal]{box-shadow:inset 0 0 0 2px var(--dsw-alias-state-business-primary);animation:adg-ps-reveal 1.3s ease-out forwards}
@keyframes adg-ps-reveal{0%{box-shadow:inset 0 0 0 2px var(--dsw-alias-state-business-primary)}100%{box-shadow:inset 0 0 0 2px transparent}}
@media (prefers-reduced-motion:reduce){[data-adg-reveal]{animation:none}}
`;

    /**
     * 插一次样式，按**引用计数**回收：tag 同时兼作重复求值守卫（同一个页面里可能同时活着
     * 两个实例 —— HMR、插件重挂、或探针与已装实例并存），谁先卸载都不许把共享的那条
     * <style> 带走，否则幸存者会瞬间变成一堆无样式方块（浮窗还会失去 position:fixed）。
     */
    let styleOwners = 0;
    function addStyles(doc) {
      let style = doc.querySelector('style[data-plugin="' + STYLE_TAG + '"]');
      if (style === null) {
        style = doc.createElement('style');
        style.setAttribute('data-plugin', STYLE_TAG);
        style.textContent = STYLE;
        (doc.head || doc.documentElement).appendChild(style);
      }
      styleOwners += 1;
      /** 自己那条 <style> 被别人的卸载带走时补回来（refresh 每轮都调，代价只是一次选择器）。 */
      const ensure = () => {
        const live = doc.querySelector('style[data-plugin="' + STYLE_TAG + '"]');
        if (live !== null && live !== style && live.parentNode !== null) { style = live; return; }
        if (style.parentNode === null) (doc.head || doc.documentElement).appendChild(style);
      };
      const remove = () => {
        styleOwners -= 1;
        if (styleOwners > 0) return;
        styleOwners = 0;
        // 还有别的模块副本活着时，它那份计数是 1、看不到这里归零 —— 所以再按 DOM 判一次：
        // 树上还留着任何我们自己的节点（组头 / 行 / 浮窗）就说明样式仍有人在用，不许删。
        const stillMine = doc.querySelector('[data-adg-follow-group]') !== null
          || doc.querySelector('[data-adg-follow-tip]') !== null
          || doc.querySelector('[data-adg-follow-menu]') !== null
          || doc.querySelector('[data-adg-follow-modal]') !== null
          || doc.querySelector('[data-adg-follow-toast]') !== null;
        if (stillMine) return;
        style.remove();
      };
      return { ensure, remove };
    }

    /** 一个 <svg data-icon="..."><use href="#..."></use></svg>；size 与原生一致（folder 16、箭头 14）。 */
    function makeIcon(doc, id, size, className) {
      const svg = doc.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('data-icon', id);
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      if (className !== undefined) svg.setAttribute('class', className);
      const use = doc.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', '#' + id);
      svg.appendChild(use);
      return svg;
    }

    /**
     * 写失败时在那一行上留 1.2 秒的错误色（图钉与标签染 error 色）：dsh 没有对插件开放的
     * toast 服务（原生那条 toast 在 navigation 内部），把失败压在 console 里等于没回应。
     * 只改颜色、不加 live region —— 往行里塞提示会挤动那条 264px 的布局。
     * 定义在**工厂作用域**：`mount` 里建行要用、`apply` 的写失败回调也要用（原先写在 mount 里，
     * apply 那份是跨作用域的 —— 那条 catch 一跑就 ReferenceError，失败态等于没有）。
     */
    function markFailed(hostElement) {
      if (!hostElement || hostElement.isConnected !== true) return;
      const view = hostElement.ownerDocument && hostElement.ownerDocument.defaultView;
      const later = view && typeof view.setTimeout === 'function'
        ? (fn, ms) => view.setTimeout(fn, ms)
        : (fn, ms) => setTimeout(fn, ms);
      hostElement.setAttribute('data-adg-pin-failed', '');
      later(() => { if (hostElement.isConnected) hostElement.removeAttribute('data-adg-pin-failed'); }, 1200);
    }

    /**
     * 把「关注」目录挂进侧边栏的会话树。纯呈现：数据由 read() 现取现算（已本地化的
     * 文本），这里只管建节点、摆放、折叠、点击与自愈。返回 { refresh, dispose }，
     * 因此可以脱离 cordis 在真机上用假数据驱动（testing-guide 的探针就是这么用的）。
     */
    function ownerId(win) {
      // 实例记号必须**全局**唯一：页面上同时活着两份模块副本时（HMR / 重装 / 探针），每份
      // 各自的自增计数器都会从这个数开始，撞号就等于「先卸载的把幸存者的组一起摘掉」。
      const api = (win && win.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
      if (api && typeof api.randomUUID === 'function') return api.randomUUID();
      return 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }

    function mount(options) {
      const doc = options.doc;
      // 每个实例一个记号：卸载时只收**自己**插的那一份，不许把别的实例（HMR / 探针 / 重挂）
      // 的组一起摘掉 —— 那会让幸存者当场消失到下一次 refresh。
      const owner = ownerId(doc.defaultView);
      const win = doc.defaultView;
      const read = options.read;
      const openSession = options.openSession;
      const pin = options.pin || (() => {});
      const onToggle = options.onToggle || (() => {});
      const setUnread = options.setUnread || (() => {});
      const rename = options.rename || (() => Promise.resolve());
      const copyId = options.copyId || (() => Promise.resolve(false));
      // 「定位」：把会话在侧边栏原工作区里滚出来并高亮（不打开会话）。失败由调用方弹一句 toast。
      const locate = options.locate || (() => Promise.resolve(false));
      // 拖动排序 / 上移下移算出新顺序后，交回 apply 落本地并重画（mount 自己不碰存储）。
      const reorder = options.reorder || (() => {});
      // 文案按当前语言现取：菜单 / 弹窗每次打开都读一次，换语言后下次打开即变。
      const labels = options.labels || {
        markRead: () => 'Mark as read', markUnread: () => 'Mark as unread',
        rename: () => 'Rename', copyId: () => 'Copy Session ID',
        copied: () => 'Session ID copied', copyFailed: () => 'Copy failed',
        locate: () => 'Locate', locateFailed: () => 'Unable to locate in its workspace',
        renameFailed: () => 'Rename failed',
        renameTitle: () => 'Rename Session', cancel: () => 'Cancel',
      };
      const styles = addStyles(doc);
      let section = null;
      let head = null;
      let rowsBox = null;
      let label = null;
      let state = null;
      let signature = '';
      let scheduled = false;
      let disposed = false;

      const observer = typeof win.MutationObserver === 'function'
        ? new win.MutationObserver(() => { schedule(); })
        : null;
      if (observer !== null) observer.observe(doc.body || doc.documentElement, { childList: true, subtree: true });
      const ticker = typeof win.setInterval === 'function' ? win.setInterval(() => { refresh(); }, TICK_MS) : 0;

      // ── 行上的浮窗：会话标题 / 工作区名 / 工作区路径 ───────────────────────────
      // 与原生卡片同一个延迟（Rows.tsx 的 HoverCard 是 openDelayMs={800}）：比它快就是在
      // 一列行上乱闪，而慢一点点没有任何代价 —— 用户本来就是「停下来看一眼」。
      const TIP_DELAY_MS = 800;
      /** 浮窗与行、与视口边缘之间的间距（只有一个数：横向贴行、纵向夹进视口都用它）。 */
      const TIP_GAP = 8;
      let tip = null;
      let tipTimer = 0;
      /** 当前浮窗说的是哪一行（自己的 KEY_ATTR）：行被整批重建时靠它把浮窗接回去。 */
      let tipRowKey = null;
      /** 最近一次在组内移动时的指针位置：重建后用它判断指针是不是还停在同一行上。 */
      let pointer = null;
      /** 最近一次输入是鼠标/触摸（true）还是键盘（false）：点行不该弹卡，Tab 到该弹。 */
      let byPointer = false;
      /** 正在被拖动的行节点（HTML5 拖拽期间非 null）；dragMoved 记这一趟是否真的挪过位置。 */
      let dragging = null;
      let dragMoved = false;

      function cancelTip() {
        if (tipTimer === 0) return;
        win.clearTimeout(tipTimer);
        tipTimer = 0;
      }

      /** 单例节点，第一次要用时才建；挂在 body 上，免得被侧边栏的滚动容器裁掉。 */
      function ensureTip() {
        if (tip !== null && tip.isConnected) return tip;
        tip = doc.createElement('div');
        tip.className = 'adg-ps-tip';
        tip.setAttribute('role', 'tooltip');
        tip.setAttribute('data-adg-follow-tip', '');
        for (const line of ['title', 'ws', 'path']) {
          const element = doc.createElement('div');
          element.className = 'adg-ps-tip-' + line;
          tip.appendChild(element);
        }
        (doc.body || doc.documentElement).appendChild(tip);
        return tip;
      }

      function hideTip() {
        cancelTip();
        tipRowKey = null;
        if (tip !== null) tip.setAttribute('data-show', 'false');
      }

      /**
       * 摆位只有一条硬规则：整张卡在行的右边缘之外 —— 侧边栏里的会话标题一个都不许压住。
       * 右边放不下就收窄换行，绝不往左翻；纵向贴住这一行，越界就推进可视区。
       */
      function placeTip(rect) {
        const room = win.innerWidth - rect.right - TIP_GAP * 2;
        tip.style.maxWidth = Math.max(160, Math.min(244, room)) + 'px';
        const box = tip.getBoundingClientRect();
        const top = Math.min(Math.max(rect.top, TIP_GAP), Math.max(TIP_GAP, win.innerHeight - box.height - TIP_GAP));
        tip.style.left = Math.round(rect.right + TIP_GAP) + 'px';
        tip.style.top = Math.round(top) + 'px';
      }

      /** 按自己的键找回那一行：行会被整批重建，节点不保证还是同一个。 */
      function rowByKey(key) {
        if (rowsBox === null) return null;
        for (const child of rowsBox.children) {
          if (child.getAttribute(KEY_ATTR) === key) return child;
        }
        return null;
      }

      /** 拖拽时指针落在「哪一行的前面」：返回该行节点，落在全部之后返回 null。中点以上算「插到它前面」。 */
      function rowAfterPointer(y) {
        if (rowsBox === null) return null;
        for (const child of rowsBox.children) {
          if (child === dragging) continue;
          const rect = child.getBoundingClientRect();
          if (y < rect.top + rect.height / 2) return child;
        }
        return null;
      }

      /** 把当前 DOM 里的行序读成 id 列表，交回 apply 落本地并重画（拖拽松手时用）。 */
      function persistDragOrder() {
        if (rowsBox === null) return;
        const ids = [];
        for (const child of rowsBox.children) {
          const key = child.getAttribute(KEY_ATTR);
          if (key !== null && key.indexOf(SESSION_PREFIX) === 0) ids.push(key.slice(SESSION_PREFIX.length));
        }
        if (ids.length > 0) reorder(ids);
      }

      /** 上移 / 下移一格：在当前可见行序里把 targetId 挪 delta 位，落本地并重画。 */
      function reorderVisible(targetId, delta) {
        if (state === null) return;
        const ids = state.rows.map(row => row.id);
        const at = ids.indexOf(targetId);
        const to = at + delta;
        if (at < 0 || to < 0 || to >= ids.length) return;
        ids.splice(to, 0, ids.splice(at, 1)[0]);
        reorder(ids);
      }

      function showTip(rowElement) {
        cancelTip();
        const element = ensureTip();
        const workspace = rowElement.getAttribute('data-adg-workspace') || '';
        const path = rowElement.getAttribute('data-adg-path') || '';
        element.children[0].textContent = rowElement.getAttribute('data-adg-title') || '';
        element.children[1].textContent = workspace;
        element.children[1].hidden = workspace === '';
        element.children[2].textContent = path;
        element.children[2].hidden = path === '';
        element.setAttribute('data-show', 'true');
        tipRowKey = rowElement.getAttribute(KEY_ATTR);
        placeTip(rowElement.getBoundingClientRect());
      }

      function armTip(rowElement) {
        cancelTip();
        tipTimer = win.setTimeout(() => {
          tipTimer = 0;
          if (!disposed && rowElement.isConnected) showTip(rowElement);
        }, TIP_DELAY_MS);
      }

      /**
       * 滚动 / 缩放之后卡片的固定坐标会过期。这里不是"收起"，而是**跟着行重新锚定**：
       * 正文流式输出时页面一直在滚，收起会让卡片在用户还没看完时就消失；侧边栏自己滚动
       * 时它本来就该跟着行走。只有行滚出视口、或指针已不在这一行上时才收起。
       * scroll 用 capture：侧边栏自己的滚动不冒泡到 window。
       */
      function realignTip() {
        if (tip === null || tipRowKey === null || tip.getAttribute('data-show') !== 'true') return;
        const row = rowByKey(tipRowKey);
        if (row === null) { hideTip(); return; }
        const rect = row.getBoundingClientRect();
        const hit = pointer === null ? null : doc.elementFromPoint(pointer.x, pointer.y);
        const stale = hit !== null && hit.closest('[data-adg-follow-row]') !== row && doc.activeElement !== row;
        if (rect.bottom <= 0 || rect.top >= win.innerHeight || stale) { hideTip(); return; }
        placeTip(rect);
      }
      win.addEventListener('scroll', realignTip, true);
      win.addEventListener('resize', realignTip);

      // 输入模态：pointerdown 一律算指针（点行会顺带把焦点给行，那时不该弹卡），
      // keydown 一律算键盘（Tab 走进来时就该弹）—— 只记一个布尔，不猜 :focus-visible。
      const markPointer = () => { byPointer = true; };
      const markKeyboard = () => { byPointer = false; };
      doc.addEventListener('pointerdown', markPointer, true);
      doc.addEventListener('keydown', markKeyboard, true);

      /** 原生工作区分组的行头：我们唯一认得的锚点（不在任何 [data-sidebar-list-area] 里就不认）。 */
      function anchorHeader() {
        const candidates = doc.querySelectorAll('[data-sidebar-list-area] [data-row-key^="workspace:"]');
        for (const element of candidates) {
          if (element.closest('[data-adg-follow-group]') !== null) continue;
          return element;
        }
        return null;
      }

      /** 状态圆点：10px 的框里 60% 的实心圆，颜色由 data-state 决定（同一套 state 令牌）。 */
      function makeDot(doc, state) {
        const dot = doc.createElement('span');
        dot.className = 'adg-ps-dot';
        dot.setAttribute('data-state', state);
        dot.setAttribute('aria-hidden', 'true');
        return dot;
      }

      /** 运行中的转环：与原生同一个 24 视框里的两条弧（轨道 + 12/150 的弧）。 */
      function makeSpinner(doc) {
        const svg = doc.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'adg-ps-spin-svg');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const motion = doc.createElementNS(SVG_NS, 'g');
        motion.setAttribute('class', 'adg-ps-spin-motion');
        for (const name of ['adg-ps-spin-track', 'adg-ps-spin-arc']) {
          const circle = doc.createElementNS(SVG_NS, 'circle');
          circle.setAttribute('class', name);
          circle.setAttribute('cx', '12');
          circle.setAttribute('cy', '12');
          circle.setAttribute('r', '9.5');
          motion.appendChild(circle);
        }
        svg.appendChild(motion);
        return svg;
      }

      /** 草稿铅笔：自绘的内联 SVG（不用 sprite），14px 与转环同宽，颜色交给主题令牌。 */
      function makeDraftIcon(doc) {
        const svg = doc.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'adg-ps-draft-svg');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        for (const d of ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4']) {
          const path = doc.createElementNS(SVG_NS, 'path');
          path.setAttribute('d', d);
          svg.appendChild(path);
        }
        return svg;
      }


      function buildRow(row) {
        const shortTitle = typeof row.shortTitle === 'string' ? row.shortTitle : row.title;
        const element = doc.createElement('div');
        element.className = 'adg-ps-row';
        element.setAttribute('role', 'treeitem');
        element.setAttribute('tabindex', '0');
        element.setAttribute(KEY_ATTR, SESSION_PREFIX + row.id);
        element.setAttribute('data-adg-follow-row', '');
        // 可拖动排序：HTML5 原生拖拽（dragstart / dragover / dragend），键盘用户走右键菜单的上移 / 下移。
        element.setAttribute('draggable', 'true');
        element.setAttribute('aria-selected', row.selected ? 'true' : 'false');
        // 浮窗要的三样全挂在行上：行被重建之后不用再单独喂一次浮窗。
        element.setAttribute('data-adg-title', shortTitle);
        if (row.workspace) element.setAttribute('data-adg-workspace', row.workspace);
        if (row.path) element.setAttribute('data-adg-path', row.path);
        // 读屏器念的名字把行上看得见的（标题 / 状态或时间）和只有悬停才看得见的
        // （哪个工作区）合在一处 —— 与原生行"状态 标题 时间 已置顶"的念法同一个意思。
        const spoken = [shortTitle];
        if (row.pinned) spoken.push(row.pinnedLabel);
        if (row.workspace) spoken.push(row.workspace);
        if (row.unreadLabel) spoken.push(row.unreadLabel);
        if (row.statusLabel) spoken.push(row.statusLabel);
        // 待处理时右侧写的是标签不是时间，读屏也只念一遍。
        spoken.push(row.badge !== '' ? row.badge : row.meta);
        element.setAttribute('aria-label', spoken.join(' · '));
        const slot = doc.createElement('span');
        slot.className = 'adg-ps-slot';
        // 行首这一格与原生同槽，只认 read() 算好的最终档位：一个槽至多一颗图标。
        // 手动未读不再压过状态或草稿，只是没有更高指示时才画的蓝点。
        if (row.status === 'ongoing') slot.appendChild(makeSpinner(doc));
        else if (row.status === 'warning' || row.status === 'done' || row.status === 'unread') slot.appendChild(makeDot(doc, row.status));
        else if (row.status === 'draft') slot.appendChild(makeDraftIcon(doc));
        const title = doc.createElement('span');
        title.className = 'adg-ps-title';
        title.textContent = row.title;
        // 行右半与原生同形：一条固定的 resting 带（悬停时整条让位给那颗图钉）。
        const resting = doc.createElement('span');
        resting.className = 'adg-ps-resting';
        const badge = doc.createElement('span');
        badge.className = 'adg-ps-badge';
        badge.textContent = row.badge;
        if (row.badge === '') badge.hidden = true;
        const time = doc.createElement('span');
        time.className = 'adg-ps-time';
        time.textContent = row.meta;
        // 与原生一致：待处理时那一格写的是紧凑标签，时间让位（不是两段并排）。
        if (row.badge !== '') time.hidden = true;
        resting.append(badge, time);
        // 置顶行另有一颗**静止常显**的实心钉（原生 Rows 的 PinnedIndicator 就是这个）：
        // 「钉住了」这件事必须在行上看得见，否则用户没法把它和「它又有状态了」区分开。
        if (row.pinned) {
          const marked = doc.createElement('span');
          marked.className = 'adg-ps-pinned';
          marked.setAttribute('role', 'img');
          marked.setAttribute('aria-label', row.pinnedLabel);
          marked.appendChild(makeIcon(doc, ICON_PIN_FILL, 14));
          resting.appendChild(marked);
        }
        element.append(slot, title, resting);
        // 那颗图钉：置顶行上是「取消置顶」，只因状态进来的行上是「置顶」（点了就钉住，不再
        // 随状态消失）。只在悬停 / 键盘聚焦时露出来（见 STYLE 里那几条 hover 规则）。
        // 它是 <button> 而不是"再点一次行"：点行是打开会话，两件事不能共用一个手势。
        if (row.pinAction !== null) {
          const action = row.pinAction;
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = 'adg-ps-pin';
          button.setAttribute('draggable', 'false');
          button.setAttribute('data-action', action);
          button.setAttribute('aria-label', row.pinLabel);
          // 方向必须从字形上看得出来：原生是「已置顶→实心钉、可置顶→空心钉」。
          button.appendChild(makeIcon(doc, action === ACTION_UNPIN ? ICON_PIN_FILL : ICON_PIN_OUTLINE, 14));
          button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (disposed) return;
            hideTip();
            // 把行节点一并交出去：写失败时要在这一行上给个看得见的回应。
            pin(row.id, action, element);
          });
          // 这里不挂 keydown：行上的处理器看到 event.target !== element 就放行，Enter / Space
          // 由浏览器合成一次 click 交给这颗按钮。全截 keydown 会把 Ctrl+K 这类全局快捷键掐死。
          element.appendChild(button);
        }
        // stopPropagation：我们的节点没有 React fiber，事件冒泡到 React 的根代理后会被
        // 归到最近的祖先 fiber（工作区分组/树根）上，可能触发它自己的处理。截在自己这里。
        element.addEventListener('click', event => {
          event.stopPropagation();
          if (!disposed) openSession(row.id, row.pinned);
        });
        element.addEventListener('keydown', event => {
          // 焦点在行里那颗图钉上时，Enter / Space 属于那颗按钮，不是「打开这个会话」。
          if (event.target !== element) return;
          // 带修饰键的组合不是本行的动作（原生 Rows 同样跳过）：Ctrl/⌘+Enter 之类要能照常冒泡。
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          if (!disposed) openSession(row.id, row.pinned);
        });
        element.addEventListener('contextmenu', event => {
          event.preventDefault();
          event.stopPropagation();
          if (!disposed) openContextMenu(event, row, element);
        });
        // 拖动排序：拿起这一行 → dragover 里实时搬动 DOM（见 rowsBox 的处理）→ 松手把新行序落本地。
        element.addEventListener('dragstart', event => {
          if (disposed) return;
          hideTip();
          dragging = element;
          dragMoved = false;
          element.setAttribute('data-adg-dragging', '');
          if (event.dataTransfer) {
            try {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', row.id);
            } catch (error) { /* 某些环境没有 dataTransfer：拖拽降级为不可用，不抛 */ }
          }
        });
        element.addEventListener('dragend', () => {
          if (dragging !== element) return;
          const moved = dragMoved;
          dragging = null;
          dragMoved = false;
          element.removeAttribute('data-adg-dragging');
          if (moved) persistDragOrder();
        });
        element.addEventListener('mouseenter', () => { armTip(element); });
        element.addEventListener('mouseleave', () => { hideTip(); });
        element.addEventListener('focus', () => { if (!byPointer) showTip(element); });
        element.addEventListener('blur', () => { hideTip(); });
        return element;
      }

      // ── 行右键菜单：标记已读 / 上移 / 下移 / 重命名 / 复制 Session ID ───────────
      // 注入的行没有 React fiber，原生那套 portal 菜单挂不到它上面，所以这里自建一张轻量
      // 浮层（role=menu）。五件事各走自己的入口：标记落本地并联动 dsm、上移下移改写本地顺序、
      // 重命名走宿主 sessions.using、复制走剪贴板；都不做乐观更新，成不成功由存储 / 宿主回报。
      let menu = null;
      let menuClose = null;
      let menuReturn = null;

      /** 关掉当前菜单并摘掉它挂的全局监听（重复调用安全）。 */
      function closeMenu() {
        if (menuClose === null) return;
        const dispose = menuClose;
        menuClose = null;
        dispose();
      }

      function menuItem(label, onActivate, disabled) {
        const item = doc.createElement('button');
        item.type = 'button';
        item.className = 'adg-ps-menu-item';
        item.setAttribute('role', 'menuitem');
        // 用 aria-disabled 而不是 disabled：不可用时仍能 Tab 进去（读屏也读得到），只是点了没反应，
        // 与原生菜单的「首项不能再上移 / 末项不能再下移」一致。
        if (disabled) item.setAttribute('aria-disabled', 'true');
        item.textContent = label;
        item.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          if (disabled) return;
          onActivate();
        });
        return item;
      }

      /** 贴着指针摆，四周各留 8 的边距，越界就往回收 —— 永远整张在视口里。 */
      function placeMenu(x, y) {
        const box = menu.getBoundingClientRect();
        const left = Math.max(8, Math.min(x, win.innerWidth - box.width - 8));
        const top = Math.max(8, Math.min(y, win.innerHeight - box.height - 8));
        menu.style.left = Math.round(left) + 'px';
        menu.style.top = Math.round(top) + 'px';
      }

      function openContextMenu(event, row, trigger) {
        closeMenu();
        hideTip();
        // 键盘（Shift+F10 / Menu 键）触发的 contextmenu 坐标恒为 0：退到触发行的矩形旁，别弹到视口左上角。
        menuReturn = (trigger && trigger.isConnected) ? trigger : null;
        const panel = doc.createElement('div');
        panel.className = 'adg-ps-menu';
        panel.setAttribute('role', 'menu');
        panel.setAttribute('data-adg-follow-menu', '');
        // 上移 / 下移要知道这一行在当前可见行序里的位置：state 就是本次渲染的 rows。
        const ordered = state === null ? [] : state.rows;
        const at = ordered.findIndex(entry => entry.id === row.id);
        const canUp = at > 0;
        const canDown = at >= 0 && at < ordered.length - 1;
        const items = [];
        items.push(menuItem(row.unread ? labels.markRead() : labels.markUnread(), () => {
          closeMenu();
          setUnread(row.id, !row.unread);
        }));
        items.push(menuItem(labels.moveUp(), () => {
          closeMenu();
          reorderVisible(row.id, -1);
        }, !canUp));
        items.push(menuItem(labels.moveDown(), () => {
          closeMenu();
          reorderVisible(row.id, 1);
        }, !canDown));
        items.push(menuItem(labels.locate(), () => {
          closeMenu();
          Promise.resolve(locate(row.id, trigger)).then(ok => {
            if (!ok) showToast(labels.locateFailed());
          }).catch(() => {
            showToast(labels.locateFailed());
          });
        }));
        items.push(menuItem(labels.rename(), () => {
          closeMenu();
          openRename(row);
        }));
        items.push(menuItem(labels.copyId(), () => {
          closeMenu();
          Promise.resolve(copyId(row.id)).then(ok => showToast(ok ? labels.copied() : labels.copyFailed()));
        }));
        for (const item of items) panel.appendChild(item);
        (doc.body || doc.documentElement).appendChild(panel);
        menu = panel;
        let menuX = event.clientX;
        let menuY = event.clientY;
        if (!menuX && !menuY && trigger && typeof trigger.getBoundingClientRect === 'function') {
          const rect = trigger.getBoundingClientRect();
          menuX = rect.left + 12;
          menuY = rect.bottom - 4;
        }
        placeMenu(menuX, menuY);
        const first = items[0];
        if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });

        const onDocDown = e => {
          if (menu !== null && (menu === e.target || menu.contains(e.target))) return;
          closeMenu();
        };
        const onKey = e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          e.stopPropagation();
          const at = items.indexOf(doc.activeElement);
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const next = items[(at + dir + items.length) % items.length];
          if (next && typeof next.focus === 'function') next.focus({ preventScroll: true });
        };
        const onDismiss = () => closeMenu();
        doc.addEventListener('mousedown', onDocDown, true);
        doc.addEventListener('keydown', onKey, true);
        win.addEventListener('scroll', onDismiss, true);
        win.addEventListener('resize', onDismiss);
        win.addEventListener('blur', onDismiss);
        menuClose = () => {
          doc.removeEventListener('mousedown', onDocDown, true);
          doc.removeEventListener('keydown', onKey, true);
          win.removeEventListener('scroll', onDismiss, true);
          win.removeEventListener('resize', onDismiss);
          win.removeEventListener('blur', onDismiss);
          const active = doc.activeElement;
          const inside = menu !== null && (menu === active || menu.contains(active));
          if (menu !== null) { menu.remove(); menu = null; }
          const back = menuReturn;
          menuReturn = null;
          // 关闭后把焦点还给触发行（否则按 Esc / 选完动作焦点落到 body，键盘用户迷路）。
          if (back && back.isConnected && typeof back.focus === 'function'
            && (inside || active === null || active === doc.body)) {
            back.focus({ preventScroll: true });
          }
        };
      }

      // ── 复制反馈：底部居中气泡，1.6s 自动消失（单例，新的顶掉旧的）─────────────────
      let toastNode = null;
      let toastTimer = 0;
      function showToast(text) {
        if (!text) return;
        if (toastNode !== null && toastNode.parentNode !== null) toastNode.remove();
        const node = doc.createElement('div');
        node.className = 'adg-ps-toast';
        node.setAttribute('role', 'status');
        node.setAttribute('data-adg-follow-toast', '');
        node.textContent = text;
        (doc.body || doc.documentElement).appendChild(node);
        toastNode = node;
        node.addEventListener('click', () => {
          if (toastTimer !== 0) { win.clearTimeout(toastTimer); toastTimer = 0; }
          if (toastNode !== null && toastNode.parentNode !== null) toastNode.remove();
          toastNode = null;
        });
        if (toastTimer !== 0) win.clearTimeout(toastTimer);
        toastTimer = win.setTimeout(() => {
          toastTimer = 0;
          if (toastNode !== null && toastNode.parentNode !== null) toastNode.remove();
          toastNode = null;
        }, 1600);
      }

      // ── 重命名弹窗：居中遮罩 + 输入框，确认后走宿主 sessions.using（和原生改名同一条路）──
      let modal = null;
      let modalKey = null;
      let renameReturn = null;
      function closeRename() {
        if (modal === null) return;
        const active = doc.activeElement;
        const inside = active !== null && active !== undefined && modal.contains(active);
        modal.remove();
        modal = null;
        if (modalKey !== null) { doc.removeEventListener('keydown', modalKey, true); modalKey = null; }
        // 关闭后把焦点还给打开弹窗的那一行（取消 / 保存成功都不该把键盘用户甩到 body）。
        const back = renameReturn;
        renameReturn = null;
        if (back && back.isConnected && typeof back.focus === 'function'
          && (inside || active === null || active === undefined || active === doc.body)) {
          back.focus({ preventScroll: true });
        }
      }
      function openRename(row) {
        closeRename();
        renameReturn = (doc.activeElement && doc.activeElement.isConnected) ? doc.activeElement : null;
        const backdrop = doc.createElement('div');
        backdrop.className = 'adg-ps-modal';
        backdrop.setAttribute('data-adg-follow-modal', '');
        const dialog = doc.createElement('div');
        dialog.className = 'adg-ps-modal-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        const title = doc.createElement('div');
        title.className = 'adg-ps-modal-title';
        title.id = 'adg-ps-rename-title-' + owner;
        title.textContent = labels.renameTitle();
        dialog.setAttribute('aria-labelledby', title.id);
        const input = doc.createElement('input');
        input.className = 'adg-ps-modal-input';
        input.type = 'text';
        // 预填**原始**标题（不是本地化后的「未命名」），否则确认就把会话真名改成了「未命名」。
        input.value = typeof row.rawTitle === 'string' ? row.rawTitle : row.title;
        input.setAttribute('placeholder', row.title);
        const error = doc.createElement('div');
        error.className = 'adg-ps-modal-error';
        error.hidden = true;
        const actions = doc.createElement('div');
        actions.className = 'adg-ps-modal-actions';
        const cancel = doc.createElement('button');
        cancel.type = 'button';
        cancel.className = 'adg-ps-modal-btn';
        cancel.textContent = labels.cancel();
        const save = doc.createElement('button');
        save.type = 'button';
        save.className = 'adg-ps-modal-btn adg-ps-modal-primary';
        save.textContent = labels.rename();
        let busy = false;
        const commit = () => {
          if (busy) return;
          const next = String(input.value || '').trim();
          if (next === '') return;
          busy = true;
          save.disabled = true;
          Promise.resolve(rename(row.id, next)).then(() => { closeRename(); }).catch(reason => {
            busy = false;
            save.disabled = false;
            error.hidden = false;
            error.textContent = (reason && reason.message) ? String(reason.message) : labels.renameFailed();
          });
        };
        cancel.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); closeRename(); });
        save.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); commit(); });
        input.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
        });
        backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) closeRename(); });
        actions.append(cancel, save);
        dialog.append(title, input, error, actions);
        backdrop.appendChild(dialog);
        (doc.body || doc.documentElement).appendChild(backdrop);
        modal = backdrop;
        const focusables = [input, cancel, save];
        modalKey = e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRename(); return; }
          if (e.key !== 'Tab') return;
          // 焦点陷阱：Tab / Shift+Tab 只在弹窗内的输入框与两个按钮间循环，不放穿到背景。
          const ring = focusables.filter(el => el && typeof el.focus === 'function' && !el.disabled);
          if (ring.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          const at = ring.indexOf(doc.activeElement);
          const next = ring[(at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length];
          if (next && typeof next.focus === 'function') next.focus({ preventScroll: true });
        };
        doc.addEventListener('keydown', modalKey, true);
        if (typeof input.focus === 'function') input.focus({ preventScroll: true });
        if (typeof input.select === 'function') input.select();
      }

      function buildSection() {
        // 「这个组是谁的」用属性记在自己身上：卸载时按它回收，不碰别人的。
        const box = doc.createElement('div');
        box.className = 'adg-ps-group';
        box.setAttribute('data-adg-follow-group', '');
        box.setAttribute('data-adg-follow-owner', owner);

        head = doc.createElement('div');
        head.className = 'adg-ps-head';
        head.setAttribute('role', 'treeitem');
        head.setAttribute('tabindex', '0');
        head.setAttribute(KEY_ATTR, GROUP_ROW_KEY);
        head.setAttribute('aria-expanded', 'true');

        const folder = doc.createElement('span');
        folder.className = 'adg-ps-slot adg-ps-folder';
        folder.appendChild(makeIcon(doc, ICON_FOLLOW, 16));
        const chevron = doc.createElement('span');
        chevron.className = 'adg-ps-slot adg-ps-chevron';
        chevron.appendChild(makeIcon(doc, ICON_ARROW, 14, 'adg-ps-arrow'));
        label = doc.createElement('span');
        label.className = 'adg-ps-label';
        head.append(folder, chevron, label);
        head.addEventListener('click', event => {
          event.stopPropagation();
          toggle();
        });
        head.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          toggle();
        });
        head.addEventListener('contextmenu', event => {
          event.preventDefault();
          event.stopPropagation();
        });

        rowsBox = doc.createElement('div');
        rowsBox.className = 'adg-ps-rows';
        // 拖拽排序：dragover 里把被拖的行实时搬到位（指针落在某行中点之上 → 插到它前面），
        // 松手在行的 dragend 里把新行序交给 apply 落本地并重画。
        rowsBox.addEventListener('dragover', event => {
          if (dragging === null || disposed) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          const next = rowAfterPointer(event.clientY);
          const kids = rowsBox.children;
          const from = Array.prototype.indexOf.call(kids, dragging);
          const currentNext = from >= 0 ? (kids[from + 1] || null) : null;
          if (next === currentNext) return;
          if (next === null) rowsBox.appendChild(dragging);
          else rowsBox.insertBefore(dragging, next);
          dragMoved = true;
        });
        rowsBox.addEventListener('drop', event => { if (dragging !== null) event.preventDefault(); });
        box.append(head, rowsBox);
        box.addEventListener('mousemove', event => { pointer = { x: event.clientX, y: event.clientY }; });
        return box;
      }

      function toggle() {
        if (disposed) return;
        const expanded = state === null ? true : state.expanded;
        onToggle(!expanded);
        refresh();
      }

      function render(next) {
        // 行的文案会随相对时间每分钟变一次，签名一变就整批重建；此时鼠标可能还停在
        // 原来那一行上（不会再有 mouseleave）。所以重建前记下这是哪一行的浮窗，
        // 重建后若指针 / 焦点仍在那一行，立刻接回去 —— 不然浮窗会每分钟闪一下。
        const keepTip = tipRowKey;
        // 焦点可能落在行上，也可能落在行里那颗图钉上（那颗按钮不带行键）—— 都按
        // "它所在的行"记账，重建后再原样还回去：落在按钮上的还回按钮，落在行上的还回行。
        const active = doc.activeElement;
        const activeRow = active !== null && rowsBox.contains(active) ? active.closest('[data-adg-follow-row]') : null;
        const keepKey = activeRow === null ? null : activeRow.getAttribute(KEY_ATTR);
        const keepPin = activeRow !== null && active !== null && active.closest('.adg-ps-pin') !== null;
        const keepIndex = activeRow === null ? -1 : Array.prototype.indexOf.call(rowsBox.children, activeRow);
        head.setAttribute('aria-expanded', next.expanded ? 'true' : 'false');
        label.textContent = next.group;
        const fragment = doc.createDocumentFragment();
        if (next.expanded) for (const row of next.rows) fragment.appendChild(buildRow(row));
        rowsBox.replaceChildren(fragment);
        if (activeRow !== null) {
          // 取消置顶会把这一行整行拿走 —— 那时按原位置落回同一高度的那一行，行也没了才回组头。
          const same = keepKey === null ? null : rowByKey(keepKey);
          const atIndex = keepIndex >= 0 && keepIndex < rowsBox.children.length ? rowsBox.children[keepIndex] : null;
          const target = same || atIndex || head;
          const into = same !== null && keepPin ? same.querySelector('.adg-ps-pin') : null;
          (into || target).focus({ preventScroll: true });
        }
        if (keepTip !== null) {
          // 行集合可能刚变过（取消置顶、归档），指针底下也许已经是另一行 —— 命中哪一行
          // 就接回哪一行；命中不在本组里才收起。不用 :hover：刚 replaceChildren 出来的
          // 节点要等下一次 hit-test 才认 hover，这里用自己记的位置当场做一次命中测试。
          const hit = pointer === null ? null : doc.elementFromPoint(pointer.x, pointer.y);
          const hitRow = hit === null ? null : hit.closest('[data-adg-follow-row]');
          const focused = rowByKey(keepTip);
          const hitTarget = hitRow !== null && rowsBox.contains(hitRow) ? hitRow : null;
          const focusTarget = focused !== null && doc.activeElement === focused ? focused : null;
          // 谁在驱动这一轮就听谁的：键盘进来时焦点优先，指针进来时命中优先。
          const target = byPointer ? hitTarget || focusTarget : focusTarget || hitTarget;
          if (target === null) hideTip();
          else showTip(target);
        }
      }

      function drop() {
        hideTip();
        if (section !== null) section.remove();
        section = null;
        head = null;
        rowsBox = null;
        label = null;
        state = null;
        signature = '';
      }

      function refresh() {
        if (disposed) return;
        // 拖动进行中不重建行：否则并发的一次状态 / 相对时间变化会让签名改变、整批 replaceChildren，
        // 把正在拖的节点换掉，这一次拖动就白拖了。松手后 dragend 会主动 reorder→repaint 补一次刷新。
        if (dragging !== null) return;
        styles.ensure();
        const next = read();
        const anchor = anchorHeader();
        const tree = anchor === null ? null : anchor.closest('[role="tree"]');
        // 没有原生工作区分组（rail 收起 / 搜索态 / 扁平模式）或一个成员都没有时，整组不出现。
        if (tree === null || next.rows.length === 0) {
          drop();
          return;
        }
        let rebuilt = false;
        if (section === null) {
          section = buildSection();
          rebuilt = true;
        }
        if (section.parentNode !== tree || tree.firstElementChild !== section) {
          tree.insertBefore(section, tree.firstElementChild);
        }
        const nextSignature = JSON.stringify(next);
        state = next;
        if (!rebuilt && nextSignature === signature) return;
        signature = nextSignature;
        render(next);
      }

      function schedule() {
        if (scheduled || disposed) return;
        scheduled = true;
        const run = () => { scheduled = false; refresh(); };
        if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run);
        else setTimeout(run, 16);
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        if (observer !== null) observer.disconnect();
        if (ticker !== 0) win.clearInterval(ticker);
        win.removeEventListener('scroll', realignTip, true);
        win.removeEventListener('resize', realignTip);
        doc.removeEventListener('pointerdown', markPointer, true);
        doc.removeEventListener('keydown', markKeyboard, true);
        closeMenu();
        closeRename();
        if (toastTimer !== 0) win.clearTimeout(toastTimer);
        if (toastNode !== null) { toastNode.remove(); toastNode = null; }
        drop();
        cancelTip();
        if (tip !== null) {
          tip.remove();
          tip = null;
        }
        for (const leftover of doc.querySelectorAll('[data-adg-follow-owner="' + owner + '"]')) leftover.remove();
        styles.remove();
      }

      return { refresh, dispose };
    }

    /**
     * 折叠状态：内存里先留一份（`null` = 还没读过存储）。读不到（隐私模式禁用存储）就当
     * 展开 —— 宁可多显示，不要莫名其妙空着；而**写**失败时仍然改这份内存值，这样折叠
     * 至少对本次打开有效（只靠存储的话，写失败会让「点组头」当场什么都不发生）。
     */
    let collapsedMemory = null;

    function storage() {
      try {
        return typeof window === 'undefined' ? null : window.localStorage;
      } catch (error) {
        return null;
      }
    }

    /** 从本地存储读一个字符串集合：坏 JSON / 非数组 / 存储不可用一律当空集，绝不抛。 */
    function readStoredSet(key) {
      const store = storage();
      if (store === null) return new Set();
      try {
        const raw = store.getItem(key);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
      } catch (error) {
        return new Set();
      }
    }

    /** 把集合写回本地存储；不可用时静默（标记只对本次打开有效，不制造异常）。 */
    function writeStoredSet(key, set) {
      const store = storage();
      if (store === null) return;
      try { store.setItem(key, JSON.stringify([...set])); } catch (error) { /* 隐私模式：忽略 */ }
    }

    /** 读本地显式顺序：坏 JSON / 非数组 / 存储不可用一律当空（= 用默认顺序），绝不抛。 */
    function readOrder() {
      const store = storage();
      if (store === null) return [];
      try {
        const raw = store.getItem(ORDER_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch (error) {
        return [];
      }
    }

    /** 写本地显式顺序；空数组等于没有顺序（删键），存储不可用时静默。 */
    function writeOrder(order) {
      const store = storage();
      if (store === null) return;
      try {
        if (!Array.isArray(order) || order.length === 0) store.removeItem(ORDER_KEY);
        else store.setItem(ORDER_KEY, JSON.stringify(order.map(String)));
      } catch (error) { /* 隐私模式：忽略 */ }
    }

    /**
     * 从宿主的会话记录里只读草稿：localStorage["dsh.conversation.<id>"] 的 JSON.draft 可以是
     * 旧版字符串，也可以是带 text / quotes 的快照。文本 trim 非空或 quotes 是非空数组才算有草稿；
     * 附件 / 引用列表本身不算文本。展示文本折叠空白为单空格并 trim；仅引用时值为空串。
     * 缺失 / 坏 JSON / 存储不可用都当没有草稿，绝不抛，也绝不写回或清掉这个键。
     */
    function readDrafts(ids) {
      const drafts = new Map();
      const store = storage();
      if (store === null || !ids) return drafts;
      for (const rawId of ids) {
        const id = String(rawId);
        try {
          const raw = store.getItem(DRAFT_KEY_PREFIX + id);
          if (!raw) continue;
          const record = JSON.parse(raw);
          if (!record || typeof record !== 'object') continue;
          const draft = record.draft;
          let text = '';
          let quotes = false;
          if (typeof draft === 'string') {
            text = draft;
          } else if (draft && typeof draft === 'object') {
            text = typeof draft.text === 'string' ? draft.text : '';
            quotes = Array.isArray(draft.quotes) && draft.quotes.length > 0;
          } else {
            continue;
          }
          if (text.trim() === '' && !quotes) continue;
          drafts.set(id, text.replace(/\s+/g, ' ').trim());
        } catch (error) { /* 坏 JSON / 存储读取失败：这个会话没有草稿 */ }
      }
      return drafts;
    }

    function readCollapsed() {
      if (collapsedMemory !== null) return collapsedMemory;
      const store = storage();
      let value = false;
      if (store !== null) {
        try { value = store.getItem(COLLAPSED_KEY) === '1'; } catch (error) { value = false; }
      }
      collapsedMemory = value;
      return value;
    }

    function writeCollapsed(collapsed) {
      collapsedMemory = collapsed;
      const store = storage();
      if (store === null) return;
      try {
        if (collapsed) store.setItem(COLLAPSED_KEY, '1');
        else store.removeItem(COLLAPSED_KEY);
      } catch (error) {
        // 存储不可用：折叠只对本次打开有效（内存值已经改过，所以点得动）。
      }
    }

    /**
     * 行首那颗状态指示：与 dsh 原生会话行同一套排序（待处理 > 运行中 > 子代理运行中 > 已完成），
     * 其余状态（idle）什么都不画 —— 原生也是把 idle 画成空格。
     */
    function statusOf(status, t) {
      if (!status) return null;
      const kind = pendingKind(status);
      if (kind !== null) return { state: 'warning', label: t(PENDING[kind]) };
      if (status.running) return { state: 'ongoing', label: t('status.running') };
      if (status.subagentRunning) {
        const one = status.subagentCount === 1;
        return {
          state: 'ongoing',
          label: t(one ? 'status.subagentsRunning.one' : 'status.subagentsRunning.other', { n: status.subagentCount }),
        };
      }
      if (status.completionUnread) return { state: 'done', label: t('status.completed') };
      return null;
    }

    /**
     * 右侧那一格其实是两段（原生也是两段，只是一直只填其中一段）：待处理时填紧凑标签，
     * 其余填相对时间。分开建节点是为了触屏 —— 没有 hover 的设备上原生只藏时间、**保留**
     * 待处理标签（Rows.module.css 里那条 :has(.timestamp)），合成一段就做不到。
     */
    function badgeText(status, t) {
      const kind = pendingKind(status);
      if (kind === null) return '';
      return t('status.compact.' + (kind === 'question' ? 'answer' : kind === 'plan-review' ? 'planReview' : 'approval'));
    }

    function timeText(row, now, t) {
      const ago = relativeTime(row.updatedAt, now);
      return ago.unit === 'now' ? t('time.now') : t('time.' + ago.unit, { n: ago.n });
    }

    /** 当前显示在主视图里的会话（与原生行的选中态同源：retainedBy.mainView > 0）。 */
    function mainViewSessionId(list) {
      if (!list || !list.byId || !Array.isArray(list.ids)) return null;
      for (const id of list.ids) {
        const summary = list.byId[id];
        if (summary && summary.retainedBy && summary.retainedBy.mainView > 0) return id;
      }
      return null;
    }

    function apply(ctx) {
      if (typeof document === 'undefined') return;
      const workspaces = ctx.get('workspaces');
      const sessions = ctx.get('sessions');
      const uiSession = ctx.get('uiSession');
      const layout = ctx.get('layout');
      const uiWorkspace = ctx.get('uiWorkspace');
      const locale = ctx.locale;
      const t = locale.bind('workspace');
      // 组名不在 dsh 的词表里（那边只有 row.pinned），自己注册一份；绑定的是同一个 LocaleFace。
      const own = locale.bind(LOCALE_NS);
      // 同一页面里可能同时活着两个实例（HMR / 重挂 / 探针），而 locale 对重复的 (ns, locale)
      // 是抛错的（"already has locale"）—— 那时退回 dsh 词表的 row.pinned 当组名，不让整组挂掉。
      let ownGroup = () => own('group');
      ctx.effect(() => {
        try {
          return locale.register(LOCALE_NS, DICT);
        } catch (error) {
          ownGroup = () => t('row.pinned');
          return undefined;
        }
      }, 'adg-pinned-sessions: 文案');
      const stops = [];
      let view = null;
      // 点开后暂留在关注列表里的会话，以及它是否已经出现在主视图里。
      // 点开一个会话会清掉它的「未读完成」（ui-session 的 isMain 判据），不这一手那行会在点下的
      // 同一刻消失；用户要的是「切到别的会话之前先留着」。
      let retained = null;
      let retainedSeen = false;
      let repaintTimer = 0;
      const repaint = () => { if (view !== null) view.refresh(); };
      /** 权限回调可能在 read() 里同步触发：重画推到下一拍，免得 refresh 套 refresh。 */
      const repaintLater = () => {
        if (repaintTimer !== 0) return;
        repaintTimer = window.setTimeout(() => { repaintTimer = 0; repaint(); }, 0);
      };
      const watch = source => {
        if (source && typeof source.subscribe === 'function') stops.push(source.subscribe(repaint));
      };
      // uiSession.sessionStatus 在 0.3.x 是「点服务」(uiSession.sessionStatus)：直接点属性会走
      // cordis 的 inject 守卫，抛 "cannot get property 'uiSession.sessionStatus' without inject"。
      // 改用 ctx.get 按全名取（不经守卫）；0.2.2 上它是 uiSession 的普通属性，ctx.get 取不到再
      // 退回属性（且只有当它确实是带 getSnapshot 的对象时才用），两版都不抛。
      let sessionStatus;
      let statusWatched = false;
      const resolveSessionStatus = () => {
        try {
          const dotted = ctx.get('uiSession.sessionStatus');
          if (dotted !== undefined) return dotted;
        } catch (error) { /* 名字不成立（0.2.2）：当作没有 */ }
        if (uiSession !== undefined) {
          try {
            const prop = uiSession.sessionStatus;
            if (prop !== undefined && typeof prop.getSnapshot === 'function') return prop;
          } catch (error) { /* 0.3.x：点属性会抛 without inject，忽略 */ }
        }
        return undefined;
      };
      const bindStatus = () => {
        if (sessionStatus === undefined) sessionStatus = resolveSessionStatus();
        if (sessionStatus !== undefined && !statusWatched) {
          watch(sessionStatus);
          statusWatched = true;
        }
      };
      /** 主视图里正在看的那个会话（与原生行选中态同一判据）；面板打开或拿不到时为 null。 */
      const currentSession = () => {
        const panel = layout === undefined ? null : layout.panelInfo.getSnapshot().activePanelId;
        return panel === null ? mainViewSessionId(sessions.list.getSnapshot()) : null;
      };

      // 手动「标记未读」= 面板自己的一份 ∪ dsh-sessions-manager 的那一份（只读镜像）。
      const readUnreadIds = () => {
        const ids = readStoredSet(UNREAD_KEY);
        for (const id of readStoredSet(DSM_UNREAD_KEY)) ids.add(id);
        return ids;
      };

      /**
       * 标记 / 取消「未读」。next=true 写自己那份（面板立刻见蓝点）；next=false 先清净两份。
       * 清 dsm 那份时优先点它挂在原生行上的蓝点（走它自己的开关，缓存 / 存储 / 重绘一起更新），
       * 点不到（行没渲染 / 插件不在）才退而直接删存储。全程容错，绝不影响面板自身。
       */
      function setUnread(id, next) {
        const mine = readStoredSet(UNREAD_KEY);
        if (next) {
          mine.add(id);
          writeStoredSet(UNREAD_KEY, mine);
        } else {
          mine.delete(id);
          writeStoredSet(UNREAD_KEY, mine);
          clearDsmUnread(id);
        }
        repaint();
      }

      function clearDsmUnread(id) {
        const theirs = readStoredSet(DSM_UNREAD_KEY);
        if (!theirs.has(id)) return;
        try {
          const nativeRow = document.querySelector('[data-row-key="' + SESSION_PREFIX + id + '"]');
          const dot = nativeRow === null ? null : nativeRow.querySelector('[data-dsm-dot]');
          if (dot !== null && typeof dot.click === 'function') { dot.click(); return; }
        } catch (error) { /* 结构对不上就退回删存储 */ }
        theirs.delete(id);
        writeStoredSet(DSM_UNREAD_KEY, theirs);
      }

      /**
       * 重命名：与原生 RenameForm 完全同一条路（`sessions.using(id, {source:'workspaceOperation'},
       * ref => ref.binding.session.rename(title))`）；拿不到 using 时退回同步的 sessions.rename。
       */
      function renameSession(id, title) {
        if (typeof sessions.using === 'function') {
          return Promise.resolve(sessions.using(id, { source: 'workspaceOperation' }, ref => ref.binding.session.rename(title)))
            .then(result => {
              if (result && result.ok === false) {
                throw new Error((result.error && result.error.message) || 'rename failed');
              }
            });
        }
        if (typeof sessions.rename === 'function') return Promise.resolve(sessions.rename(id, title));
        return Promise.reject(new Error('rename unavailable'));
      }

      /** 复制 Session ID：优先异步剪贴板；不可用就报 false，由面板给失败反馈。 */
      function copySessionId(id) {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(String(id)).then(() => true).catch(() => false);
          }
        } catch (error) { /* 落到 false */ }
        return Promise.resolve(false);
      }

      /**
       * 图钉的权限：与原生会话行走**同一个入口**（`uiSession.whenAccess(sessionId, action, …)`
       * —— 原生 PinSession 的 useSessionAccess 包的就是它）。原生那侧也是"已置顶问 unpin、
       * 未置顶问 pin"，两个动作名各问各的，所以这里按「会话 + 动作」记账：
       *   有结论「可以」→ 建按钮；没被授权 / 还不知道 → 不建（不造点不动的死按钮）。
       * 拿不到 uiSession.whenAccess（本机、没有远程访问服务）→ 放开，当本机用。
       * 每行只登记一次，行消失 / 换了方向时把过期的登记摘掉。
       */
      const pinAllowed = new Map();
      const pinStops = new Map();
      const pinKey = (sessionId, action) => sessionId + '|' + action;

      function trackPin(sessionId, action) {
        const key = pinKey(sessionId, action);
        if (pinStops.has(key) || pinAllowed.has(key)) return;
        const face = uiSession;
        if (face === undefined || typeof face.whenAccess !== 'function') {
          pinAllowed.set(key, true);
          return;
        }
        try {
          const stop = face.whenAccess(sessionId, action, () => {
            pinAllowed.set(key, true);
            repaintLater();
            return () => { pinAllowed.set(key, false); repaintLater(); };
          });
          pinStops.set(key, stop);
        } catch (error) {
          // `whenAccess` 抛 "requires the remoteAccess service" 时就是「本机没有远程访问服务」，
          // 与「本机使用」同义 —— 放开。别的异常意味着判定本身坏了：这时按**不行**处理（不建按钮），
          // 而不是造一颗点了没反应的死按钮。
          const text = String((error && error.message) || error || '');
          if (/remoteAccess/i.test(text)) {
            pinAllowed.set(key, true);
          } else {
            pinAllowed.set(key, false);
            console.warn('adg-pinned-sessions: whenAccess failed for ' + key, error);
          }
        }
      }

      function forgetPin(keep) {
        for (const [key, stop] of pinStops) {
          if (keep.has(key)) continue;
          stop();
          pinStops.delete(key);
          pinAllowed.delete(key);
        }
      }

      function read() {
        const snapshot = workspaces.list.getSnapshot();
        const list = sessions.list.getSnapshot();
        bindStatus();
        const statuses = sessionStatus === undefined ? undefined : sessionStatus.getSnapshot();
        const panel = layout === undefined ? null : layout.panelInfo.getSnapshot().activePanelId;
        const current = panel === null ? mainViewSessionId(list) : null;
        // 点开暂留：那一行还是主视图里这个会话就留着；换成别的会话（或它已经不可用）就放走。
        // retainedSeen 挡住「点了、但主视图还没切过去」那一拍，免得被误判成已经切走。
        if (retained !== null) {
          const summary = list && list.byId ? list.byId[retained] : undefined;
          const archivedIds = snapshot && Array.isArray(snapshot.archivedSessionIds) ? snapshot.archivedSessionIds : [];
          const archived = archivedIds.some(id => String(id) === retained);
          if (!summary || summary.blank || summary.origin === 'subagent' || archived) {
            retained = null;
            retainedSeen = false;
          } else if (current === retained) {
            retainedSeen = true;
          } else if (retainedSeen && current !== null) {
            retained = null;
            retainedSeen = false;
          }
        }
        const now = Date.now();
        const unreadIds = readUnreadIds();
        // 每次 refresh 只读一次宿主草稿：候选 = 置顶 ∪ 目录成员（缺 ids 时照 followMembers 回落
        // 到 byId 的键）∪ 点开暂留的那个；同一份 Map 交给 followMembers 与下面的行呈现。
        const candidates = new Set();
        for (const raw of (snapshot && snapshot.pinnedSessionIds) || []) candidates.add(String(raw));
        const listed = list ? (list.ids || Object.keys(list.byId || {})) : [];
        for (const raw of listed) candidates.add(String(raw));
        if (retained !== null) candidates.add(retained);
        const drafts = readDrafts(candidates);
        // 先算默认顺序（置顶段 + 活跃段，外加点开后暂留的那一行），再按用户本地保存的显式顺序叠加一层重排。
        const members = applyOrder(followMembers(list, snapshot, statuses, retained, drafts), readOrder());
        // 行消失（取消置顶 / 归档 / 状态被清掉）或者换了方向时，把过期的权限登记一起摘掉，
        // 不然会一直挂到页面刷新。
        const wanted = new Set();
        for (const row of members) wanted.add(pinKey(row.id, row.pinned ? ACTION_UNPIN : ACTION_PIN));
        forgetPin(wanted);
        return {
          group: ownGroup(),
          expanded: !readCollapsed(),
          rows: members.map(row => {
            const action = row.pinned ? ACTION_UNPIN : ACTION_PIN;
            trackPin(row.id, action);
            const status = effectiveStatus(statusFor(statuses, row.id), list.byId[row.id], row.subagentCount);
            const isUnread = unreadIds.has(row.id);
            // 行首只留一颗图标：真实状态 > 草稿铅笔 > 手动未读蓝点。手动未读只影响菜单与读屏补充，
            // 不改变成员资格或排序。
            let indicator = statusOf(status, t);
            if (indicator === null && row.draft) indicator = { state: 'draft', label: own('draft') };
            else if (indicator === null && isUnread) indicator = { state: 'unread', label: own('unread') };
            const workspaceName = row.workspace && row.workspace.title ? row.workspace.title : t('group.ungrouped');
            const draftTitle = row.blank && row.draft;
            const title = draftTitle
              ? (row.draftText !== '' ? row.draftText : own('newPrefix') + workspaceName)
              : (row.title === '' ? t('session.untitled') : row.title);
            const shortTitle = draftTitle && row.draftText !== '' && Array.from(row.draftText).length > 80
              ? Array.from(row.draftText).slice(0, 80).join('') + '…'
              : title;
            return {
              id: row.id,
              title,
              shortTitle,
              rawTitle: row.title,
              selected: row.id === current,
              pinned: row.pinned,
              pinnedLabel: t('row.pinned'),
              unread: isUnread,
              unreadLabel: isUnread && indicator.state !== 'unread' ? own('unread') : null,
              badge: badgeText(status, t),
              meta: timeText(row, now, t),
              status: indicator === null ? null : indicator.state,
              statusLabel: indicator === null ? null : indicator.label,
              workspace: row.workspace === null ? t('group.ungrouped') : row.workspace.title,
              path: row.workspace === null ? '' : row.workspace.path,
              pinAction: pinAllowed.get(pinKey(row.id, action)) === true ? action : null,
              pinLabel: t(action === ACTION_UNPIN ? 'menu.unpinSession' : 'menu.pinSession'),
            };
          }),
        };
      }

      /**
       * 「定位」：在侧边栏**原工作区**里把会话找出来 —— 展开它所属的分组（工作区树模式下连同
       * 折叠着的祖先一起逐层展开），需要时点分组自己的「显示更多」越过行数水位线，最后滚到那一行
       * 并给它 1.3s 高亮。**不打开会话**（点行才是打开）：定位只负责让用户看清它在哪。
       * 全程只走公开 DOM 契约（[data-sidebar-list-area] / [data-row-key] / [role=tree]）与宿主数据
       * （workspaces.list 的 sessionIds / path）；成功返回 true，找不到（rail 收起 / 搜索态 /
       * 结构不符）返回 false 由调用方给一句 toast —— 绝不抛。
       */
      async function locateSession(sessionId, trigger) {
        // 只在触发这一行所在的那个会话树座里找（万一将来有第二个会话面板，别定位到错的）；
        // trigger 已被换掉/脱离时退回全页第一个 [data-sidebar-list-area]。
        const scan = () => {
          const near = trigger && typeof trigger.closest === 'function' ? trigger.closest('[data-sidebar-list-area]') : null;
          const host = near !== null ? near : document.querySelector('[data-sidebar-list-area]');
          return host === null ? [] : host.querySelectorAll('[data-row-key]');
        };
        const keyOf = element => element.getAttribute('data-row-key');
        const findRow = () => {
          for (const element of scan()) if (keyOf(element) === SESSION_PREFIX + sessionId) return element;
          return null;
        };
        const findHeader = key => {
          for (const element of scan()) if (keyOf(element) === 'workspace:' + key) return element;
          return null;
        };
        const findOverflow = key => {
          for (const element of scan()) if (keyOf(element) === 'overflow:' + key) return element;
          return null;
        };
        // 滚到那一行并高亮：只加自己的属性 data-adg-reveal（样式见 STYLE），1.3s 后摘掉。
        const reveal = element => {
          if (typeof element.scrollIntoView === 'function') {
            try { element.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
            catch (error) { try { element.scrollIntoView(); } catch (ignored) { /* 极旧环境没有无参重载，忽略 */ } }
          }
          element.setAttribute('data-adg-reveal', '');
          window.setTimeout(() => {
            try { element.removeAttribute('data-adg-reveal'); } catch (ignored) { /* 行已被换掉 */ }
          }, 1300);
        };
        const snapshot = workspaces.list.getSnapshot();
        const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
        const keys = revealGroupPath(items, sessionId);
        if (keys.length === 0) return false;
        const ownerKey = keys[keys.length - 1];
        const wait = ms => new Promise(resolve => { window.setTimeout(resolve, ms); });
        for (let step = 0; step < 40; step += 1) {
          const row = findRow();
          if (row !== null) { reveal(row); return true; }
          const owner = findHeader(ownerKey);
          if (owner !== null) {
            // 所属分组已在 DOM：折起就展开它；展开后行还没出来，就点它自己的「显示更多」越过水位线。
            if (owner.getAttribute('aria-expanded') !== 'true') { owner.click(); await wait(60); continue; }
            const more = findOverflow(ownerKey);
            if (more !== null && more.getAttribute('aria-expanded') !== 'true') { more.click(); await wait(60); continue; }
            return false;
          }
          // 所属分组被折叠的祖先挡住了（工作区树模式）：从最外层还看得见的祖先逐层往下展开。
          let ancestor = null;
          for (let index = 0; index < keys.length - 1; index += 1) {
            const header = findHeader(keys[index]);
            if (header !== null && header.getAttribute('aria-expanded') !== 'true') { ancestor = header; break; }
          }
          if (ancestor === null) return false;
          ancestor.click();
          await wait(60);
        }
        const settled = findRow();
        if (settled !== null) { reveal(settled); return true; }
        return false;
      }

      view = mount({
        doc: document,
        read,
        openSession: (id, pinned) => {
          // 只因状态进来的行点开后会清掉未读完成：先把账记下来，切走前别让它走。
          // 置顶行本来就在列表里、不产生暂留 —— 它还是一道兜底：点完非置顶行紧接着点置顶行时，
          // 上一条暂留（那一拍主视图还没切过去，retainedSeen 还是 false）会因此当场收掉，
          // 不会永远挂在关注里。
          retained = pinned === true ? null : String(id);
          // 点的就是眼下正在看的这一行时不会产生任何状态通知，也就等不到「主视图切过去」那一拍：
          // 当场认下，否则这次暂留永远收不回来。
          retainedSeen = retained !== null && currentSession() === retained;
          uiWorkspace.openSession(id);
        },
        locate: locateSession,
        // 只有这一对写入口（就是原生那两颗按钮干的同一件事）。被宿主拒掉时：记一条 warn +
        // 在那一行上留 1.2 秒错误色（原生那边会弹自己的 toast，插件没有那个服务）。
        pin: (id, action, hostElement) => {
          const call = action === ACTION_UNPIN ? uiWorkspace.unpinSession(id) : uiWorkspace.pinSession(id);
          Promise.resolve(call).catch(reason => {
            console.warn('adg-pinned-sessions: ' + action + ' rejected', reason);
            markFailed(hostElement);
          });
        },
        onToggle: expanded => { writeCollapsed(!expanded); },
        setUnread,
        rename: renameSession,
        copyId: copySessionId,
        // 拖动 / 上移下移后的新顺序：只落本地偏好键，再重画（read() 下一轮会 applyOrder 叠上去）。
        reorder: ids => { writeOrder(ids); repaint(); },
        labels: {
          markRead: () => own('markRead'),
          markUnread: () => own('markUnread'),
          moveUp: () => own('moveUp'),
          moveDown: () => own('moveDown'),
          locate: () => own('locate'),
          locateFailed: () => own('locateFailed'),
          rename: () => t('rename'),
          copyId: () => t('menu.sessionId'),
          copied: () => t('toast.sessionIdCopied'),
          copyFailed: () => t('toast.sessionIdCopyFailed'),
          renameFailed: () => own('renameFailed'),
          renameTitle: () => t('rename.session.title'),
          cancel: () => t('cancel'),
        },
      });

      ctx.effect(() => {
        watch(workspaces.list);
        watch(sessions.list);
        // 文案是在 read() 时按当前语言取的，所以换语言只要重画一次，不必重启：
        // 订阅 locale 的 LocaleFace（它就是 ctx.locale，自带 getSnapshot/subscribe）。
        watch(locale);
        bindStatus();
        if (layout !== undefined) watch(layout.panelInfo);
        const onStorage = event => {
          const key = event && event.key;
          if (key === COLLAPSED_KEY || key === UNREAD_KEY || key === DSM_UNREAD_KEY || key === ORDER_KEY
            || key === null || (typeof key === 'string' && key.indexOf(DRAFT_KEY_PREFIX) === 0)) view.refresh();
        };
        window.addEventListener('storage', onStorage);
        repaint();
        return () => {
          window.removeEventListener('storage', onStorage);
          if (repaintTimer !== 0) window.clearTimeout(repaintTimer);
          for (const [key, stop] of pinStops) { stop(); pinStops.delete(key); }
          pinAllowed.clear();
          for (const stop of stops) stop();
          view.dispose();
        };
      }, 'adg-pinned-sessions: 关注目录');
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.mount = mount;
    exports.name = 'adg-pinned-sessions';
    exports.followMembers = followMembers;
    exports.applyOrder = applyOrder;
    exports.revealGroupPath = revealGroupPath;
    exports.statusRank = statusRank;
    exports.statusOf = statusOf;
    exports.effectiveStatus = effectiveStatus;
    exports.runningChildCount = runningChildCount;
    exports.relativeTime = relativeTime;
    return module.exports;
  },
});
