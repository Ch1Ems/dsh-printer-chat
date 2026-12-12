/**
 * The print pipeline: chunk, render/print, preview and the printer-properties
 * shell dialog.
 *
 * Windows rendering is delegated to `lib/print.ps1` (System.Drawing + spooler);
 * macOS and Linux hand the plain text to CUPS `lp`. Everything here resolves a
 * request object rather than throwing, so the HTTP API and the tools can share
 * it and still get lossless-JSON-friendly values.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

import { splitForPrint, sanitize } from './text.js'
import { buildLpArgs, parseLpRequest } from './posix.js'
import { execPowerShell, listPrinters, runCommand } from './printers.js'
import { PAPER_SIZES } from './config.js'

export const workDirectory = join(tmpdir(), 'dsh-printer-chat')

function previewDirectoryFor(home) {
  return join(home, 'printer-chat-preview')
}

function paperName(config) {
  const paper = config?.layout?.paper
  return paper in PAPER_SIZES ? paper : 'A4'
}

function renderArgs(config, textPath, options) {
  const layout = config.layout
  const args = [
    '-File', textPath,
    '-FontName', String(layout.fontName),
    '-FontSize', String(layout.fontSize),
    '-MarginMm', String(layout.marginMm),
    '-LineSpacing', String(layout.lineSpacing),
    '-PaperSize', paperName(config),
    '-Footer', layout.footer ? '1' : '0',
  ]
  if (options.printer !== '') args.push('-Printer', options.printer)
  if (options.previewPath !== undefined) args.push('-PreviewPath', options.previewPath)
  return args
}

/**
 * Print (or render a preview of) one document.
 *
 * @param {object} request
 * @param {string} request.text
 * @param {object} request.config
 * @param {string} [request.printer]
 * @param {string} [request.title]
 * @param {boolean} [request.preview]
 * @param {boolean} request.isWindows
 * @param {string} request.printScript
 * @param {string} request.printersScript
 * @param {string} request.home
 * @param {string} request.lpBinary
 * @param {(line: string) => void} request.log
 */
export async function submitDocument(request) {
  const {
    text, config, printer = '', title = '', preview = false,
    isWindows, printScript, printersScript, home, lpBinary, log,
  } = request
  if (preview && !isWindows) {
    return {
      ok: false,
      error: 'preview needs the Windows renderer: on macOS and Linux the CUPS path prints plain text and cannot render a PNG.',
    }
  }
  const previewRoot = previewDirectoryFor(home)
  const targetDirectory = preview ? previewRoot : workDirectory
  mkdirSync(targetDirectory, { recursive: true })
  const chunks = splitForPrint(text, config.maxChars)
  if (chunks.length === 0) return { ok: false, error: 'nothing to print' }
  const results = []
  for (const chunk of chunks) {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const textPath = join(targetDirectory, `${stamp}.txt`)
    writeFileSync(textPath, sanitize(chunk), 'utf8')
    try {
      if (isWindows) {
        const previewPath = preview ? join(previewRoot, `${stamp}.png`) : undefined
        const result = await execPowerShell(printScript, renderArgs(config, textPath, { printer, previewPath }), 120000)
        const stdout = result.stdout.trim()
        if (result.code !== 0) {
          return {
            ok: false,
            error: (result.stderr || stdout || `print script exited with ${result.code}`).trim(),
          }
        }
        if (preview) results.push({ preview: previewPath })
        else {
          const match = /^printed:(\d+):(.*)$/.exec(stdout)
          results.push({ pages: match ? Number(match[1]) : 0, printer: match ? match[2] : printer })
        }
      } else {
        const result = await runCommand(
          lpBinary,
          buildLpArgs({ file: textPath, printer, title: title || config.layout.title, paper: paperName(config) }),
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
  if (preview) return { ok: true, previews: results.map((entry) => entry.preview), parts: chunks.length }
  const pages = results.reduce((total, entry) => total + (entry.pages ?? 0), 0)
  const queues = [...new Set(results.map((entry) => entry.printer).filter(Boolean))]
  const printers = await listPrinters({ isWindows, printersScript })
  const queue = queues[0] ?? printers.defaultPrinter ?? ''
  const record = printers.printers.find((entry) => entry.name === queue)
  const offline = isWindows && queue !== '' && record !== undefined && (record.status & 0x80) !== 0
  const pagesLabel = pages > 0 ? `${pages} page(s)` : 'page count unknown'
  log?.(`printed ${chunks.length} chunk(s), ${pagesLabel} to ${queue || '(default)'}${offline ? ' [queue reports offline: job waits in spooler]' : ''}`)
  const value = { ok: true, printer: queue, parts: chunks.length }
  if (pages > 0) value.pages = pages
  if (offline) {
    value.warning = `队列「${queue}」报告 offline：任务已进入后台打印队列，打印机上线后才会出纸。`
  }
  return value
}

/** Read a rendered preview PNG as a data URL for the settings page. */
export function previewDataUrl(path) {
  try {
    const bytes = readFileSync(path)
    return { ok: true, dataUrl: `data:image/png;base64,${bytes.toString('base64')}`, bytes: bytes.length }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}

/**
 * Open the Windows "Printer properties" dialog for one queue.
 *
 * `printui.dll,PrintUIEntry /p /n <queue>` is the shell dialog the Printers
 * control panel shows; it must outlive the request, so the helper is detached
 * and never waited on. On macOS/Linux the CUPS way is `lpoptions -p <queue>`,
 * which is terminal output rather than a dialog, so it is reported instead.
 *
 * @param {{ printer: string, isWindows: boolean, printersScript: string, queueHint?: string }} options
 */
export async function openPrinterProperties({ printer, isWindows, printersScript }) {
  if (!isWindows) {
    return { ok: false, error: 'printer properties are a Windows shell dialog; on macOS/Linux inspect the queue with `lpstat -p -l`.' }
  }
  let queue = String(printer ?? '').trim()
  let hint = ''
  if (queue === '') {
    const printers = await listPrinters({ isWindows, printersScript })
    queue = printers.defaultPrinter
    if (queue === '') hint = 'no default printer: choose a queue in the settings first'
  }
  if (queue === '') return { ok: false, error: hint || 'no printer selected' }
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const rundll = join(root, 'System32', 'rundll32.exe')
  const command = existsSync(rundll) ? rundll : 'rundll32.exe'
  try {
    const child = spawn(command, ['printui.dll,PrintUIEntry', '/p', '/n', `"${queue}"`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      windowsVerbatimArguments: true,
    })
    child.unref()
    return { ok: true, printer: queue }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}
