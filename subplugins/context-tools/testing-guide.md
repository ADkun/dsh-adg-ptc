---
title: adg-context-tools 测试
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-13
---

# adg-context-tools 测试

## 入口

```
cd subplugins/context-tools
node --test test
```

全部用例零副作用：临时 profile 建在 `fs.mkdtempSync()` 下，结束时删除；不读写真实 profile、不启动 dsh。

## 覆盖矩阵

| 用例 | 断言 |
|---|---|
| 映射表 | 四组顺序固定且冻结；billion 四个工具名逐字正确 |
| 只装 billion-context | 只出现它的四个名字，不出现其它组名字 |
| 只装 compaction-weave | 四个名字全有，且无 billion / save-token 字样 |
| 只装 dsh-adg-compact | 只出现 fold / unfold / recall / budget / delay |
| 两个都装 | 名字按表顺序并入同一句，正文逐字相等 |
| save-token | 只装它时只出现 `save_token_expand` |
| 都不装 | 正文为空串（整句不出现） |
| 判据 | 在 bundles 里但 node_modules 缺失 / patch 缺失都不算装 |
| 映射表可扩展 | 追加一条 demo 组即可被探测并进入正文 |
| 缓存 | 同 mtime 复用；package.json 变化后刷新 |
| profile 目录解析 | `profileContext.dir` 优先；无则 `DSH_PROFILE_DIR` 兜底；无 ctx/env 返回空串（绝不退化成 `~/.dsh`）；`DSH_HOME` 仅当 `profiles/` 下恰好一个 profile 才用 |
| 真实默认路径 | 只给 `ctx.get("profileContext").dir`（不注入任何 env/profileDir）即命中已装 bundle，文案正确；也走 `apply()`+`agent/created`+`section.text()` 真实链路 |
| env 兜底 | ctx 无 profileContext 时用 `DSH_PROFILE_DIR` 命中已装 bundle |
| 插件接线 | name/inject 契约、只给 adg-ptc 注册、正文每次现求值、空集合也注册空 section |

## 与整体安装的联合验证

`install.ps1` / `install.sh` 会把本插件装进每个 profile；重启 dsh 后新建 Adg 会话，系统提示词里应出现与当前 profile 实际安装插件一致的那句说明。拿掉相关插件后最迟 1.5 秒后的下一次组装应自动消失。
