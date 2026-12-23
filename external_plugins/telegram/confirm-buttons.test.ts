import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendLine,
  checkImAdmin,
  createConfirmButtons,
  handleButtonPress,
  MAX_BUTTON_LABEL_LENGTH,
  MAX_BUTTONS,
  parseButtonRequest,
  type ButtonDelivery,
  type ButtonSurface,
  type ConfirmButtons,
} from './confirm-buttons'

const IM_CORE_DIR = join(import.meta.dir, '..', 'im-core')
const CHAT = '-100200'
const REQUEST_MESSAGE = '42'
const REQUESTER = '111'
const ADMIN = '222'
const STRANGER = '333'
const BUTTON_MESSAGE = '900'
const SHORT_TTL_MS = 30
const PLACE = { chatId: CHAT, messageId: BUTTON_MESSAGE }
const OTHER_MESSAGE = { chatId: CHAT, messageId: '901' }

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'confirm-buttons-'))
  dirs.push(dir)
  return dir
}

type Setup = { buttons: ConfirmButtons; ids: string[]; id: string; expired: number[] }

function setUp(opts: { isAdmin?: (id: string) => Promise<boolean>; now?: () => number; ttlMs?: number; arm?: boolean } = {}): Setup {
  const buttons = createConfirmButtons({
    isAdmin: opts.isAdmin ?? (async id => id === ADMIN),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}),
  })
  buttons.noteRequester(CHAT, REQUEST_MESSAGE, REQUESTER)
  const pending = buttons.prepare(CHAT, { labels: ['確認', '取消'], requesterMessageId: REQUEST_MESSAGE })
  const expired: number[] = []
  if (opts.arm !== false) buttons.arm(pending.id, BUTTON_MESSAGE, async () => void expired.push(1))
  return { buttons, ids: pending.buttons.map(b => b.customId), id: pending.id, expired }
}

test('沒帶 buttons -> 不產生按鈕要求', () => {
  expect(parseButtonRequest(undefined, undefined)).toBeUndefined()
  expect(parseButtonRequest(undefined, '42')).toBeUndefined()
})

test('數量與文字長度剛好在上限 -> 通過', () => {
  const labels = Array.from({ length: MAX_BUTTONS }, (_, i) => `${i}`.padEnd(MAX_BUTTON_LABEL_LENGTH, '字'))
  expect(parseButtonRequest(labels, 42)).toEqual({ labels, requesterMessageId: '42' })
})

test.each([
  ['空陣列', [], '42', 'non-empty array'],
  ['不是字串陣列', [1], '42', 'non-empty array'],
  ['超過數量上限', Array.from({ length: MAX_BUTTONS + 1 }, (_, i) => `${i}`), '42', `max ${MAX_BUTTONS}`],
  ['超過文字上限', ['字'.repeat(MAX_BUTTON_LABEL_LENGTH + 1)], '42', `max ${MAX_BUTTON_LABEL_LENGTH}`],
  ['空白文字', ['  '], '42', 'blank'],
  ['含換行', ['a\nb'], '42', 'single line'],
  ['重複', ['確認', '確認'], '42', 'unique'],
  ['缺 requester_message_id', ['確認'], undefined, 'requester_message_id is required'],
])('%s -> 回明確錯誤', (_name, labels, requester, message) => {
  expect(() => parseButtonRequest(labels, requester)).toThrow(message)
})

test('發起訊息不在收訊紀錄 -> 拒絕建立按鈕', () => {
  const buttons = createConfirmButtons({ isAdmin: async () => false })
  buttons.noteRequester(CHAT, REQUEST_MESSAGE, REQUESTER)
  expect(() => buttons.prepare('999', { labels: ['確認'], requesterMessageId: REQUEST_MESSAGE })).toThrow('not a message received')
  expect(() => buttons.prepare(CHAT, { labels: ['確認'], requesterMessageId: '43' })).toThrow('not a message received')
})

