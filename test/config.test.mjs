/**
 * Settings: the defaults, the clamps, and the 0.1 -> 0.2 migration.
 * These run anywhere; the config module is pure and takes no fs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULTS, PAPER_SIZES, normalizeConfig, publicConfig } from '../lib/config.js'

test('defaults describe the current nested config shape', () => {
  const config = normalizeConfig({})
  assert.equal(config.version, 2)
  assert.equal(config.enabled, true)
  assert.equal(config.trigger, 'turn')
  assert.equal(config.layout.paper, 'A4')
  assert.equal(config.layout.fontSize, 10.5)
  assert.equal(config.layout.footer, true)
  assert.equal(config.maxChars, 8000)
  assert.equal(config.previewBeforePrint, true)
  assert.equal(config.previewSeconds, 8)
  assert.deepEqual(Object.keys(PAPER_SIZES).sort(), ['A4', 'A5', 'Letter'])
})

test('the print gate clamps its countdown and accepts 0', () => {
  assert.equal(normalizeConfig({ previewSeconds: 0 }).previewSeconds, 0)
  assert.equal(normalizeConfig({ previewSeconds: 999 }).previewSeconds, 60)
  assert.equal(normalizeConfig({ previewSeconds: -3 }).previewSeconds, 0)
  assert.equal(normalizeConfig({ previewBeforePrint: 'nope' }).previewBeforePrint, true)
  assert.equal(normalizeConfig({ previewBeforePrint: false }).previewBeforePrint, false)
})

test('0.1 flat typography is lifted into layout', () => {
  const config = normalizeConfig({
    enabled: false,
    fontName: 'SimSun',
    fontSize: 12,
    marginMm: 20,
    title: '旧标题',
    printer: 'Canon',
  })
  assert.equal(config.enabled, false)
  assert.equal(config.printer, 'Canon')
  assert.equal(config.layout.fontName, 'SimSun')
  assert.equal(config.layout.fontSize, 12)
  assert.equal(config.layout.marginMm, 20)
  assert.equal(config.layout.title, '旧标题')
})

test('a nested layout wins over the legacy top-level field', () => {
  const config = normalizeConfig({ fontSize: 20, layout: { fontSize: 9 } })
  assert.equal(config.layout.fontSize, 9)
})

test('numbers are clamped and unknown values fall back', () => {
  const config = normalizeConfig({
    trigger: 'sometimes',
    maxChars: 999999,
    layout: { paper: 'A3', fontSize: 99, marginMm: 1, lineSpacing: 9 },
  })
  assert.equal(config.trigger, 'turn')
  assert.equal(config.maxChars, 40000)
  assert.equal(config.layout.paper, 'A4')
  assert.equal(config.layout.fontSize, 30)
  assert.equal(config.layout.marginMm, 5)
  assert.equal(config.layout.lineSpacing, 2.5)
})

test('strings are trimmed and dropped keys do not leak', () => {
  const config = normalizeConfig({
    printer: '  Canon G3070  ',
    layout: { fontName: '  DengXian  ', title: '  标题  ', extra: true },
    smuggled: 'nope',
  })
  assert.equal(config.printer, 'Canon G3070')
  assert.equal(config.layout.fontName, 'DengXian')
  assert.equal(config.layout.title, '标题')
  assert.equal('smuggled' in config, false)
  assert.equal('extra' in config.layout, false)
  assert.deepEqual(publicConfig(config), config)
})

test('a patch keeps the values it does not mention', () => {
  const base = normalizeConfig({ layout: { fontSize: 14, paper: 'A5' }, includeUser: false })
  const next = normalizeConfig({ layout: { fontSize: 11 } }, base)
  assert.equal(next.layout.fontSize, 11)
  assert.equal(next.layout.paper, 'A5')
  assert.equal(next.includeUser, false)
})
