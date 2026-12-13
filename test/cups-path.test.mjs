/**
 * End-to-end check of the CUPS branch, run on macOS and Linux CI: stub `lp`
 * and `lpstat` on PATH, force the platform seam, load the plugin with a stand-in
 * context and call the tools the way DSH does.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const modulePath = fileURLToPath(new URL('../lib/index.js', import.meta.url))
const skip = process.platform === 'win32' ? 'CUPS branch is exercised on macOS/Linux' : false

const saved = { ...process.env }

function stubDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'printer-chat-stubs-'))
  const record = join(directory, 'calls.txt')
  const write = (name, body) => {
    const file = join(directory, name)
    writeFileSync(file, `#!/bin/sh\n${body}`, 'utf8')
    chmodSync(file, 0o755)
  }
  write('lp', `printf 'lp %s\\n' "$*" >> "${record}"\necho 'request id is Test_Queue-1 (1 file(s))'\n`)
  write(
    'lpstat',
    `printf 'lpstat %s\\n' "$*" >> "${record}"\n`
      + 'if [ "$1" = "-d" ]; then echo \'system default destination: Test_Queue\'; '
      + 'else echo \'printer Test_Queue is idle.  enabled since Thu Jan  1 00:00:00 2026\'; fi\n',
  )
  return { directory, record }
}

async function loadPlugin(home, directory) {
  process.env.DSH_HOME = home
  process.env.DSH_PRINTER_CHAT_PLATFORM = 'posix'
  process.env.PATH = `${directory}${delimiter}${saved.PATH ?? ''}`
  // The preview gate is a user setting; these checks cover the queue itself,
  // so seed a config that prints straight through.
  writeFileSync(join(home, 'printer-chat.json'), JSON.stringify({ version: 2, previewBeforePrint: false }), 'utf8')
  const tools = new Map()
  const module = await import(`${pathToFileURL(modulePath).href}?cups=${Date.now()}`)
  module.apply({
    logger: () => ({ warn: () => {} }),
    on: () => () => {},
    effect: (callback) => callback(),
    inject: (_names, callback) => callback({
      tools: {
        register: (definition) => {
          tools.set(definition.name, definition)
          return () => {}
        },
      },
    }),
    set: () => {},
  })
  return tools
}

test('CUPS path submits the text through lp and reports the queue', { skip }, async () => {
  const { directory, record } = stubDirectory()
  const home = mkdtempSync(join(tmpdir(), 'printer-chat-home-'))
  try {
    const tools = await loadPlugin(home, directory)

    const settings = await tools.get('printer_chat_config').execute({})
    assert.equal(settings.platform, 'posix')
    assert.equal(settings.defaultPrinter, 'Test_Queue')
    assert.deepEqual(settings.printers.map((entry) => entry.name), ['Test_Queue'])

    const printed = await tools.get('printer_print').execute({ text: 'hello cups', title: 'cups test' })
    assert.equal(printed.ok, true, printed.error)
    assert.equal(printed.printer, 'Test_Queue')
    assert.equal(printed.parts, 1)
    assert.equal('pages' in printed, false, 'the CUPS path cannot know the page count')

    const calls = readFileSync(record, 'utf8').split('\n').filter((line) => line !== '')
    const lpCall = calls.find((line) => line.startsWith('lp '))
    assert.ok(lpCall, `no lp call recorded: ${calls.join(' | ')}`)
    assert.match(lpCall, /-o media=A4/)
    assert.match(lpCall, /-t cups test/)
    const textFile = /(\S+\.txt)\s*$/.exec(lpCall)?.[1]
    assert.ok(textFile, `no text file in the lp call: ${lpCall}`)
    assert.equal(existsSync(textFile), false, 'the spooled text file is removed after lp accepts it')
  } finally {
    Object.assign(process.env, saved)
  }
})

test('missing lp produces an actionable error', { skip }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'printer-chat-home-'))
  const empty = mkdtempSync(join(tmpdir(), 'printer-chat-empty-'))
  try {
    // macOS falls back to /usr/bin when PATH has no `lp`, so the seam pins a
    // command that cannot exist on any platform.
    process.env.DSH_PRINTER_CHAT_LP_BIN = join(empty, 'lp')
    const tools = await loadPlugin(home, empty)
    const result = await tools.get('printer_print').execute({ text: 'no cups here' })
    assert.equal(result.ok, false)
    assert.match(result.error, /ENOENT/)
    assert.match(result.error, /lp/)
  } finally {
    delete process.env.DSH_PRINTER_CHAT_LP_BIN
    Object.assign(process.env, saved)
  }
})

test('preview is refused on the CUPS path', { skip }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'printer-chat-home-'))
  const { directory } = stubDirectory()
  try {
    const tools = await loadPlugin(home, directory)
    const result = await tools.get('printer_print').execute({ text: 'preview me', preview: true })
    assert.equal(result.ok, false)
    assert.match(result.error, /preview needs the Windows renderer/)
  } finally {
    Object.assign(process.env, saved)
  }
})
