/**
 * The small HTTP API the settings page and the sidebar panel talk to.
 *
 * One prefix route (`/printer-chat/api`) follows the shape the other bundled
 * plugins use: `path`, JSON in, JSON out, POST only. Reads are guarded by a
 * per-start token because a browser will happily POST to 127.0.0.1 from any
 * page, and printing spends paper; the token endpoint answers without CORS
 * headers, so only a same-origin page can read it and echo it back.
 */
import { randomBytes } from 'node:crypto'

const TOKEN_HEADER = 'x-printer-chat-token'
const MAX_BODY = 256 * 1024

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolve) => {
    let total = 0
    const chunks = []
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > MAX_BODY) {
        req.destroy()
        resolve({ tooLarge: true })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim() === '') return resolve({ value: {} })
      try {
        resolve({ value: JSON.parse(text) })
      } catch {
        resolve({ invalid: true })
      }
    })
    req.on('error', () => resolve({ invalid: true }))
  })
}

/**
 * Build the route handlers.
 *
 * @param {object} deps
 * @param {() => object} deps.getConfig
 * @param {(patch: object) => {ok: boolean, config?: object, error?: string}} deps.saveConfig
 * @param {() => Promise<object>} deps.listPrinters
 * @param {(request: {text?: string, test?: boolean}) => Promise<object>} deps.print
 * @param {(request: {test?: boolean}) => Promise<object>} deps.preview
 * @param {(request: {printer?: string}) => Promise<object>} deps.properties
 * @param {() => object | null} deps.pending
 * @param {() => Promise<object>} deps.confirm
 * @param {() => object} deps.cancel
 * @param {(force?: boolean) => Promise<{ok: boolean, fonts: string[], error?: string}>} deps.listFonts
 * @param {string} deps.platform
 * @param {string} deps.version
 * @param {() => object} deps.status
 */
export function createWebApi(deps) {
  const token = randomBytes(24).toString('hex')

  const api = {
    async state() {
      const config = deps.getConfig()
      const printers = await deps.listPrinters()
      return {
        ok: true,
        config,
        platform: deps.platform,
        version: deps.version,
        status: deps.status(),
        pending: deps.pending(),
        defaultPrinter: printers.defaultPrinter,
        printers: printers.printers,
        ...(printers.error === undefined ? {} : { printerError: printers.error }),
      }
    },
    async save(body) {
      const patch = body?.config ?? body?.patch
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        return { ok: false, error: 'config must be an object' }
      }
      const saved = deps.saveConfig(patch)
      if (saved.ok !== true) return saved
      return { ok: true, config: saved.config }
    },
    async printers() {
      const printers = await deps.listPrinters()
      return {
        ok: true,
        defaultPrinter: printers.defaultPrinter,
        printers: printers.printers,
        ...(printers.error === undefined ? {} : { error: printers.error }),
      }
    },
    print: (body) => deps.print({ text: typeof body?.text === 'string' ? body.text : undefined, test: body?.test === true }),
    preview: (body) => deps.preview({ test: body?.test === true }),
    properties: (body) => deps.properties({ printer: typeof body?.printer === 'string' ? body.printer : undefined }),
    confirm: () => deps.confirm(),
    cancel: () => deps.cancel(),
    async fonts(body) {
      const fonts = await deps.listFonts(body?.force === true)
      return {
        ok: fonts.ok === true,
        fonts: Array.isArray(fonts.fonts) ? fonts.fonts : [],
        ...(fonts.error === undefined ? {} : { error: fonts.error }),
      }
    },
  }

  /** @returns {Promise<boolean>} true when the request was handled */
  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    if (url.pathname === '/printer-chat/api/token') {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' }), true
      sendJson(res, 200, { ok: true, token })
      return true
    }
    if (!url.pathname.startsWith('/printer-chat/api/')) return false
    if (req.headers[TOKEN_HEADER] !== token) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return true
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return true
    }
    const method = url.pathname.slice('/printer-chat/api/'.length)
    const handler = Object.hasOwn(api, method) ? api[method] : undefined
    if (typeof handler !== 'function') {
      sendJson(res, 404, { ok: false, error: `unknown method "${method}"` })
      return true
    }
    const body = await readBody(req)
    if (body.tooLarge === true) {
      sendJson(res, 413, { ok: false, error: 'request body too large' })
      return true
    }
    if (body.invalid === true) {
      sendJson(res, 400, { ok: false, error: 'invalid JSON body' })
      return true
    }
    try {
      sendJson(res, 200, await handler(body.value))
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
    }
    return true
  }

  return { handle, token }
}

export { TOKEN_HEADER }
