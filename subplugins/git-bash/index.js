/**
 * dsh-git-bash — 提供一个名为 `bash` 的工具，通过本机 Git Bash（bash.exe）执行命令。
 *
 * 设计要点：
 *   · 只依赖 node 内建模块（child_process / fs / os / path / url / module），
 *     不 import 任何 @deepseek-ai/* 运行时包，因此作为 profile 的 bundle 安装时
 *     不需要额外依赖、不需要构建。
 *   · Git Bash 可执行文件路径可配置（Config.gitBashPath）。留空时自动在常见安装
 *     位置与 PATH 上探测；配置为目录时会自动补 bin/bash.exe、usr/bin/bash.exe。
 *   · 命令通过 `bash --login -c <command>`（loginShell 可关）执行，工作目录由
 *     spawn 的 cwd 决定，退出码原样透传；非零退出只上报、不抛错。
 *   · 输出（stdout+stderr）按原始字节合并，超过 maxOutputBytes 截断并标记。
 *   · 支持 AbortSignal：tool 被取消或本地超时时结束整棵进程树。
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const name = 'dsh-git-bash'
/** workingDirectory 必须列进 inject：否则 apply 早于服务注册，ctx.get 拿到 undefined 后
 *  整个会话都回退到 Host 的 process.cwd()（dsh 命令启动目录），而非会话工作区。 */
export const inject = ['tools', 'workingDirectory']

export const SCHEMA_SPECIFIER = '@deepseek-ai/schemastery'

/** 配置缺省值（Config 只是给设置页生成表单；无 schemastery 时这些值兜底）。 */
const DEFAULTS = {
  gitBashPath: '',
  defaultWorkdir: '',
  defaultTimeoutMs: 120000,
  loginShell: true,
  maxOutputBytes: 1048576,
}

/** 常见 Git for Windows 安装位置，供自动探测。 */
const KNOWN_BASH_PATHS = [
  'D:\\soft\\Git\\bin\\bash.exe',
  'D:\\soft\\Git\\usr\\bin\\bash.exe',
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
]

const message = (error) => (error && error.message ? String(error.message) : String(error))

// --- Config 描述符（尽量加载 schemastery 以生成设置页表单）------------------

function schemaBases() {
  const bases = [import.meta.url]
  let home = process.env.DSH_HOME || ''
  if (!home) {
    try {
      home = join(homedir(), '.dsh')
    } catch {
      home = ''
    }
  }
  const dirs = []
  if (process.env.DSH_PROFILE_DIR) dirs.push(process.env.DSH_PROFILE_DIR)
  if (home && process.env.DSH_PROFILE) dirs.push(join(home, 'profiles', process.env.DSH_PROFILE))
  // Host 进程不一定继承 DSH_PROFILE*/DSH_HOME 环境变量；直接扫 profiles 目录，
  // 只要有任意一个 profile 装了 @deepseek-ai/schemastery 就能解析到（同一份包）。
  if (home) {
    try {
      const profilesDir = join(home, 'profiles')
      for (const entry of readdirSync(profilesDir)) {
        const dir = join(profilesDir, entry)
        try {
          if (statSync(join(dir, 'package.json')).isFile()) dirs.push(dir)
        } catch {
          // 跳过非目录 / 无 package.json
        }
      }
    } catch {
      // 没有 profiles 目录就忽略
    }
  }
  // 兜底：全局 npm 安装的 dsh 自带一份 schemastery。
  if (process.env.APPDATA) {
    dirs.push(join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'))
  }
  for (const dir of dirs) {
    try {
      bases.push(pathToFileURL(join(dir, 'package.json')).href)
    } catch {
      // 忽略无法转 URL 的目录
    }
  }
  return bases
}

/**
 * DSH 依据本插件自己的 `Config` 描述符生成设置表单。以 `link:` 安装的包只能从
 * profile 的 node_modules 解析到 @deepseek-ai/schemastery，所以用 createRequire
 * 在 try/catch 里加载：解析不到的部署只是失去设置表单，绝不拖垮插件本身。
 */
function loadSchema() {
  for (const base of schemaBases()) {
    try {
      const require = createRequire(base)
      const z = require(SCHEMA_SPECIFIER)
      if (typeof z?.object !== 'function') continue
      return z.object({
        gitBashPath: z.string().default(DEFAULTS.gitBashPath).volatile(),
        defaultWorkdir: z.string().default(DEFAULTS.defaultWorkdir).volatile(),
        defaultTimeoutMs: z.number().default(DEFAULTS.defaultTimeoutMs).volatile(),
        loginShell: z.boolean().default(DEFAULTS.loginShell).volatile(),
        maxOutputBytes: z.number().default(DEFAULTS.maxOutputBytes).volatile(),
      })
    } catch {
      // 试下一个基准路径
    }
  }
  return undefined
}

export const Config = loadSchema()

function resolveConfig(config) {
  const raw = config && typeof config === 'object' ? config : {}
  const str = (value, fallback) => (typeof value === 'string' ? value.trim() : fallback)
  const num = (value, fallback, min) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= min ? Math.floor(parsed) : fallback
  }
  return {
    gitBashPath: str(raw.gitBashPath, DEFAULTS.gitBashPath),
    defaultWorkdir: str(raw.defaultWorkdir, DEFAULTS.defaultWorkdir),
    defaultTimeoutMs: num(raw.defaultTimeoutMs, DEFAULTS.defaultTimeoutMs, 1),
    loginShell: typeof raw.loginShell === 'boolean' ? raw.loginShell : DEFAULTS.loginShell,
    maxOutputBytes: num(raw.maxOutputBytes, DEFAULTS.maxOutputBytes, 1),
  }
}

