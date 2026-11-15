import assert from 'node:assert/strict'
import test from 'node:test'

import { isMainSession, messageText, sanitize, splitForPrint } from '../lib/text.js'

test('sanitize strips ANSI colours and normalises newlines', () => {
  const input = '\u001B[31mred\u001B[0m\r\nnext\t \r\n\r\n\r\n\r\nlast   '
  assert.equal(sanitize(input), 'red\nnext\n\n\nlast')
})

test('sanitize caps runs of blank lines', () => {
  assert.equal(sanitize('a\n\n\n\n\n\nb'), 'a\n\n\nb')
})

test('splitForPrint returns one chunk when the text fits', () => {
  assert.deepEqual(splitForPrint('hello', 100), ['hello'])
})

test('splitForPrint breaks on line boundaries without exceeding the limit', () => {
  const text = ['aaaa', 'bbbb', 'cccc'].join('\n')
  const chunks = splitForPrint(text, 10)
  assert.deepEqual(chunks, ['aaaa\nbbbb', 'cccc'])
  for (const chunk of chunks) assert.ok(chunk.length <= 10, chunk)
})

test('splitForPrint hard-splits a single overlong line', () => {
  const chunks = splitForPrint('x'.repeat(25), 10)
  assert.deepEqual(chunks, ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)])
})

test('splitForPrint never exceeds maxChars on mixed input', () => {
  const text = Array.from({ length: 40 }, (_, index) => `${index}`.repeat(7)).join('\n')
  for (const chunk of splitForPrint(text, 50)) assert.ok(chunk.length <= 50, chunk)
})

test('messageText joins text blocks and ignores tool blocks', () => {
  const message = {
    content: [
      { type: 'text', text: ' hello ' },
      { type: 'tool-call', name: 'x' },
      { type: 'text', text: 'world' },
    ],
  }
  assert.equal(messageText(message), 'hello\nworld')
})

test('messageText tolerates junk input', () => {
  assert.equal(messageText(null), '')
  assert.equal(messageText({ content: 'nope' }), '')
})

test('isMainSession rejects delegated and child sessions', () => {
  assert.equal(isMainSession(null), false)
  assert.equal(isMainSession({}), false)
  assert.equal(isMainSession({ header: {} }), true)
  assert.equal(isMainSession({ header: { parentSession: undefined } }), true)
  assert.equal(isMainSession({ header: { parentSession: null } }), true)
  assert.equal(isMainSession({ header: { parentSession: 'session-1' } }), false)
  assert.equal(isMainSession({ header: { origin: 'subagent' } }), false)
})
