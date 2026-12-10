/**
 * adg-turn-bookmarks · 轮次预览折叠规则（纯函数，零 IO）。
 *
 * 书签管理页 hover 轮次时要显示"这一轮问了什么、答了什么"，与 dsh 会话页右侧
 * TurnNavigator 的悬停预览同一口径。dsh 用 turnOutline 投影把整条日志折叠成每轮的
 * {prompt, response}：turn/start 起一轮，该轮第一条 source.kind==='user' 的 user/message
 * 作 prompt，最新一条带文本的 assistant/message 作草稿、在 turn/end 提交为 response；
 * 预算固定 prompt 50 字一行、response 120 字三行，超出截断加省略号。
 *
 * 本文件刻意镜像同一算法与同一预算（不 import 任何 dsh 包），保证同一轮在"会话页轨道"
 * 与"书签管理页"上显示同样的字。折叠只依赖事件流本身，坏行/未知事件一律跳过。
 *
 * @module adg-turn-bookmarks/lib/outline
 */

/** prompt 预览预算：轨道卡一行（13px 强）。 */
export const PROMPT_PREVIEW_LIMIT = 50;
/** response 预览预算：轨道卡三行（12px caption）。 */
export const RESPONSE_PREVIEW_LIMIT = 120;

/**
 * 取消息 content 里的文本块，空格拼接、压缩空白、超限截断加省略号。
 * 逐块设上界（limit*2）后再整体归一，避免单个超大块被整段拼接/正则——与 dsh 投影一致。
 * @param {unknown} content 消息 content（预期 [{type:'text',text:'...'}, ...]）
 * @param {number} limit 预算字符数
 * @returns {string}
 */
export function previewText(content, limit) {
  if (!Array.isArray(content)) return '';
  let text = '';
  let unread = false;
  for (const block of content) {
    if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') continue;
    if (text.length >= limit * 2) {
      unread = true;
      break;
    }
    const clipped = block.text.length > limit * 2;
    const chunk = clipped ? block.text.slice(0, limit * 2) : block.text;
    text += text === '' ? chunk : ' ' + chunk;
    if (clipped) {
      unread = true;
      break;
    }
  }
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length > limit - 1) return normalized.slice(0, limit - 1).trimEnd() + '…';
  return unread ? normalized + '…' : normalized;
}

/**
 * 把一次会话的事件流折叠成「轮次号 -> {prompt, response}」。
 * 与 dsh 的 turnOutline 投影逐条对齐：顺序护栏（turn 必须递增）、只认 source.kind==='user'
 * 的首条提问、response 在 turn/end 提交最新草稿。进行中的最后一轮也给 prompt（response 留空）。
 * @param {Iterable<unknown>} events 逐条会话事件（已 JSON.parse）
 * @returns {Record<string, {prompt: string, response: string}>} 键为轮次号的字符串
 */
export function foldTurnPreviews(events) {
  const result = {};
  let last = null;
  let draft = '';
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue;
    switch (event.type) {
      case 'turn/start': {
        const data = event.data;
        const turn = data === undefined || data === null ? undefined : data.turn;
        if (!Number.isInteger(turn) || turn < 0) break;
        if (last !== null && turn <= last.turn) break;
        // 被下一个 turn/start 顶替、却没有自身 turn/end 的中间轮：权威 turnOutline 会保留它的条目
        // （prompt 有、response 仍为空）。这里先落盘，防 dsh 未来改中止语义时静默丢预览。
        if (last !== null && !Object.prototype.hasOwnProperty.call(result, String(last.turn))) {
          result[String(last.turn)] = { prompt: last.prompt, response: last.response };
        }
        last = { turn, prompt: '', response: '' };
        draft = '';
        break;
      }
      case 'user/message': {
        const data = event.data;
        const source = data === undefined || data === null ? undefined : data.source;
        if (source === undefined || source === null || source.kind !== 'user') break;
        if (last === null || last.prompt !== '') break;
        const prompt = previewText(data.content, PROMPT_PREVIEW_LIMIT);
        if (prompt === '') break;
        last = { turn: last.turn, prompt, response: last.response };
        break;
      }
      case 'assistant/message': {
        const data = event.data;
        const message = data === undefined || data === null ? undefined : data.message;
        const response = previewText(message === undefined || message === null ? undefined : message.content, RESPONSE_PREVIEW_LIMIT);
        if (response === '' || response === draft) break;
        draft = response;
        break;
      }
      case 'turn/end': {
        if (draft !== '' && last !== null && last.response !== draft) {
          last = { turn: last.turn, prompt: last.prompt, response: draft };
        }
        draft = '';
        if (last !== null) result[String(last.turn)] = { prompt: last.prompt, response: last.response };
        break;
      }
      default:
        break;
    }
  }
  if (last !== null) {
    const key = String(last.turn);
    if (!Object.prototype.hasOwnProperty.call(result, key)) {
      result[key] = { prompt: last.prompt, response: last.response };
    }
  }
  return result;
}

/**
 * 解析 JSONL 文本为事件数组：空行、坏行、非对象行一律跳过，绝不抛错。
 * @param {string} text
 * @returns {unknown[]}
 */
export function parseEventLines(text) {
  const events = [];
  if (typeof text !== 'string' || text === '') return events;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.charCodeAt(0) !== 123) continue; // 只吃 '{' 开头的行
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // 半行/坏行跳过
    }
  }
  return events;
}
