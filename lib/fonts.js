/**
 * Installed font families, for the font picker.
 *
 * Windows is the only platform the renderer knows how to use a font by name on,
 * so the CUPS branch simply reports an empty list and the UI hides the section.
 * The child process is short-lived and bounded: a hung font subsystem must not
 * take the settings page down with it.
 */
import { execFile } from 'node:child_process'

const DEFAULT_TIMEOUT_MS = 10000

function runPowerShell(script, timeoutMs) {
  return new Promise((resolve) => {
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error) {
            resolve({ ok: false, error: String(stderr || error.message) })
            return
          }
          resolve({ ok: true, stdout })
        },
      )
    } catch (error) {
      resolve({ ok: false, error: String(error?.message ?? error) })
    }
  })
}

/**
 * @param {{isWindows: boolean, script: string, timeoutMs?: number}} deps
 * @returns {Promise<{ok: boolean, fonts: string[], error?: string}>}
 */
export async function listInstalledFonts({ isWindows, script, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!isWindows) return { ok: true, fonts: [] }
  const result = await runPowerShell(script, timeoutMs)
  if (result.ok !== true) return { ok: false, fonts: [], error: result.error }
  let parsed
  try {
    parsed = JSON.parse(String(result.stdout).trim() || '[]')
  } catch {
    return { ok: false, fonts: [], error: 'the font list was not valid JSON' }
  }
  const fonts = (Array.isArray(parsed) ? parsed : [parsed])
    .filter((entry) => typeof entry === 'string' && entry.trim() !== '')
    .map((entry) => entry.trim())
  return { ok: true, fonts }
}
