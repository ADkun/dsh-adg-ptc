---
title: tool-timeout-mgm 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-11-27
---

# design.md — tool-timeout-mgm（Adg run_code 超时调节插件）

一句话：把设置页里的「run_code 超时」（runCodeTimeoutSeconds，默认 300 秒、范围 1–3600）同步进 PTC 运行时的 config，使"省略 timeoutMs 的 run_code"以该值为默认执行预算。本插件不注册工具，只在全局层挂一个 tools/execute 监听器。

## 1. 对象

- **设置项**：runCodeTimeoutSeconds（integer）。键名 / 默认值（300）/ 界（1..3600）的唯一真相在 subplugins/settings/lib/schema.mjs 的 FIELDS；本模块的 lib/user-settings.mjs 只是"读文件时的兜底"，两边靠 subplugins/settings/test 的漂移用例钉住相等。
- **运行时**：PTC 运行时的 config 对象（NodePtcRuntime 的 this.config）。它有 timeoutMs（默认预算）与 maxTimeoutMs（上限）两个字段。
- **监听点**：tools/execute —— dsh 的每个工具出队前都会经过这里；本插件只在 name === 'run_code' 时动作。

## 2. 机制（为什么改 config 就够）

已验证的链路（不是猜测）：

- run_code 的执行器 dsh-tool-executor-ptc 在 resolve() 里对**省略的** timeoutMs 求 clampTimeout(undefined, config.timeoutMs, config.maxTimeoutMs) = min(config.timeoutMs, config.maxTimeoutMs)。所以改 config.timeoutMs 就等于改"模型没写 timeoutMs 时"的默认预算；且 config.maxTimeoutMs 不小于它才不会被截。
- ctx.get('ptcRuntime').config 返回的是运行时那份**真实 config 对象**（cordis 的服务代理对实例自身 data 属性原样返回，不做克隆），就地改它的字段，NodeExecution 在 resolve 时读到的就是新值。
- 结论：把 config.timeoutMs 设为 设置秒数 × 1000；若 config.maxTimeoutMs 比它小，就一并抬到它（否则会被上限截断）。

## 3. 不变量

- **I1 只读文件、不 import adg-settings**：profile 可能只装本插件；消费方一律按文件契约读，不许 import 那个包。
- **I2 免重启实时生效**：同步发生在两个时机 —— apply 时（依赖就绪那一刻，让工具描述/系统提示组装时就用上设置值）+ 每次 run_code 出队前（让设置页改动下一轮就生效）。这就是"保存即生效"的全部实现。
- **I3 绝不阻断工具**：读文件 / 改 config 的任何异常都吞掉，next() 照常调用；同步是附加行为，失败即维持运行时默认。
- **I4 无工具、无自有状态**：本插件不注册工具、不写自己的文件；一切都从设置文件现读。
- **I5 运行时不在就隐退**：inject 含 ptcRuntime；某个 profile 若用原生执行器（没有 ptcRuntime），本插件不生效、也不报错 —— 那种环境没有 run_code 可调。

## 4. 取舍与已知限制

- **同步的是"默认预算"而不是"硬上限"**：模型在单次调用里显式传的 timeoutMs 仍优先，只是会被 maxTimeoutMs 截断。这符合"默认配置"的语义（用户要的是不写 timeoutMs 时的默认值）。
- **工具描述文本里的默认值不会随设置变**：run_code 的工具描述由运行时在定义期固化（如 "Default … capped at …"）。本插件在 apply 时已尽量让组装那刻的默认正确，但已固化的描述文字不改。这是可接受项：真正生效的是执行预算，描述只是提示。
- **为什么用监听器而不是改 composition**：run_code 由共享的 PTC 执行器提供，超时是它每次运行时的参数；在全局层挂一个监听器即可，无需 fork 执行器或改每个 agent 的配置。

## 5. 与 settings 的关系

加这一项的步骤与所有登记项一致（subplugins/settings/design.md 第 5 节）：subplugins/settings/lib/schema.mjs 加一条登记（已获用户授权，见 subplugins/settings/AGENTS.md R1 例外）+ subplugins/settings/cordis.patch.yml 出厂默认 + subplugins/settings/client.js 的 DICT zh/en + 本模块消费（读文件）+ 两边测试。本模块**不复制**那份登记，只按文件契约读 runCodeTimeoutSeconds 一个键。
