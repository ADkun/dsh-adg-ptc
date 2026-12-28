#!/usr/bin/env node
// DSH 客户端 DOM 契约预检：升级 dsh 后，client 子插件依赖的 data-* 契约若被删或改名，
// 界面会静默失效（0.4.0-alpha.2 就把 data-conversation-composer-overlay 拿掉了）。
// check-dsh-compat.mjs 只核包名与 engines，判不了 DOM；这一枚补上。
//
// 做法：下面 CONTRACTS 是「本仓读取的、由 dsh 提供的 DOM 契约」的唯一事实源；对每条在已装
// dsh 的 dsh-client-*/lib/client.js 里找它的 kebab 写法或 dataset 的 camel 写法，两种都没有
// 就算该契约在客户端已不存在 = ERROR（那处界面会静默失效）。只收 dsh 提供的契约；本仓自己
// 注入的 data-adg-* 等不收（归各子插件单测）。
//
// 用法：
//   node tools/check-dsh-dom.mjs                 # 对 PATH 上的 dsh 安装做检查
//   node tools/check-dsh-dom.mjs --install <dir> # 指定安装树（同 check-dsh-compat）
// 退出码：0 通过 / 1 有契约缺失 / 2 找不到或读不了安装树。
// 零依赖。

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findInstall } from './check-dsh-compat.mjs'

export const CONTRACTS = [
  { token: 'data-chat-anchor-key', usedBy: 'turn-bookmarks / scroll-memory（轮次锚点 / 阅读位置）' },
  { token: 'data-turn-tail', usedBy: 'turn-bookmarks（轮次尾部标记）' },
  { token: 'data-chat-flow', usedBy: 'scroll-memory（滚动流）' },
  { token: 'data-chat-turn', usedBy: 'turn-bookmarks（轮次容器）' },
  { token: 'data-conversation-scroll', usedBy: 'scroll-memory（会话滚动区）' },
  { token: 'data-conversation-session', usedBy: 'pinned-sessions（会话区）' },
  { token: 'data-conversation-content', usedBy: 'scroll-memory（会话内容区）' },
  { token: 'data-conversation-region', usedBy: 'maximize（正文区空白处双击：最近祖先的 region 值必须等于 chat）' },
  { token: 'data-composer-seat', usedBy: 'maximize（全屏隐藏输入框的主选择器）' },
  { token: 'data-sidebar-list-area', usedBy: 'pinned-sessions（侧边栏列表区）' },
]

// kebab 属性名 -> dataset 的 camelCase 写法（data-chat-anchor-key -> chatAnchorKey）。
export function camelOf(attr) {
  return attr.slice(5).replace(/-([a-z])/g, (whole, c) => c.toUpperCase())
}

// 在客户端 bundle 文本里找契约：kebab 或 camel 命中即算存在（任一形态都消失才算真删）。
export function contractPresent(attr, texts) {
  const camel = camelOf(attr)
  for (const text of texts) {
    if (text.includes(attr) || text.includes(camel)) return true
  }
  return false
}

// 收集安装树里所有 dsh-client-*/lib/client.js 的文本。
export function readClientBundles(packagesDirs) {
  const bundles = []
  for (const dir of packagesDirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.indexOf('dsh-client-') !== 0) continue
      const clientJs = join(dir, entry.name, 'lib', 'client.js')
      if (!existsSync(clientJs)) continue
      try { bundles.push(readFileSync(clientJs, 'utf8')) } catch (err) { void err }
    }
  }
  return bundles
}

function main() {
  const errors = []
  const at = process.argv.indexOf('--install')
  const installArg = at >= 0 ? process.argv[at + 1] : undefined
  if (at >= 0 && installArg === undefined) {
    process.stderr.write('--install 后面要给安装树路径（npm 前缀 / @deepseek-ai 目录 / dsh 包目录）')
    process.exit(2)
  }
  const packagesDirs = findInstall(installArg)
  if (packagesDirs === undefined) {
    process.stderr.write('找不到 dsh 安装树：--install 没给、DSH_ANCHOR 没指、PATH 上也没有 dsh 垫片')
    process.exit(2)
  }
  const texts = readClientBundles(packagesDirs)
  if (texts.length === 0) {
    process.stderr.write('安装树里没有 dsh-client-*/lib/client.js（目录：' + packagesDirs.join(' / ') + '）')
    process.exit(2)
  }
  console.log('目标 dsh 安装：' + packagesDirs.filter((d) => existsSync(d)).join(' + ') + '（' + texts.length + ' 个 client bundle）')
  for (const c of CONTRACTS) {
    if (!contractPresent(c.token, texts)) {
      errors.push(c.token + ' 在已装 dsh 客户端里已不存在（kebab/camel 都没有）—— 依赖它的 ' + c.usedBy + ' 会静默失效；升级指南若提到该 attribute 被移除/改名，就改那处子插件')
    }
  }
  for (const message of errors) console.log('ERROR ' + message)
  if (errors.length > 0) {
    console.log('不通过：' + errors.length + ' 个 DOM 契约缺失')
    process.exit(1)
  }
  console.log('通过：' + CONTRACTS.length + ' 个 dsh 客户端 DOM 契约都还在')
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
