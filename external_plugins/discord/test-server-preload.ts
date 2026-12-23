/**
 * Test preload (`bun --preload`) for a spawned discord server.
 *
 * Every REST call goes to the fake at TEST_DISCORD_FAKE instead of Discord, and
 * the clock can be moved forward: only timers of exactly the button lifetime are
 * held back, and the test writes the total number of skipped milliseconds into
 * TEST_CLOCK_FILE.
 */
import { REST } from 'discord.js'
import { readFileSync } from 'node:fs'
import { BUTTON_TTL_MS } from './confirm-buttons'

const POLL_MS = 10
const fake = process.env.TEST_DISCORD_FAKE
if (!fake) throw new Error('TEST_DISCORD_FAKE unset: refusing to run against the real Discord')

async function forward(method: string, route: string, options?: { body?: unknown }): Promise<unknown> {
  const res = await fetch(`${fake}${route}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!res.ok) throw new Error(`fake discord ${res.status}`)
  return res.json()
}

// `never`: REST's overloads are not worth restating for a stand-in.
for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
  REST.prototype[method] = ((route: string, options?: { body?: unknown }) =>
    forward(method.toUpperCase(), route, options)) as never
}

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
