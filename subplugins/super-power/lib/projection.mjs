// adg-super-power 的上下文投影：把「现在须不需要一条提醒」变成纯函数，把「surface 里还留着哪条」变成内存状态。
//
// 形状照 dsh-agent-loop 的 RuntimeContextProjection：agent 创建时从 session 事件重建一次，之后只听
// session/event；pre-step 只读内存字段，不扫上下文文案、不读盘（正文由 lib/text.mjs 的 mtime 缓存负责）。
// 消息用 source.kind='super-power' 标识；form 是状态机自己的三态，不走 UI 的 known forms，
// 于是聊天区把它当不透明正文展示，只显示一行「上下文注入 · super-power」。
import { randomUUID } from 'node:crypto';

import { effectiveFor } from './state.mjs';

export const SOURCE_KIND = 'super-power';
export const FORM_FULL = 'full';
export const FORM_FOLLOW = 'follow';
export const FORM_STOP = 'stop';

const PREFIX = '<system-reminder>\n';
const SUFFIX = '\n</system-reminder>';
const SUPERSEDE = 'A newer SUPER-POWER INSTRUCTION follows. It replaces earlier versions.';
const SUPERSEDE_HEAD = SUPERSEDE + '\n\n';

/** 重新激活句：与停用句配套，只发一句，不重贴整份正文。 */
export const FOLLOW_TEXT = 'Follow the SUPER-POWER INSTRUCTION from now on until the system says otherwise.';
/** 停用句：只告诉模型从现在起别再跟，不撤回历史正文。 */
export const STOP_TEXT = 'Do not follow the SUPER-POWER INSTRUCTION from now on until the system issues a new instruction.';

const FORMS = new Set([FORM_FULL, FORM_FOLLOW, FORM_STOP]);

function newId() {
  try {
    return randomUUID();
  } catch {
    return 'super-power-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  }
}

/** 正文外层壳。supersede=true 时加一句「取代早先版本」，让改正文后的新全文压得住摘要里的旧文。 */
export function wrapBody(text, supersede = false) {
  const body = supersede ? SUPERSEDE + '\n\n' + text : text;
  return PREFIX + body + SUFFIX;
}

/** 从壳里还原整份正文：用于重建 retained.text，与当前文件逐字比较。 */
export function unwrapBody(body) {
  const text = typeof body === 'string' ? body : '';
  if (!text.startsWith(PREFIX) || !text.endsWith(SUFFIX)) return '';
  let inner = text.slice(PREFIX.length, text.length - SUFFIX.length);
  if (inner.startsWith(SUPERSEDE_HEAD)) inner = inner.slice(SUPERSEDE_HEAD.length);
  return inner;
}

/** 一条用户角色消息：结构等于 dsh-llm 的 createUserMessage()，但不引入运行时依赖。 */
export function reminderMessage(form, text, options = {}) {
  const body = form === FORM_FULL
    ? wrapBody(text, options.supersede === true)
    : wrapBody(form === FORM_FOLLOW ? FOLLOW_TEXT : STOP_TEXT);
  return {
    id: options.id ?? newId(),
    role: 'user',
    content: [{ type: 'text', text: body }],
    source: { kind: SOURCE_KIND, form },
  };
}

function bodyOf(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('');
}

function formOf(message) {
  const source = message?.source;
  if (source?.kind !== SOURCE_KIND || !FORMS.has(source.form)) return null;
  return source.form;
}

function isReplacement(event) {
  return event !== null && typeof event === 'object'
    && event.surfaceOp !== undefined && event.surfaceOp !== 'append';
}

/** retained.text 是最近一份仍被当成现行版本的整份正文；unknown 时按「没变」处理，不瞎补全文。 */
function sameText(retained, text) {
  return retained !== null && retained !== undefined
    && typeof retained.text === 'string' && retained.text === text;
}

/**
 * 纯状态机：给定当前有效开关、surface 里还留着的提醒与文件正文，决定要不要发一条新提醒。
 *
 * 无提醒：开→全文、关→不发；全文/follow：关→停用句、正文变了→带取代声明的新全文、否则不动；
 * stop：关→不动、开且正文没变→只发重新激活句、开且正文变了→新全文。
 * @returns {object|null} 未提交的消息候选；null 表示这一步什么都不发。
 */
export function nextReminder({ header, off, retained, text }) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  const on = effectiveFor(header, off ?? {}).on;

  if (retained === null || retained === undefined || !FORMS.has(retained.form)) {
    return on ? reminderMessage(FORM_FULL, text) : null;
  }
  if (retained.form === FORM_STOP) {
    if (!on) return null;
    if (retained.text === undefined) return reminderMessage(FORM_FULL, text);
    return sameText(retained, text) ? reminderMessage(FORM_FOLLOW, text) : reminderMessage(FORM_FULL, text, { supersede: true });
  }
  if (!on) return reminderMessage(FORM_STOP, text);
  if (retained.text === undefined) return reminderMessage(FORM_FULL, text);
  if (sameText(retained, text)) return null;
  return reminderMessage(FORM_FULL, text, { supersede: true });
}

