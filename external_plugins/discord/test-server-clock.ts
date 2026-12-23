/**
 * Test preload (`bun --preload`) giving a spawned server a clock the test can
 * move forward, so button lifetimes can be checked without waiting minutes.
 *
 * Only timers of exactly the button lifetime are held back. The test writes the
 * total number of skipped milliseconds into TEST_CLOCK_FILE.
 */
import { readFileSync } from 'node:fs'
import { BUTTON_TTL_MS } from './confirm-buttons'

const POLL_MS = 10
const clockFile = process.env.TEST_CLOCK_FILE ?? ''
const realNow = Date.now.bind(Date)
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
const held = new Map<object, { due: number; run: () => void }>()
let skipped = 0

Date.now = () => realNow() + skipped

globalThis.setTimeout = ((run: () => void, ms?: number, ...args: unknown[]) => {
  if (ms !== BUTTON_TTL_MS) return realSetTimeout(run, ms, ...args)
  const handle = { unref: () => handle }
  held.set(handle, { due: Date.now() + ms, run })
  return handle
}) as unknown as typeof setTimeout

globalThis.clearTimeout = ((handle: Parameters<typeof clearTimeout>[0]) => {
  if (!held.delete(handle as unknown as object)) realClearTimeout(handle)
}) as typeof clearTimeout

setInterval(() => {
  try {
    skipped = Number(readFileSync(clockFile, 'utf8')) || skipped
  } catch {}
  for (const [handle, timer] of held) {
    if (Date.now() < timer.due) continue
    held.delete(handle)
    timer.run()
  }
}, POLL_MS).unref()