// --- Git Bash 路径解析 -------------------------------------------------------

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * 解析 bash.exe 的绝对路径。
 *   · 配置了路径且是目录：在其下找 bin/bash.exe、usr/bin/bash.exe、bash.exe。
 *   · 配置了具体文件/命令：原样使用（尊重用户配置，即使存在性检查失败，交给 spawn 报错）。
 *   · 未配置：常见安装位置 + Program Files / LOCALAPPDATA + PATH 依次探测。
 */
function resolveBashPath(configured) {
  const raw = typeof configured === 'string' ? configured.trim() : ''
  if (raw) {
    if (isDirectory(raw)) {
      for (const rel of [join('bin', 'bash.exe'), join('usr', 'bin', 'bash.exe'), 'bash.exe']) {
        const candidate = join(raw, rel)
        if (existsSync(candidate)) return candidate
      }
      return join(raw, 'bin', 'bash.exe')
    }
    return raw
  }
  const candidates = [...KNOWN_BASH_PATHS]
  for (const envName of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) {
    const base = process.env[envName]
    if (base) {
      candidates.push(join(base, 'Git', 'bin', 'bash.exe'))
      candidates.push(join(base, 'Programs', 'Git', 'bin', 'bash.exe'))
    }
  }
  const seen = new Set()
  for (const candidate of candidates) {
    if (!candidate) continue
    const key = candidate.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // 忽略不可访问的候选
    }
  }
  // 兜底：交给 PATH 上的 bash
  return 'bash'
}

// --- 进程执行 ---------------------------------------------------------------

/**
 * 结束一棵进程树：Windows 上 bash.exe 会派生子进程（sleep、git 等），只杀父进程会
 * 留下孤儿进程继续往继承的管道里写数据。所以**先**用 `taskkill /T /F` 在父进程还活着
 * 时按树枚举子进程（顺序很重要：父进程先死，/T 就枚举不到子进程了），再补一刀 kill。
 */
function killTree(child) {
  if (!child) return
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      killer.on('error', () => {})
    } catch {
      // 忽略
    }
  }
  try {
    child.kill()
  } catch {
    // 进程可能已退出
  }
}

function runBash(params) {
  const { bashPath, loginShell, command, workdir, timeoutMs, maxOutputBytes, signal } = params
  return new Promise((resolve) => {
    const args = loginShell ? ['--login', '-c', command] : ['-c', command]
    let child
    try {
      child = spawn(bashPath, args, {
        cwd: workdir || undefined,
        windowsHide: true,
        env: process.env,
      })
    } catch (error) {
      resolve({
        output: `启动 Git Bash 失败（${bashPath}）：${message(error)}`,
        exitCode: -1,
        truncated: false,
      })
      return
    }

    const chunks = []
    let bytes = 0
    let truncated = false
    let settled = false
    let timedOut = false
    let aborted = false
    let finalCode
    let timer = null
    let graceTimer = null

    const append = (buf) => {
      if (bytes >= maxOutputBytes) {
        truncated = true
        return
      }
      const remain = maxOutputBytes - bytes
      if (buf.length > remain) {
        chunks.push(buf.subarray(0, remain))
        bytes = maxOutputBytes
        truncated = true
      } else {
        chunks.push(buf)
        bytes += buf.length
      }
    }

    const onAbort = () => {
      aborted = true
      killTree(child)
    }

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (graceTimer) {
        clearTimeout(graceTimer)
        graceTimer = null
      }
      if (signal) {
        try {
          signal.removeEventListener('abort', onAbort)
        } catch {
          // 忽略
        }
      }
    }

    // 不用 'close' 作为唯一收敛点：当命令被结束时，可能还有孙进程持有继承的 stdio
    // 管道，'close' 会永远不来。以 'exit'（进程已终止）为准，并留一小段宽限期把管道
    // 里已缓冲的数据收完；正常命令的 'close' 通常先到，直接收敛。
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
      let out = Buffer.concat(chunks).toString('utf8')
      if (truncated) out += `\n[输出已截断：超过 ${maxOutputBytes} 字节上限]`
      if (timedOut) out += `\n[已超时：${timeoutMs}ms 后终止]`
      if (aborted) out += '\n[已取消]'
      let exitCode = typeof finalCode === 'number' ? finalCode : -1
      if (timedOut || aborted) exitCode = -1
      resolve({ output: out, exitCode, truncated })
    }

    child.on('error', (error) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({
        output: `启动 Git Bash 失败（${bashPath}）：${message(error)}`,
        exitCode: -1,
        truncated: false,
      })
    })
    if (child.stdout) child.stdout.on('data', append)
    if (child.stderr) child.stderr.on('data', append)
    child.on('exit', (code) => {
      if (typeof code === 'number') finalCode = code
      if (!graceTimer) {
        graceTimer = setTimeout(finish, 300)
        if (typeof graceTimer.unref === 'function') graceTimer.unref()
      }
    })
    child.on('close', (code) => {
      if (typeof code === 'number') finalCode = code
      finish()
    })

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        killTree(child)
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
    }

    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

