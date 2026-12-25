---
kind: decision
status: confirmed
topic: skill-reinject
updated: 2026-12-25
sources:
  - "DSH 0.4.0-alpha.1 安装树 @deepseek-ai/dsh-tool-skill/src/index.ts L188–201（isModelInvocable 拒绝 → SKILL_NOT_MODEL_INVOCABLE）、L213/L218–245/L250–286（注册 skill 工具、/name 手势监听、目录监听；两个监听都不查工具注册表）"
  - "DSH @deepseek-ai/dsh-tools/src/{index.ts,contracts.ts,entries.ts,schema.ts}：register 近层遮蔽远层、同 scope 重名抛错、own layer 不受 restrict() 过滤；assertToolDefinition 只校验 output.render + assertSupportedJsonSchema"
  - "D:/dsh/plugins/dsh-adg-ptc/_tmp/shadow-probe/probe*.mjs：global 注册同名 skill 遮不住 preset 层；agent scope 注册同名可遮蔽；遮蔽后目录监听照发"
  - "D:/dsh/plugins/dsh-adg-compact/plugin/lib/skill-reinject.mjs L93–143（只认事件名字面 skill；名字取 arguments.name 或 <skill_content name=…>；正文取整段结果）"
  - "DSH @deepseek-ai/dsh-skill：isSkillName /^[a-z0-9]+(?:-[a-z0-9]+)*$/、renderSkillContent（正文原样不转义，name 用属性转义、提示文本用文本转义）、ctx.skills.list/get/snapshot 不检查 invocation"
  - "2026-12-25 两轮 grill-me 拍板与本轮落地：subplugins/skill-tool/（adg-skill-tool）、skills/find-skill/SKILL.md、skills/poteto-mode/SKILL.md L11/L15/L33/L102、skills/poteto-help/SKILL.md L39、tools/pstack-adaptation/{poteto-mode,poteto-help}.patch 与 lock；机检全绿（skill-tool 17 测试、check-preset、check-dsh-compat（20 份）、deploy-plan --verify（19 枚/165 文件）、check-subplugin-deploy、pstack-upstream verify、check-docs 无新增 ERROR）"
  - "2026-12-25 重启后真机：list_all_skills 返回 91 项（含仅用户调用 find-skill/poteto-mode，不含 dsh-upgrade-plugin）；skill 加载 find-skill、poteto-mode、poteto-mode/playbooks/prototype.md 成功；带后缀形态全通，省略 .md 被拒（真机发现，已改 lib/skill-tool.mjs parseLoadTarget 自动补 .md + 测试 + 文档，待重装重启）"
---

**结论**：产侧替换已落地 —— 新子插件 `adg-skill-tool`（`subplugins/skill-tool/`）在 **adg-ptc 调度者**的 `agent.ctx` own layer 上遮蔽官方 `skill` 工具（按精确名加载任意已安装技能，含 `disable-model-invocation: true` 的仅用户调用技能；并支持 `<技能名>/<相对路径>` 读取技能目录内 `.md`，`.md` 可省略、自动补上）同时注册 `list_all_skills`；子代理永不拿到（门控 fail-closed），dsh-adg-compact 引擎不动。技能文案与 pstack 适配、find-skill 已同步，机检全绿；真机已验证 list_all_skills 与加载仅用户技能/技能内 .md，待重装重启后补验省略后缀、子代理门控与真 fold 重注入。

## 已拍板（2026-12-25）