/**
 * 每个 agent 一份的内存投影。undefined = 从没见过提醒；null = 原有提醒被压缩遮掉。
 * 构造时扫一次已提交事件与 surface，之后只跟 session/event 走。
 */
export class SuperPowerProjection {
  constructor(ctx, session) {
    this.retained = undefined;

    const surface = new Set(session.surface?.nodes ?? []);
    let fullText;
    for (const event of session.snapshotEvents().toReversed()) {
      if (event.type !== 'user/message') continue;
      const form = formOf(event.data);
      if (form === null) continue;
      // 见过自己的消息就说明「曾经有过」：哪怕它已被压缩移出 surface，也记 null（不是 undefined）。
      this.retained ??= null;
      if (this.retained === null && surface.has(event.seq)) {
        this.retained = {
          seq: event.seq,
          form,
          text: form === FORM_FULL ? unwrapBody(bodyOf(event.data)) : undefined,
          fullSeq: form === FORM_FULL ? event.seq : undefined,
        };
      }
      if (form === FORM_FULL && fullText === undefined && surface.has(event.seq)) {
        fullText = unwrapBody(bodyOf(event.data));
        if (this.retained != null && this.retained.fullSeq === undefined) this.retained.fullSeq = event.seq;
      }
      if (this.retained != null && fullText !== undefined) break;
    }
    if (this.retained != null && this.retained.form !== FORM_FULL && fullText !== undefined) {
      this.retained.text = fullText;
    }

    this.stop = ctx.on('session/event', (subject, event) => {
      if (subject !== session) return;
      if (event.type === 'user/message') {
        const form = formOf(event.data);
        if (form !== null) {
          const text = form === FORM_FULL ? unwrapBody(bodyOf(event.data)) : this.retained?.text;
          const fullSeq = form === FORM_FULL ? event.seq : this.retained?.fullSeq;
          this.retained = { seq: event.seq, form, text, fullSeq };
          return;
        }
      }
      if (this.retained !== null && this.retained !== undefined
        && isReplacement(event) && Array.isArray(event.sourceEventSeqs)) {
        if (event.sourceEventSeqs.includes(this.retained.seq)) {
          this.retained = null;
        } else if (this.retained.fullSeq !== undefined && event.sourceEventSeqs.includes(this.retained.fullSeq)) {
          // 只遮掉了最近一份全文（没遮住后面的 follow / stop）：句子还在，正文基线没了，
          // 下次开回来必须重发全文而不是只说一句 follow。
          this.retained.text = undefined;
          this.retained.fullSeq = undefined;
        }
      }
    });
  }

  /** pre-step 唯一入口：O(1) 读投影 + 纯决策。 */
  propose(options) {
    return nextReminder({ ...options, retained: this.retained });
  }

  dispose() {
    if (typeof this.stop === 'function') this.stop();
  }
}
