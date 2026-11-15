/**
 * dsh-printer-chat — print the conversation to paper.
 *
 * What it does
 * ------------
 * Every finished turn of a main (root) DSH session is laid out as a small
 * conversation page and sent to a Windows print queue through the spooler.
 * Two tools give the model explicit control: `printer_print` prints arbitrary
 * text on demand, `printer_chat_config` reads/edits the persisted settings.
 *
 * Why it looks like this
 * ----------------------
 * Three disciplines every third-party DSH plugin follows:
 *   1. `apply()` never throws: a synchronous throw fails the loader entry and
 *      the boot audit reports "Failed to load plugins".
 *   2. Only `node:*` builtins are imported. Third-party plugins cannot import
 *      `@deepseek-ai/*` (those packages live inside app.asar), so there is no
 *      schemastery Config schema and no `defineTool` helper; the tool row is a
 *      plain object and the settings live in their own JSON file, next to the
 *      other user state under DSH_HOME.
 *   3. No log noise: one log file, appended to only when something printed,
 *      failed, or was skipped for a reason worth knowing.
 *
 * Printing is split by platform:
 *   - Windows: lib/print.ps1 renders the UTF-8 text with System.Drawing and
 *     hands it to the spooler; the same script renders a PNG preview, which is
 *     how the layout is verified without wasting paper.
 *   - macOS / Linux: the text goes to CUPS through `lp`, so the wrap, font and
 *     margins are the queue's text-filter defaults. Queue discovery uses
 *     `lpstat`; the parsing rules live in lib/posix.js where they are testable.
 * Pure conversation helpers (wrapping, splitting, session selection) live in
 * lib/text.js so `npm test` can cover them without DSH or a printer.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { isMainSession, messageText, sanitize, splitForPrint } from './text.js'
import { buildLpArgs, parseLpRequest, parseLpstat } from './posix.js'

const PACKAGE_ID = 'printer-chat'
const TOOL_PRINT = 'printer_print'
const TOOL_CONFIG = 'printer_chat_config'

const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
const printScript = join(pluginRoot, 'lib', 'print.ps1')
const printersScript = join(pluginRoot, 'lib', 'printers.ps1')

/** User state next to the other DSH state files. */
const dshHome = (() => {
  const fromEnvironment = String(process.env.DSH_HOME ?? '').trim()
  return fromEnvironment === '' ? join(homedir(), '.dsh') : fromEnvironment
})()
const configPath = join(dshHome, 'printer-chat.json')
const logPath = join(dshHome, 'printer-chat.log')
const eventLogPath = join(dshHome, 'printer-chat-events.log')
const workDirectory = join(tmpdir(), 'dsh-printer-chat')
const LOG_LIMIT_BYTES = 256 * 1024

const DEFAULTS = Object.freeze({
  enabled: true,
  printer: '',
  fontName: 'Microsoft YaHei',
  fontSize: 10.5,
  marginMm: 12,
  includeUser: true,
  includeAssistant: true,
  maxChars: 8000,
  title: 'DSH 对话打印',
  debugEvents: false,
})

const FIELDS = Object.keys(DEFAULTS)

/** Windows printer status bits worth translating for a human. */
const STATUS_BITS = [
  [0x00000001, 'paused'],
  [0x00000002, 'error'],
  [0x00000008, 'paper jam'],
  [0x00000010, 'out of paper'],
  [0x00000020, 'manual feed'],
  [0x00000040, 'paper problem'],
  [0x00000080, 'offline'],
  [0x00000100, 'I/O active'],
  [0x00000200, 'busy'],
  [0x00000400, 'printing'],
  [0x00000800, 'output bin full'],
  [0x00002000, 'out of memory'],
  [0x00004000, 'door open'],
  [0x00100000, 'no toner'],
  [0x00200000, 'user intervention'],
  [0x00400000, 'waiting'],
  [0x00800000, 'initializing'],
  [0x01000000, 'warming up'],
  [0x02000000, 'toner low'],
  [0x04000000, 'not available'],
]

