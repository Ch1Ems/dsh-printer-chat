/**
 * Pure conversation helpers: no fs, no process, no printing.
 *
 * They live in their own module so `npm test` can exercise the wrapping,
 * splitting and session rules on any platform, without DSH and without a
 * printer.
 */

/** Strip ANSI colour codes, normalise newlines, drop trailing spaces. */
export function sanitize(text) {
  return String(text)
    .replace(/\u001B\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}

/** Split text into printable chunks on line boundaries. */
export function splitForPrint(text, maxChars) {
  if (text.length <= maxChars) return [text]
  const chunks = []
  let current = ''
  for (const line of text.split('\n')) {
    if (current !== '' && current.length + line.length + 1 > maxChars) {
      chunks.push(current)
      current = ''
    }
    if (line.length > maxChars) {
      // A single very long line: hard-split it so no chunk overruns the limit.
      for (let offset = 0; offset < line.length; offset += maxChars) {
        const slice = line.slice(offset, offset + maxChars)
        if (slice.length === maxChars) chunks.push(slice)
        else current = slice
      }
      continue
    }
    current = current === '' ? line : `${current}\n${line}`
  }
  if (current !== '') chunks.push(current)
  return chunks
}

/** Join the text blocks of a user or assistant message; ignore tool blocks. */
export function messageText(message) {
  if (message === null || typeof message !== 'object') return ''
  const content = Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      const text = block.text.trim()
      if (text !== '') parts.push(text)
    }
  }
  return parts.join('\n')
}

/** A main conversation: not a delegated subagent session. */
export function isMainSession(session) {
  if (session === null || typeof session !== 'object') return false
  const header = session.header
  if (header === null || typeof header !== 'object') return false
  // `null` is as absent as a missing key: the desktop app writes one or the
  // other depending on how the session was created.
  if (header.parentSession !== undefined && header.parentSession !== null) return false
  if (header.origin === 'subagent') return false
  return true
}