test('發起人按 -> 受理並帶回選項與原訊息', async () => {
  const { buttons, ids } = setUp()
  expect(await buttons.press(ids[1]!, REQUESTER, PLACE)).toEqual({
    kind: 'accepted', choice: '取消', choiceIndex: 1, byAdmin: false, chatId: CHAT, requesterId: REQUESTER, requesterMessageId: REQUEST_MESSAGE,
  })
})

test('admin 按別人發起的 -> 受理並標示 admin', async () => {
  const { buttons, ids } = setUp()
  expect(await buttons.press(ids[0]!, ADMIN, PLACE)).toMatchObject({ kind: 'accepted', choice: '確認', byAdmin: true })
})

test('發起人按 -> 不查 admin 名單', async () => {
  let asked = 0
  const { buttons, ids } = setUp({ isAdmin: async () => { asked += 1; return false } })
  await buttons.press(ids[0]!, REQUESTER, PLACE)
  expect(asked).toBe(0)
})

test('其他人按 -> 拒絕，發起人之後仍可按', async () => {
  const { buttons, ids } = setUp()
  expect(await buttons.press(ids[0]!, STRANGER, PLACE)).toEqual({ kind: 'forbidden' })
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toMatchObject({ kind: 'accepted' })
})

test('admin 查詢失敗 -> 視為非 admin', async () => {
  const { buttons, ids } = setUp({ isAdmin: async () => { throw new Error('boom') } })
  expect(await buttons.press(ids[0]!, ADMIN, PLACE)).toEqual({ kind: 'forbidden' })
})

test('同一則再按一次 -> 回已按過', async () => {
  const { buttons, ids } = setUp()
  await buttons.press(ids[0]!, REQUESTER, PLACE)
  expect(await buttons.press(ids[1]!, REQUESTER, PLACE)).toEqual({ kind: 'used' })
})

test('admin 查詢期間發起人先按 -> 只生效一次', async () => {
  const { buttons, ids } = setUp({ isAdmin: async () => { await sleep(20); return true } })
  const [byAdmin, byRequester] = await Promise.all([buttons.press(ids[0]!, ADMIN, PLACE), buttons.press(ids[1]!, REQUESTER, PLACE)])
  expect(byRequester).toMatchObject({ kind: 'accepted', choice: '取消' })
  expect(byAdmin).toEqual({ kind: 'used' })
})

test('admin 查詢期間逾時 -> 不受理', async () => {
  const { buttons, ids, expired } = setUp({ ttlMs: SHORT_TTL_MS, isAdmin: async () => { await sleep(SHORT_TTL_MS * 3); return true } })
  expect(await buttons.press(ids[0]!, ADMIN, PLACE)).toEqual({ kind: 'expired' })
  expect(expired).toHaveLength(1)
})

test('超過期限沒按 -> 改寫訊息一次，之後按回已失效', async () => {
  const { buttons, ids, expired } = setUp({ ttlMs: SHORT_TTL_MS })
  await sleep(SHORT_TTL_MS * 3)
  expect(expired).toHaveLength(1)
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toEqual({ kind: 'expired' })
  expect(expired).toHaveLength(1)
})

test('timer 沒跑但時間已超過期限 -> 按下時判失效', async () => {
  let clock = 1000
  const { buttons, ids, expired } = setUp({ now: () => clock })
  clock += 3 * 60 * 1000
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toEqual({ kind: 'expired' })
  expect(expired).toHaveLength(1)
})

test('按下比送出回應早到 -> 等送出回來才受理，之後不起 timer 改寫', async () => {
  const { buttons, ids, id } = setUp({ arm: false, ttlMs: SHORT_TTL_MS })
  const early = buttons.press(ids[0]!, REQUESTER, PLACE)
  const expired: number[] = []
  buttons.arm(id, BUTTON_MESSAGE, async () => void expired.push(1))
  expect(await early).toMatchObject({ kind: 'accepted' })
  await sleep(SHORT_TTL_MS * 3)
  expect(expired).toEqual([])
})

