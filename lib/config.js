/**
 * Persisted settings for printer-chat, with the defaults and the migration
 * rules that keep an older `printer-chat.json` readable.
 *
 * Pure module: no fs calls here except the two tiny helpers at the bottom, so
 * the normalisation rules are covered by `npm test` without DSH or a printer.
 */

/** Printable media the Windows renderer knows how to lay out. */
export const PAPER_SIZES = Object.freeze({
  A4: Object.freeze({ label: 'A4', widthMm: 210, heightMm: 297 }),
  A5: Object.freeze({ label: 'A5', widthMm: 148, heightMm: 210 }),
  Letter: Object.freeze({ label: 'Letter', widthMm: 215.9, heightMm: 279.4 }),
})

export const PAPER_ORDER = Object.freeze(['A4', 'A5', 'Letter'])

/**
 * When a turn reaches the printer:
 *   - `turn`    every finished turn is printed (the original behaviour);
 *   - `ai`      nothing is printed automatically: the model decides through
 *               the `printer_chat_print_turn` tool;
 *   - `manual`  only an explicit tool call or the UI buttons print.
 */
export const TRIGGERS = Object.freeze(['turn', 'ai', 'manual'])

export const DEFAULTS = Object.freeze({
  version: 2,
  enabled: true,
  trigger: 'turn',
  printer: '',
  includeUser: true,
  includeAssistant: true,
  maxChars: 8000,
  debugEvents: false,
  previewBeforePrint: true,
  previewSeconds: 8,
  layout: Object.freeze({
    paper: 'A4',
    fontName: 'Microsoft YaHei',
    fontSize: 10.5,
    marginMm: 12,
    lineSpacing: 1.45,
    footer: true,
    header: true,
    title: 'DSH 对话打印',
  }),
})

const FONT_SIZE = { min: 6, max: 30 }
const MARGIN_MM = { min: 5, max: 40 }
const LINE_SPACING = { min: 1, max: 2.5 }
const MAX_CHARS = { min: 500, max: 40000 }
const PREVIEW_SECONDS = { min: 0, max: 60 }

function clampNumber(value, fallback, { min, max }) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function clampInt(value, fallback, range) {
  return Math.round(clampNumber(value, fallback, range))
}

function asBoolean(value, fallback) {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

/** Copy the layout object, filling every field from `base`. */
function normalizeLayout(input, base) {
  const source = input !== null && typeof input === 'object' ? input : {}
  const output = { ...base }
  if (typeof source.paper === 'string') {
    const paper = PAPER_ORDER.find((entry) => entry.toLowerCase() === source.paper.toLowerCase())
    if (paper !== undefined) output.paper = paper
  }
  if (typeof source.fontName === 'string' && source.fontName.trim() !== '') {
    output.fontName = source.fontName.trim().slice(0, 80)
  }
  if ('fontSize' in source) output.fontSize = clampNumber(source.fontSize, base.fontSize, FONT_SIZE)
  if ('marginMm' in source) output.marginMm = clampInt(source.marginMm, base.marginMm, MARGIN_MM)
  if ('lineSpacing' in source) {
    output.lineSpacing = Math.round(clampNumber(source.lineSpacing, base.lineSpacing, LINE_SPACING) * 100) / 100
  }
  if ('footer' in source) output.footer = asBoolean(source.footer, base.footer)
  if ('header' in source) output.header = asBoolean(source.header, base.header)
  if (typeof source.title === 'string' && source.title.trim() !== '') {
    output.title = source.title.trim().slice(0, 120)
  }
  return output
}

/**
 * Normalise a stored (or partially patched) config against a base.
 *
 * Two shapes are accepted: the current nested one, and the flat 0.1 shape whose
 * `fontName` / `fontSize` / `marginMm` / `title` top-level fields are lifted
 * into `layout`. Unknown keys are dropped so a hand-edited file cannot smuggle
 * arbitrary data into the JSON the UI reads.
 */
export function normalizeConfig(input, base = DEFAULTS) {
  const source = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const output = {
    version: 2,
    enabled: asBoolean(source.enabled, base.enabled),
    trigger: base.trigger,
    printer: typeof source.printer === 'string' ? source.printer.trim().slice(0, 200) : base.printer,
    includeUser: asBoolean(source.includeUser, base.includeUser),
    includeAssistant: asBoolean(source.includeAssistant, base.includeAssistant),
    maxChars: 'maxChars' in source ? clampInt(source.maxChars, base.maxChars, MAX_CHARS) : base.maxChars,
    debugEvents: asBoolean(source.debugEvents, base.debugEvents),
    previewBeforePrint: asBoolean(source.previewBeforePrint, base.previewBeforePrint),
    previewSeconds: 'previewSeconds' in source
      ? clampInt(source.previewSeconds, base.previewSeconds, PREVIEW_SECONDS)
      : base.previewSeconds,
    layout: { ...base.layout },
  }
  if (typeof source.trigger === 'string' && TRIGGERS.includes(source.trigger)) output.trigger = source.trigger
  if (source.layout !== null && typeof source.layout === 'object') {
    output.layout = normalizeLayout(source.layout, base.layout)
  }
  // 0.1 stored typography at the top level; keep those files working.
  const legacy = {}
  for (const key of ['paper', 'fontName', 'fontSize', 'marginMm', 'lineSpacing', 'footer', 'header', 'title']) {
    if (key in source && !(source.layout !== null && typeof source.layout === 'object' && key in source.layout)) {
      legacy[key] = source[key]
    }
  }
  if (Object.keys(legacy).length > 0) output.layout = normalizeLayout(legacy, output.layout)
  return output
}

/** A compact, UI-safe projection of the same config. */
export function publicConfig(config) {
  return {
    ...config,
    layout: { ...config.layout },
  }
}

/**
 * Read the persisted config.
 * @returns {{config: object, error: string | undefined}} defaults on any error
 */
export function readConfig(fs, path) {
  try {
    const raw = JSON.parse(fs.readFileSync(path, 'utf8'))
    return { config: normalizeConfig(raw, DEFAULTS) }
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { config: normalizeConfig({}, DEFAULTS) }
    }
    return { config: normalizeConfig({}, DEFAULTS), error: String(error?.message ?? error) }
  }
}

/** Write the config, creating the home directory when needed. */
export function writeConfig(fs, path, directory, config) {
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return config
}
