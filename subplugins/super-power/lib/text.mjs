// 两段注入正文的来源。都**每次组装现读**（两个 section 的 text 都是 provider），所以
// 改正文 / 换开关在下一轮请求就生效，不需要重启。
//
//   - 预算段：读 $DSH_HOME/adg-super-power.md（用户可手改的那份，纯注入正文，文件里写什么
//     就发什么）。缺文件 / 空文件 → 这一段不发，也不报错。
//   - 思维框架段：读 $DSH_HOME/skills/thinking-framework/SKILL.md 的正文（去掉 frontmatter），
//     **不把正文复制进本包** —— 一份真相，改技能就换提示词（用户定稿 Q8B）。
import fs from 'node:fs';
import path from 'node:path';

import { skillsDir, textFile } from './state.mjs';

/** 思维框架技能目录名（与 adg-skill-inject 的 skillsRoot 口径一致）。 */
export const FRAMEWORK_SKILL = 'thinking-framework';

/**
 * 剥掉 Markdown 头的 YAML frontmatter（`---\n…\n---\n`）。
 * 与 adg-skill-inject 的同名函数同形：两份实现各自独立（两个包互不 import），有单测钉住。
 */
export function stripFrontmatter(raw) {
  const body = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!body.startsWith('---')) return body;
  const end = body.indexOf('\n---', 3);
  if (end < 0) return body;
  const after = body.indexOf('\n', end + 4);
  return after < 0 ? '' : body.slice(after + 1);
}

function readTextFile(file) {
  try {
    return String(fs.readFileSync(file, 'utf8')).replace(/\r\n/g, '\n').trim();
  } catch {
    return '';
  }
}

export function frameworkFile(root = skillsDir()) {
  return path.join(root, FRAMEWORK_SKILL, 'SKILL.md');
}

export function readBudgetText(file = textFile()) {
  return readTextFile(file);
}

export function readFrameworkText(file = frameworkFile()) {
  return stripFrontmatter(readTextFile(file)).trim();
}

/**
 * 一次组装要用的两段正文。两个都可能为空串（＝那一段不发）。
 * 空的语义是"没有内容"，调用方不补默认值：默认话术写死在代码里，用户就永远改不动它。
 */
export function sectionTexts(options = {}) {
  return {
    budget: readBudgetText(options.textFile ?? textFile()),
    framework: readFrameworkText(options.frameworkFile ?? frameworkFile()),
  };
}
