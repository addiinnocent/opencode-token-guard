// script-run: the OpenCode V2 wiring (dist/index.js) driven through a fake plugin context.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The built plugin is the object under test: dist/index.js has no runtime imports.
const mod = await import(new URL('../dist/index.js', import.meta.url))
const { TokenGuard, warnPath } = mod

const DIR = '/repo/project'
const OTHER = '/repo/other'

const step = (id, { input = 10, read = 0, write = 0 } = {}, directory = DIR) => ({
  type: 'session.step.ended',
  location: { directory },
  data: {
    assistantMessageID: id,
    tokens: { input, output: 1, reasoning: 0, cache: { read, write } },
  },
})
const text = (id, body, ordinal = 0, directory = DIR) => ({
  type: 'session.text.ended',
  location: { directory },
  data: { assistantMessageID: id, ordinal, text: body },
})
const shell = (command, tool = 'shell') => ({ tool, input: { command } })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(cond, label) {
  for (let i = 0; i < 400; i++) {
    if (await cond()) return
    await sleep(5)
  }
  assert.fail(`timed out waiting for ${label}`)
}

async function harness(t, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tg-v2-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const key of Object.keys(process.env)) if (key.startsWith('TOKEN_GUARD_')) delete process.env[key]
  Object.assign(process.env, { TOKEN_GUARD_METRICS_PATH: join(dir, 'metrics.json') }, env)

  const queue = []
  const waiters = []
  const hooks = { 'execute.before': [], 'execute.after': [] }
  const state = { signal: null, closed: false }
  const wake = () => {
    while (waiters.length) waiters.shift()()
  }
  const ctx = {
    location: { directory: DIR },
    tool: {
      async hook(name, cb) {
        hooks[name].push(cb)
      },
    },
    event: {
      subscribe(options) {
        state.signal = options.signal
        assert.deepEqual(options.types, ['session.text.ended', 'session.step.ended'])
        return {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                while (!queue.length && !state.closed) await new Promise((r) => waiters.push(r))
                if (!queue.length) return { done: true }
                return { done: false, value: queue.shift() }
              },
            }
          },
        }
      },
    },
  }
  const cleanup = await TokenGuard.setup(ctx)
  return {
    cleanup,
    state,
    fire: (name, event) => Promise.all(hooks[name].map((cb) => cb(event))),
    metrics: async () => JSON.parse(await readFile(join(dir, 'metrics.json'), 'utf8')),
    log: () => readFile(join(dir, 'token-guard.log'), 'utf8'),
    push: (...events) => {
      queue.push(...events)
      wake()
    },
  }
}

const metricsOrEmpty = async (h) => h.metrics().catch(() => ({ total: 0 }))

test('default export is an OpenCode V2 plugin definition', () => {
  assert.equal(mod.default, TokenGuard)
  assert.equal(TokenGuard.id, 'token-guard')
  assert.equal(typeof TokenGuard.setup, 'function')
})

test('blocks a streak of single shell calls on the V2 shell tool', async (t) => {
  const h = await harness(t)
  for (let i = 0; i < 8; i++) await h.fire('execute.before', shell(`ls dir${i}`))
  await assert.rejects(h.fire('execute.before', shell('ls dir8')), /token-guard: 9 consecutive single-purpose/)
  assert.equal((await h.metrics()).blockedBashStreaks, 1)
  await h.fire('execute.before', shell('ls a && ls b'))
  await h.fire('execute.before', shell('npm test'))
  await h.cleanup()
})

test('the V1 tool name "bash" is not a shell call in V2', async (t) => {
  const h = await harness(t)
  for (let i = 0; i < 20; i++) await h.fire('execute.before', shell(`ls dir${i}`, 'bash'))
  assert.equal((await metricsOrEmpty(h)).total, 0)
  await h.cleanup()
})

test('blocks shell mutations outside the project root', async (t) => {
  const h = await harness(t)
  await assert.rejects(
    h.fire('execute.before', shell('echo hi > /srv/elsewhere/out.txt')),
    /mutates state outside the project root \(\/repo\/project\)/,
  )
  assert.equal((await h.metrics()).blockedOutsideMutation, 1)
  await h.fire('execute.before', shell('echo hi > notes.txt'))
  await h.cleanup()
})

// KNOWN BUG in this plugin (the Claude-Code port token-guard fixes it on
// purpose): Guard.onBashBefore zeroes editsSinceVerify for verify commands,
// so onVerifyAfter always reads 0 and the throttle never fires. This pins the
// current behaviour so the bug is visible; flip the assertion when guard.ts is
// fixed (nudge expected: "verification ran after only 1 edit").
test('KNOWN BUG: the verify throttle never fires', async (t) => {
  const h = await harness(t)
  const verify = async (command) => {
    await h.fire('execute.before', shell(command))
    await h.fire('execute.after', { ...shell(command), status: 'completed' })
  }
  await h.fire('execute.before', { tool: 'edit', input: {} })
  await verify('npm test')
  await sleep(30)
  assert.equal((await metricsOrEmpty(h)).total, 0, 'nothing fired')
  assert.equal(await h.log().catch(() => ''), '')
  await h.cleanup()
})

