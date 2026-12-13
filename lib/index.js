/**
 * dsh-printer-chat — put the conversation on paper.
 *
 * What it does
 * ------------
 * A finished turn of a main (root) DSH session is laid out as a small
 * conversation page and sent to a print queue. Three trigger modes:
 *   - `turn`:   every finished turn is printed automatically;
 *   - `ai`:     the model decides, through the `printer_chat_print_turn` tool,
 *               whether this turn belongs on paper (guided by a prompt section);
 *   - `manual`: only explicit tool calls and the settings page print.
 *
 * A settings page and a sidebar panel talk to the host through one small JSON
 * route (`lib/server.js`); the layout preview, printer picker, printer
 * properties dialog and test print all live there.
 *
 * Why it looks like this
 * ----------------------
 * Three disciplines every third-party DSH plugin follows:
 *   1. `apply()` never throws: a synchronous throw fails the loader entry and
 *      the boot audit reports "Failed to load plugins".
 *   2. Only `node:*` builtins are imported. Third-party plugins cannot import
 *      `@deepseek-ai/*`, so the tool rows are plain objects and the settings
 *      live in their own JSON file under DSH_HOME.
 *   3. No log noise: one log file, appended to only when something printed,
 *      failed, or was skipped for a reason worth knowing.
 *
 * Printing is split by platform:
 *   - Windows: lib/print.ps1 renders the text with System.Drawing and hands it
 *     to the spooler; the same script renders the PNG preview.
 *   - macOS / Linux: the text goes to CUPS through `lp`. Queue discovery uses
 *     `lpstat`; the parsing rules live in lib/posix.js where they are testable.
 * Pure helpers live in lib/text.js (wrapping/splitting), lib/config.js
 * (settings), lib/layout.js (document composition) and lib/posix.js.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DEFAULTS, normalizeConfig, publicConfig, readConfig, writeConfig } from './config.js'
import { buildTestDocument, buildTurnDocument, timestamp } from './layout.js'
import { isMainSession, messageText, sanitize } from './text.js'
import { clearPrinterCache, listPrinters as enumeratePrinters } from './printers.js'
import { listInstalledFonts } from './fonts.js'
import { openPrinterProperties, previewDataUrl, submitDocument } from './print.js'
import { createWebApi } from './server.js'

const PACKAGE_ID = 'printer-chat'
const VERSION = '0.3.0'
const TOOL_PRINT = 'printer_print'
const TOOL_PRINT_TURN = 'printer_chat_print_turn'
const TOOL_CONFIG = 'printer_chat_config'
const TOOL_PROPERTIES = 'printer_chat_printer_properties'

const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
const printScript = join(pluginRoot, 'lib', 'print.ps1')
const printersScript = join(pluginRoot, 'lib', 'printers.ps1')
const fontsScript = join(pluginRoot, 'lib', 'fonts.ps1')

/** User state next to the other DSH state files. */
const dshHome = (() => {
  const fromEnvironment = String(process.env.DSH_HOME ?? '').trim()
  return fromEnvironment === '' ? join(homedir(), '.dsh') : fromEnvironment
})()
const configPath = join(dshHome, 'printer-chat.json')
const logPath = join(dshHome, 'printer-chat.log')
const eventLogPath = join(dshHome, 'printer-chat-events.log')
const LOG_LIMIT_BYTES = 256 * 1024

// Test seam: `DSH_PRINTER_CHAT_PLATFORM=posix` runs the CUPS path on any host,
// which is how CI exercises it with stubbed `lp`/`lpstat` executables.
const lpBinary = process.env.DSH_PRINTER_CHAT_LP_BIN || 'lp'
const platform = process.env.DSH_PRINTER_CHAT_PLATFORM === 'posix'
  ? 'posix'
  : process.env.DSH_PRINTER_CHAT_PLATFORM === 'win32'
    ? 'win32'
    : process.platform
const isWindows = platform === 'win32'

/** One-line log, rotated once it outgrows its cap: truncation is enough here. */
function appendLog(line) {
  try {
    if (!existsSync(dshHome)) mkdirSync(dshHome, { recursive: true })
    if (existsSync(logPath) && statSync(logPath).size > LOG_LIMIT_BYTES) writeFileSync(logPath, '', 'utf8')
    appendFileSync(logPath, `${timestamp()} ${line}\n`, 'utf8')
  } catch {
    /* logging must never break printing */
  }
}