- 机制：产侧替换（agent 层遮蔽 `skill`，名字 / 入参 `name` / 渲染 `<skill_content name="…">` 与官方逐字同形，重注入才认）；官方 `tool-skill` 行必须留着（目录与 `/name` 手势由它发且不看工具注册表）。
- 范围：技能 SKILL.md + 技能目录内 .md（playbooks/*.md、poteto-agent.md、references/*.md）；**不含子代理会话**（R25 不动：子代理仍按绝对路径 read）。
- `list_all_skills`：列全部可加载技能（真机实测 91 项：仓库 83 技能里的 82 个 + 插件自带 dsh-doc / office / wecom / dk / diagnose-windows-sandbox-acl 等，不含 excluded 的 dsh-upgrade-plugin），每条 `name: description`（描述空白归一 + 500 截断），按 name 码点升序。
- 插件落点 `subplugins/skill-tool/`，包名 `adg-skill-tool`；适用 preset 固定 `adg-ptc`；`excludedSkills` 默认 `['dsh-upgrade-plugin']`（与官方 preset 配置两处各写一份，读不到对方）。
- 文本：poteto-mode L11/L15/L33/L102 改为用 `skill` 工具（`<skill>/<rel>` 读技能目录内 md；折后用 `skill` 重载）；L20/L86 子代理绝对路径不动；poteto-help L39 改 skill 工具口径；新增仅用户调用 `find-skill`。
- 验收按 /verif：程序化 + 零上下文对抗子代理 + 目标用户视角真机 + 用户验收；真机验收需用户重启 dsh（会中断当前宿主）。

## 落地事实

- `subplugins/skill-tool/`：`index.mjs`（agent/created 监听 + try/catch 只记日志）、`lib/preset-gate.mjs`（门控：非子代理且 preset === adg-ptc，身份先 composedPreset 后 header.agentPreset）、`lib/skill-tool.mjs`（纯内核：parseLoadTarget / resolveContainedPath（段校验 + path.relative + realpath 双守卫）/ catalogDescription / renderSkillContent / createLookup / usable / located / buildSkillTool / buildListTool / registerShadowTools）、`test/skill-tool.test.mjs`（U1–U17）、`cordis.patch.yml`（顶层 insert + excludedSkills）、`package.json`（零 dependencies、engines.dsh 同别家、docs 在 docs/ 下）、`AGENTS.md` + `docs/design.md` + `docs/testing-guide.md`。
- 关键实现约束（已实测）：own layer 注册不受 `restrict()` 过滤 → **只给调度者**；注册挂在 `agent.ctx.tools.register`，同 scope 重复按 `/already registered in this scope/` 幂等，其它错照抛；`skills`/`workingDirectory`/`execHostPolicy` 服务调用时 `ctx.get` 现取；`invocation.modelInvocable` 全程不查；`SKILL.md` 大小写不敏感归技能本体；路径必须留在技能目录内。
- 官方 `renderSkillContent` 的 `content` **原样不转义**（只转义 name 与提示文本）；测试按官方源码逐字断言。
- 机检改动：`tools/check-preset.mjs` KNOWN_TOOLS 加 `list_all_skills`（allow 出现 skill / list_all_skills 判 WARN）；`tools/check-dsh-compat.test.mjs` 清单数 19→20；计数 18 枚→19 枚、82→83 技能、19→20 份散落 9 份文档与两份安装脚本（install.ps1 保 BOM）。
- pstack 适配离线重算方法（快照不在时）：临时 git 仓放入改前文件 → `git apply --reverse` 旧 patch 得上游 base → commit → 放入新文件 → `git diff --cached --no-color --binary` 写回 patch；lock 的 dshFiles 按 readText 归一（去 BOM、CRLF→LF）后 sha256。
- 真机（2026-12-25 重启后）：`list_all_skills` 在调度者工具面、返回 91 项、`find-skill`/`poteto-mode` 在列、`dsh-upgrade-plugin` 不在；`skill` 按精确名加载仅用户技能 `find-skill` 成功、`poteto-mode` 与 `poteto-mode/playbooks/prototype.md` 成功；错误面（未知/排除/非法名/`../`）全部按文案拒绝。
- 真机发现并修复：`<技能>/<相对路径>` 省略 `.md`（poteto-mode 文案示例 `poteto-mode/playbooks/prototype`）原被拒 → `parseLoadTarget` 改为无后缀自动补 `.md`（仍只读 `.md`，`SKILL` 等同 `SKILL.md` 归技能本体）；源码 + U2/U3/U11 测试 + AGENTS/design/testing-guide.md 已改，待重装重启生效。
- 真机子代理侧（2026-12-25）：零上下文子代理调 `skill` 拿到的仍是官方那份（仅用户技能被拒），工具面没有 `list_all_skills`（`delegate tools` 里点名它会被当作未知名字剔除）——门控对子代理成立。
- 对抗子代理（agent-7）独立验证：单测全绿、全部机检 exit 0；真实 `dsh-tools` 的 `assertSupportedJsonSchema` 与输出 schema 校验通过；`renderSkillContent` 与真实 `dsh-skill` 逐字节相同；junction/symlink 越界与 23 种怪输入均读不出内容；另发现并已处理：注册只听 `agent/created`（空白会话切 preset 不重发）→ 加 `agent-preset/selected` 对齐 + `dispose`；`list_all_skills` 忽略 `snapshot.complete` → 输出带 `incomplete: true` 与提示；文档两处旧口径（U3 行、写死的 11 个）已改；`find-skill` 补「仅 Adg PTC 模式」提示。
- 未决：重装+再重启后补验（无后缀加载、`poteto-mode/SKILL` 归本体、非 md 文件读不出、真 fold 重注入带回来、空白会话切 preset 工具随切换进出）。

## 已核实事实（2026-12-25）

- 官方 `skill` 工具对 `disable-model-invocation: true` 的技能一律抛 `SKILL_NOT_MODEL_INVOCABLE`；`excludedSkills` 只是黑名单，无放行开关。
- `ctx.skills.get(name, lookup)` 不做 invocation 过滤；`renderSkillContent` 产出 `<skill_content name="…">`，正是重注入识别用的形状。
- 官方 tool-skill 的目录监听与 `/name` 手势监听不检查工具注册表 → 遮蔽后官方目录仍发（仍只列模型可调用技能），`/name` 手势仍工作。
- dsh-adg-compact 重注入只认事件里字面 name==='skill'（PTC `tool/ptc-dispatch` 或经典 `tool/call`+`tool/result`）；`read` 不认；默认三开关全开、条数不限、不截断。
- 限制：`isSkillName` 只许 `[a-z0-9-]+` → playbooks 等不是技能；靠 `<技能>/<相对路径>` 形态覆盖。
- list_all_skills / skill 的范围沿用平台的 skills 服务（lookup 带 cwd）：项目根（cwd 上找 `.git`，否则 cwd）的 `.dsh/skills` 与 `.agents/skills`、customSkillDirs、`~/.dsh/skills`、`~/.agents/skills`、bundled；真机实测本仓 `.agents/skills/pstack-upgrade` 在 91 项里（`~/.dsh/skills` 里没有它）。
- 已知小限：重注入按 `arguments.name` 建键，`x/playbook` 与 `x/playbook.md` 会被当两条（多花 token，不影响正确）；`list_all_skills` 全量输出约 4.5k token（符合拍板口径）。
- 真机真 fold：本会话两次 fold 后 `dsh-adg-compact` 都把折前加载的技能正文重新注入（`Re-attached after a fold`，出现 `verif` / `dsh-doc`），第二次更把经遮蔽 `skill` 工具加载的 `poteto-mode` 与 `poteto-mode/playbooks/prototype.md` 一起补回，面板「本会话技能补回白名单」也列出这三条在上下文里且 `dsh-doc` / `poteto-mode/SKILL.md` 等可屏蔽 —— M3 已核。
- 2026-12-25 重启后补核 M4/M9：`delegate` 的子代理无 `list_all_skills`，其 `skill("poteto-mode")` 返回官方 not available for model invocation（skill 为官方那份）；web UI 空白会话 标准→Adg PTC 后 `list_all_skills` 91 条、`skill` 可加载 poteto-mode，空白会话 Adg PTC→标准后 `list_all_skills` 消失、`skill` 回官方。
- 12-23 的「自愈（折后按路径重读）」路线已被本次产侧替换取代（见 findings/poteto-subskills-not-reinjected.md 的 2026-12-25 更新）。