function statusWords(status) {
  const value = Number(status)
  if (!Number.isFinite(value) || value === 0) return 'ready'
  const words = []
  for (const [bit, label] of STATUS_BITS) {
    if ((value & bit) !== 0) words.push(label)
  }
  return words.length === 0 ? `status ${value}` : words.join(', ')
}

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** One-line log, rotated once it outgrows its cap: truncation is enough here. */
function appendLog(line) {
  try {
    if (!existsSync(dshHome)) mkdirSync(dshHome, { recursive: true })
    if (existsSync(logPath) && statSync(logPath).size > LOG_LIMIT_BYTES) {
      writeFileSync(logPath, '', 'utf8')
    }
    appendFileSync(logPath, `${timestamp()} ${line}\n`, 'utf8')
  } catch {
    /* logging must never break printing */
  }
}

/** Read the persisted config; any unreadable file falls back to defaults. */
function readConfig() {
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf8'))
    return normalizeConfig(raw, DEFAULTS)
  } catch {
    return { ...DEFAULTS }
  }
}

function normalizeConfig(input, base) {
  const output = { ...base }
  if (input === null || typeof input !== 'object') return output
  if ('enabled' in input) output.enabled = input.enabled !== false
  if ('printer' in input && typeof input.printer === 'string') output.printer = input.printer.trim()
  if ('fontName' in input && typeof input.fontName === 'string' && input.fontName.trim() !== '') {
    output.fontName = input.fontName.trim()
  }
  if ('fontSize' in input) {
    const size = Number(input.fontSize)
    if (Number.isFinite(size) && size >= 6 && size <= 30) output.fontSize = size
  }
  if ('marginMm' in input) {
    const margin = Number(input.marginMm)
    if (Number.isFinite(margin) && margin >= 5 && margin <= 40) output.marginMm = Math.round(margin)
  }
  if ('includeUser' in input) output.includeUser = input.includeUser !== false
  if ('includeAssistant' in input) output.includeAssistant = input.includeAssistant !== false
  if ('maxChars' in input) {
    const max = Number(input.maxChars)
    if (Number.isFinite(max) && max >= 500 && max <= 40000) output.maxChars = Math.round(max)
  }
  if ('title' in input && typeof input.title === 'string' && input.title.trim() !== '') {
    output.title = input.title.trim()
  }
  if ('debugEvents' in input) output.debugEvents = input.debugEvents === true
  return output
}

function writeConfig(next) {
  if (!existsSync(dshHome)) mkdirSync(dshHome, { recursive: true })
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
}

function makeWarn(ctx) {
  return (message) => {
    try {
      ctx?.logger?.('printer-chat')?.warn?.(message)
    } catch {
      /* the logger itself may be gone during disposal */
    }
  }
}

// Test seam: `DSH_PRINTER_CHAT_PLATFORM=posix` runs the CUPS path on any host,
// which is how CI exercises it with stubbed `lp`/`lpstat` executables.
// `DSH_PRINTER_CHAT_LP_BIN` overrides the `lp` executable, for hosts where lp
// lives outside PATH and for tests that need a guaranteed-missing command.
const lpBinary = process.env.DSH_PRINTER_CHAT_LP_BIN || 'lp'
const platform = process.env.DSH_PRINTER_CHAT_PLATFORM === 'posix'
  ? 'posix'
  : process.env.DSH_PRINTER_CHAT_PLATFORM === 'win32'
    ? 'win32'
    : process.platform
const isWindows = platform === 'win32'

function powershellPath() {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const candidate = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(candidate) ? candidate : 'powershell.exe'
}

/**
 * Spawn a command and resolve `{ code, stdout, stderr }`; never rejects.
 * Used for both renderers: `powershell.exe` on Windows and `lp`/`lpstat` on
 * macOS and Linux.
 */
