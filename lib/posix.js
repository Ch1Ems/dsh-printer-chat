/**
 * CUPS helpers for macOS and Linux.
 *
 * Only the parsing and argument building live here, so the rules can be tested
 * on any platform (including a Windows dev box); the actual `lpstat`/`lp`
 * spawns stay in index.js.
 *
 * On this path the text is handed to the CUPS text filter, which prints it in a
 * monospace face at the queue's defaults. The configured font, font size and
 * margins therefore apply to the Windows renderer only.
 */

/** Classify the free-text part of an `lpstat -p` line. */
function describeQueueState(remainder) {
  const text = remainder.toLowerCase()
  if (text.startsWith('idle')) return 'idle'
  if (text.startsWith('now printing')) return 'printing'
  if (text.startsWith('disabled')) return 'disabled'
  return remainder.replace(/[.\s]+$/, '')
}

/**
 * Parse the combined output of `lpstat -d` and `lpstat -p`.
 *
 * CUPS prints:
 *   system default destination: Office_Printer
 *   printer Office_Printer is idle.  enabled since ...
 *   printer Broken_One disabled since ...
 */
export function parseLpstat(stdout) {
  const text = String(stdout ?? '').replace(/\r\n/g, '\n')
  let defaultPrinter = ''
  const printers = []
  const seen = new Set()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line === '') continue
    const destination = /^system default destination:\s*(.+)$/i.exec(line)
    if (destination !== null) {
      defaultPrinter = destination[1].trim()
      continue
    }
    const queue = /^printer\s+(\S+)\s+(.+)$/i.exec(line)
    if (queue === null) continue
    const name = queue[1].trim()
    if (name === '' || seen.has(name)) continue
    seen.add(name)
    // Idle queues read "printer X is idle.", busy ones "printer X now printing
    // X-12.", and broken ones "printer X disabled since ...".
    let remainder = queue[2].trim()
    if (/^is\s/i.test(remainder)) remainder = remainder.replace(/^is\s+/i, '')
    printers.push({
      name,
      status: 0,
      statusText: describeQueueState(remainder),
      port: '',
      driver: '',
    })
  }
  return { defaultPrinter, printers }
}

/**
 * `lp` arguments for one job. An empty printer means "whatever CUPS calls the
 * default", and an empty title means "let `lp` use the file name".
 */
export function buildLpArgs({ file, printer = '', title = '', media = 'A4' } = {}) {
  const args = []
  if (printer !== '') args.push('-d', printer)
  if (title !== '') args.push('-t', title)
  if (media !== '') args.push('-o', `media=${media}`)
  args.push(file)
  return args
}

/** `lp` answers with `request id is Queue-42 (1 file(s))`; keep the id. */
export function parseLpRequest(stdout) {
  const match = /request id is\s+(\S+)/i.exec(String(stdout ?? ''))
  return match === null ? '' : match[1]
}