test('按下比送出回應早到且按的是別則訊息 -> 拒絕，原訊息仍可按', async () => {
  const { buttons, ids, id } = setUp({ arm: false })
  const early = buttons.press(ids[0]!, REQUESTER, OTHER_MESSAGE)
  buttons.arm(id, BUTTON_MESSAGE, async () => {})
  expect(await early).toEqual({ kind: 'mismatch' })
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toMatchObject({ kind: 'accepted' })
})

test('送出超過等待時間 -> 請按的人再按一次，送出回來後照常受理', async () => {
  const { buttons, ids, id } = setUp({ arm: false })
  const out = record()
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.calls).toEqual(['notice:按鈕還在送出中，請再按一次'])
  buttons.arm(id, BUTTON_MESSAGE, async () => {})
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toMatchObject({ kind: 'accepted' })
})

test('欠改寫時的按下沒有改到訊息 -> 那句留著給下一次按', async () => {
  const { buttons, ids } = setUp()
  await press(buttons, ids[0]!, REQUESTER, record(true))
  const skipped = record()
  skipped.surface.retire = async () => false
  await press(buttons, ids[0]!, REQUESTER, skipped)
  const out = record()
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.calls).toEqual(['retire:這則已經有人按過了|已選擇「確認」（由 @user111 按下）'])
})

test('欠改寫的訊息被編輯 -> 回報仍掛著按鈕，欠的結果不被蓋掉', async () => {
  const { buttons, ids } = setUp()
  await press(buttons, ids[0]!, REQUESTER, record(true))
  expect(buttons.cancel(CHAT, BUTTON_MESSAGE)).toBe(true)
  buttons.markUnwritten(PLACE, '按鈕已失效，請重新操作')
  const out = record()
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.calls).toEqual(['retire:這則已經有人按過了|已選擇「確認」（由 @user111 按下）'])
})

test.each([
  ['別則訊息', OTHER_MESSAGE],
  ['別的聊天室的同號訊息', { chatId: '999', messageId: BUTTON_MESSAGE }],
])('按下的是%s -> 拒絕且不用掉那組按鈕', async (_name, place) => {
  const { buttons, ids } = setUp()
  expect(await buttons.press(ids[0]!, REQUESTER, place)).toEqual({ kind: 'mismatch' })
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toMatchObject({ kind: 'accepted' })
  expect(await buttons.press(ids[0]!, REQUESTER, place)).toEqual({ kind: 'mismatch' })
})

test.each([
  ['超出範圍的選項', (id: string) => `btn:${id}:99`],
  ['不存在的按鈕組', () => 'btn:0000000000000000:0'],
  ['格式不對的資料', () => 'btn:zzz'],
])('待按訊息上收到%s -> 不改寫，按鈕照常可按', async (_name, forge) => {
  const { buttons, ids, id } = setUp()
  const out = record()
  await press(buttons, forge(id), STRANGER, out)
  expect(out.calls).toEqual(['notice:按鈕已失效，請重新操作'])
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toMatchObject({ kind: 'accepted' })
})

test('重啟前的按鈕 -> unknown', async () => {
  const { ids } = setUp()
  const restarted = createConfirmButtons({ isAdmin: async () => true })
  expect(await restarted.press(ids[0]!, REQUESTER, PLACE)).toEqual({ kind: 'unknown' })
})

test('訊息被改寫 -> 那組按鈕作廢，timer 不再改寫', async () => {
  const { buttons, ids, expired } = setUp({ ttlMs: SHORT_TTL_MS })
  expect(buttons.cancel(CHAT, '901')).toBe(false)
  expect(buttons.cancel(CHAT, BUTTON_MESSAGE)).toBe(true)
  await sleep(SHORT_TTL_MS * 3)
  expect(expired).toEqual([])
  expect(await buttons.press(ids[0]!, REQUESTER, PLACE)).toEqual({ kind: 'expired' })
})

type Recorded = { surface: ButtonSurface; calls: string[]; delivered: ButtonDelivery[] }

function record(failResolve = false): Recorded {
  const calls: string[] = []
  return {
    calls,
    delivered: [],
    surface: {
      notice: async text => void calls.push(`notice:${text}`),
      resolve: async (toast, line) => {
        if (failResolve) throw new Error('edit failed')
        calls.push(`resolve:${toast}|${line}`)
      },
      retire: async (toast, line) => {
        calls.push(`retire:${toast}|${line}`)
        return true
      },
    },
  }
}