function runCommand(command, args, timeoutMs = 90000) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      finish({ code: -1, stdout, stderr: `${stderr}\n[timed out after ${timeoutMs}ms]` })
    }, timeoutMs)
    timer.unref?.()
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish({ code: -1, stdout, stderr: `${stderr}\n${error.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish({ code: code ?? -1, stdout, stderr })
    })
  })
}

function execPowerShell(script, args, timeoutMs = 90000) {
  return runCommand(powershellPath(), [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', script,
    ...args,
  ], timeoutMs)
}

/** Windows: queues plus the spooler status bits PowerShell reports. */
async function windowsPrinters() {
  const result = await execPowerShell(printersScript, [], 30000)
  if (result.code === 0) {
    try {
      const parsed = JSON.parse(result.stdout.trim().split('\n').pop())
      const printers = Array.isArray(parsed.printers)
        ? parsed.printers
        : parsed.printers === undefined || parsed.printers === null ? [] : [parsed.printers]
      return {
        defaultPrinter: typeof parsed.default === 'string' ? parsed.default : '',
        printers: printers
          .filter((entry) => entry && typeof entry.name === 'string')
          .map((entry) => ({
            name: entry.name,
            status: Number(entry.status) || 0,
            statusText: statusWords(entry.status),
            port: typeof entry.port === 'string' ? entry.port : '',
            driver: typeof entry.driver === 'string' ? entry.driver : '',
          })),
      }
    } catch {
      /* fall through to the error result */
    }
  }
  return { defaultPrinter: '', printers: [], error: (result.stderr || 'could not enumerate printers').trim() }
}

/** macOS/Linux: CUPS via `lpstat -d` (default queue) and `lpstat -p` (queues). */
async function cupsPrinters() {
  const [destinations, queues] = await Promise.all([
    runCommand('lpstat', ['-d'], 15000),
    runCommand('lpstat', ['-p'], 15000),
  ])
  const parsed = parseLpstat(`${destinations.stdout}\n${queues.stdout}`)
  if (parsed.printers.length === 0 && (destinations.code !== 0 || queues.code !== 0)) {
    return {
      defaultPrinter: '',
      printers: [],
      error: (queues.stderr || destinations.stderr || 'CUPS lpstat is unavailable').trim(),
    }
  }
  return parsed
}

/** Enumerate queues; the result is cached briefly because tools call it often. */
let printerCache = { time: 0, value: null }
async function listPrinters(force = false) {
  if (!force && printerCache.value !== null && Date.now() - printerCache.time < 30000) {
    return printerCache.value
  }
  const value = isWindows ? await windowsPrinters() : await cupsPrinters()
  printerCache = { time: Date.now(), value }
  return value
}

/** Debug breadcrumbs: only written when `debugEvents` is on in the settings. */
function appendEventLog(line) {
  try {
    if (!existsSync(dshHome)) mkdirSync(dshHome, { recursive: true })
    if (existsSync(eventLogPath) && statSync(eventLogPath).size > LOG_LIMIT_BYTES) {
      writeFileSync(eventLogPath, '', 'utf8')
    }
    appendFileSync(eventLogPath, `${timestamp()} ${line}\n`, 'utf8')
  } catch {
    /* debugging must never break the listener */
  }
}

/**
 * The Harness declares this event with two positional arguments
 * (`session, event`), but payload-object delivery also exists in the wild;
 * accept both shapes so a convention change cannot silently stop printing.
 */
function unpackSessionEvent(first, second) {
  if (second !== null && typeof second === 'object' && typeof second.type === 'string') {
    return { session: first, event: second }
  }
  if (first !== null && typeof first === 'object' && first.event !== null && typeof first.event === 'object'
    && typeof first.event.type === 'string') {
    return { session: first.session, event: first.event }
  }
  return null
}

export function apply(ctx) {
  const warn = makeWarn(ctx)
  let config = { ...DEFAULTS }
  try {
    config = readConfig()
  } catch (error) {
    warn(`could not read ${configPath}: ${String(error)}`)
  }

  /** Per-session turn buffer: the turn is printed as one page when it ends. */
  const turns = new Map()
  let disposed = false
  let queue = Promise.resolve()
  let inflight = 0

  const settings = () => config

  async function printChunks(text, options = {}) {
    const cfg = settings()
    const dry = options.preview === true
    const printer = String(options.printer ?? cfg.printer).trim()
    const documentTitle = String(options.title ?? cfg.title).trim() || cfg.title
    if (dry && !isWindows) {
      return {
        ok: false,
        error: 'preview needs the Windows renderer: on macOS and Linux the CUPS path prints plain text and cannot render a PNG.',
      }
    }
    const previewDirectory = join(dshHome, 'printer-chat-preview')
    mkdirSync(dry ? previewDirectory : workDirectory, { recursive: true })
    const chunks = splitForPrint(text, cfg.maxChars)
    const results = []
    for (const chunk of chunks) {
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const textPath = join(dry ? previewDirectory : workDirectory, `${stamp}.txt`)
      writeFileSync(textPath, chunk, 'utf8')
      try {
        if (isWindows) {
          const args = [
            '-File', textPath,
            '-FontName', String(options.fontName ?? cfg.fontName),
            '-FontSize', String(options.fontSize ?? cfg.fontSize),
            '-MarginMm', String(options.marginMm ?? cfg.marginMm),
          ]
          if (printer !== '') args.push('-Printer', printer)
          if (dry) args.push('-PreviewPath', join(previewDirectory, `${stamp}.png`))
          const result = await execPowerShell(printScript, args, 120000)
          const stdout = result.stdout.trim()
          if (result.code !== 0) {
            // The output contract is lossless JSON: never emit `undefined` fields.
            return {
              ok: false,
              error: (result.stderr || stdout || `print script exited with ${result.code}`).trim(),
            }
          }
          if (dry) {
            results.push({ preview: join(previewDirectory, `${stamp}.png`) })
          } else {
            const match = /^printed:(\d+):(.*)$/.exec(stdout)
            results.push({ pages: match ? Number(match[1]) : 0, printer: match ? match[2] : printer })
          }
        } else {
          // CUPS: the text filter wraps and prints with the queue defaults, so
          // `fontName`, `fontSize` and `marginMm` do not apply on this path.
          const result = await runCommand(
            lpBinary,
            buildLpArgs({ file: textPath, printer, title: documentTitle }),
            60000,
          )
          const stdout = result.stdout.trim()
          if (result.code !== 0) {
            const missing = /ENOENT/.test(result.stderr)
              ? ' (the CUPS `lp` command was not found)'
              : ''
            return {
              ok: false,
              error: `${(result.stderr || stdout || `lp exited with ${result.code}`).trim()}${missing}`,
            }
          }
          results.push({ pages: 0, printer, request: parseLpRequest(stdout) })
        }
      } finally {
        try { unlinkSync(textPath) } catch { /* best effort */ }
      }
    }
    if (dry) return { ok: true, previews: results.map((entry) => entry.preview) }
    // A page count is only known on the Windows renderer; the CUPS text filter
    // paginates on its own, so `pages` stays absent there.
    const pages = results.reduce((total, entry) => total + (entry.pages ?? 0), 0)
    const queues = [...new Set(results.map((entry) => entry.printer).filter(Boolean))]
    const printers = await listPrinters()
    const queue = queues[0] ?? printers.defaultPrinter ?? ''
    const record = printers.printers.find((entry) => entry.name === queue)
    const offline = isWindows && queue !== '' && record !== undefined && (record.status & 0x80) !== 0
    const pagesLabel = pages > 0 ? `${pages} page(s)` : 'page count unknown'
    appendLog(`printed ${chunks.length} chunk(s), ${pagesLabel} to ${queue || '(default)'}${offline ? ' [queue reports offline: job waits in spooler]' : ''}`)
    // Keys with `undefined` values are rejected by the tool output contract, so
    // optional fields are only added when they carry a value.
    const value = { ok: true, printer: queue, parts: chunks.length }
    if (pages > 0) value.pages = pages
    if (offline) {
      value.warning = `队列「${queue}」报告 offline：任务已进入后台打印队列，打印机上线后才会出纸。`
    }
    return value
  }

  /** Serialize prints: one spooler submission at a time, in turn order. */
  function enqueue(work) {
    const run = queue.then(() => work())
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  function flushTurn(sessionId) {
    if (disposed) return
    const turn = turns.get(sessionId)
    if (turn === undefined) return
    turns.delete(sessionId)
    const cfg = settings()
    if (!cfg.enabled) return
    const blocks = []
    if (cfg.includeUser && turn.user.length > 0) {
      blocks.push('[你]\n' + turn.user.join('\n\n'))
    }
    if (cfg.includeAssistant && turn.assistant.length > 0) {
      blocks.push('[DeepSeek]\n' + turn.assistant.join('\n\n'))
    }
    if (blocks.length === 0) return
    const text = sanitize([
      cfg.title,
      `时间：${timestamp()}`,
      `会话：${sessionId}`,
      '----------------------------------------',
      blocks.join('\n----------------------------------------\n'),
    ].join('\n'))
    inflight += 1
    enqueue(() => printChunks(text))
      .then((result) => {
        if (result?.ok !== true) {
          appendLog(`turn print failed: ${result?.error ?? 'unknown error'}`)
          warn(`turn print failed: ${result?.error ?? 'unknown error'}`)
        }
      })
      .catch((error) => {
        appendLog(`turn print failed: ${String(error)}`)
        warn(`turn print failed: ${String(error)}`)
      })
      .finally(() => { inflight -= 1 })
  }

  function onSessionEvent(first, second) {
    if (disposed) return
    try {
      const parsed = unpackSessionEvent(first, second)
      if (parsed === null) {
        if (settings().debugEvents) appendEventLog('unparsed session/event payload')
        return
      }
      if (settings().debugEvents) {
        const header = parsed.session?.header ?? {}
        const parent = header.parentSession === undefined || header.parentSession === null
          ? 'absent'
          : String(header.parentSession)
        appendEventLog(`event ${parsed.event.type} session=${String(parsed.session?.id ?? 'n/a')} parent=${parent} origin=${header.origin ?? 'none'} main=${isMainSession(parsed.session)} enabled=${settings().enabled}`)
      }
      if (!settings().enabled) return
      if (!isMainSession(parsed.session)) return
      const event = parsed.event
      const data = event.data
      const sessionId = String(parsed.session.id ?? '')
      if (sessionId === '') return
      if (event.type === 'user/message') {
        const buffer = turns.get(sessionId) ?? { user: [], assistant: [] }
        const text = messageText(data)
        if (text !== '') buffer.user.push(text)
        turns.set(sessionId, buffer)
        return
      }
      if (event.type === 'assistant/message') {
        const buffer = turns.get(sessionId) ?? { user: [], assistant: [] }
        const text = messageText(data?.message)
        if (text !== '') buffer.assistant.push(text)
        turns.set(sessionId, buffer)
        return
      }
      if (event.type === 'turn/end') {
        flushTurn(sessionId)
      }
    } catch (error) {
      warn(`could not process session event: ${String(error)}`)
    }
  }

  // Listener lifetimes belong to the plugin fiber: a reload removes them.
  try {
    const off = ctx.on('session/event', onSessionEvent)
    ctx.effect(() => () => {
      disposed = true
      try { off?.() } catch { /* already detached */ }
    })
  } catch (error) {
    warn(`could not listen for session events: ${String(error)}`)
  }

  function registerTools() {
    if (typeof ctx?.inject !== 'function') return
    try {
      ctx.inject(['tools'], (scoped) => {
        try {
          if (typeof scoped?.tools?.register !== 'function') return
          const disposers = []

          disposers.push(scoped.tools.register({
            name: TOOL_PRINT,
            description:
              'Print text on a real printer. On Windows the text is wrapped to the page width and rendered with the '
              + 'configured font through the spooler; on macOS and Linux it is handed to CUPS `lp`. Use this to put '
              + 'something on paper on demand; every finished conversation turn is also printed automatically while the '
              + 'plugin is enabled. Pass preview:true to render a PNG page image instead of printing (Windows only), '
              + 'which is useful to check the layout first.',
            parameters: {
              type: 'object',
              properties: {
                text: {
                  type: 'string',
                  description: 'The text to print. Plain text; markdown is printed as-is.',
                },
                title: {
                  type: 'string',
                  description: 'Optional first-line title. Defaults to the configured document title.',
                },
                printer: {
                  type: 'string',
                  description: 'Optional exact queue name; omit to use the configured or default printer.',
                },
                preview: {
                  type: 'boolean',
                  description: 'Render a PNG preview instead of printing (no paper is used; Windows only).',
                },
              },
              required: ['text'],
              additionalProperties: false,
            },
            output: {
              schema: {
                type: 'object',
                properties: {
                  ok: { type: 'boolean' },
                  pages: { type: 'number' },
                  parts: { type: 'number' },
                  printer: { type: 'string' },
                  previews: { type: 'array', items: { type: 'string' } },
                  warning: { type: 'string' },
                  error: { type: 'string' },
                },
                required: ['ok'],
                additionalProperties: false,
              },
              render(_args, value) {
                if (value?.ok !== true) {
                  return [{ type: 'text', text: `Printing failed: ${value?.error ?? 'unknown error'}` }]
                }
                if (Array.isArray(value.previews) && value.previews.length > 0) {
                  return [{ type: 'text', text: `Preview rendered:\n${value.previews.join('\n')}` }]
                }
                const lines = [`Printed ${value.pages ?? '?'} page(s) to ${value.printer ?? '(default printer)'}.`]
                if (typeof value.warning === 'string' && value.warning !== '') lines.push(value.warning)
                return [{ type: 'text', text: lines.join('\n') }]
              },
            },
            async execute(args) {
              const cfg = settings()
              const text = sanitize(args?.text ?? '')
              if (text === '') {
                return { ok: false, error: 'text must not be empty' }
              }
              const body = typeof args?.title === 'string' && args.title.trim() !== ''
                ? `${args.title.trim()}\n时间：${timestamp()}\n----------------------------------------\n${text}`
                : `${cfg.title}\n时间：${timestamp()}\n----------------------------------------\n${text}`
              const printer = typeof args?.printer === 'string' ? args.printer.trim() : ''
              const title = typeof args?.title === 'string' ? args.title.trim() : ''
              if (args?.preview === true) {
                return enqueue(() => printChunks(body, { preview: true, printer, title }))
              }
              return enqueue(() => printChunks(body, { printer, title }))
            },
          }))

          disposers.push(scoped.tools.register({
            name: TOOL_CONFIG,
            description:
              'Read or change printer-chat settings: whether finished turns are printed automatically, which print '
              + 'queue to use, font size, margins, which sides of the conversation to print, and the per-print '
              + 'character limit. Also lists the installed printers and their live status so a queue can be chosen.',
            parameters: {
              type: 'object',
              properties: {
                patch: {
                  type: 'object',
                  description:
                    'Settings to change; omitted fields keep their value. Fields: enabled (boolean), printer '
                    + '(exact queue name, empty = system default), fontName (string), fontSize (6-30), marginMm '
                    + '(5-40), includeUser (boolean), includeAssistant (boolean), maxChars (500-40000), title (string), '
                    + 'debugEvents (boolean, writes every received session event to printer-chat-events.log).',
                  additionalProperties: true,
                },
              },
              additionalProperties: false,
            },
            output: {
              schema: {
                type: 'object',
                properties: {
                  config: { type: 'object' },
                  configPath: { type: 'string' },
                  platform: { type: 'string' },
                  defaultPrinter: { type: 'string' },
                  printers: { type: 'array', items: { type: 'object' } },
                  error: { type: 'string' },
                },
                required: ['config', 'configPath', 'platform'],
                additionalProperties: false,
              },
              render(_args, value) {
                const lines = [`printer-chat settings (${value.configPath}, ${value.platform})`]
                for (const field of FIELDS) {
                  const item = value.config?.[field]
                  lines.push(`  ${field}: ${typeof item === 'string' ? JSON.stringify(item) : String(item)}`)
                }
                const printers = Array.isArray(value.printers) ? value.printers : []
                lines.push('', printers.length === 0
                  ? `No print queue was enumerated${value.error ? `: ${value.error}` : '.'}`
                  : 'Print queues:')
                for (const printer of printers) {
                  const marker = printer.name === value.defaultPrinter ? '*' : ' '
                  lines.push(`  ${marker} ${printer.name} — ${printer.statusText}`)
                }
                return [{ type: 'text', text: lines.join('\n') }]
              },
            },
            async execute(args) {
              const patch = args?.patch
              if (patch !== undefined && patch !== null) {
                if (typeof patch !== 'object' || Array.isArray(patch)) {
                  return {
                    config,
                    configPath,
                    platform,
                    defaultPrinter: '',
                    printers: [],
                    error: 'patch must be an object',
                  }
                }
                config = normalizeConfig(patch, config)
                try {
                  writeConfig(config)
                } catch (error) {
                  warn(`could not write ${configPath}: ${String(error)}`)
                }
              }
              const printers = await listPrinters()
              const value = {
                config,
                configPath,
                platform,
                defaultPrinter: printers.defaultPrinter,
                printers: printers.printers,
              }
              if (printers.error !== undefined) value.error = printers.error
              return value
            },
          }))

          try {
            if (typeof scoped.on === 'function') {
              scoped.on('dispose', () => {
                for (const dispose of disposers) {
                  try { dispose?.() } catch { /* already detached */ }
                }
              })
            }
          } catch {
            /* disposal is best-effort */
          }
        } catch (error) {
          warn(`could not register printer tools: ${String(error)}`)
        }
      })
    } catch (error) {
      warn(`could not inject the tools service: ${String(error)}`)
    }
  }

  registerTools()

  // Expose the inflight count on the context for a future status tool; cheap
  // and harmless if nothing reads it.
  try {
    ctx.set?.('printerChatStatus', () => ({ enabled: config.enabled, inflight, pendingTurns: turns.size }))
  } catch {
    /* optional */
  }
}

export default { name: PACKAGE_ID, apply }
