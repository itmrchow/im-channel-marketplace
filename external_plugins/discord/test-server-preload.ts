/**
 * Test preload (`bun --preload`) for a spawned discord server: every REST call
 * goes to the fake at TEST_DISCORD_FAKE instead of Discord, and the clock can be
 * moved forward (see test-server-clock.ts).
 */
import { REST } from 'discord.js'
import './test-server-clock'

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
