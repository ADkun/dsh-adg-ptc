// adg-health 的三张脸：日志（给人/给 agent 指路的证据流水）、终端表、会话里那一句。

import { FIX_HINT } from './paths.mjs';
import { summarize } from './checks.mjs';

/** 段头时间戳（本地时间）：YYYY-MM-DD HH:MM。 */
export function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
  );
}

function versionLine(version, verified) {
  const now = version ?? '查不到';
  const was = verified ?? '未登记';
  return now === was ? 'DSH ' + now + '（adg 验过）' : 'DSH ' + now + '（adg 验过 ' + was + '）';
}

/**
 * 日志正文：一段 = 一次体检。只写坏项与"其余正常"，不写逐条通过项（那是噪音）。
 * @param {{at: string, version: string|null, verified: string|null, profileName: string|null, results: object[]}} input
 */
export function renderLog(input) {
  const { at, version, verified, profileName, results } = input;
  const { broken, absent, ok } = summarize(results);
  const lines = [];
  lines.push('[' + at + '] adg 体检 · profile ' + (profileName ?? '（未知）') + ' · ' + versionLine(version, verified));
  lines.push('坏 ' + broken.length + ' · 正常 ' + ok.length + ' · 没装 ' + absent.length);
  for (const item of broken) {
    for (const problem of item.problems) lines.push('x ' + item.feature + '（' + item.plugin + '）：' + problem);
  }
  if (ok.length > 0) lines.push('v 正常：' + ok.map((item) => item.feature).join('、'));
  if (absent.length > 0) lines.push('- 没装：' + absent.map((item) => item.plugin).join('、'));
  lines.push('修法：' + FIX_HINT);
  return lines.join('\n') + '\n';
}

/**
 * 会话里那一句：只在有坏项时出现。它只负责"点名 + 指到日志"，细节都在日志里。
 * @param {{version: string|null, verified: string|null, results: object[], logPath: string}} input
 */
export function renderSection(input) {
  const { version, verified, results, logPath } = input;
  const { broken } = summarize(results);
  if (broken.length === 0) return '';
  const features = broken.map((item) => item.feature).join('、');
  const lines = [];
  lines.push('## adg 体检：' + broken.length + ' 项功能可能失效');
  lines.push(
    '可能不工作的功能：' + features + '。现在的 DSH 是 ' + (version ?? '未知版本') +
      '，adg 是对着 ' + (verified ?? '未登记的版本') + ' 验的。',
  );
  lines.push('明细与证据（每次体检追加一段）：' + logPath);
  lines.push('请在本次回复开头用一句话把「有几项功能可能失效 + 这个日志路径」告诉用户；不要修改任何文件。');
  return lines.join('\n');
}

/** 一个字符占几格：CJK / 全角算两格，别的一格（终端对齐用）。 */
function charWidth(char) {
  const code = char.codePointAt(0);
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x20000 && code <= 0x3fffd);
  return wide ? 2 : 1;
}

function width(text) {
  let total = 0;
  for (const char of text) total += charWidth(char);
  return total;
}

function pad(text, size) {
  const gap = size - width(text);
  return gap > 0 ? text + ' '.repeat(gap) : text;
}

/**
 * 终端表：每个插件一行；坏了就在下面缩进写原因，并给出证据位置。
 * @param {string} profileName
 * @param {object[]} results
 * @param {{runtime?: boolean, verbose?: boolean}} [options]
 *   runtime=true 表示这一列有宿主状态可写；verbose=true 时连通过项也打证据文件
 */
export function renderTable(profileName, results, options = {}) {
  const { broken, absent, ok } = summarize(results);
  const lines = ['profile ' + profileName + '：坏 ' + broken.length + ' · 正常 ' + ok.length + ' · 没装 ' + absent.length];
  for (const item of results) {
    const mark = item.state === 'broken' ? 'x' : item.state === 'absent' ? '-' : 'v';
    let row = mark + ' ' + pad(item.plugin, 22) + pad(item.feature, 26);
    if (item.state === 'absent') {
      lines.push('  ' + row + '没装');
      continue;
    }
    const done = item.needs.filter((need) => need.ok).length;
    row += '契约 ' + done + '/' + item.needs.length;
    if (options.runtime === true && item.phase !== undefined) row += '   宿主 ' + (item.phase ?? '查不到');
    lines.push('  ' + row);
    for (const problem of item.problems) lines.push('      ' + problem);
    const wanted = item.state === 'broken' || options.verbose === true;
    if (wanted) {
      for (const need of item.needs) {
        const where = need.file === null ? '没找到' : '在 ' + need.need.pkg + '/' + need.file;
        if (need.ok || item.state === 'broken') lines.push('      · ' + need.need.name + ' ' + where);
      }
    }
  }
  return lines.join('\n');
}
