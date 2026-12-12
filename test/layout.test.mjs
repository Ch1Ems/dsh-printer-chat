/**
 * Document composition: what a turn looks like on paper, and which parts of the
 * conversation are included. Pure, so it runs without DSH or a printer.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../lib/config.js'
import { buildTestDocument, buildTurnDocument, timestamp } from '../lib/layout.js'

const at = new Date(2026, 11, 13, 0, 52, 29)

test('a turn carries a header, both blocks and the session id', () => {
  const config = normalizeConfig({ layout: { title: '我的对话' } })
  const text = buildTurnDocument(config, {
    userTexts: ['请把这一轮打印出来'],
    assistantTexts: ['好的，已经排版。'],
    sessionId: 'session-abc',
    now: at,
  })
  assert.match(text, /^我的对话\n/)
  assert.match(text, /时间：2026-12-13 00:52:29/)
  assert.match(text, /会话：session-abc/)
  assert.match(text, /\[你\]\n请把这一轮打印出来/)
  assert.match(text, /\[DeepSeek\]\n好的，已经排版。/)
  assert.equal(text.includes('--------'), true)
})

test('include flags drop the side they name', () => {
  const base = normalizeConfig({})
  const onlyAssistant = buildTurnDocument({ ...base, includeUser: false }, {
    userTexts: ['u'], assistantTexts: ['a'], now: at,
  })
  assert.equal(onlyAssistant.includes('[你]'), false)
  assert.equal(onlyAssistant.includes('[DeepSeek]'), true)

  const onlyUser = buildTurnDocument({ ...base, includeAssistant: false }, {
    userTexts: ['u'], assistantTexts: ['a'], now: at,
  })
  assert.equal(onlyUser.includes('[DeepSeek]'), false)
  assert.equal(onlyUser.includes('[你]'), true)

  const empty = buildTurnDocument(base, { userTexts: [], assistantTexts: [], now: at })
  assert.equal(empty, '')
})

test('the header can be turned off and the title is not invented', () => {
  const config = normalizeConfig({ layout: { header: false, title: '标题' } })
  const text = buildTurnDocument(config, { userTexts: ['hi'], now: at })
  assert.equal(text.startsWith('['), true)
  assert.equal(text.includes('时间：'), false)
})

test('the test page mentions the current layout', () => {
  const config = normalizeConfig({ layout: { paper: 'A5', fontSize: 12 } })
  const text = buildTestDocument(config, at)
  assert.match(text, /纸张：A5/)
  assert.match(text, /字号：12pt/)
})

test('timestamp is local, zero-padded and parseable', () => {
  assert.equal(timestamp(at), '2026-12-13 00:52:29')
  assert.equal(timestamp(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05')
})
