/**
 * Document composition: turn the buffered messages of one turn into the plain
 * text that the renderers (Windows drawing script, CUPS `lp`) receive.
 *
 * Pure: the only inputs are the config, the texts and a clock, so the page
 * header, the block separators and the include/exclude rules are testable.
 */
import { sanitize } from './text.js'

const RULE = '----------------------------------------'

/** `YYYY-MM-DD HH:MM:SS` in local time, matching the rest of the plugin. */
export function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function header(config, { sessionId, now }) {
  const lines = []
  if (config.layout.header) {
    lines.push(config.layout.title)
    lines.push(`时间：${timestamp(now)}`)
    if (typeof sessionId === 'string' && sessionId !== '') lines.push(`会话：${sessionId}`)
    lines.push(RULE)
  }
  return lines
}

function blocksFor(config, userTexts, assistantTexts) {
  const blocks = []
  if (config.includeUser && userTexts.length > 0) {
    blocks.push(`[你]\n${userTexts.join('\n\n')}`)
  }
  if (config.includeAssistant && assistantTexts.length > 0) {
    blocks.push(`[DeepSeek]\n${assistantTexts.join('\n\n')}`)
  }
  return blocks
}

/**
 * Compose one finished turn.
 * @returns {string} printable text, or '' when nothing is selected
 */
export function buildTurnDocument(config, { userTexts = [], assistantTexts = [], sessionId = '', now = new Date() } = {}) {
  const blocks = blocksFor(config, userTexts, assistantTexts)
  if (blocks.length === 0) return ''
  return sanitize([
    ...header(config, { sessionId, now }),
    blocks.join(`\n${RULE}\n`),
  ].join('\n'))
}

/**
 * Compose a sample page used by the settings page and by `test print`.
 * @param {object} config
 * @param {Date} now
 */
export function buildTestDocument(config, now = new Date()) {
  return sanitize([
    ...header(config, { now }),
    '[你]',
    '这是一张打印测试页：中文、English mixed text，以及 0123456789 都会被排版。',
    RULE,
    '[DeepSeek]',
    '打印之前，先在这里检查字号、行距、页边距和纸张尺寸是否合适。',
    'The same paragraph in English checks the greedy character wrapping.',
    `纸张：${config.layout.paper} · 字号：${config.layout.fontSize}pt · 行距：${config.layout.lineSpacing}`,
  ].join('\n'))
}

/** The plain-text line the CUPS path can hand to `lp` (no drawn footer). */
export function previewSummary(config) {
  return `${config.layout.paper} / ${config.layout.fontName} ${config.layout.fontSize}pt / `
    + `margin ${config.layout.marginMm}mm / spacing ${config.layout.lineSpacing}`
}
