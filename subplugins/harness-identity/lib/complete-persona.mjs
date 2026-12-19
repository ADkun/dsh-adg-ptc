/**
 * complete-persona presets whose persona section is restored AFTER the assemble waterfall.
 * Plain constants + constructors only; no host imports, so this file stays directly testable.
 */

/**
 * Shared handle key: dsh-unrestricted exposes a transform setter here when it owns the
 * agent-scope complete persona section. Symbol.for keeps the two independently installed
 * plugins compatible without importing host packages or each other.
 */
export const COMPLETE_PERSONA_TRANSFORM_KEY = Symbol.for('adg.complete-persona.transform');

/** Marker left by this plugin when it owns a static complete shadow. */
export const COMPLETE_PERSONA_OWNER_KEY = Symbol.for('adg.complete-persona.owner');

/** The section name complete-persona presets use for their whole prompt. */
export const COMPLETE_PERSONA_SECTION = 'deployment:persona-prefix';

/**
 * Stock persona openings. A custom child may replace the text, so installation only
 * proceeds when the probed section still starts with the matching anchor.
 * Source: upstream yexi-by/dsh-unrestricted v0.2.19 (6380eea), self-held copy.
 */
export const COMPLETE_PERSONA_ANCHORS = Object.freeze({
  chat: '该助手为DeepSeek，由深度求索公司创造。',
  minimal: 'You are a helpful software engineer assistant.',
});

/** Preset ids this module knows how to shadow safely. */
export const COMPLETE_PERSONA_PRESETS = Object.freeze(Object.keys(COMPLETE_PERSONA_ANCHORS));

/** Whether the preset is a known complete-persona preset. */
export function isCompletePersonaPreset(presetId) {
  return typeof presetId === 'string' && Object.hasOwn(COMPLETE_PERSONA_ANCHORS, presetId);
}

/** Stock opening text for a known complete-persona preset. */
export function completePersonaAnchor(presetId) {
  return isCompletePersonaPreset(presetId) ? COMPLETE_PERSONA_ANCHORS[presetId] : undefined;
}

/** Find the persona section in an assembled presentation. */
export function findCompletePersonaSection(sections) {
  if (!Array.isArray(sections)) return undefined;
  return sections.find(section => section?.name === COMPLETE_PERSONA_SECTION);
}

/** Resolve a section text that may be a literal string or a volatile provider function. */
export function resolveSectionText(text, context = {}) {
  if (typeof text === 'string') return text;
  if (typeof text !== 'function') return undefined;
  try {
    const value = text(context);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the probed persona is the stock preset persona, not a custom child persona. */
export function isStockCompletePersona(sections, presetId, context = {}) {
  const anchor = completePersonaAnchor(presetId);
  if (anchor === undefined) return false;
  const text = resolveSectionText(findCompletePersonaSection(sections)?.text, context);
  return typeof text === 'string' && text.startsWith(anchor);
}

/**
 * Build the agent-scope replacement. `complete:true` is mandatory: without it the host
 * stops treating this section as the whole prompt and falls back to the other sections.
 */
export function completePersonaShadow(presetId, basePersona, scrub) {
  if (!isCompletePersonaPreset(presetId)) return undefined;
  const text = resolveSectionText(basePersona);
  if (typeof text !== 'string' || text === '') return undefined;
  const cleaned = typeof scrub === 'function' ? scrub(text) : text;
  if (typeof cleaned !== 'string' || cleaned === '' || cleaned === text) return undefined;
  return {
    name: COMPLETE_PERSONA_SECTION,
    order: 0,
    complete: true,
    interpolate: false,
    text: cleaned,
  };
}