/**
 * Print-queue discovery for both printer back-ends.
 *
 * Windows goes through `lib/printers.ps1` (the spooler's `Get-Printer` view);
 * macOS and Linux go through CUPS `lpstat`. The result is cached for a few
 * seconds because the settings page polls it and the tools call it often.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

import { parseLpstat } from './posix.js'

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

export function statusWords(status) {
  const value = Number(status)
  if (!Number.isFinite(value) || value === 0) return 'ready'
  const words = []
  for (const [bit, label] of STATUS_BITS) {
    if ((value & bit) !== 0) words.push(label)
  }
  return words.length === 0 ? `status ${value}` : words.join(', ')
}

/** `powershell.exe` path on Windows; falls back to PATH lookup. */
export function powershellPath() {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const candidate = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(candidate) ? candidate : 'powershell.exe'
}

/**
 * Spawn a command and resolve `{ code, stdout, stderr }`; never rejects.
 * Used for both renderers: `powershell.exe` on Windows and `lp`/`lpstat` on
 * macOS and Linux.
 */
export function runCommand(command, args, timeoutMs = 90000) {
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

export function execPowerShell(script, args, timeoutMs = 90000) {
  return runCommand(powershellPath(), [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', script,
    ...args,
  ], timeoutMs)
}

/** The renderer script, resolved from this module's own directory. */
export function scriptPath(name) {
  return join(new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), name)
}

async function windowsPrinters(printersScript) {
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

/**
 * Queue discovery with a short cache.
 * @param {{ isWindows: boolean, printersScript: string, force?: boolean }} options
 */
export async function listPrinters({ isWindows, printersScript, force = false }) {
  const cache = listPrinters.cache ?? (listPrinters.cache = { time: 0, value: null })
  if (!force && cache.value !== null && Date.now() - cache.time < 30000) return cache.value
  const value = isWindows ? await windowsPrinters(printersScript) : await cupsPrinters()
  cache.time = Date.now()
  cache.value = value
  return value
}

export function clearPrinterCache() {
  listPrinters.cache = { time: 0, value: null }
}