test('verify and chained shell calls reset the streak without blocking', async (t) => {
  const h = await harness(t)
  for (let i = 0; i < 8; i++) await h.fire('execute.before', shell(`ls dir${i}`))
  await h.fire('execute.before', { ...shell('npm test'), status: 'completed' })
  await h.fire('execute.after', { ...shell('npm test'), status: 'completed' })
  await h.fire('execute.before', { ...shell('ls a && ls b'), status: 'completed' })
  await h.fire('execute.before', shell('ls fresh'))
  assert.equal((await metricsOrEmpty(h)).total, 0)
  await h.cleanup()
})

test('step and context budgets fire once each, offload asks per message', async (t) => {
  const h = await harness(t, { TOKEN_GUARD_STEP_BUDGET: '2', TOKEN_GUARD_CONTEXT_BUDGET: '1000' })
  h.push(
    text('msg_off', 'Please run this yourself in your terminal.'),
    text('msg_off', ' It is outside the project.', 1),
    step('msg_off', { input: 200, read: 300 }),
  )
  await until(async () => (await metricsOrEmpty(h)).offloadAsk === 1, 'offload nudge')
  h.push(step('msg_1'), step('msg_2'), step('msg_3'))
  await until(async () => (await metricsOrEmpty(h)).stepBudget === 1, 'step nudge')
  h.push(step('msg_4'), step('msg_5', { input: 600, read: 500 }), step('msg_6', { input: 9000 }), step('msg_7'))
  await until(async () => (await metricsOrEmpty(h)).contextBudget === 1, 'context nudge')
  await sleep(30)
  const m = await h.metrics()
  assert.equal(m.stepBudget, 1)
  assert.equal(m.contextBudget, 1)
  const log = await h.log()
  assert.match(log, /3 provider steps in this session/)
  assert.match(log, /context is at 1k tokens/)
  await h.cleanup()
})

test('a step is counted once even when its event repeats', async (t) => {
  const h = await harness(t, { TOKEN_GUARD_STEP_BUDGET: '1' })
  h.push(step('msg_1'), step('msg_1'), step('msg_1'))
  await sleep(50)
  assert.equal((await metricsOrEmpty(h)).total, 0, 'one message is one step')
  h.push(step('msg_2'))
  await until(async () => (await metricsOrEmpty(h)).stepBudget === 1, 'step nudge')
  await h.cleanup()
})

test('other locations are ignored', async (t) => {
  const h = await harness(t, { TOKEN_GUARD_CONTEXT_BUDGET: '100' })
  h.push(
    text('other_1', 'Please run this yourself in your terminal.', 0, OTHER),
    step('other_1', { input: 5000 }, OTHER),
    text('mine', 'Please run this yourself in your terminal.'),
    step('mine', { input: 5000 }),
  )
  await until(async () => (await metricsOrEmpty(h)).contextBudget === 1, 'own-location context nudge')
  assert.equal((await h.metrics()).offloadAsk, 1)
  h.push(step('other_2', { input: 5000 }, OTHER), text('other_2', 'run this yourself', 0, OTHER))
  await sleep(50)
  assert.equal((await h.metrics()).total, 2)
  await h.cleanup()
})

test('cleanup aborts the event subscription', async (t) => {
  const h = await harness(t)
  assert.equal(h.state.signal.aborted, false)
  await h.cleanup()
  assert.equal(h.state.signal.aborted, true)
})

test('warnings land in the plugin log next to the metrics file', async (t) => {
  const h = await harness(t, { TOKEN_GUARD_STEP_BUDGET: '0' })
  h.push(step('msg_1'))
  await until(async () => (await metricsOrEmpty(h)).stepBudget === 1, 'step nudge')
  assert.match(await h.log(), /^\d{4}-\d{2}-\d{2}T[^\s]+ token-guard: 1 provider steps in this session\.[^\n]*\n$/)
  await h.cleanup()
})

test('TOKEN_GUARD_LOG_PATH moves the warning log', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tg-v2-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const env = { TOKEN_GUARD_METRICS_PATH: join(dir, 'm.json') }
  assert.equal(warnPath(env), join(dir, 'token-guard.log'))
  assert.equal(warnPath({ ...env, TOKEN_GUARD_LOG_PATH: join(dir, 'nested', 'warn.log') }), join(dir, 'nested', 'warn.log'))
  await mod.appendWarning('token-guard: a', env)
  await mod.appendWarning('token-guard: b', env)
  const lines = (await readFile(join(dir, 'token-guard.log'), 'utf8')).trimEnd().split('\n')
  assert.deepEqual(
    lines.map((l) => l.replace(/^\S+ /, '')),
    ['token-guard: a', 'token-guard: b'],
  )
})