/** Debug breadcrumbs: only written when `debugEvents` is on in the settings. */
function appendEventLog(line) {
  try {
    if (!existsSync(dshHome)) mkdirSync(dshHome, { recursive: true })
    if (existsSync(eventLogPath) && statSync(eventLogPath).size > LOG_LIMIT_BYTES) writeFileSync(eventLogPath, '', 'utf8')
    appendFileSync(eventLogPath, `${timestamp()} ${line}\n`, 'utf8')
  } catch {
    /* debugging must never break the listener */
  }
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

/** Prompt guidance for the AI trigger: judgement, not a print-everything order. */
function aiPromptText() {
  return [
    '打印机插件处于「AI 判断」模式：每轮对话结束后不会自动打印。',
    '当这一轮回答值得落到纸上时，调用 printer_chat_print_turn 打印刚刚完成的这一轮对话；',
    '例如：用户明确要保存/打印、回答是一份需要离线阅读的总结或长文、代码实现、配置步骤、清单或表格。',
    '普通闲聊、短问答、还在反复修改的内容不要打印。每轮最多调用一次，不要重复打印同一轮。',
  ].join('')
}

export function apply(ctx) {
  const warn = makeWarn(ctx)
  let config = { ...DEFAULTS }
  try {
    const loaded = readConfig({ readFileSync }, configPath)
    config = loaded.config
    if (loaded.error !== undefined) warn(`could not read ${configPath}: ${loaded.error}`)
  } catch (error) {
    warn(`could not read ${configPath}: ${String(error)}`)
  }

  /** Per-session turn buffer: printed as one page when the turn ends. */
  const turns = new Map()
  /** Recent finished turns, newest last: what `printer_chat_print_turn` prints. */
  const finished = []
  let disposed = false
  let queue = Promise.resolve()
  let inflight = 0
  let lastPrint = null
  /** The print waiting for the sidebar preview: `{id, text, title, printer, startedAt, autoAt}`. */
  let pendingPrint = null
  let pendingTimer = null
  let fontCache = { at: 0, fonts: [] }

  const settings = () => config

  function saveConfig(patch) {
    try {
      config = normalizeConfig(patch, config)
      writeConfig({ mkdirSync, writeFileSync }, configPath, dshHome, config)
      return { ok: true, config: publicConfig(config) }
    } catch (error) {
      warn(`could not write ${configPath}: ${String(error)}`)
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  function listPrinters(force = false) {
    return enumeratePrinters({ isWindows, printersScript, force })
  }

  async function listFonts(force = false) {
    const now = Date.now()
    if (!force && fontCache.at !== 0 && now - fontCache.at < 60000) {
      return { ok: true, fonts: fontCache.fonts }
    }
    const result = await listInstalledFonts({ isWindows, script: fontsScript })
    if (result.ok === true) fontCache = { at: now, fonts: result.fonts }
    return result
  }

  async function printText(text, options = {}) {
    const cfg = settings()
    const body = options.body ?? text
    if (body === '') return { ok: false, error: 'text must not be empty' }
    const result = await submitDocument({
      text: body,
      config: cfg,
      printer: String(options.printer ?? '').trim(),
      title: String(options.title ?? '').trim(),
      preview: options.preview === true,
      isWindows,
      printScript,
      printersScript,
      home: dshHome,
      lpBinary,
      log: appendLog,
    })
    if (result.ok === true && options.preview !== true) {
      lastPrint = { at: timestamp(), printer: result.printer ?? '', pages: result.pages ?? 0 }
    }
    return result
  }

  /**
   * Automatic prints are staged first: the sidebar shows the page that is about
   * to come out, with a countdown and a cancel button. The countdown runs in the
   * host so a closed window cannot leave a job half-staged forever.
   */
  function stagePrint(text, options = {}) {
    const cfg = settings()
    if (cfg.previewBeforePrint !== true || options.immediate === true) {
      return enqueue(() => printText(text, options))
    }
    const previous = takePending()
    if (previous !== null) commitPending(previous)
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const seconds = cfg.previewSeconds
    pendingPrint = {
      id,
      text,
      title: String(options.title ?? '').trim(),
      printer: String(options.printer ?? '').trim(),
      startedAt: Date.now(),
      autoAt: seconds > 0 ? Date.now() + seconds * 1000 : 0,
    }
    if (seconds > 0) {
      pendingTimer = setTimeout(() => commitPending(takePending()), seconds * 1000)
      pendingTimer.unref?.()
    }
    appendLog(`staged print ${id} (${seconds > 0 ? `${seconds}s` : 'manual'})`)
    return Promise.resolve({ ok: true, staged: true, id, seconds, autoAt: pendingPrint.autoAt })
  }

  function takePending() {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer)
      pendingTimer = null
    }
    const staged = pendingPrint
    pendingPrint = null
    return staged
  }

  function commitPending(staged) {
    if (staged === null || staged === undefined || disposed) return Promise.resolve({ ok: false, error: 'nothing staged' })
    appendLog(`committing staged print ${staged.id}`)
    inflight += 1
    return enqueue(() => printText(staged.text, { title: staged.title, printer: staged.printer }))
      .then((result) => {
        if (result?.ok !== true) {
          appendLog(`staged print failed: ${result?.error ?? 'unknown error'}`)
          warn(`staged print failed: ${result?.error ?? 'unknown error'}`)
        }
        return result
      })
      .catch((error) => {
        appendLog(`staged print failed: ${String(error)}`)
        warn(`staged print failed: ${String(error)}`)
        return { ok: false, error: String(error?.message ?? error) }
      })
      .finally(() => { inflight -= 1 })
  }

  function pendingSummary() {
    if (pendingPrint === null) return null
    return {
      id: pendingPrint.id,
      title: pendingPrint.title,
      printer: pendingPrint.printer,
      startedAt: pendingPrint.startedAt,
      autoAt: pendingPrint.autoAt,
      chars: pendingPrint.text.length,
    }
  }

  /** Serialize prints: one spooler submission at a time, in turn order. */
  function enqueue(work) {
    const run = queue.then(() => work())
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  function rememberTurn(sessionId, turn) {
    const text = buildTurnDocument(config, {
      userTexts: turn.user,
      assistantTexts: turn.assistant,
      sessionId,
    })
    if (text === '') return
    finished.push({ sessionId, text, at: Date.now() })
    if (finished.length > 16) finished.shift()
  }

  function flushTurn(sessionId) {
    if (disposed) return
    const turn = turns.get(sessionId)
    if (turn === undefined) return
    turns.delete(sessionId)
    const cfg = settings()
    if (!cfg.enabled) return
    rememberTurn(sessionId, turn)
    if (cfg.trigger !== 'turn') return
    const text = finished[finished.length - 1]?.text
    if (text === undefined) return
    stagePrint(text)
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
        appendEventLog(`event ${parsed.event.type} session=${String(parsed.session?.id ?? 'n/a')} parent=${parent} origin=${header.origin ?? 'none'} main=${isMainSession(parsed.session)} trigger=${settings().trigger} enabled=${settings().enabled}`)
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
      if (event.type === 'turn/end') flushTurn(sessionId)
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

  // The AI trigger needs a written rule, not just a tool: the model has to know
  // that printing is its call here, and what "worth printing" means.
  function registerPrompt() {
    try {
      ctx.inject(['systemPrompt'], (scoped) => {
        const prompt = scoped?.systemPrompt
        if (typeof prompt?.section !== 'function') return
        const order = typeof prompt.getSectionOrder === 'function'
          ? prompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 400
          : 4000
        const text = () => (settings().enabled && settings().trigger === 'ai' ? aiPromptText() : '')
        try {
          scoped.effect(() => prompt.section({ name: 'printer-chat:ai-trigger', order, text, interpolate: false }), 'printer-chat: prompt section')
        } catch {
          prompt.section({ name: 'printer-chat:ai-trigger', order, text, interpolate: false })
        }
      })
    } catch (error) {
      warn(`could not contribute the prompt section: ${String(error)}`)
    }
  }

  /** Web routes: settings page state, save, printers, print, preview, properties. */
  function registerWebApi() {
    try {
      ctx.inject(['webServer'], (scoped) => {
        const server = scoped?.webServer
        if (typeof server?.register !== 'function') return
        const api = createWebApi({
          getConfig: () => publicConfig(settings()),
          saveConfig,
          listPrinters: () => listPrinters(),
          print: async ({ text, test }) => {
            if (test === true) return enqueue(() => printText('', { body: buildTestDocument(settings()) }))
            if (typeof text !== 'string' || text.trim() === '') return { ok: false, error: 'text must not be empty' }
            return enqueue(() => printText(sanitize(text)))
          },
          preview: async ({ test }) => {
            const body = test === true ? buildTestDocument(settings()) : buildTestDocument(settings())
            const result = await enqueue(() => printText('', { body, preview: true }))
            if (result.ok !== true || !Array.isArray(result.previews) || result.previews.length === 0) return result
            const image = previewDataUrl(result.previews[0])
            if (image.ok !== true) return image
            const layout = settings().layout
            return { ok: true, dataUrl: image.dataUrl, bytes: image.bytes, page: layout.paper }
          },
          properties: ({ printer }) => openPrinterProperties({
            printer: printer ?? '',
            isWindows,
            printersScript,
          }),
          platform,
          version: VERSION,
          pending: () => pendingSummary(),
          confirm: () => {
            const staged = takePending()
            if (staged === null) return Promise.resolve({ ok: false, error: 'nothing is waiting for confirmation' })
            return commitPending(staged)
          },
          cancel: () => {
            const staged = takePending()
            if (staged === null) return { ok: false, error: 'nothing is waiting for confirmation' }
            appendLog(`cancelled staged print ${staged.id}`)
            return { ok: true, id: staged.id }
          },
          listFonts: (force) => listFonts(force === true),
          status: () => ({
            enabled: config.enabled,
            trigger: config.trigger,
            inflight,
            pendingTurns: turns.size,
            finishedTurns: finished.length,
            stagedPrint: pendingSummary(),
            lastPrint,
            configPath,
            logPath,
          }),
        })
        scoped.effect(() => server.register({ kind: 'prefix', path: '/printer-chat/api', handler: async (req, res) => {
          const handled = await api.handle(req, res)
          if (!handled) {
            res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: false, error: 'not found' }))
          }
        } }), 'printer-chat: /printer-chat/api routes')
      })
    } catch (error) {
      warn(`could not register the web routes: ${String(error)}`)
    }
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
              + 'something on paper on demand. Pass preview:true to render a PNG page image instead of printing '
              + '(Windows only), which is useful to check the layout first.',
            parameters: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'The text to print. Plain text; markdown is printed as-is.' },
                title: { type: 'string', description: 'Optional first-line title. Defaults to the configured document title.' },
                printer: { type: 'string', description: 'Optional exact queue name; omit to use the configured or default printer.' },
                preview: { type: 'boolean', description: 'Render a PNG preview instead of printing (no paper is used; Windows only).' },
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
                staged: { type: 'boolean' },
                id: { type: 'string' },
                seconds: { type: 'number' },
                autoAt: { type: 'number' },
                previews: { type: 'array', items: { type: 'string' } },
                warning: { type: 'string' },
                error: { type: 'string' },
                },
                required: ['ok'],
                additionalProperties: false,
              },
              render(_args, value) {
                if (value?.ok !== true) return [{ type: 'text', text: `Printing failed: ${value?.error ?? 'unknown error'}` }]
                if (Array.isArray(value.previews) && value.previews.length > 0) {
                  return [{ type: 'text', text: `Preview rendered:\n${value.previews.join('\n')}` }]
                }
                if (value.staged === true) {
                  return [{ type: 'text', text: value.seconds > 0
                    ? `Print staged for preview: the sidebar shows the page and prints it in ${value.seconds}s unless cancelled.`
                    : 'Print staged for preview: the sidebar shows the page; press 立即打印 to commit it.' }]
                }
                const lines = [`Printed ${value.pages ?? '?'} page(s) to ${value.printer ?? '(default printer)'}.`]
                if (typeof value.warning === 'string' && value.warning !== '') lines.push(value.warning)
                return [{ type: 'text', text: lines.join('\n') }]
              },
            },
            async execute(args) {
              const text = sanitize(args?.text ?? '')
              if (text === '') return { ok: false, error: 'text must not be empty' }
              const cfg = settings()
              const title = typeof args?.title === 'string' && args.title.trim() !== '' ? args.title.trim() : ''
              const body = `${title || cfg.layout.title}\n时间：${timestamp()}\n----------------------------------------\n${text}`
              const printer = typeof args?.printer === 'string' ? args.printer.trim() : ''
              if (args?.preview === true) return enqueue(() => printText('', { body, printer, title, preview: true }))
              return stagePrint(body, { printer, title })
            },
          }))

          disposers.push(scoped.tools.register({
            name: TOOL_PRINT_TURN,
            description:
              'Print the conversation turn that just finished to paper. In the "AI decides" trigger mode the printer '
              + 'does not print automatically: call this when the answer is worth keeping on paper (a summary, a long '
              + 'explanation, code, steps, a table the user may want offline), and skip it for casual chat. Prints at '
              + 'most once per call; repeated calls reprint the same page.',
            parameters: { type: 'object', properties: {}, additionalProperties: false },
            output: {
              schema: {
                type: 'object',
                properties: {
                  ok: { type: 'boolean' },
                  pages: { type: 'number' },
                  parts: { type: 'number' },
                  printer: { type: 'string' },
                  staged: { type: 'boolean' },
                  id: { type: 'string' },
                  seconds: { type: 'number' },
                  autoAt: { type: 'number' },
                  warning: { type: 'string' },
                  error: { type: 'string' },
                },
                required: ['ok'],
                additionalProperties: false,
              },
              render(_args, value) {
                if (value?.ok !== true) return [{ type: 'text', text: `Printing failed: ${value?.error ?? 'unknown error'}` }]
                if (value.staged === true) {
                  return [{ type: 'text', text: value.seconds > 0
                    ? `Print staged for preview: the sidebar shows the page and prints it in ${value.seconds}s unless cancelled.`
                    : 'Print staged for preview: the sidebar shows the page; press 立即打印 to commit it.' }]
                }
                const lines = [`Printed ${value.pages ?? '?'} page(s) to ${value.printer ?? '(default printer)'}.`]
                if (typeof value.warning === 'string' && value.warning !== '') lines.push(value.warning)
                return [{ type: 'text', text: lines.join('\n') }]
              },
            },
            async execute() {
              const last = finished[finished.length - 1]
              if (last === undefined) return { ok: false, error: 'no finished turn to print yet' }
              return stagePrint(last.text)
            },
          }))

          disposers.push(scoped.tools.register({
            name: TOOL_PROPERTIES,
            description: 'Open the Windows printer-properties dialog for a queue, or report the CUPS equivalent. '
              + 'Use it when the user asks to change printer settings such as paper size or quality.',
            parameters: {
              type: 'object',
              properties: {
                printer: { type: 'string', description: 'Exact queue name; omit to use the configured or default printer.' },
              },
              additionalProperties: false,
            },
            output: {
              schema: {
                type: 'object',
                properties: { ok: { type: 'boolean' }, printer: { type: 'string' }, error: { type: 'string' } },
                required: ['ok'],
                additionalProperties: false,
              },
              render(_args, value) {
                if (value?.ok !== true) return [{ type: 'text', text: `Could not open printer properties: ${value?.error ?? 'unknown error'}` }]
                return [{ type: 'text', text: `Opened the properties dialog for "${value.printer}".` }]
              },
            },
            execute(args) {
              return openPrinterProperties({
                printer: typeof args?.printer === 'string' ? args.printer : settings().printer,
                isWindows,
                printersScript,
              })
            },
          }))

          disposers.push(scoped.tools.register({
            name: TOOL_CONFIG,
            description:
              'Read or change printer-chat settings: whether turns are printed, which trigger decides (turn/ai/manual), '
              + 'which queue to use, the page layout (paper, font, size, margins, line spacing, header/footer, title), '
              + 'which sides of the conversation to print, and the per-print character limit. Also lists the installed '
              + 'printers and their live status so a queue can be chosen.',
            parameters: {
              type: 'object',
              properties: {
                patch: {
                  type: 'object',
                  description:
                    'Settings to change; omitted fields keep their value. Fields: enabled (boolean), trigger '
                    + '("turn" | "ai" | "manual"), printer (exact queue name, empty = system default), layout '
                    + '({paper:"A4"|"A5"|"Letter", fontName, fontSize 6-30, marginMm 5-40, lineSpacing 1-2.5, '
                    + 'header:boolean, footer:boolean, title}), includeUser (boolean), includeAssistant (boolean), '
                    + 'maxChars (500-40000), debugEvents (boolean).',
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
                const layout = value.config?.layout ?? {}
                lines.push(`  enabled: ${value.config?.enabled}, trigger: ${value.config?.trigger}`)
                lines.push(`  printer: ${JSON.stringify(value.config?.printer ?? '')}`)
                lines.push(`  layout: ${layout.paper}, ${layout.fontName} ${layout.fontSize}pt, margin ${layout.marginMm}mm, spacing ${layout.lineSpacing}, header ${layout.header}, footer ${layout.footer}`)
                lines.push(`  include user/assistant: ${value.config?.includeUser}/${value.config?.includeAssistant}, maxChars ${value.config?.maxChars}`)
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
                  return { config: publicConfig(config), configPath, platform, defaultPrinter: '', printers: [], error: 'patch must be an object' }
                }
                const saved = saveConfig(patch)
                if (saved.ok !== true) {
                  return { config: publicConfig(config), configPath, platform, defaultPrinter: '', printers: [], error: saved.error ?? 'could not save the settings' }
                }
              }
              const printers = await listPrinters()
              const value = {
                config: publicConfig(config),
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

  registerPrompt()
  registerTools()
  registerWebApi()
  clearPrinterCache()

  try {
    ctx.set?.('printerChatStatus', () => ({
      enabled: config.enabled,
      trigger: config.trigger,
      inflight,
      pendingTurns: turns.size,
      finishedTurns: finished.length,
      lastPrint,
    }))
  } catch {
    /* optional */
  }
}

export default { name: PACKAGE_ID, apply }
