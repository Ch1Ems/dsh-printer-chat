import assert from 'node:assert/strict'
import test from 'node:test'

import { buildLpArgs, parseLpRequest, parseLpstat } from '../lib/posix.js'

const LPSTAT = [
  'system default destination: Canon_G3070',
  'printer Canon_G3070 is idle.  enabled since Sat 15 Nov 2025 11:40:00 AM CST',
  'printer Office_Printer now printing Office_Printer-12.  enabled since Sat 15 Nov 2025 09:00:00 AM CST',
  'printer Broken_One disabled since Sat 15 Nov 2025 08:00:00 AM CST -',
  '\treason unknown',
  'printer Canon_G3070 is idle.  enabled since Sat 15 Nov 2025 11:40:00 AM CST',
].join('\n')

test('parseLpstat reads the default destination', () => {
  assert.equal(parseLpstat(LPSTAT).defaultPrinter, 'Canon_G3070')
})

test('parseLpstat lists each queue once with a readable state', () => {
  assert.deepEqual(parseLpstat(LPSTAT).printers.map((entry) => [entry.name, entry.statusText]), [
    ['Canon_G3070', 'idle'],
    ['Office_Printer', 'printing'],
    ['Broken_One', 'disabled'],
  ])
})

test('parseLpstat survives output without a default destination', () => {
  const parsed = parseLpstat('printer Only is idle.  enabled since now\n')
  assert.deepEqual(parsed, {
    defaultPrinter: '',
    printers: [{ name: 'Only', status: 0, statusText: 'idle', port: '', driver: '' }],
  })
  assert.deepEqual(parseLpstat(''), { defaultPrinter: '', printers: [] })
})

test('buildLpArgs omits -d for the default queue', () => {
  assert.deepEqual(buildLpArgs({ file: '/tmp/a.txt', title: 'Chat' }), [
    '-t', 'Chat', '-o', 'media=A4', '/tmp/a.txt',
  ])
})

test('buildLpArgs names an explicit queue', () => {
  assert.deepEqual(buildLpArgs({ file: 'a.txt', printer: 'Office', title: '' }, {}), [
    '-d', 'Office', '-o', 'media=A4', 'a.txt',
  ])
})

test('parseLpRequest extracts the CUPS request id', () => {
  assert.equal(parseLpRequest('request id is Canon_G3070-42 (1 file(s))'), 'Canon_G3070-42')
  assert.equal(parseLpRequest('nothing useful'), '')
})