async function press(buttons: ConfirmButtons, customId: string, userId: string, out: Recorded): Promise<void> {
  await handleButtonPress({
    buttons,
    customId,
    place: PLACE,
    presser: { id: userId, user: `user${userId}`, label: `@user${userId}` },
    surface: out.surface,
    deliver: async delivery => void out.delivered.push(delivery),
  })
}

test('受理 -> 訊息記下誰選了什麼，結果用結構化欄位送進對話', async () => {
  const { buttons, ids } = setUp()
  const out = record()
  await press(buttons, ids[0]!, ADMIN, out)
  expect(out.calls).toEqual(['resolve:已選擇「確認」|已選擇「確認」（由 管理員 @user222 按下）'])
  expect(out.delivered).toHaveLength(1)
  expect(out.delivered[0]!.content).toBe('按鈕結果：確認')
  const { ts, ...meta } = out.delivered[0]!.meta
  expect(Number.isNaN(Date.parse(ts!))).toBe(false)
  expect(meta).toEqual({
    chat_id: CHAT,
    message_id: BUTTON_MESSAGE,
    user: 'user222',
    user_id: ADMIN,
    button_choice: '確認',
    button_index: '0',
    button_pressed_by: 'admin',
    requester_id: REQUESTER,
    requester_message_id: REQUEST_MESSAGE,
  })
})

test('改寫訊息失敗 -> 結果仍送進對話', async () => {
  const { buttons, ids } = setUp()
  const out = record(true)
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.delivered).toHaveLength(1)
})

test('其他人、重複按、重啟前按鈕 -> 只提示，不送結果', async () => {
  const { buttons, ids } = setUp()
  const out = record()
  await press(buttons, ids[0]!, STRANGER, out)
  await press(createConfirmButtons({ isAdmin: async () => true }), ids[0]!, REQUESTER, out)
  await buttons.press(ids[0]!, REQUESTER, PLACE)
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.calls).toEqual([
    'notice:只有發起的人或管理員可以按',
    'retire:按鈕已失效，請重新操作|按鈕已失效，請重新操作',
    'notice:這則已經有人按過了',
  ])
  expect(out.delivered).toEqual([])
})

test('chat_id 以數字傳入 -> 編輯訊息仍能作廢那組按鈕', async () => {
  const buttons = createConfirmButtons({ isAdmin: async () => false })
  buttons.noteRequester(CHAT, REQUEST_MESSAGE, REQUESTER)
  const pending = buttons.prepare(Number(CHAT) as unknown as string, {
    labels: ['確認'],
    requesterMessageId: REQUEST_MESSAGE,
  })
  buttons.arm(pending.id, BUTTON_MESSAGE, async () => {})
  expect(buttons.cancel(CHAT, BUTTON_MESSAGE)).toBe(true)
})

test('改訊息一直沒回應 -> 結果已經送進對話', async () => {
  const { buttons, ids } = setUp()
  const out = record()
  out.surface.resolve = () => new Promise(() => {})
  void press(buttons, ids[0]!, REQUESTER, out)
  await sleep(SHORT_TTL_MS)
  expect(out.delivered).toHaveLength(1)
})

test('受理後改訊息失敗 -> 下一次按補寫同一句結果，只補一次', async () => {
  const { buttons, ids } = setUp()
  await press(buttons, ids[0]!, REQUESTER, record(true))
  const out = record()
  await press(buttons, ids[0]!, REQUESTER, out)
  await press(buttons, ids[0]!, REQUESTER, out)
  expect(out.calls).toEqual([
    'retire:這則已經有人按過了|已選擇「確認」（由 @user111 按下）',
    'notice:這則已經有人按過了',
  ])
})

