---
title: tool-timeout-mgm 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-11-27
---

# testing-guide.md — tool-timeout-mgm（Adg run_code 超时调节插件）

## 1. 命令

cwd = subplugins/tool-timeout-mgm/：

    node --test test                         # 单元测试，零副作用
    node --test --test-isolation=none test   # DSH 沙箱里必须加这个 flag

全部用例零副作用：不弹通知、不起进程、不读写真机 profile —— 落盘一律在 fs.mkdtempSync() 的临时目录里（靠 DSH_PROFILE_DIR 指过去，用例结束恢复环境变量）。

## 2. 用例总表

test/user-settings.test.mjs（读设置文件）：

| 用例 | 钉住 | 判据 |
|---|---|---|
| 默认值 | I1 | DEFAULT_TIMEOUT_SECONDS=300、MIN=1、MAX=3600，USER_DEFAULTS={runCodeTimeoutSeconds:300} |
| settingsFile 优先序 | I1 | DSH_PROFILE_DIR > DSH_HOME > ~/.dsh，文件名 adg-settings.json |
| 文件不存在 | I2 | 全默认 300 |
| 合法整数 / 数字串 | I2 | 900、'120' 如实读出 |
| 超范围 / 非整数 / 缺键 | I2 | 0 / 3601 / 12.5 / 'x' / null / true / 缺键 → 回落 300 |
| 坏 JSON / 非对象 / 数组 | I2 | 全默认，不抛错 |

test/apply.test.mjs（同步进运行时 config）：

| 用例 | 钉住 | 判据 |
|---|---|---|
| 名字与注入面 | I4 / I5 | name='adg-tool-timeout-mgm'；inject=['tools','ptcRuntime'] |
| apply 时即同步 | I2 | apply 后 config.timeoutMs === 设置秒数×1000 |
| 设置超过初始 max → 抬高 max | I2 | 设置 3600 → timeoutMs 与 maxTimeoutMs 都 3600000 |
| 每次 run_code 前再同步 + next 透传 | I2 / I3 | 中途改文件 → 下一轮 timeoutMs 更新；next() 返回值原样返回 |
| 非 run_code 不触碰 config | I1 | 调别的工具后 config.timeoutMs 不变 |
| 无 ptcRuntime 不抛错 | I5 | 仍转发 next() |
| 执行器异常被吞 | I3 | get 抛错时 next() 仍被调用、返回其值 |

## 3. 消费方契约（与 settings 的漂移）

subplugins/settings/test/settings.test.mjs 里有一条「漂移: run_code 超时一项…」用例：核对 subplugins/settings/lib/schema.mjs 里 consumer === 'adg-tool-timeout-mgm' 的键逐项等于本模块 lib/user-settings.mjs 的 USER_DEFAULTS，且默认值（300）、min（1）、max（3600）、STORE_NAME（adg-settings.json）两边相等。改任一侧都要两边都绿。

## 4. 未观测

**未观测**：重启 dsh 后，在设置页把「run_code 超时」改成某值（例如 600），再让调度者或子代理发一次**不写 timeoutMs 的 run_code**，其实际执行预算是否等于 600 秒；量法：重启 dsh → 设置页保存 600 秒 → 新会话里跑一个会略超 300 秒的 run_code（例如刻意 sleep），观察它在 300 秒后是否仍继续、在 600 秒上下才被终止；或读运行时 config.timeoutMs 是否为 600000。本模块的单元测试只证明"值被同步进 config"，证明不了"真机 run_code 的实际超时行为"。
