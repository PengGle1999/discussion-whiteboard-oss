import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createNotificationBudget } from './notificationBudget.mjs'
mkdirSync('tmp/notification-budget-tests', { recursive: true })
const directory = () => mkdtempSync(resolve('tmp/notification-budget-tests/run-'))
test('reservation is durable before completion, globally bounded and exclusive across instances', () => {
  const dir = directory()
  const options = { directory: dir, limit: 2 }
  const first = createNotificationBudget(options).reserve('a')
  assert.ok(first)
  assert.equal(createNotificationBudget(options).reserve('b'), null)
  first.finish(true)
  assert.equal(createNotificationBudget(options).reserve('a'), null)
  createNotificationBudget(options).reserve('b').finish(false)
  assert.equal(createNotificationBudget(options).reserve('c'), null)
})
test('window budget and consecutive failure cutoff survive restart', () => {
  const dir = directory(); let time = 1000
  const options = { directory: dir, now: () => time, windowLimit: 2, failureLimit: 3 }
  for (const key of ['a', 'b']) createNotificationBudget(options).reserve(key).finish(false)
  assert.equal(createNotificationBudget(options).reserve('c'), null)
  time += 60_001
  createNotificationBudget(options).reserve('c').finish(false)
  time += 60_001
  assert.equal(createNotificationBudget(options).reserve('d'), null)
})
test('corrupt ledger fails closed, rather than resetting usage', () => {
  const dir = directory()
  createNotificationBudget({ directory: dir }).reserve('a').finish(true)
  appendFileSync(resolve(dir, 'attempts.jsonl'), '{broken')
  assert.equal(createNotificationBudget({ directory: dir }).reserve('b'), null)
})