test('到期改訊息失敗、補寫又失敗 -> 之後的按下繼續補寫', async () => {
  const buttons = createConfirmButtons({ isAdmin: async () => false, ttlMs: SHORT_TTL_MS })
  buttons.noteRequester(CHAT, REQUEST_MESSAGE, REQUESTER)
  const pending = buttons.prepare(CHAT, { labels: ['確認'], requesterMessageId: REQUEST_MESSAGE })
  buttons.arm(pending.id, BUTTON_MESSAGE, async () => {
    throw new Error('edit failed')
  })
  await sleep(SHORT_TTL_MS * 3)
  const failing = record()
  failing.surface.retire = async () => {
    throw new Error('still failing')
  }
  await press(buttons, pending.buttons[0]!.customId, STRANGER, failing)
  const out = record()
  await press(buttons, pending.buttons[0]!.customId, STRANGER, out)
  expect(out.calls).toEqual(['retire:按鈕已失效，請重新操作|按鈕已失效，請重新操作'])
})

test('appendLine -> 結果接在原文之後', () => {
  expect(appendLine('清單', '結果')).toBe('清單\n\n結果')
})

test('admins 檔列名者 -> 是 admin，其他人不是', async () => {
  const scopes = makeDir()
  writeFileSync(join(scopes, 'telegram-admins.json'), JSON.stringify({ admins: [ADMIN] }))
  const env = { PATH: process.env.PATH, IM_CORE_DIR, AGENT_SCOPES_DIR: scopes, IM_PROJECTS_DIR: scopes }
  expect(await checkImAdmin('telegram', ADMIN, env)).toBe(true)
  expect(await checkImAdmin('telegram', STRANGER, env)).toBe(false)
  expect(await checkImAdmin('discord', ADMIN, env)).toBe(false)
})

test('有角色資料庫 -> A0 與 A1 是 admin', async () => {
  const dir = makeDir()
  const dbPath = join(dir, 'roles.db')
  const db = new Database(dbPath)
  db.run('CREATE TABLE a1_members (user_id TEXT)')
  db.run('INSERT INTO a1_members VALUES (?)', [ADMIN])
  db.close()
  const env = {
    PATH: process.env.PATH, IM_CORE_DIR, AGENT_SCOPES_DIR: dir, IM_PROJECTS_DIR: dir,
    ONCALL_ROLES_DB_URL: `sqlite:///${dbPath}`, ONCALL_A0_USER_ID: '555',
  }
  expect(await checkImAdmin('discord', ADMIN, env)).toBe(true)
  expect(await checkImAdmin('discord', '555', env)).toBe(true)
  expect(await checkImAdmin('discord', STRANGER, env)).toBe(false)
})

test('缺 IM_CORE_DIR、lib 不存在或缺 AGENT_SCOPES_DIR -> 不是 admin', async () => {
  const scopes = makeDir()
  writeFileSync(join(scopes, 'telegram-admins.json'), JSON.stringify({ admins: [ADMIN] }))
  const base = { PATH: process.env.PATH, AGENT_SCOPES_DIR: scopes, IM_PROJECTS_DIR: scopes }
  expect(await checkImAdmin('telegram', ADMIN, base)).toBe(false)
  expect(await checkImAdmin('telegram', ADMIN, { ...base, IM_CORE_DIR: join(scopes, 'nope') })).toBe(false)
  expect(await checkImAdmin('telegram', ADMIN, { PATH: process.env.PATH, IM_CORE_DIR, IM_PROJECTS_DIR: scopes })).toBe(false)
})

test('admin 查詢逾時 -> 不是 admin', async () => {
  const root = makeDir()
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true })
  writeFileSync(join(root, 'scripts', 'lib', 'lib-loader.sh'), 'im_is_admin() { sleep 5; return 0; }\n')
  expect(await checkImAdmin('telegram', ADMIN, { PATH: process.env.PATH, IM_CORE_DIR: root }, 100)).toBe(false)
})

test('emoji 文字超過 80 個 UTF-16 單位 -> 拒絕，送出前就擋下', () => {
  expect(() => parseButtonRequest(['😀'.repeat(41)], '1')).toThrow('max 80')
  expect(parseButtonRequest(['😀'.repeat(40)], '1')?.labels).toHaveLength(1)
})