// --- 工具定义 ---------------------------------------------------------------

function normalizeTimeout(value, fallback) {
  const parsed = Number(value)
  if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
  return fallback
}

export function apply(ctx, config) {
  const cfg = resolveConfig(config)
  // 一次解析即可：配置变化会让本插件重载，apply 会带着新配置重跑。
  const configuredBash = resolveBashPath(cfg.gitBashPath)

  const definition = {
    name: 'bash',
    description:
      'Run a command in the local Git Bash (bash.exe) on this machine and return its combined ' +
      'stdout/stderr plus the exit code. Use it for shell commands, scripts, git, and file ' +
      'operations that are natural in a bash shell. The working directory defaults to the ' +
      "session's working directory (override with `workdir`). A non-zero exit is reported, not thrown.",
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        command: {
          type: 'string',
          description: 'The bash command line to execute (passed to `bash -c`).',
        },
        workdir: {
          type: 'string',
          description:
            'Working directory for the command (Windows path like D:\\\\x or a bash path like /d/x). ' +
            'Defaults to the configured defaultWorkdir, else the session working directory.',
        },
        timeoutMs: {
          type: 'integer',
          description:
            'Kill the command after this many milliseconds. Defaults to the configured defaultTimeoutMs.',
        },
      },
      required: ['command'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          output: { type: 'string', description: 'Combined stdout and stderr, decoded as UTF-8.' },
          exitCode: {
            type: 'integer',
            description: 'Process exit code. -1 when bash could not start or was killed.',
          },
          truncated: {
            type: 'boolean',
            description: 'Whether output was truncated at the configured maxOutputBytes.',
          },
        },
        required: ['output', 'exitCode', 'truncated'],
      },
      render(args, value) {
        const lines = []
        if (value && typeof value.output === 'string' && value.output.length > 0) {
          lines.push(value.output)
        }
        if (value && value.exitCode !== 0) {
          lines.push(`[exit code: ${value.exitCode}]`)
        }
        if (lines.length === 0) lines.push('(no output)')
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const command = args && typeof args.command === 'string' ? args.command : ''
      if (!command.trim()) {
        return { output: '（命令为空，未执行）', exitCode: -1, truncated: false }
      }

      const requestedWorkdir = args && typeof args.workdir === 'string' ? args.workdir.trim() : ''
      let workdir = ''
      if (requestedWorkdir) {
        workdir = requestedWorkdir
      } else if (cfg.defaultWorkdir) {
        workdir = cfg.defaultWorkdir
      } else if (exec && exec.agent) {
        try {
          workdir = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
        } catch (error) {
          return {
            output: `无法解析会话工作目录：${message(error)}`,
            exitCode: -1,
            truncated: false,
          }
        }
      } else {
        return {
          output: 'bash 需要 agent 会话来解析工作目录',
          exitCode: -1,
          truncated: false,
        }
      }

      const timeoutMs = normalizeTimeout(args ? args.timeoutMs : undefined, cfg.defaultTimeoutMs)

      const result = await runBash({
        bashPath: configuredBash,
        loginShell: cfg.loginShell,
        command,
        workdir,
        timeoutMs,
        maxOutputBytes: cfg.maxOutputBytes,
        signal: exec ? exec.signal : undefined,
      })

      try {
        ctx.logger?.debug?.(
          `dsh-git-bash: bash exit=${result.exitCode} truncated=${result.truncated} workdir=${workdir}`,
        )
      } catch {
        // 日志失败不影响结果
      }

      return { output: result.output, exitCode: result.exitCode, truncated: result.truncated }
    },
  }

  ctx.effect(() => {
    const dispose = ctx.tools.register(definition)
    return () => {
      try {
        dispose()
      } catch {
        // 已卸载
      }
    }
  }, 'dsh-git-bash: register bash tool')
}
