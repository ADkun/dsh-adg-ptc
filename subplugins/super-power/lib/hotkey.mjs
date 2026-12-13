// adg-super-power 的快捷键契约（纯函数，无 DOM、无 fs）。
//
// 一条快捷键用**规范串**表示，例如 "Ctrl+Alt+Shift+S"。规范串是设置文件里存的值、
// 也是设置页显示的值；它必须能无损地解析回“四个修饰键 + 一个物理按键”再对键盘事件做匹配。
//
// 为什么要规范串而不是直接存 event.key/event.code：设置页要能显示、人能读、手改文件也
// 认得出；而匹配必须与布局、大小写无关 —— 所以匹配一律用 event.code（KeyS / Digit1 / F5 /
// ArrowUp …），规范串里的人读键名（S / 1 / F5 / ArrowUp）与 event.code 一一对应（见下两张表）。
//
// 规范 Grammar（**严格**，解析与生成都只认这一种形状，大小写敏感）：
//   Shortcut := Modifier ('+' Modifier)* '+' Key
//   Modifier := 'Ctrl' | 'Alt' | 'Shift' | 'Meta'（必须按这个顺序、不重复、至少一个）
//   Key      := 'A'..'Z' | '0'..'9' | 'F1'..'F24' | NAMED_KEYS 里的名字
//
// 关键不变量：**event.code 是匹配的唯一依据**。KeyS 与 S、Digit1 与 1、F5 与 F5、ArrowUp 与
// ArrowUp 是同义词；Shift 是否按下只影响 event.key 的大小写、不影响 event.code，所以带不带
// Shift 都能稳定匹配。这正是选 event.code 而非 event.key 的理由。
//
// 本文件的“人读键名 ⇄ event.code”两张表是这套语义的唯一定义；浏览器半边因为不能 import，
// 各自持一份等价实现（client.js 只做匹配与「事件→规范串」的录制，不解析规范串），
// subplugins/settings/lib/schema.mjs 的 keybinding 校验是宿主侧的另一份镜像，
// 三者靠单测与漂移用例钉成一致（见 testing-guide.md 的 S17 / 设置侧的 keybinding 用例）。

/** 出厂默认快捷键：Ctrl+Alt+Shift+S（与 settings 登记表的 default 必须一致，漂移用例钉住）。 */
export const DEFAULT_SHORTCUT = 'Ctrl+Alt+Shift+S';

/** 规范串长度上限（最长形如 "Ctrl+Alt+Shift+ArrowDown" ≈ 24；给 64 足够且能挡住异常长串）。 */
export const MAX_SHORTCUT_LENGTH = 64;

/** 修饰键的规范顺序（也是显示顺序）。 */
export const MODIFIER_ORDER = Object.freeze(['Ctrl', 'Alt', 'Shift', 'Meta']);

/** 修饰键名 → 结构化字段名。 */
const MODIFIER_FLAGS = Object.freeze({ Ctrl: 'ctrl', Alt: 'alt', Shift: 'shift', Meta: 'meta' });

/** 除字母/数字/F 键外，额外支持的人读键名 —— 与同名 event.code 一一对应。 */
export const NAMED_KEYS = Object.freeze([
  'Enter', 'Escape', 'Space', 'Tab', 'Backspace', 'Delete', 'Insert',
  'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const NAMED_SET = new Set(NAMED_KEYS);

/** 人读键名 → event.code；认不出返回 null。 */
export function keyNameToCode(name) {
  if (typeof name !== 'string') return null;
  if (/^[A-Z]$/.test(name)) return 'Key' + name;
  if (/^[0-9]$/.test(name)) return 'Digit' + name;
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(name)) return name;
  if (NAMED_SET.has(name)) return name;
  return null;
}

/** event.code → 人读键名；认不出返回 null。（keyNameToCode 的逆，两张表同源。） */
export function codeToKeyName(code) {
  if (typeof code !== 'string') return null;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (NAMED_SET.has(code)) return code;
  return null;
}

/**
 * 规范串 → { ctrl, alt, shift, meta, code }；不合法返回 null。
 * 严格：修饰键必须按 Ctrl→Alt→Shift→Meta 顺序、不重复、至少一个；键名必须在表里。
 */
export function parseShortcut(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SHORTCUT_LENGTH) return null;
  const parts = value.split('+');
  if (parts.length < 2) return null;
  const name = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  const flags = { ctrl: false, alt: false, shift: false, meta: false };
  let last = -1;
  for (const mod of mods) {
    const index = MODIFIER_ORDER.indexOf(mod);
    if (index < 0 || index <= last) return null; // 未知修饰键 / 乱序 / 重复
    last = index;
    flags[MODIFIER_FLAGS[mod]] = true;
  }
  if (mods.length === 0) return null; // 必须有至少一个修饰键（否则就不是“快捷键”）
  const code = keyNameToCode(name);
  if (code === null) return null;
  return { ctrl: flags.ctrl, alt: flags.alt, shift: flags.shift, meta: flags.meta, code };
}

/** { ctrl, alt, shift, meta, code } → 规范串；结构不对返回 ''。 */
export function formatShortcut(chord) {
  if (!chord || typeof chord.code !== 'string') return '';
  const mods = [];
  for (const mod of MODIFIER_ORDER) {
    if (chord[MODIFIER_FLAGS[mod]] === true) mods.push(mod);
  }
  const name = codeToKeyName(chord.code);
  if (name === null || mods.length === 0) return '';
  return mods.join('+') + '+' + name;
}

/** 规范串 → 规范化后的规范串（不合法返回 null）。是「校验 + 归一」的一步到位。 */
export function normalizeShortcut(value) {
  const chord = parseShortcut(value);
  return chord === null ? null : formatShortcut(chord);
}

/**
 * 一次键盘事件是否命中这条快捷键。只用 event.code + 四个修饰键布尔，与布局/大小写无关。
 * 修饰键要求**精确相等**（多按少按都不算），避免 Ctrl+Alt+Shift+S 被半个组合误触发。
 * @param {{ctrl:boolean,alt:boolean,shift:boolean,meta:boolean,code:string}|null} chord
 * @param {{ctrlKey?:boolean,altKey?:boolean,shiftKey?:boolean,metaKey?:boolean,code?:string}} event
 */
export function matchesShortcut(chord, event) {
  if (!chord || !event) return false;
  return (
    chord.ctrl === !!event.ctrlKey &&
    chord.alt === !!event.altKey &&
    chord.shift === !!event.shiftKey &&
    chord.meta === !!event.metaKey &&
    typeof event.code === 'string' &&
    event.code === chord.code
  );
}
