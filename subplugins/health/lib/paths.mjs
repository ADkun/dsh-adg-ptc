// adg-health 用到的几个固定路径与文案（只此一处，别处一律 import）。

import { homedir } from 'node:os';
import { join } from 'node:path';

/** 这份 preset 的问题入口（体检报告末尾与 README 里都指向它）。 */
export const ISSUE_URL = 'https://github.com/ADkun/dsh-adg-ptc/issues';

/** 修法：重跑 install 不会修好"DSH 升级带来的坏"，所以先更新仓库再重装。 */
export const FIX_HINT = '换到支持这个 DSH 版本的 adg-ptc（先更新仓库，再按 README 的重装口径装一遍）；问题提 ' + ISSUE_URL;

/** 用户根：DSH_HOME 优先，缺省 ~/.dsh（与 notify / skill-inject / settings 同一套拼法）。 */
export function homeDir() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** 体检日志：人看的证据流水，每次有问题/版本变了追加一段。 */
export function logPath(home = homeDir()) {
  return join(home, 'adg-health.log');
}

/** 体检快照：机器读的最近一次结果（命令行用它显示"上次宿主里看到的状态"）。 */
export function statePath(home = homeDir()) {
  return join(home, 'adg-health.json');
}
