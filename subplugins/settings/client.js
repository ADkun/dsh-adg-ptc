/**
 * adg-settings — browser half.
 *
 * 一页把宿主的登记表（dsh-adg-ptc/subplugins/settings/lib/schema.mjs）原样画出来：宿主 GET 回报
 * `fields[]`（key / kind / group / default / 界），本文件按 kind 选控件（boolean → 开关，
 * string → 单行输入，integer → 数字输入，enum → 下拉，选项就是宿主回报的 `allowValues`）、
 * 按 group 聚卡片、按 `origin` 标出每一格来自哪一层。所以**加一项不需要动这里的逻辑**，
 * 只补 DICT 里的 `field.<键>.label` / `.hint`（enum 再多一条 `option.<键>.<值>`）。
 *
 * 值写在同源路由 `/api/adg-settings/settings`；宿主把文件落在用户根，读它的插件
 * （当前是 adg-notify）每次调用时重读 —— 保存后立即生效，不需要重启 dsh。
 *
 * 手写 ModuleLoader bundle：没有构建步骤，除 shell 已提供的 `react` 外无依赖；
 * 颜色全部走主题变量，切配色不会花。
 */
window.__ModuleLoader__.load({
  id: 'adg-settings',
  factory: require => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const { createElement: h, useCallback, useEffect, useState } = React;

    const NS = 'settings.adgSettings';
    const ROUTE = '/api/adg-settings/settings';
    const PANEL_ID = 'adg-settings';
    const inject = ['slots', 'locale'];

    /**
     * 页面文案。字段自己的两条按键名收在 `field.<键>.label` / `.hint` 下 ——
     * 「加一项」的第二处（第一处是宿主的登记表），没有第三处。
     */
    const DICT = {
      zh: {
        'meta.title': 'Adg 设置',
        'meta.description':
          'Adg 预设插件的用户可调项集中在这里：一张登记表驱动整页控件，保存后立即生效，不需要重启 dsh。',
        nav: 'Adg 设置',
        title: 'Adg 设置',
        subtitle:
          'Adg 预设插件的用户可调项集中在这里。改动保存在本插件的设置文件里，刷新后依然有效；保存后立即生效，不需要重启 dsh。',
        'group.notify': '通知',
        'field.notifyTitle.label': '通知默认标题',
        'field.notifyTitle.hint': '子代理调用 notify_user 时没写标题就用这句（出厂「DSH 通知」）。',
        'field.notifySound.label': '响提示音',
        'field.notifySound.hint': '关闭后通知静音弹出，只在屏幕上显示。',
        'field.notifyPersist.label': '通知常驻',
        'field.notifyPersist.hint': '开启时通知不自动消失，需要你自己关掉；关闭后约 8 秒自动消失。',
        'group.skillInject': '技能注入',
        'field.skillInjectPresets.label': '注入到哪些预设',
        'field.skillInjectPresets.hint':
          '只给勾选的这些预设会话启用技能注入。候选是当前已装的全部 preset（值是它的 id），以后新装一个也会出现在这里；出厂只勾 adg-ptc。全部取消勾选＝哪个预设都不注入。保存后新建的会话按新名单走，不需要重启 dsh（已经在跑的旧会话不补挂）。',
        'field.skillInjectEnabled.label': '启用注入',
        'field.skillInjectEnabled.hint':
          '注入总开关（出厂开启）。开启后，调度者与子代理按下面两组技能清单和「注入正文」取正文；关闭后整段为空，技能和自定义正文都不注入。保存后下一次请求生效。',
        'field.skillInjectSkillsShared.label': '统一注入（调度者＋子代理）',
        'field.skillInjectSkillsShared.hint':
          '出厂默认为空，所以默认不给任何子代理注入技能。加入本组的技能会同时注入调度者和全部子代理，组内按列表顺序取。调度者先收完本组，再收下面的「仅调度者注入」；同名技能同时出现在两组时以本组为准，另一组的重复项忽略，调度者只收一次。自定义正文永远排在最后。可留空。',
        'field.skillInjectSkillsMainOnly.label': '仅调度者注入',
        'field.skillInjectSkillsMainOnly.hint':
          '出厂默认依次为 agsi-elegance、agent-sediment。本组只注入调度者，任何子代理都收不到，也不受「正文也注入子代理」开关影响。组内按列表顺序追加在「统一注入」之后；与统一组同名的项忽略，不会重复注入。自定义正文仍排在最后。可留空。',
        'field.skillInjectText.label': '注入正文',
        'field.skillInjectText.hint':
          '可留空。与上面的两组技能清单相互独立：总开关开启时，即使两组都空，本段仍会注入。调度者的顺序固定为统一组技能 → 仅调度者组技能 → 本段；本段直接追加，不读文件。子代理只在下面的开关开启时才收到，且同样排在统一组技能之后。保存后下一次请求生效。',
        'field.skillInjectTextSubagent.label': '正文也注入子代理',
        'field.skillInjectTextSubagent.hint':
          '开启后，子代理也收到上面那段自定义正文，排在它收到的统一组技能之后；关闭时只有调度者收到（出厂默认）。本开关只管自定义正文：子代理是否收到统一组技能与本开关无关，仅调度者组始终不注入子代理。',
        'group.toolTimeout': '工具超时',
        'field.runCodeTimeoutSeconds.label': 'run_code 超时（秒）',
        'field.runCodeTimeoutSeconds.hint':
          '调度者与子代理调用 run_code 时的默认执行预算（秒，1–3600，出厂 300）。保存后下一次 run_code 生效，不需要重启 dsh；模型在单次调用里显式传的 timeoutMs 仍优先，但会被上限截断。',
        'group.harnessIdentity': '去除固定段',
        'field.harnessIdentityPresets.label': '对哪些预设生效',
        'field.harnessIdentityPresets.hint':
          '只对勾选的这些预设会话去掉系统提示词开头那三段平台固定话术（You are an AI agent… 一行、checkout 段、Web GUI 段）；出厂只勾 adg-ptc，全部取消＝哪个预设都不动。这个插件在每个会话创建那一刻判定一次，所以保存后新建的会话按新名单走，已经在跑的旧会话不受影响、也不补摘。',
        'field.harnessIdentitySectionExempt.label': '段过滤管理',
        'field.harnessIdentitySectionExempt.hint':
          '逐段决定「哪几段保留」：默认全部过滤（＝现状），勾选某段的「不过滤」即豁免它（fail-open，不遮蔽）。下面每段的原文预览来自当前全局段；受保护段（complete）永不被过滤。改动只对新建会话生效，已在跑的旧会话不受影响。',
        'field.harnessIdentityWordScrub.label': '品牌词替换（抹词）',
        'field.harnessIdentityWordScrub.hint':
          '开启后，把保留下来的系统提示词里出现的品牌指纹词（DeepSeek / DSH / 深度求索 等）换成中性说法，并去掉「当前实现路径 / Web GUI URL」两条值行（真实路径与网址本身也是指纹），避免第三方反代路由因客户端特征检测返回 HTTP 429 拦截。只对上面勾选的预设生效，每次组装现读现算、保存后立即生效。出厂开；关掉则这些文字原样保留。',
        'group.superPower': '超能',
        'field.superPowerShortcut.label': '超能快捷键',
        'field.superPowerShortcut.hint':
          '按这个组合键快捷开关当前会话的「超能」，等同于点输入框四周那圈光晕。默认 Ctrl+Alt+Shift+S；点「重新绑定」后按下新组合即可，点「恢复默认」回出厂值。保存后立即生效，不需要重启 dsh（已打开的会话下一次按键就用新绑定）。',
        'group.delegate': '子模型选择',
        'field.delegateModelSelection.label': '允许 delegate 选择子模型',
        'field.delegateModelSelection.hint':
          '开启后，调度者用 delegate 派子代理时可现选子模型（provider / model / reasoning_effort），可选范围来自「子智能体」设置里的「允许 Agent 为子智能体选择模型」白名单。出厂关闭：关闭时 delegate 只继承父模型，传了模型参数会报错。保存后下一次委派即生效，不需要重启 dsh。',
        shortcutRecord: '重新绑定',
        shortcutRecording: '按下新的组合键…（Esc 取消）',
        shortcutCancel: '取消录制',
        shortcutRestore: '恢复默认',
        errKeybinding: '「{label}」必须是一条快捷键（如 Ctrl+Alt+Shift+S，至少含一个修饰键 Ctrl/Alt/Shift/Meta）',
        sectionFilterWarn: 'complete 段受静态名单保护、永不被过滤；平台 assemble() 会丢弃 complete 标志，本页无法在运行时判定某段是否 complete，故对其余段请谨慎。',
        sectionFilterProtected: '受保护·不可过滤',
        sectionFilterExempt: '豁免·不过滤',
        sectionFilterFiltered: '过滤中',
        sectionFilterKeep: '不过滤',
        sectionFilterPreview: '原文预览',
        sectionFilterNoPreview: '（未能读取原文；以会话内实际提示词为准）',
        sectionFilterEmpty: '（没有可管理的固定段）',
        sectionFilterAllFiltered: '（全部过滤）',
        sectionFilterDescIdentity: '系统提示词开头那行「You are an AI agent…」',
        sectionFilterDescSource: 'checkout / 实现目录 说明段',
        sectionFilterDescWebSurface: 'Web GUI 说明段',
        errSectionList: '「{label}」最多 {max} 个段，每项最多 {maxLength} 个字符，且不能重复',
        errSectionName: '「{label}」里的段名「{item}」不合法：只能用小写字母、数字，段间用 . : - 连接',
        save: '保存',
        saving: '保存中…',
        saved: '已保存，立即生效（通知在下一次 notify_user、技能注入在下一次请求）',
        reset: '恢复默认',
        resetting: '恢复中…',
        resetDone: '已删除设置文件，回到插件配置与内置默认',
        current: '当前生效',
        sep: '：',
        on: '开',
        off: '关',
        from: '来自{source}',
        originStored: '设置文件',
        originConfigured: '插件配置',
        originDefault: '内置默认',
        fileLabel: '设置文件',
        fromStored: '以上来自设置文件，重启后仍然保留。',
        fromConfigured: '目前的值来自插件配置或内置默认，尚未写入设置文件。',
        unknown: '设置文件里有 {n} 个认不得的键（可能是旧版本留下的），本页不会动它们。',
        dropped: '设置文件里有 {n} 个不合法的值被忽略，宿主日志里有明细。',
        note: '这些项只影响本仓库第一方子插件的行为，保存后立即生效，不需要重启。',
        skillInjectTextPlaceholder: '留空＝不追加自定义正文，也不读取任何技能文件',
        emptyValue: '（空，跟随默认）',
        errText: '「{label}」不能为空，且最多 {max} 个字符',
        errInt: '「{label}」必须是 {min}–{max} 之间的整数',
        errEnum: '「{label}」只能从下拉里选一个值',
        errSkillList: '「{label}」最多 {max} 个技能，每项最多 {maxLength} 个字符，且不能重复',
        errPresetList: '「{label}」最多 {max} 个预设，每项最多 {maxLength} 个字符，且不能重复',
        skillAdd: '添加',
        skillPick: '选一个技能添加…',
        skillRemove: '移除',
        skillUp: '上移',
        skillDown: '下移',
        skillEmpty: '（本组为空，不追加技能）',
        presetAdd: '添加',
        presetPick: '选一个预设添加…',
        presetRemove: '移除',
        presetUp: '上移',
        presetDown: '下移',
        presetEmpty: '（还没有预设，哪个预设都不生效）',
        loading: '正在读取…',
        failed: '读取失败，无法连接插件后端',
        retry: '重试',
        expand: '放大',
        collapse: '收起',
      },
      en: {
        'meta.title': 'Adg settings',
        'meta.description':
          'Every user-facing option of the Adg preset plugins lives here: one registry drives the whole page, and saving takes effect immediately without restarting dsh.',
        nav: 'Adg settings',
        title: 'Adg settings',
        subtitle:
          'Every user-facing option of the Adg preset plugins lives here. Changes are stored in this plugin’s settings file and survive a refresh; they take effect immediately without restarting dsh.',
        'group.notify': 'Notifications',
        'field.notifyTitle.label': 'Default notification title',
        'field.notifyTitle.hint':
          'Used when a subagent calls notify_user without a title (ships as “DSH 通知”).',
        'field.notifySound.label': 'Play a sound',
        'field.notifySound.hint': 'When off, notifications pop up silently.',
        'field.notifyPersist.label': 'Keep the notification on screen',
        'field.notifyPersist.hint':
          'When on, the toast stays until you dismiss it; when off it disappears after about 8 seconds.',
        'group.skillInject': 'Skill injection',
        'field.skillInjectPresets.label': 'Inject into which presets',
        'field.skillInjectPresets.hint':
          'Only conversations of the checked presets get skill injection. The candidates are every preset installed right now (the value is its id), so a newly installed preset shows up here too; ships with adg-ptc checked. Uncheck everything = no preset gets it. After saving, new conversations follow the new list without restarting dsh (conversations already running are not retrofitted).',
        'field.skillInjectEnabled.label': 'Enable injection',
        'field.skillInjectEnabled.hint':
          'Master switch for injection (on by default). When on, the scheduler and subagents receive text from the two skill lists and the “Injected text” below; when off, the whole section is empty — neither skills nor custom text is injected. Applies from the next request.',
        'field.skillInjectSkillsShared.label': 'Shared injection (scheduler + subagents)',
        'field.skillInjectSkillsShared.hint':
          'Ships empty, so by default no skill is injected into any subagent. Skills added to this group are injected into both the scheduler and every subagent, in list order. The scheduler reads this group first, then “Scheduler-only injection”; if the same skill appears in both groups, this group wins, the duplicate in the other group is ignored, and the scheduler receives it only once. Custom text always comes last. May be empty.',
        'field.skillInjectSkillsMainOnly.label': 'Scheduler-only injection',
        'field.skillInjectSkillsMainOnly.hint':
          'Ships with agsi-elegance, then agent-sediment, in that order. This group is injected into the scheduler only; no subagent ever receives it, and the “Also inject text into subagents” toggle does not affect it. Appended in list order after “Shared injection”; an item also present in the shared group is ignored here, so nothing is injected twice. Custom text still comes last. May be empty.',
        'field.skillInjectText.label': 'Injected text',
        'field.skillInjectText.hint':
          'May be empty. Independent of the two skill lists: while the master switch is on, this text is injected even if both lists are empty. The scheduler order is always shared-group skills → scheduler-only skills → this text; it is appended directly without reading a file. Subagents receive it only when the toggle below is on, also after their shared-group skills. Applies from the next request.',
        'field.skillInjectTextSubagent.label': 'Also inject text into subagents',
        'field.skillInjectTextSubagent.hint':
          'When on, subagents also receive the custom text above, after their shared-group skills; when off, only the scheduler receives it (the default). This toggle controls custom text only: whether subagents receive the skills listed in the shared group is unaffected, and scheduler-only skills never go to them.',
        'group.toolTimeout': 'Tool timeout',
        'field.runCodeTimeoutSeconds.label': 'run_code timeout (seconds)',
        'field.runCodeTimeoutSeconds.hint':
          'Default execution budget (seconds, 1–3600, ships as 300) when the scheduler or a subagent calls run_code. Applies from the next run_code without restarting dsh; an explicit per-call timeoutMs still wins but is capped by the maximum.',
        'group.harnessIdentity': 'Remove fixed sections',
        'field.harnessIdentityPresets.label': 'Applies to which presets',
        'field.harnessIdentityPresets.hint':
          'Only conversations of the checked presets lose the three fixed lines the platform puts at the top of the system prompt (the “You are an AI agent…” line, the checkout section, the Web GUI section); ships with adg-ptc checked, uncheck everything = leave every preset alone. The plugin decides once when a conversation is created, so after saving, new conversations follow the new list while ones already running are left as they are.',
        'field.harnessIdentitySectionExempt.label': 'Per-section filtering',
        'field.harnessIdentitySectionExempt.hint':
          'Decide section by section which of the fixed sections to keep: all are filtered by default (= current behaviour); ticking “Keep” exempts one (fail-open, not shadowed). The preview below is the current global text; protected (complete) sections are never filtered. Changes apply to new conversations only.',
        'field.harnessIdentityWordScrub.label': 'Brand word scrub',
        'field.harnessIdentityWordScrub.hint':
          'When on, brand fingerprint words (DeepSeek / DSH / etc.) in the retained system prompt are replaced with neutral wording, and the two "current implementation path / Web GUI URL" value lines are dropped (the real path and URL are fingerprints too), helping avoid HTTP 429 blocks from third-party proxy routes that fingerprint the client. Applies only to the presets ticked above; evaluated on every assembly, so it takes effect right after saving. On by default; turn off to leave that text untouched.',
        'group.superPower': 'Super power',
        'field.superPowerShortcut.label': 'Super-power shortcut',
        'field.superPowerShortcut.hint':
          'Press this combination to toggle “super power” for the current conversation — the same as clicking the ring around the composer. Default Ctrl+Alt+Shift+S; click “Re-bind” then press a new combination, or “Restore default”. Applies immediately after saving, no dsh restart (open conversations pick up the new binding on the next keypress).',
        'group.delegate': 'Subagent model selection',
        'field.delegateModelSelection.label': 'Let delegate choose a subagent model',
        'field.delegateModelSelection.hint':
          'When on, the scheduler can pick a submodel (provider / model / reasoning_effort) when it calls delegate; the allowed routes come from the “Allow Agents to select a subagent model” allowlist in the Subagent settings. Off by default: when off, delegate just inherits the parent model and passing model fields errors. Applies from the next delegation without restarting dsh.',
        shortcutRecord: 'Re-bind',
        shortcutRecording: 'Press the new combination… (Esc to cancel)',
        shortcutCancel: 'Stop recording',
        shortcutRestore: 'Restore default',
        errKeybinding: '“{label}” must be a key combination like Ctrl+Alt+Shift+S (at least one of Ctrl/Alt/Shift/Meta plus a key)',
        sectionFilterWarn: 'Protected (complete) sections are never filtered. Because the platform’s assemble() drops the complete flag, this page cannot tell at runtime whether a section is complete — so be careful with the others.',
        sectionFilterProtected: 'Protected · cannot be filtered',
        sectionFilterExempt: 'Exempt · kept',
        sectionFilterFiltered: 'Filtered',
        sectionFilterKeep: 'Keep',
        sectionFilterPreview: 'Original text',
        sectionFilterNoPreview: '(original text unavailable here; see the live prompt)',
        sectionFilterEmpty: '(no fixed sections to manage)',
        sectionFilterAllFiltered: '(all filtered)',
        sectionFilterDescIdentity: 'The opening “You are an AI agent…” line',
        sectionFilterDescSource: 'The checkout / implementation-checkout paragraph',
        sectionFilterDescWebSurface: 'The Web GUI paragraph',
        errSectionList: '“{label}” allows at most {max} sections, each up to {maxLength} characters, with no duplicates',
        errSectionName: '“{label}” has an invalid section name “{item}”: use lowercase letters and digits, joined by . : -',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved; live immediately (notifications on the next notify_user, skill injection on the next request)',
        reset: 'Restore defaults',
        resetting: 'Restoring…',
        resetDone: 'The settings file is gone; the plugin Config and built-in defaults are back',
        current: 'In effect',
        sep: ': ',
        on: 'on',
        off: 'off',
        from: 'from {source}',
        originStored: 'the settings file',
        originConfigured: 'the plugin Config',
        originDefault: 'the built-in default',
        fileLabel: 'Settings file',
        fromStored: 'These come from the settings file and survive a restart.',
        fromConfigured: 'Nothing saved here yet; the plugin Config or the built-in defaults are in use.',
        unknown: 'The settings file has {n} key(s) this page does not know (an older version may have left them); nothing here touches them.',
        dropped: 'The settings file had {n} invalid value(s) that were ignored; the host log names them.',
        note: 'These options only affect this repository’s first-party plugins; saving takes effect immediately, with no restart.',
        skillInjectTextPlaceholder: 'Leave empty to add no custom text; no skill file is read',
        emptyValue: '(empty — follows the default)',
        errText: '“{label}” cannot be empty and takes at most {max} characters',
        errInt: '“{label}” must be an integer between {min} and {max}',
        errEnum: '“{label}” must be one of the values listed',
        errSkillList: '“{label}” allows at most {max} skills, each up to {maxLength} characters, with no duplicates',
        errPresetList: '“{label}” allows at most {max} presets, each up to {maxLength} characters, with no duplicates',
        skillAdd: 'Add',
        skillPick: 'Pick a skill to add…',
        skillRemove: 'Remove',
        skillUp: 'Move up',
        skillDown: 'Move down',
        skillEmpty: '(this group is empty — it adds no skills)',
        presetAdd: 'Add',
        presetPick: 'Pick a preset to add…',
        presetRemove: 'Remove',
        presetUp: 'Move up',
        presetDown: 'Move down',
        presetEmpty: '(no presets yet — nothing takes effect)',
        loading: 'Reading…',
        failed: 'Could not reach the plugin backend',
        retry: 'Retry',
        expand: 'Expand',
       collapse: 'Collapse',
      },
      ja: {
        'meta.title': 'Adg 設定',
        'meta.description':
          'Adg プリセットプラグインのユーザー調整項目はここにまとめています。1つの登録表が画面全体を駆動し、保存すると dsh を再起動せずに即時反映されます。',
        nav: 'Adg 設定',
        title: 'Adg 設定',
        subtitle:
          'Adg プリセットプラグインのユーザー調整項目はここにまとめています。変更は本プラグインの設定ファイルに保存され、画面更新後も保持されます。保存すると dsh を再起動せずに即時反映されます。',
        'group.notify': '通知',
        'field.notifyTitle.label': '通知の既定タイトル',
        'field.notifyTitle.hint': 'サブエージェントが notify_user をタイトルなしで呼んだ際に使われます（既定「DSH 通知」）。',
        'field.notifySound.label': '通知音を鳴らす',
        'field.notifySound.hint': 'オフにすると通知は無音で表示されます。',
        'field.notifyPersist.label': '通知を画面に残す',
        'field.notifyPersist.hint': 'オンにすると手動で閉じるまで消えません。オフでは約8秒で自動的に消えます。',
        'group.skillInject': 'スキル注入',
        'field.skillInjectPresets.label': 'どのプリセットへ注入するか',
        'field.skillInjectPresets.hint':
          'チェックしたプリセットのセッションだけにスキルを注入します。候補は現在インストール済みの全プリセット（値はその id）で、後から追加されたプリセットも表示されます。既定は adg-ptc のみ。すべて解除するとどのプリセットにも注入しません。保存後、新規セッションは新しい一覧に従います（dsh の再起動不要、実行中の旧セッションは変更されません）。',
        'field.skillInjectEnabled.label': '注入を有効化',
        'field.skillInjectEnabled.hint':
          '注入のマスタースイッチ（既定オン）。オン時はスケジューラーとサブエージェントが下の2つのスキル一覧と「注入正文」から本文を受け取ります。オフ時は対象セクション全体が空になり、スキルもカスタム本文も注入されません。次のリクエストから反映されます。',
        'field.skillInjectSkillsShared.label': '共通注入（スケジューラー＋サブエージェント）',
        'field.skillInjectSkillsShared.hint':
          '既定は空のため、初期状態ではどのサブエージェントにもスキルを注入しません。このグループのスキルはスケジューラーと全サブエージェントへ一覧順に注入されます。スケジューラーはまずこのグループ、次に「スケジューラーのみ注入」を読み込みます。両方に同じスキルがある場合はこのグループが優先され、重複は無視されます。カスタム本文は常に最後に付きます。空にしてもかまいません。',
        'field.skillInjectSkillsMainOnly.label': 'スケジューラーのみ注入',
        'field.skillInjectSkillsMainOnly.hint':
          '既定は agsi-elegance、次いで agent-sediment の順です。このグループはスケジューラー専用で、サブエージェントには渡らず、「本文もサブエージェントへ注入」の設定にも影響されません。「共通注入」の後に一覧順で追加され、共通グループと同名の項目は無視されます。カスタム本文は最後に付きます。空にしてもかまいません。',
        'field.skillInjectText.label': '注入正文',
        'field.skillInjectText.hint':
          '空にできます。上の2つのスキル一覧とは独立しており、マスタースイッチがオンなら両一覧が空でもこの本文は注入されます。スケジューラーの順序は固定で「共通グループのスキル → スケジューラー専用スキル → この本文」です。本文はファイルを読まず直接追加されます。サブエージェントへは下のスイッチがオンのときだけ、共通グループのスキルの後に届きます。次のリクエストから反映されます。',
        'field.skillInjectTextSubagent.label': '本文もサブエージェントへ注入',
        'field.skillInjectTextSubagent.hint':
          'オンにすると、上のカスタム本文がサブエージェントにも共通グループのスキルの後に届きます。オフではスケジューラーのみが受け取ります（既定）。このスイッチはカスタム本文だけを対象とし、サブエージェントが共通グループのスキルを受け取るかどうかには関係しません。スケジューラー専用スキルは常にサブエージェントへ渡りません。',
        'group.toolTimeout': 'ツールのタイムアウト',
        'field.runCodeTimeoutSeconds.label': 'run_code タイムアウト（秒）',
        'field.runCodeTimeoutSeconds.hint':
          'スケジューラーやサブエージェントが run_code を呼ぶ際の既定実行予算（秒、1–3600、既定 300）です。保存後、次の run_code から反映され、dsh の再起動は不要です。呼び出し時に明示された timeoutMs が優先されますが上限で切り詰められます。',
        'group.harnessIdentity': '固定セクションの除去',
        'field.harnessIdentityPresets.label': 'どのプリセットに適用するか',
        'field.harnessIdentityPresets.hint':
          'チェックしたプリセットのセッションだけ、システムプロンプト先頭の3つの固定文言（You are an AI agent… の1行、checkout セクション、Web GUI セクション）を除去します。既定は adg-ptc のみ、全解除でどのプリセットも変更しません。判定はセッション作成時に1回だけ行うため、保存後は新規セッションが新しい一覧に従い、実行中の旧セッションは影響を受けず後から除去もされません。',
        'field.harnessIdentitySectionExempt.label': 'セクション別フィルタ管理',
        'field.harnessIdentitySectionExempt.hint':
          'セクションごとに「残すか」を決めます。既定はすべてフィルタ（＝現状）で、対象セクションの「フィルタしない」をチェックすると免除されます（fail-open、シャドウしません）。以下の原文プレビューは現在のグローバルセクションから取得します。保護済み（complete）セクションは決してフィルタされません。変更は新規セッションのみに適用されます。',
        'field.harnessIdentityWordScrub.label': 'ブランド語の置換（抹消）',
        'field.harnessIdentityWordScrub.hint':
          'オンにすると、残ったシステムプロンプト内のブランド指紋語（DeepSeek / DSH / 深度求索 等）を中立な表現に置き換え、「現在の実装パス / Web GUI URL」の2つの値行を除去します（実パスと URL 自体も指紋です）。これにより、クライアント指紋検出で HTTP 429 を返すサードパーティのプロキシ経路を回避できます。上のチェック済みプリセットのみに適用され、毎回の組立時に即時計算するため保存直後から反映されます。既定はオン。オフにするとこれらの文字はそのまま残ります。',
        'group.superPower': 'スーパーパワー',
        'field.superPowerShortcut.label': 'スーパーパワーのショートカット',
        'field.superPowerShortcut.hint':
          'このキー組み合わせで現在のセッションの「スーパーパワー」を切り替えます。入力欄の周囲のリングをクリックするのと同じです。既定は Ctrl+Alt+Shift+S。「再バインド」を押して新しい組み合わせを入力するか、「既定に戻す」で工場出荷値に戻せます。保存直後から反映され、dsh の再起動は不要です（開いているセッションも次のキー入力から新バインドを使用）。',
        'group.delegate': 'サブモデル選択',
        'field.delegateModelSelection.label': 'delegate にサブモデルの選択を許可',
        'field.delegateModelSelection.hint':
          'オンにすると、スケジューラーが delegate でサブエージェントを起動する際にサブモデル（provider / model / reasoning_effort）を選べます。選べる範囲は「サブエージェント」設定の「Agent にサブモデル選択を許可」ホワイトリストによります。既定はオフで、オフ時は delegate は親モデルを継承するだけであり、モデル引数を渡すとエラーになります。保存後の次の委派から反映され、dsh の再起動は不要です。',
        shortcutRecord: '再バインド',
        shortcutRecording: '新しい組み合わせを押してください…（Esc でキャンセル）',
        shortcutCancel: '記録を中止',
        shortcutRestore: '既定に戻す',
        errKeybinding: '「{label}」は Ctrl+Alt+Shift+S のようなショートカットである必要があります（Ctrl/Alt/Shift/Meta のいずれか1つ以上とキーの組み合わせ）',
        sectionFilterWarn: '保護済み（complete）セクションは決してフィルタされません。ホストの assemble() が complete フラグを落とすため、この画面では実行時に各セクションが complete か判定できません。他のセクションは慎重に操作してください。',
        sectionFilterProtected: '保護済み・フィルタ不可',
        sectionFilterExempt: '免除・残す',
        sectionFilterFiltered: 'フィルタ中',
        sectionFilterKeep: 'フィルタしない',
        sectionFilterPreview: '原文プレビュー',
        sectionFilterNoPreview: '（原文を読み込めませんでした。実際のセッション内プロンプトを参照してください）',
        sectionFilterEmpty: '（管理対象の固定セクションがありません）',
        sectionFilterAllFiltered: '（すべてフィルタ）',
        sectionFilterDescIdentity: '先頭の「You are an AI agent…」の1行',
        sectionFilterDescSource: 'checkout / 実装ディレクトリの説明セクション',
        sectionFilterDescWebSurface: 'Web GUI の説明セクション',
        errSectionList: '「{label}」は最大 {max} 個のセクション、各 {maxLength} 文字以内で、重複はできません',
        errSectionName: '「{label}」内のセクション名「{item}」が不正です。小文字英数字と . : - のみ使用できます',
        save: '保存',
        saving: '保存中…',
        saved: '保存しました。即時反映されます（通知は次の notify_user、スキル注入は次のリクエスト）',
        reset: '既定に戻す',
        resetting: '復元中…',
        resetDone: '設定ファイルを削除し、プラグイン設定と内蔵既定値に戻しました',
        current: '適用中',
        sep: '：',
        on: 'オン',
        off: 'オフ',
        from: '{source} から',
        originStored: '設定ファイル',
        originConfigured: 'プラグイン設定',
        originDefault: '内蔵既定',
        fileLabel: '設定ファイル',
        fromStored: '上記は設定ファイルの内容で、再起動後も保持されます。',
        fromConfigured: '現在の値はプラグイン設定または内蔵既定で、設定ファイルにはまだ書き込まれていません。',
        unknown: '設定ファイルにこの画面が認識できないキーが {n} 個あります（旧バージョンの名残の可能性）。この画面では変更しません。',
        dropped: '設定ファイルの不正な値 {n} 個を無視しました。詳細はホストログに記録されています。',
        note: 'これらの項目は本リポジトリのファーストパーティ製サブプラグインの動作のみに影響します。保存後、再起動なしで即時反映されます。',
        skillInjectTextPlaceholder: '空＝カスタム本文を追加せず、スキルファイルも読みません',
        emptyValue: '（空＝既定に従う）',
        errText: '「{label}」は空にできず、最大 {max} 文字です',
        errInt: '「{label}」は {min}〜{max} の整数でなければなりません',
        errEnum: '「{label}」は一覧に表示された値から1つ選んでください',
        errSkillList: '「{label}」は最大 {max} 個のスキル、各 {maxLength} 文字以内で、重複はできません',
        errPresetList: '「{label}」は最大 {max} 個のプリセット、各 {maxLength} 文字以内で、重複はできません',
        skillAdd: '追加',
        skillPick: '追加するスキルを選ぶ…',
        skillRemove: '削除',
        skillUp: '上へ',
        skillDown: '下へ',
        skillEmpty: '（このグループは空で、スキルを追加しません）',
        presetAdd: '追加',
        presetPick: '追加するプリセットを選ぶ…',
        presetRemove: '削除',
        presetUp: '上へ',
        presetDown: '下へ',
        presetEmpty: '（プリセットがまだなく、どのプリセットにも適用されません）',
        loading: '読み込み中…',
        failed: '読み込みに失敗しました。プラグインのバックエンドに接続できません',
        retry: '再試行',
        expand: '拡大',
        collapse: '折りたたむ',
      },
    };

    const STYLE = [
      '.as_root{display:flex;flex-direction:column;gap:16px;max-width:860px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary)}',
      '.as_page{box-sizing:border-box;height:100%;overflow:auto;padding:22px 26px}',
      '.as_head{display:flex;flex-direction:column;gap:6px}',
      '.as_title{margin:0;font-size:15px;font-weight:650}',
      '.as_sub{margin:0;font-size:12.5px;color:var(--dsw-alias-label-secondary);max-width:66ch}',
      '.as_card{display:flex;flex-direction:column;gap:12px;padding:14px 15px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
      '.as_label{font-size:12px;font-weight:600}',
      '.as_opt{display:flex;align-items:flex-start;gap:12px}',
      '.as_switch{position:relative;display:inline-flex;flex:0 0 auto;width:36px;height:20px;margin-top:1px;cursor:pointer}',
      '.as_switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}',
      '.as_track{pointer-events:none;position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);transition:background .15s ease,border-color .15s ease}',
      '.as_knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background .15s ease}',
      '.as_switch input:checked+.as_track{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.as_switch input:checked+.as_track .as_knob{transform:translateX(16px);background:var(--dsw-alias-bg-base)}',
      '.as_switch input:focus-visible+.as_track{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.as_switch input:disabled+.as_track{opacity:.5}',
      '.as_select{font:inherit;font-size:12.5px;box-sizing:border-box;width:100%;max-width:420px;padding:6px 9px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.as_select:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.as_select:disabled{opacity:.45;cursor:default}',
      '.as_optText{display:flex;flex-direction:column;gap:7px;min-width:0}',
      '.as_optLabel{font-size:12.5px;font-weight:600}',
      '.as_field{display:flex;flex-direction:column;gap:6px}',
      '.as_fieldLabel{font-size:12.5px;font-weight:600}',
      '.as_input{font:inherit;font-size:12.5px;box-sizing:border-box;width:100%;max-width:420px;padding:6px 9px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.as_input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.as_input:disabled{opacity:.45}',
      '.as_inputBad{border-color:var(--dsw-alias-state-error-primary)}',
      '.as_keyRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.as_keycap{font:inherit;font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:6px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);min-width:120px;text-align:center}',
      '.as_textarea{font:inherit;font-size:12.5px;box-sizing:border-box;width:100%;min-height:220px;padding:8px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);resize:vertical;line-height:1.5}',
      '.as_textareaTall{min-height:52vh}',
      '.as_textBar{display:flex;align-items:center;gap:8px}',
      '.as_counter{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.as_textarea:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.as_textarea:disabled{opacity:.45}',
      '.as_hint{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.as_actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.as_btn{font:inherit;font-size:12px;padding:6px 14px;border-radius:9px;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);cursor:pointer}',
      '.as_btn:disabled{opacity:.55;cursor:default}',
      '.as_btnGhost{font:inherit;font-size:12px;padding:6px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.as_btnGhost:disabled{opacity:.55;cursor:default}',
      '.as_state{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border-radius:11px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:12px}',
      '.as_stateTitle{font-size:12px;font-weight:600}',
      '.as_stateRow b{font-variant-numeric:tabular-nums}',
      '.as_pathRow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.as_path{font-size:11.5px;padding:3px 7px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.as_note{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.as_ok{color:var(--dsw-alias-state-success-primary)}',
      '.as_err{color:var(--dsw-alias-state-error-primary)}',
      '.as_fieldErr{font-size:11.5px;color:var(--dsw-alias-state-error-primary)}',
      '.as_skillList{display:flex;flex-direction:column;gap:6px}',
      '.as_skillItem{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}',
      '.as_skillName{flex:1 1 auto;min-width:0;font-size:12.5px;word-break:break-all}',
      '.as_skillBtn{font:inherit;font-size:12px;line-height:1;padding:4px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.as_skillBtn:disabled{opacity:.4;cursor:default}',
      '.as_skillAdd{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.as_skillPicker{max-width:320px}',
    ].join('');

    /** `{name}` 占位替换（宿主与客户端都不认识别的模板语法）。 */
    function fill(text, values) {
      return String(text).replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));
    }

    /** 段名合法语法（与宿主 lib/schema.mjs 的 SEGMENT_NAME 同一条；宿主仍权威校验，这里只为就地报错）。 */
    const SEGMENT_NAME = /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/;

    // ── 快捷键（kind: keybinding）的浏览器侧小工具 ──
    // 录制（event → 规范串）与本地校验（规范串是否合法）。规范串 Grammar 与宿主 schema.mjs 的
    // normalizeKeybinding、super-power/lib/hotkey.mjs 是同一套（三处镜像，靠单测钉成一致）。
    const SHORTCUT_NAMED = new Set([
      'Enter', 'Escape', 'Space', 'Tab', 'Backspace', 'Delete', 'Insert',
      'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ]);
    const SHORTCUT_MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Meta'];

    /** event.code → 人读键名；认不出（纯修饰键、不支持的键）返回 null。 */
    function shortcutKeyName(code) {
      if (typeof code !== 'string') return null;
      if (/^Key[A-Z]$/.test(code)) return code.slice(3);
      if (/^Digit[0-9]$/.test(code)) return code.slice(5);
      if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
      if (SHORTCUT_NAMED.has(code)) return code;
      return null;
    }

    /**
     * 一次 keydown 事件 → 规范串；只按修饰键 / 不支持的键返回 null（继续等真正的键）。
     * 修饰键固定顺序 Ctrl→Alt→Shift→Meta，与 schema/hotkey 的规范一致；至少一个修饰键。
     */
    function eventToShortcut(event) {
      if (!event) return null;
      const name = shortcutKeyName(event.code);
      if (name === null) return null;
      const mods = [];
      if (event.ctrlKey) mods.push('Ctrl');
      if (event.altKey) mods.push('Alt');
      if (event.shiftKey) mods.push('Shift');
      if (event.metaKey) mods.push('Meta');
      if (mods.length === 0) return null;
      return mods.join('+') + '+' + name;
    }

    /** 规范串是否合法（与宿主 normalizeKeybinding 同一条 Grammar；宿主仍权威校验）。 */
    function isValidKeybinding(value) {
      if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
      const parts = value.split('+');
      if (parts.length < 2) return false;
      const name = parts[parts.length - 1];
      const mods = parts.slice(0, -1);
      let last = -1;
      for (const mod of mods) {
        const index = SHORTCUT_MODIFIERS.indexOf(mod);
        if (index < 0 || index <= last) return false;
        last = index;
      }
      if (mods.length === 0) return false;
      return shortcutKeyName(
        /^[A-Z]$/.test(name) ? 'Key' + name
        : /^[0-9]$/.test(name) ? 'Digit' + name
        : name,
      ) !== null;
    }

    // ── kind → 四处行为（一张表）────────────────────────────────────────────────
    //
    // 草稿形状 / 就地校验 / POST 还原 / 「当前生效」显示，四处以前各是一条 if 链：一个 kind 四份
    // 判断，加一种就得改四处、漏一处就静默按字符串处理。现在每个 kind 只在这里写一行，四处共用；
    // 认不得的 kind 退回文本（与收敛前的老行为逐字相同 —— 宿主是控制面的权威，客户端不越权报错）。
    //
    // 界（maxLength / min / max / maxItems / allowValues）一律来自宿主回报的 `fields[]`：
    // 这里只写「怎么读这个 kind」，不写任何数值（R4：客户端不自己定义界）。

    /** 文本类 kind（`string` / `skill`）：一个字符串，界只有 `maxLength`。 */
    const TEXT_FACETS = Object.freeze({
      draft: value => (value === undefined || value === null ? '' : String(value)),
      check: (t, field, value) => {
        const text = String(value ?? '');
        if (text.length > field.maxLength) {
          return fill(t('errText'), { label: t(field.labelKey), max: field.maxLength });
        }
        if (field.allowEmpty !== true && text.trim() === '') {
          return fill(t('errText'), { label: t(field.labelKey), max: field.maxLength });
        }
        return '';
      },
      body: value => String(value ?? ''),
      display: (t, field, value) => {
        const text = String(value ?? '');
        if (field.allowEmpty === true && text.trim() === '') return t('emptyValue');
        if (field.multiline === true && text.length > 120) return `${text.slice(0, 120)}…`;
        return text;
      },
    });

    /** 列表类 kind 的草稿与请求体是同一个形状：数组拷贝（永不把 state 里的数组交出去）。 */
    const LIST_SHAPE = value => (Array.isArray(value) ? value.slice() : []);

    /**
     * 「有序、可空、不许重复」的列表类 kind 共用的就地校验。
     * 条数与每项长度取宿主回报的 `maxItems` / `maxLength`（R4）；错误文案按 kind 选（技能名 / preset id）。
     */
    function checkOrderedList(t, field, value, templateKey) {
      const list = Array.isArray(value) ? value : null;
      const maxItems = Number.isInteger(field.maxItems) ? field.maxItems : Infinity;
      const maxLength = Number.isInteger(field.maxLength) ? field.maxLength : Infinity;
      const bad =
        list === null ||
        list.length > maxItems ||
        list.some(item => typeof item !== 'string' || item.length === 0 || item.length > maxLength) ||
        new Set(list).size !== list.length;
      return bad ? fill(t(templateKey), { label: t(field.labelKey), max: maxItems, maxLength }) : '';
    }

    const KIND_FACETS = {
      boolean: {
        draft: value => value === true,
        check: () => '',
        body: value => value === true,
        display: (t, field, value) => (value === true ? t('on') : t('off')),
      },
      string: TEXT_FACETS,
      // `skill` 就是「宿主按技能名语法校验的字符串」：四处行为与 string 相同，差别在控件（下拉）。
      skill: TEXT_FACETS,
      integer: {
        draft: value => (value === undefined || value === null ? '' : String(value)),
        check: (t, field, value) => {
          const raw = String(value ?? '').trim();
          const number = Number(raw);
          if (!/^-?\d+$/.test(raw) || !Number.isInteger(number) || number < field.min || number > field.max) {
            return fill(t('errInt'), { label: t(field.labelKey), min: field.min, max: field.max });
          }
          return '';
        },
        body: value => Number(value),
        display: (t, field, value) => String(value ?? ''),
      },
      enum: {
        draft: value => (value === undefined || value === null ? '' : String(value)),
        // 界来自宿主回报的 `allowValues`，这里不写第二份界（R4）。
        check: (t, field, value) => {
          const values = Array.isArray(field.allowValues) ? field.allowValues : [];
          return values.includes(String(value ?? '')) ? '' : fill(t('errEnum'), { label: t(field.labelKey) });
        },
        body: value => String(value ?? ''),
        display: (t, field, value) => t(`option.${field.key}.${String(value ?? '')}`),
      },
      skillList: {
        draft: LIST_SHAPE,
        check: (t, field, value) => checkOrderedList(t, field, value, 'errSkillList'),
        body: LIST_SHAPE,
        display: (t, field, value) => {
          const list = Array.isArray(value) ? value : [];
          return list.length === 0 ? t('skillEmpty') : list.join(' → ');
        },
      },
      presetList: {
        draft: LIST_SHAPE,
        check: (t, field, value) => checkOrderedList(t, field, value, 'errPresetList'),
        body: LIST_SHAPE,
        display: (t, field, value) => {
          const list = Array.isArray(value) ? value : [];
          return list.length === 0 ? t('presetEmpty') : list.join(' → ');
        },
      },
      sectionList: {
        draft: LIST_SHAPE,
        check: (t, field, value) => {
          // 段名数组：条数与每项长度用宿主回报的 maxItems / maxLength（R4：客户端不自己定义数值界）。
          const shape = checkOrderedList(t, field, value, 'errSectionList');
          if (shape !== '') return shape;
          // 段名语法就地校验（与宿主 schema.mjs 的 SEGMENT_NAME 同规则：小写字母/数字，段间用 . : - 连接）；
          // 非法字符 / 大写 / 空白在这里直接报错，省一次往返。宿主侧校验仍保留、仍是权威。
          const illegal = (Array.isArray(value) ? value : []).find(item => !SEGMENT_NAME.test(item));
          return illegal === undefined ? '' : fill(t('errSectionName'), { label: t(field.labelKey), item: illegal });
        },
        body: LIST_SHAPE,
        display: (t, field, value) => {
          const list = Array.isArray(value) ? value : [];
          return list.length === 0 ? t('sectionFilterAllFiltered') : list.join(', ');
        },
      },
      keybinding: {
        draft: value => (value === undefined || value === null ? '' : String(value)),
        // 规范串 Grammar 与宿主 normalizeKeybinding 同一条（宿主仍权威校验）。
        check: (t, field, value) =>
          isValidKeybinding(String(value ?? '')) ? '' : fill(t('errKeybinding'), { label: t(field.labelKey) }),
        body: value => String(value ?? ''),
        display: (t, field, value) => String(value ?? ''),
      },
    };

    /** 一个 kind 的四处行为；认不得的 kind 按文本处理（老行为）。 */
    function facetsOf(field) {
      return KIND_FACETS[field.kind] ?? TEXT_FACETS;
    }

    /** 生效值 → 控件里的草稿。 */
    function draftValue(field, value) {
      return facetsOf(field).draft(value);
    }

    /**
     * 本地校验：界来自宿主回报的 `fields[]`（这里不写第二份界）。
     * 返回错误文案或 `''`；宿主仍会独立校验一次，它才是权威。
     */
    function checkField(t, field, draft) {
      return facetsOf(field).check(t, field, draft);
    }

    /** 一次 POST 的请求体：按 kind 还原类型（开关不能当字符串发出去；enum 就是那个字符串）。 */
    function requestBody(fields, draft) {
      const body = {};
      for (const field of fields) body[field.key] = facetsOf(field).body(draft[field.key]);
      return body;
    }

    /** 「当前生效」里的一个值：开关说开/关，enum 说选项文案，空列表说「空」，别的原样。 */
    function displayValue(t, field, value) {
      return facetsOf(field).display(t, field, value);
    }

    /** 一格的值来自哪一层。 */
    function originLabel(t, origin) {
      if (origin === 'stored') return t('originStored');
      if (origin === 'configured') return t('originConfigured');
      return t('originDefault');
    }

    /**
     * 有序列表控件（`skillList` 与 `presetList` 共用）：按顺序列出已选项，可上移 / 下移 / 移除，
     * 从下拉里挑未选的加上。值是有序字符串数组；候选来自宿主回报的 field.options
     * （技能列表来自技能根枚举，预设白名单来自 agentPresets 服务）。
     *
     * 两种 kind 只有文案与「项的显示名」不同：预设项的 value 是 id，显示用候选里的 label
     * （`display name (id)`），这样用户看见的是 preset 的名字而不是一个裸 id。
     */
    function OrderedListControl({ t, field, value, locked, error, onChange, keys, useOptionLabel }) {
      const list = Array.isArray(value) ? value : [];
      const options = Array.isArray(field.options) ? field.options : [];
      const available = options.filter(option => !list.includes(option.value));
      const [pick, setPick] = useState('');

      const add = () => {
        if (pick === '' || list.includes(pick)) return;
        onChange([...list, pick]);
        setPick('');
      };
      const removeAt = index => onChange(list.filter((_, i) => i !== index));
      const move = (index, delta) => {
        const target = index + delta;
        if (target < 0 || target >= list.length) return;
        const next = list.slice();
        const [item] = next.splice(index, 1);
        next.splice(target, 0, item);
        onChange(next);
      };
      const labelOf = item => {
        if (useOptionLabel !== true) return item;
        const option = options.find(candidate => candidate.value === item);
        return option === undefined ? item : option.label;
      };

      return h('div', { className: 'as_field' },
        h('span', { className: 'as_fieldLabel' }, t(field.labelKey)),
        list.length === 0
          ? h('span', { className: 'as_hint' }, t(keys.empty))
          : h('div', { className: 'as_skillList' },
              list.map((item, index) =>
                h('div', { className: 'as_skillItem', key: `${item}-${index}` },
                  h('span', { className: 'as_skillName' }, `${index + 1}. ${labelOf(item)}`),
                  h('button', { className: 'as_skillBtn', type: 'button', disabled: locked || index === 0, onClick: () => move(index, -1), 'aria-label': t(keys.up) }, '↑'),
                  h('button', { className: 'as_skillBtn', type: 'button', disabled: locked || index === list.length - 1, onClick: () => move(index, 1), 'aria-label': t(keys.down) }, '↓'),
                  h('button', { className: 'as_skillBtn', type: 'button', disabled: locked, onClick: () => removeAt(index), 'aria-label': t(keys.remove) }, '✕')))),
        h('div', { className: 'as_skillAdd' },
          h('select', {
            className: 'as_select as_skillPicker',
            value: pick,
            disabled: locked || available.length === 0,
            'aria-label': t(field.labelKey),
            onChange: event => setPick(event.target.value),
          },
            h('option', { value: '' }, t(keys.pick)),
            available.map(option => h('option', { key: option.value, value: option.value }, option.label))),
          h('button', { className: 'as_btn', type: 'button', disabled: locked || pick === '', onClick: add }, t(keys.add))),
        error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error),
        h('span', { className: 'as_hint' }, t(field.hintKey)));
    }

    /** 已知三段的短描述（候选恒为这三段；将来新增段没有描述时只显示原文预览）。 */
    const SECTION_DESC = {
      'harness:identity': 'sectionFilterDescIdentity',
      'harness:source': 'sectionFilterDescSource',
      'app:web-surface': 'sectionFilterDescWebSurface',
    };

    /**
     * 段过滤控件（`sectionList`）：逐段列出会被过滤的固定段 —— 段名 + 原文预览 + 当前状态，
     * 每段一个「不过滤」复选框（勾上＝加入豁免名单；默认全部过滤＝保持现状）。
     * 受保护段（complete）显示「受保护·不可过滤」且复选框禁用。候选与预览来自宿主回报的
     * field.options（宿主 GET 时用 systemPrompt.assemble() 现枚举 global 段得到）。
     * 值 = 豁免段名数组（不在数组里的段＝过滤）。
     */
    function SectionFilterControl({ t, field, value, locked, error, onChange }) {
      const exempt = Array.isArray(value) ? value : [];
      const options = Array.isArray(field.options) ? field.options : [];
      const toggle = (name, keep) => {
        const set = new Set(exempt);
        if (keep) set.add(name);
        else set.delete(name);
        onChange(Array.from(set));
      };
      return h('div', { className: 'as_field' },
        h('span', { className: 'as_fieldLabel' }, t(field.labelKey)),
        h('span', { className: 'as_hint' }, t('sectionFilterWarn')),
        options.length === 0
          ? h('span', { className: 'as_hint' }, t('sectionFilterEmpty'))
          : h('div', { className: 'as_skillList' },
              options.map(option => {
                const name = option.value;
                const isProtected = option.protected === true;
                const isExempt = exempt.includes(name);
                const status = isProtected
                  ? t('sectionFilterProtected')
                  : isExempt ? t('sectionFilterExempt') : t('sectionFilterFiltered');
                const descKey = SECTION_DESC[name];
                const preview = typeof option.preview === 'string' && option.preview !== ''
                  ? option.preview
                  : t('sectionFilterNoPreview');
                return h('div', { className: 'as_skillItem', key: name, style: { flexDirection: 'column', alignItems: 'stretch', gap: '4px' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                    h('label', { className: 'as_switch', title: t('sectionFilterKeep') },
                      h('input', {
                        type: 'checkbox',
                        checked: isProtected ? true : isExempt,
                        disabled: locked || isProtected,
                        'aria-label': name + ' — ' + t('sectionFilterKeep'),
                        onChange: event => toggle(name, event.target.checked),
                      }),
                      h('span', { className: 'as_track', 'aria-hidden': 'true' }, h('span', { className: 'as_knob' }))),
                    h('span', { className: 'as_skillName' }, h('code', null, name)),
                    h('span', { className: 'as_note' }, status)),
                  descKey ? h('span', { className: 'as_hint' }, t(descKey)) : null,
                  h('span', { className: 'as_note', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', opacity: '.85' } },
                    t('sectionFilterPreview') + t('sep') + preview));
              })),
        error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error),
        h('span', { className: 'as_hint' }, t(field.hintKey)));
    }

    /**
     * 快捷键控件（kind: keybinding）：显示当前规范串；点「重新绑定」进入录制（按下新组合键即捕获，
     * Esc 取消），点「恢复默认」把草稿设回登记表的 default。值是一个规范串（见 isValidKeybinding）。
     * 录制用 window 的 capture 监听并阻止默认与冒泡 —— 免得触发浏览器快捷键或别的插件（含超能自身的全局监听）。
     */
    function KeybindingControl({ t, field, value, locked, error, onChange }) {
      const [recording, setRecording] = useState(false);
      useEffect(() => {
        if (!recording) return undefined;
        const onKey = event => {
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
          if (event && (event.key === 'Escape' || event.code === 'Escape')) {
            setRecording(false);
            return;
          }
          const next = eventToShortcut(event);
          if (next !== null) {
            onChange(next);
            setRecording(false);
          }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [recording, onChange]);
      const current = String(value ?? '');
      return h('div', { className: 'as_field' },
        h('span', { className: 'as_fieldLabel' }, t(field.labelKey)),
        h('div', { className: 'as_keyRow' },
          h('span', { className: 'as_keycap', 'aria-live': 'polite' },
            recording ? t('shortcutRecording') : (current === '' ? t('emptyValue') : current)),
          h('button', {
            className: 'as_btn',
            type: 'button',
            disabled: locked,
            onClick: () => setRecording(r => !r),
          }, recording ? t('shortcutCancel') : t('shortcutRecord')),
          h('button', {
            className: 'as_btnGhost',
            type: 'button',
            disabled: locked,
            onClick: () => { setRecording(false); onChange(field.default); },
          }, t('shortcutRestore'))),
        error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error),
        h('span', { className: 'as_hint' }, t(field.hintKey)));
    }

    // ── kind → 控件（一张表）────────────────────────────────────────────────────
    //
    // 每个 kind 一个视图函数，控件选择只查 `VIEWS`；认不得的 kind 退回文本输入（与收敛前的老行为
    // 相同）。所有界与文案都来自宿主回报的 `fields[]`（R4：客户端不自己定义界）。
    //
    // 视图拿到的 props：{ key, t, field, value, locked, error, onChange, tall, onToggleTall }
    // value 是**草稿**值（不是生效值），error 是 checkField 的返回（'' 表示没问题）。

    /** 下拉控件：`skill`（候选＝技能根）与 `enum`（候选＝allowValues）共用，选项由调用方算好。 */
    function SelectControl({ t, field, value, locked, error, onChange, options }) {
      return h('div', { className: 'as_opt', key: field.key },
        h('select', {
          className: error === '' ? 'as_select' : 'as_select as_inputBad',
          value,
          disabled: locked,
          'aria-label': t(field.labelKey),
          onChange: event => onChange(event.target.value),
        }, options.map(option => h('option', { key: option.value, value: option.value }, option.label))),
        h('label', { className: 'as_optText' },
          h('span', { className: 'as_optLabel' }, t(field.labelKey)),
          h('span', { className: 'as_hint' }, t(field.hintKey)),
          error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error)));
    }

    /** 开关（`boolean`）：命中区是整行标签，不是那个小方框。 */
    function viewBoolean({ t, field, value, locked, onChange }) {
      return h('div', { className: 'as_opt', key: field.key },
        h('label', { className: 'as_switch' },
          h('input', {
            type: 'checkbox',
            checked: value === true,
            disabled: locked,
            'aria-label': t(field.labelKey),
            onChange: event => onChange(event.target.checked),
          }),
          h('span', { className: 'as_track', 'aria-hidden': 'true' }, h('span', { className: 'as_knob' }))),
        h('label', { className: 'as_optText' },
          h('span', { className: 'as_optLabel' }, t(field.labelKey)),
          h('span', { className: 'as_hint' }, t(field.hintKey))));
    }

    /**
     * 技能下拉（`skill`）：候选来自宿主 GET 时枚举技能根塞进来的 `options`（R4）。
     * 当前值若已不在候选里（技能被移除），原样补一条，避免下拉静默改值。
     */
    function viewSkill({ t, field, value, locked, error, onChange }) {
      const options = Array.isArray(field.options) ? field.options : [];
      const current = String(value ?? '');
      const list = options.slice();
      if (current !== '' && !list.some(option => option.value === current)) {
        list.unshift({ value: current, label: current });
      }
      return h(SelectControl, { t, field, value: current, locked, error, onChange, options: list });
    }

    /** 枚举下拉（`enum`）：候选是宿主回报的 `allowValues`，文案走 `option.<键>.<值>`。 */
    function viewEnum({ t, field, value, locked, error, onChange }) {
      const values = Array.isArray(field.allowValues) ? field.allowValues : [];
      const options = values.map(option => ({ value: option, label: t(`option.${field.key}.${option}`) }));
      return h(SelectControl, { t, field, value: value ?? '', locked, error, onChange, options });
    }

    /** 有序列表（`skillList` / `presetList`）：可增删、可上下移。 */
    function viewOrderedList({ t, field, value, locked, error, onChange }) {
      // 两种 kind 只有文案与「项的显示名」不同：预设项的 value 是 id，显示用候选里的 label
      // （`display name (id)`），这样用户看见的是 preset 的名字而不是一个裸 id。
      const preset = field.kind === 'presetList';
      const keys = preset
        ? { empty: 'presetEmpty', pick: 'presetPick', add: 'presetAdd', remove: 'presetRemove', up: 'presetUp', down: 'presetDown' }
        : { empty: 'skillEmpty', pick: 'skillPick', add: 'skillAdd', remove: 'skillRemove', up: 'skillUp', down: 'skillDown' };
      return h(OrderedListControl, { key: field.key, t, field, value, locked, error, onChange, keys, useOptionLabel: preset });
    }

    /** 段过滤（`sectionList`）：逐段一个「不过滤」复选框。 */
    function viewSectionFilter({ t, field, value, locked, error, onChange }) {
      return h(SectionFilterControl, { key: field.key, t, field, value, locked, error, onChange });
    }

    /** 快捷键（`keybinding`）：显示规范串、录制、恢复默认。 */
    function viewKeybinding({ t, field, value, locked, error, onChange }) {
      return h(KeybindingControl, { key: field.key, t, field, value, locked, error, onChange });
    }

    /** 输入框的共同外壳：标签 + 控件 + 错误行 + 提示（单行与多行共用这个排法）。 */
    function inputField({ t, field, error, input }) {
      return h('div', { className: 'as_field', key: field.key },
        h('span', { className: 'as_fieldLabel' }, t(field.labelKey)),
        h('input', input),
        error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error),
        h('span', { className: 'as_hint' }, t(field.hintKey)));
    }

    /** 三种输入控件共用的那几格 props（值 / 禁用 / 无障碍标签 / 改动回调）。 */
    function inputProps({ t, field, value, locked, error, onChange }) {
      return {
        className: error === '' ? 'as_input' : 'as_input as_inputBad',
        value: value ?? '',
        disabled: locked,
        'aria-label': t(field.labelKey),
        onChange: event => onChange(event.target.value),
      };
    }

    /** 文本（`string`）：`multiline` 是**字段修饰**而不是一种 kind —— 它把单行输入换成多行正文框。 */
    function viewString(props) {
      const { t, field, value, locked, error, onChange, tall, onToggleTall } = props;
      const input = inputProps(props);
      if (field.multiline === true) {
        const text = String(value ?? '');
        return h('div', { className: 'as_field', key: field.key },
          h('div', { className: 'as_textBar' },
            h('span', { className: 'as_fieldLabel' }, t(field.labelKey)),
            h('button', {
              className: 'as_btnGhost as_textToggle',
              type: 'button',
              disabled: locked,
              onClick: onToggleTall,
            }, tall ? t('collapse') : t('expand')),
            h('span', { className: 'as_counter' }, `${text.length}/${field.maxLength}`)),
          h('textarea', {
            ...input,
            className: [error === '' ? 'as_textarea' : 'as_textarea as_inputBad', tall ? 'as_textareaTall' : ''].join(' ').trim(),
            rows: 12,
            maxLength: field.maxLength,
            placeholder: t('skillInjectTextPlaceholder'),
            spellCheck: false,
          }),
          error === '' ? null : h('span', { className: 'as_fieldErr', role: 'alert' }, error),
          h('span', { className: 'as_hint' }, t(field.hintKey)));
      }
      input.type = 'text';
      input.maxLength = field.maxLength;
      return inputField({ t, field, error, input });
    }

    /** 整数（`integer`）：数字输入框，`min` / `max` 取宿主回报的界（R4）。 */
    function viewInteger(props) {
      const { t, field, error } = props;
      const input = inputProps(props);
      input.type = 'number';
      input.min = field.min;
      input.max = field.max;
      input.step = 1;
      return inputField({ t, field, error, input });
    }

    /** kind → 控件。认不得的 kind 退回单行文本（与收敛前的老行为相同）。 */
    const VIEWS = Object.freeze({
      boolean: viewBoolean,
      string: viewString,
      integer: viewInteger,
      enum: viewEnum,
      skill: viewSkill,
      skillList: viewOrderedList,
      presetList: viewOrderedList,
      sectionList: viewSectionFilter,
      keybinding: viewKeybinding,
    });
    // ── the section ───────────────────────────────────────────────────────────
    function AdgSettingsSection(props) {
      const { t } = props;
      const [state, setState] = useState({ status: 'loading' });
      const [draft, setDraft] = useState({});
      const [tall, setTall] = useState({});
      const [busy, setBusy] = useState('');
      const [message, setMessage] = useState('');
      const [failure, setFailure] = useState('');

      const adopt = payload => {
        setState({ status: 'ready', value: payload });
        const fields = Array.isArray(payload?.fields) ? payload.fields : [];
        const next = {};
        for (const field of fields) {
          next[field.key] = draftValue(field, payload?.value?.[field.key] ?? field.default);
        }
        setDraft(next);
      };

      const load = useCallback(() => {
        let alive = true;
        setState({ status: 'loading' });
        fetch(ROUTE, { headers: { accept: 'application/json' } })
          .then(response => response.json())
          .then(payload => {
            if (alive) adopt(payload);
          })
          .catch(() => {
            if (alive) setState({ status: 'failed' });
          });
        return () => {
          alive = false;
        };
      }, []);

      useEffect(() => load(), [load]);

      const clear = () => {
        setMessage('');
        setFailure('');
      };

      const send = (method, body, done) => {
        setFailure('');
        setMessage('');
        fetch(ROUTE, {
          method,
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
          .then(response =>
            response.json().then(payload => {
              if (!response.ok) throw new Error(payload?.error ?? `HTTP ${response.status}`);
              return payload;
            }),
          )
          .then(payload => {
            adopt(payload);
            setMessage(done);
            // 通知同一页里的其它插件（如 adg-super-power 的快捷键）「设置变了，去重取一次」。
            try {
              if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                window.dispatchEvent(new CustomEvent('adg:settings:saved', { detail: payload }));
              }
            } catch (error) {
              // 派发事件失败不影响保存结果。
            }
          })
          .catch(error => setFailure(String(error?.message ?? error)))
          .finally(() => setBusy(''));
      };

      const patch = (key, value) => {
        setDraft(current => ({ ...current, [key]: value }));
        clear();
      };

      const fields = state.value?.fields ?? [];

      const save = () => {
        for (const field of fields) {
          const error = checkField(t, field, draft[field.key]);
          if (error !== '') {
            setFailure(error);
            setMessage('');
            return;
          }
        }
        setBusy('save');
        send('POST', requestBody(fields, draft), t('saved'));
      };

      const reset = () => {
        setBusy('reset');
        send('DELETE', undefined, t('resetDone'));
      };

      const body = [];
      body.push(
        h('div', { className: 'as_head', key: 'head' },
          h('h2', { className: 'as_title' }, t('title')),
          h('p', { className: 'as_sub' }, t('subtitle'))),
      );

      if (state.status === 'loading') {
        body.push(h('div', { className: 'as_state', key: 'loading' }, t('loading')));
      } else if (state.status === 'failed') {
        body.push(
          h('div', { className: 'as_state', key: 'failed' },
            h('span', { className: 'as_err' }, t('failed')),
            h('div', null, h('button', { className: 'as_btn', type: 'button', onClick: load }, t('retry')))),
        );
      } else {
        const payload = state.value ?? {};
        const effective = payload.value ?? {};
        const origin = payload.origin ?? {};
        const stored = payload.stored ?? {};
        const unknown = Array.isArray(payload.unknown) ? payload.unknown : [];
        const dropped = Array.isArray(payload.dropped) ? payload.dropped : [];
        const locked = busy !== '';

        /** 一个字段的控件：kind 查 `VIEWS`；界与文案都来自宿主回报的 fields[]。 */
        const control = field =>
          (VIEWS[field.kind] ?? viewString)({
            key: field.key,
            t,
            field,
            value: draft[field.key],
            locked,
            error: checkField(t, field, draft[field.key]),
            onChange: next => patch(field.key, next),
            tall: tall[field.key] === true,
            onToggleTall: () => setTall(current => ({ ...current, [field.key]: current[field.key] !== true })),
          });

        // 分组顺序 = 登记表顺序（`fields[]` 是宿主按登记表顺序发的）。
        const groups = [];
        for (const field of fields) {
          if (!groups.includes(field.group)) groups.push(field.group);
        }
        for (const group of groups) {
          body.push(
            h('div', { className: 'as_card', key: `group-${group}` },
              h('span', { className: 'as_label' }, t(`group.${group}`)),
              fields.filter(field => field.group === group).map(control)),
          );
        }

        body.push(
          h('div', { className: 'as_card', key: 'actions' },
            h('div', { className: 'as_actions' },
              h('button', { className: 'as_btn', type: 'button', onClick: save, disabled: locked },
                busy === 'save' ? t('saving') : t('save')),
              h('button', { className: 'as_btnGhost', type: 'button', onClick: reset, disabled: locked },
                busy === 'reset' ? t('resetting') : t('reset')),
              failure !== '' ? h('span', { className: 'as_err', role: 'alert' }, failure) : null,
              message !== '' ? h('span', { className: 'as_ok', role: 'status' }, message) : null)),
          h('div', { className: 'as_state', key: 'state' },
            h('span', { className: 'as_stateTitle' }, t('current')),
            fields.map(field =>
              h('span', { className: 'as_stateRow', key: `now-${field.key}` },
                t(field.labelKey), t('sep'), h('b', null, displayValue(t, field, effective[field.key])), ' ',
                h('span', { className: 'as_note' }, fill(t('from'), { source: originLabel(t, origin[field.key]) })))),
            h('span', { className: 'as_note' },
              Object.keys(stored).length > 0 ? t('fromStored') : t('fromConfigured')),
            unknown.length > 0
              ? h('span', { className: 'as_err' }, fill(t('unknown'), { n: unknown.length }))
              : null,
            dropped.length > 0
              ? h('span', { className: 'as_err' }, fill(t('dropped'), { n: dropped.length }))
              : null,
            h('div', { className: 'as_pathRow' },
              h('span', { className: 'as_hint' }, t('fileLabel'), t('sep')),
              h('code', { className: 'as_path' }, String(payload.file ?? ''))),
            h('span', { className: 'as_note' }, t('note'))),
        );
      }

      return h('div', { className: 'as_root' }, h('style', null, STYLE), body);
    }

    // ── registration ──────────────────────────────────────────────────────────
    // shell 会把当前语言同步到 <html lang>，所以渲染期读一次就够，不必自己订阅语言变化。
    function localeTag(ctx) {
      try {
        const snapshot = typeof ctx.locale?.getLocale === 'function' ? ctx.locale.getLocale() : ctx.locale?.getSnapshot?.();
        const value = snapshot?.active ?? ctx.locale?.locale;
        return typeof value === 'string' ? value : document.documentElement.lang || 'en';
      } catch {
        return 'en';
      }
    }

    // 侧边栏「扩展」区的图标：一个齿轮（stroke 走 currentColor，跟随主题）。
    function AdgSettingsIcon({ size = 20 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('circle', { cx: 12, cy: 12, r: 3 }),
        h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }),
      );
    }

    // main 面板的页面壳：给它滚动与内边距（layout 的 .mainPanel 两者都不给），
    // 里面仍是同一个 AdgSettingsSection。
    function AdgSettingsPage({ t }) {
      return h('div', { className: 'as_page' }, h(AdgSettingsSection, { t }));
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
     ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'adg-settings: dictionaries');
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en, ja: DICT.ja }), 'adg-settings: dictionaries');

      // 两个入口、一个页面：侧边栏点它 → layout.selectPanel('adg-settings') → 同名 main 面板；
      // 「更多 → 设置」点它 → settings.section → 同一个 AdgSettingsPage。
      const tFace = () => Object.assign(text => t(text), { locale: localeTag(ctx) });

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({ t: tFace() }),
      }, AdgSettingsPage));

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        label: () => t('nav'),
        locale: NS,
      }, AdgSettingsIcon));

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: PANEL_ID,
        order: 20,
        label: () => t('nav'),
      }, props => h(AdgSettingsPage, Object.assign({ t: tFace() }, props))));

      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: PANEL_ID,
      }, AdgSettingsIcon));
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = 'adg-settings';
    // 纯函数导出：只给单测用（录制/本地校验与宿主 schema 的一致性靠它们钉住），运行期不依赖。
    exports.eventToShortcut = eventToShortcut;
    exports.isValidKeybinding = isValidKeybinding;
    return module.exports;
  },
});
