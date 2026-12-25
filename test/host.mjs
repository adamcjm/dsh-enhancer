/**
 * Zero-dependency self-check for the Host half.
 *
 * Mounts `lib/index.js` against a fake Cordis context (a capturing
 * `webServer.register`), points `DSH_HOME` at a temp directory, and drives the
 * four routes with Node-style request/response fakes:
 *
 *   GET  /dsh-enhancer/state
 *   POST /dsh-enhancer/mutate
 *   POST /dsh-enhancer/open-workspace
 *   GET  /dsh-enhancer/stream   (SSE)
 *
 * It verifies durable atomic writes, incremental mutations (two clients
 * hiding different workspaces), the SSE broadcast, the one-shot legacy flag,
 * reload from disk, corrupt-file tolerance, the upgrade migration from
 * `@adamcjm/dsh-workspace-visibility`, and every open-folder outcome (resolved
 * path, unknown workspace, deleted directory, failing opener).
 *
 * Opening a folder is injected through the fake context's
 * `openWorkspaceFolder` seam, so the suite never launches the real Finder.
 *
 * Run: node test/host.mjs
 */
import { chmod, mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../lib/index.js'

const checks = []
function check(name, pass, detail) {
  checks.push({ name, pass, detail })
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail === undefined ? '' : `  (${detail})`}`)
}
function equal(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${JSON.stringify(actual)}`)
}

/** Node-style request fake carrying an optional JSON body. */
function makeReq(method, url, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = url
  return req
}

/** Node-style response fake recording status/headers/body. */
function makeRes() {
  const handlers = new Map()
  const res = {
    statusCode: 200,
    headers: null,
    body: '',
    headersSent: false,
    ended: false,
    writeHead(status, headers) {
      res.statusCode = status
      res.headers = headers
      res.headersSent = true
      return res
    },
    write(chunk) {
      res.body += String(chunk)
      return true
    },
    end(chunk) {
      if (chunk !== undefined) res.body += String(chunk)
      res.ended = true
      res.emit('close')
      return res
    },
    on(event, listener) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(listener)
      return res
    },
    emit(event) {
      for (const listener of handlers.get(event) ?? []) listener()
    },
  }
  return res
}

/** Read the last SSE data frame of a fake response. */
function lastFrame(res) {
  const frames = res.body.split('\n\n').filter((frame) => frame.startsWith('data: '))
  if (frames.length === 0) return null
  return JSON.parse(frames[frames.length - 1].slice('data: '.length))
}

/** Count SSE data frames recorded on a fake response. */
function countFrames(res) {
  return res.body.split('\n\n').filter((frame) => frame.startsWith('data: ')).length
}

/** Mount the plugin on a fake context; returns the captured route and disposers. */
function mount(options = {}) {
  const routes = []
  const effects = []
  const warnings = []
  const opened = []
  const registry = options.registry ?? null
  const baseCtx = {
    logger: { warn: (message) => warnings.push(String(message)) },
    get(name) {
      if (name === 'workspaceRegistry') return registry
      if (name === 'sessionPersistence') return options.sessionPersistence ?? null
      if (name === 'sessionController') return options.sessionController ?? null
      if (name === 'agents') return options.agents ?? null
      return null
    },
    webServer: {
      register(route) {
        routes.push(route)
        let disposed = false
        return () => {
          disposed = true
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
      return () => { if (typeof dispose === 'function') dispose() }
    },
  }
  if (options.injectOpener !== false) {
    baseCtx.openWorkspaceFolder = options.openWorkspaceFolder ?? (async (workspacePath) => { opened.push(workspacePath) })
  }
  if (typeof options.trashBarrier === 'function') baseCtx.dshEnhancerTrashBarrier = options.trashBarrier
  if (Number.isInteger(options.retentionIntervalMs)) baseCtx.dshEnhancerRetentionIntervalMs = options.retentionIntervalMs
  /**
   * A real Cordis context is a proxy that throws when a plugin reads a service
   * it was not injected with; the proxy mirrors that so such a read fails here
   * instead of only in a live Host.
   */
  const ctx = new Proxy(baseCtx, {
    get(target, property) {
      if (property in target) return Reflect.get(target, property)
      if (typeof property === 'symbol') return undefined
      throw new Error(`cannot get property "${String(property)}" without inject`)
    },
  })
  apply(ctx)
  const route = routes[0]
  return {
    ctx,
    route,
    warnings,
    opened,
    dispose() {
      for (const dispose of effects) {
        if (typeof dispose === 'function') dispose()
      }
    },
  }
}

async function call(route, method, path, body) {
  const req = makeReq(method, '/dsh-enhancer' + path, body)
  const res = makeRes()
  await route.handler(req, res)
  return res
}

/** Create `<home>/sessions/<group>/<sessionId>/` with a fake v4 log. */
async function makeSession(home, sessionId, options = {}) {
  const group = options.group ?? '--Users-adam-demo--'
  const dir = join(home, 'sessions', group, sessionId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), options.bytes ?? 'session-log-payload', 'utf8')
  await writeFile(join(dir, 'session.lock'), '', 'utf8')
  return { dir, group }
}

/** Rewrite one trashed entry's manifest; `undefined` values remove the key. */
async function editManifest(home, entryId, patch) {
  const file = join(home, 'trash', 'sessions', entryId, 'manifest.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  const next = Object.assign({}, manifest, patch)
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  await writeFile(file, JSON.stringify(next), 'utf8')
  return next
}

const DAY = 24 * 60 * 60 * 1000

/** Fake sessionPersistence + sessionController over a fixed row set. */
function makeSessionServices(rows) {
  return {
    sessionPersistence: {
      async stat(id) {
        const row = rows.find((item) => item.sessionId === id)
        return row === undefined ? undefined : { header: { id, cwd: row.cwd } }
      },
      async list() {
        return rows.map((row) => ({ header: { id: row.sessionId, cwd: row.cwd } }))
      },
    },
    sessionController: {
      async list() {
        return {
          items: rows.map((row) => ({
            sessionId: row.sessionId,
            running: row.running === true,
            parentSessionId: row.parentSessionId,
            cwd: row.cwd,
            projections: row.title === undefined ? undefined : { values: { title: row.title } },
          })),
        }
      },
    },
  }
}

/** Fake workspace registry recording every mutation the plugin performs. */
function makeWorkspaceRegistry(workspaces, options = {}) {
  const calls = { detached: [], attached: [], unarchived: [], unpinned: [], resolved: [] }
  const byId = new Map()
  for (const source of workspaces) {
    const workspace = {
      id: source.id,
      title: source.title ?? source.id,
      path: source.path ?? '',
      sessionIds: [...(source.sessionIds ?? [])],
      async detachSession(id) {
        calls.detached.push(id)
        workspace.sessionIds = workspace.sessionIds.filter((item) => item !== id)
        if (typeof options.onDetach === 'function') await options.onDetach(id)
      },
      async attachSession(id) {
        calls.attached.push(id)
        if (!workspace.sessionIds.includes(id)) workspace.sessionIds.push(id)
      },
    }
    byId.set(workspace.id, workspace)
  }
  return {
    calls,
    get(id) { return byId.get(id) },
    list() { return Array.from(byId.values()) },
    async unarchiveSession(id) { calls.unarchived.push(id) },
    async unpinSession(id) { calls.unpinned.push(id) },
    async resolveByPath(path) {
      calls.resolved.push(path)
      return Array.from(byId.values()).find((workspace) => workspace.path === path)
    },
  }
}

const home = await mkdtemp(join(tmpdir(), 'enh-host-'))
process.env.DSH_HOME = home
const stateFile = join(home, 'storages', 'dsh-enhancer.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  const first = mount()
  check('registers one prefix route', first.route !== undefined
    && first.route.kind === 'prefix' && first.route.path === '/dsh-enhancer')

  const empty = await call(first.route, 'GET', '/state')
  equal('GET /state starts empty', {
    hidden: JSON.parse(empty.body).hidden,
    showHidden: JSON.parse(empty.body).showHidden,
    legacyCleanupDone: JSON.parse(empty.body).legacyCleanupDone,
  }, { hidden: [], showHidden: false, legacyCleanupDone: false })
  check('reading does not create the state file', await readFile(stateFile, 'utf8').then(() => false, () => true))

  const hiddenOne = JSON.parse((await call(first.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: true })).body)
  equal('mutate hides the workspace', hiddenOne.hidden, ['w1'])
  const disk = JSON.parse(await readFile(stateFile, 'utf8'))
  equal('state file persisted the hide', disk.hidden, ['w1'])
  equal('state file carries the schema version', disk.version, 1)

  const hiddenTwo = JSON.parse((await call(first.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w2', value: true })).body)
  equal('increments keep both client ids', hiddenTwo.hidden, ['w1', 'w2'])

  const stream = await call(first.route, 'GET', '/stream')
  equal('SSE responds with the baseline', lastFrame(stream).hidden, ['w1', 'w2'])
  check('SSE stays open', stream.ended === false && stream.headers['content-type'].startsWith('text/event-stream'))

  const shown = JSON.parse((await call(first.route, 'POST', '/mutate', { type: 'setShowHidden', value: true })).body)
  equal('switch mutation applied', shown.showHidden, true)
  equal('SSE broadcast the switch', lastFrame(stream).showHidden, true)

  const legacy = JSON.parse((await call(first.route, 'POST', '/mutate', { type: 'setLegacyCleanupDone', value: true })).body)
  equal('legacy cleanup flag applied', legacy.legacyCleanupDone, true)

  const bad = await call(first.route, 'POST', '/mutate', { type: 'nope' })
  check('unknown mutation answers 400', bad.statusCode === 400, String(bad.statusCode))
  const missing = await call(first.route, 'POST', '/mutate', { type: 'setHidden' })
  check('setHidden without id answers 400', missing.statusCode === 400, String(missing.statusCode))

  first.dispose()
  check('dispose ends the SSE response', stream.ended === true)

  // Reload from disk in a fresh instance (simulates a Host restart).
  const second = mount()
  const reloaded = JSON.parse((await call(second.route, 'GET', '/state')).body)
  equal('state reloaded from disk after restart', {
    hidden: reloaded.hidden, showHidden: reloaded.showHidden, legacyCleanupDone: reloaded.legacyCleanupDone,
  }, { hidden: ['w1', 'w2'], showHidden: true, legacyCleanupDone: true })
  second.dispose()

  // Corrupt file degrades to empty state with a warning, not a crash.
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(stateFile, '{ definitely not json', 'utf8')
  const third = mount()
  const recovered = JSON.parse((await call(third.route, 'GET', '/state')).body)
  equal('corrupt state file degrades to empty', recovered.hidden, [])
  check('corrupt state file logged a warning', third.warnings.some((message) => message.includes('无法读取')))
  third.dispose()
  await sleep(20)

  /* ------------------------------------------------------------------ *
   * Robustness scenarios                                                *
   * ------------------------------------------------------------------ */
  const caseDir = async (name) => {
    const dir = join(home, name)
    await mkdir(join(dir, 'storages'), { recursive: true })
    return dir
  }
  const stateAt = (dir) => join(dir, 'storages', 'dsh-enhancer.json')
  const knownRegistry = (ids) => ({
    get: (id) => (ids.includes(id) ? { id } : undefined),
  })

  // A. Stale ids (deleted workspaces) are pruned from the file on access.
  {
    const dir = await caseDir('case-a')
    await writeFile(stateAt(dir), JSON.stringify({
      version: 1, hidden: ['w1', 'ghost'], showHidden: false, legacyCleanupDone: true, updatedAt: null,
    }), 'utf8')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1']) })
    const state = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('stale hidden ids are pruned on access', state.hidden, ['w1'])
    equal('pruned hidden ids are persisted', JSON.parse(await readFile(stateAt(dir), 'utf8')).hidden, ['w1'])
    const rejected = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'ghost', value: true })).body)
    check('hiding a deleted workspace is ignored', !rejected.hidden.includes('ghost'))
    const known = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: false })).body)
    equal('a known workspace still mutates normally', known.hidden, [])
    check('prune logged the cleanup', instance.warnings.some((message) => message.includes('已不存在')))
    instance.dispose()
  }

  // B. An absurdly large state file is ignored, not parsed.
  {
    const dir = await caseDir('case-b')
    await writeFile(stateAt(dir), 'x'.repeat(1024 * 1024 + 32), 'utf8')
    process.env.DSH_HOME = dir
    const instance = mount()
    const state = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('oversized state file degrades to empty', state.hidden, [])
    check('oversized state file logged a warning', instance.warnings.some((message) => message.includes('过大')))
    instance.dispose()
  }

  // C. A missing registry is tolerated: no prune, no crash, state untouched.
  {
    const dir = await caseDir('case-c')
    await writeFile(stateAt(dir), JSON.stringify({
      version: 1, hidden: ['w1'], showHidden: false, legacyCleanupDone: true, updatedAt: null,
    }), 'utf8')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: null })
    const state = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('state is kept when the registry is unavailable', state.hidden, ['w1'])
    instance.dispose()
  }

  // D. A failed write keeps the in-memory state and never rejects the request.
  {
    const dir = await caseDir('case-d')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1']) })
    await chmod(join(dir, 'storages'), 0o500)
    try {
      const response = await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: true })
      check('mutate succeeds even when the state file cannot be written', response.statusCode === 200)
      equal('in-memory state survives a failed write', JSON.parse(response.body).hidden, ['w1'])
      await sleep(30)
      check('failed write logged a warning', instance.warnings.some((message) => message.includes('写入状态失败')))
    } finally {
      await chmod(join(dir, 'storages'), 0o700)
      instance.dispose()
    }
  }

  /* ------------------------------------------------------------------ *
   * Cross-process sync (Desktop and `dsh web` are separate Hosts)       *
   * ------------------------------------------------------------------ */

  // E. A write from another Host process is picked up and broadcast.
  {
    const dir = await caseDir('case-e')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1', 'w2']) })
    await call(instance.route, 'GET', '/state')
    const stream = await call(instance.route, 'GET', '/stream')
    const framesBefore = countFrames(stream)
    await writeFile(stateAt(dir), JSON.stringify({
      version: 1, hidden: ['w2'], showHidden: true, legacyCleanupDone: true, updatedAt: new Date().toISOString(),
    }), 'utf8')
    await sleep(1300)
    const state = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('a write from another Host process is picked up', state.hidden, ['w2'])
    equal('the external change is broadcast to SSE clients', lastFrame(stream).hidden, ['w2'])
    check('the watcher adds no duplicate frames', countFrames(stream) === framesBefore + 1, `frames=${countFrames(stream)}`)
    instance.dispose()
  }

  // F. A mutation merges state written meanwhile by another Host process.
  {
    const dir = await caseDir('case-f')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1', 'w2', 'w3']) })
    await call(instance.route, 'GET', '/state')
    await writeFile(stateAt(dir), JSON.stringify({
      version: 1, hidden: ['w1', 'w2'], showHidden: false, legacyCleanupDone: true, updatedAt: new Date().toISOString(),
    }), 'utf8')
    const merged = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w3', value: true })).body)
    equal("a mutation merges the other process's write", merged.hidden.slice().sort(), ['w1', 'w2', 'w3'])
    equal('the merged state is persisted', JSON.parse(await readFile(stateAt(dir), 'utf8')).hidden.slice().sort(), ['w1', 'w2', 'w3'])
    instance.dispose()
  }

  // G. Our own write is not broadcast twice by the watcher.
  {
    const dir = await caseDir('case-g')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1']) })
    await call(instance.route, 'GET', '/state')
    const stream = await call(instance.route, 'GET', '/stream')
    await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: true })
    const afterMutation = countFrames(stream)
    await sleep(1300)
    check('own writes do not echo an extra frame', countFrames(stream) === afterMutation, `afterMutation=${afterMutation} afterPoll=${countFrames(stream)}`)
    instance.dispose()
  }

  // H. A corrupt external write keeps the in-memory state.
  {
    const dir = await caseDir('case-h')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['w1']) })
    await call(instance.route, 'GET', '/state')
    await call(instance.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: true })
    await writeFile(stateAt(dir), '{ broken json', 'utf8')
    await sleep(1300)
    const state = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('a corrupt external write keeps the in-memory state', state.hidden, ['w1'])
    instance.dispose()
  }

  // I. Two Host processes mutating concurrently: both changes survive.
  {
    const dir = await caseDir('case-i')
    process.env.DSH_HOME = dir
    const first = mount({ registry: knownRegistry(['w1', 'w2']) })
    const second = mount({ registry: knownRegistry(['w1', 'w2']) })
    await call(first.route, 'GET', '/state')
    await call(second.route, 'GET', '/state')
    await Promise.all([
      call(first.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w1', value: true }),
      call(second.route, 'POST', '/mutate', { type: 'setHidden', workspaceId: 'w2', value: true }),
    ])
    const disk = JSON.parse(await readFile(stateAt(dir), 'utf8'))
    equal('concurrent mutations from two Hosts both survive', disk.hidden.slice().sort(), ['w1', 'w2'])
    first.dispose()
    second.dispose()
  }

  /* ------------------------------------------------------------------ *
   * Open folder: the Host resolves the directory from the registry      *
   * ------------------------------------------------------------------ */
  // J. Only a workspace id crosses the wire; the path comes from the registry.
  {
    const dir = await caseDir('case-j')
    process.env.DSH_HOME = dir
    const openRegistry = {
      get: (id) => (id === 'w-open'
        ? { id, path: '/Users/adam/projects/demo', status: async () => 'ok' }
        : undefined),
    }
    const instance = mount({ registry: openRegistry })
    const response = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'w-open' })
    check('open answers 200', response.statusCode === 200, String(response.statusCode))
    equal('open returns the registry path', JSON.parse(response.body).path, '/Users/adam/projects/demo')
    equal('the opener received the registry path', instance.opened, ['/Users/adam/projects/demo'])

    const noId = await call(instance.route, 'POST', '/open-workspace', {})
    check('open without an id answers 400', noId.statusCode === 400, String(noId.statusCode))
    const unknown = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'ghost' })
    check('open for an unknown workspace answers 404', unknown.statusCode === 404, String(unknown.statusCode))
    equal('nothing was opened for unknown ids', instance.opened, ['/Users/adam/projects/demo'])
    instance.dispose()
  }

  // J2. DSH 0.4 removed Workspace.path/status(): resolve the default environment.
  {
    const dir = await caseDir('case-j2')
    const projectDir = join(dir, 'project')
    await mkdir(projectDir, { recursive: true })
    process.env.DSH_HOME = dir
    const envRegistry = {
      environments: {
        mainDirectory: (id) => {
          if (id === 'env-open') return projectDir
          if (id === 'env-gone') return join(dir, 'missing-project')
          throw new Error('unknown environment')
        },
      },
      get: (id) => {
        if (id === 'w-env') return { id, defaultEnvironmentId: 'env-open', title: 'env' }
        if (id === 'w-env-gone') return { id, defaultEnvironmentId: 'env-gone', title: 'env gone' }
        return undefined
      },
    }
    const instance = mount({ registry: envRegistry })
    const response = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'w-env' })
    check('0.4 environment workspace open answers 200', response.statusCode === 200, String(response.statusCode))
    equal('0.4 environment workspace opens its main directory', instance.opened, [projectDir])
    const gone = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'w-env-gone' })
    check('0.4 missing environment directory answers 409', gone.statusCode === 409, String(gone.statusCode))
    equal('0.4 missing environment directory reports missing-dir', JSON.parse(gone.body).error, 'missing-dir')
    equal('0.4 missing environment directory is not opened', instance.opened, [projectDir])
    instance.dispose()
  }

  // K. A deleted directory is refused instead of spawning a raw OS dialog.
  {
    const dir = await caseDir('case-k')
    process.env.DSH_HOME = dir
    const goneRegistry = {
      get: (id) => (id === 'w-gone'
        ? { id, path: '/Users/adam/projects/gone', status: async () => 'missing-dir' }
        : undefined),
    }
    const instance = mount({ registry: goneRegistry })
    const response = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'w-gone' })
    check('a missing directory answers 409', response.statusCode === 409, String(response.statusCode))
    equal('a missing directory reports missing-dir', JSON.parse(response.body).error, 'missing-dir')
    equal('nothing is opened for a missing directory', instance.opened, [])
    instance.dispose()
  }

  // L. A failing opener becomes a JSON error, not a thrown route.
  {
    const dir = await caseDir('case-l')
    process.env.DSH_HOME = dir
    const failingRegistry = {
      get: (id) => (id === 'w-open' ? { id, path: '/tmp/x', status: async () => 'ok' } : undefined),
    }
    const instance = mount({
      registry: failingRegistry,
      openWorkspaceFolder: async () => { throw new Error('spawn ENOENT') },
    })
    const response = await call(instance.route, 'POST', '/open-workspace', { workspaceId: 'w-open' })
    check('a failing opener answers 500', response.statusCode === 500, String(response.statusCode))
    equal('a failing opener reports open-failed', JSON.parse(response.body).error, 'open-failed')
    check('a failing opener logged a warning', instance.warnings.some((message) => message.includes('无法打开')))
    instance.dispose()
  }

  /* ------------------------------------------------------------------ *
   * Upgrade from @adamcjm/dsh-workspace-visibility                     *
   * ------------------------------------------------------------------ */
  // M. A context that never injected the opener still mounts. Cordis proxies
  //    throw on a property read the plugin did not inject, so the fallback must
  //    be guarded instead of crashing the whole plugin.
  {
    const dir = await caseDir('case-no-opener')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry([]), injectOpener: false })
    check('mounting without an injected opener falls back instead of throwing',
      instance.route !== undefined && instance.route.path === '/dsh-enhancer')
    instance.dispose()
  }

  // N. The previous package's state file is adopted exactly once.
  {
    const dir = await caseDir('case-m')
    await writeFile(join(dir, 'storages', 'workspace-visibility.json'), JSON.stringify({
      version: 1, hidden: ['old-1', 'old-2'], showHidden: true, legacyCleanupDone: true, updatedAt: null,
    }), 'utf8')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: knownRegistry(['old-1', 'old-2']) })
    const adopted = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('the previous state file is adopted', adopted.hidden, ['old-1', 'old-2'])
    equal('the previous switch is adopted', adopted.showHidden, true)
    equal('the adopted state is written under the new name',
      JSON.parse(await readFile(stateAt(dir), 'utf8')).hidden, ['old-1', 'old-2'])
    check('the adoption is logged', instance.warnings.some((message) => message.includes('旧状态文件')))
    instance.dispose()
  }

  /* ------------------------------------------------------------------ *
   * Session trash                                                       *
   * ------------------------------------------------------------------ */
  // T. Move a session into the trash: registry cleaned, files relocated.
  {
    const dir = await caseDir('case-trash')
    process.env.DSH_HOME = dir
    const sid = 'sess-trash-1'
    const made = await makeSession(dir, sid)
    const services = makeSessionServices([{ sessionId: sid, title: 'Demo talk', cwd: '/Users/adam/demo' }])
    let fileStateAtDetach = null
    const reg = makeWorkspaceRegistry(
      [{ id: 'ws-1', title: 'Demo', path: '/Users/adam/demo', sessionIds: [sid] }],
      { onDetach: async () => { fileStateAtDetach = await stat(made.dir).then(() => 'present', () => 'gone') } },
    )
    const instance = mount({ registry: reg, ...services })
    const response = await call(instance.route, 'POST', '/trash/move', { sessionId: sid, displayTitle: 'Demo talk' })
    check('trash move answers 200', response.statusCode === 200, String(response.statusCode))
    const entry = JSON.parse(response.body).entry
    equal('trash entry keeps the session id', entry.sessionId, sid)
    equal('trash entry keeps the title', entry.title, 'Demo talk')
    equal('trash entry records the workspace', entry.workspaceId, 'ws-1')
    equal('registry received detach', reg.calls.detached, [sid])
    equal('registry received unarchive', reg.calls.unarchived, [sid])
    equal('registry received unpin', reg.calls.unpinned, [sid])
    equal('the session file is moved before the registry detach', fileStateAtDetach, 'gone')
    check('session left the sessions tree', await stat(made.dir).then(() => false, () => true))
    check('session data is inside the trash entry',
      await stat(join(dir, 'trash', 'sessions', entry.entryId, 'data', 'session.v4.jsonl.zstd')).then(() => true, () => false))
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('trash listing returns the entry', listed.entries.map((item) => item.sessionId), [sid])
    instance.dispose()
  }

  // U. A running session is refused.
  {
    const dir = await caseDir('case-trash-running')
    process.env.DSH_HOME = dir
    const sid = 'sess-running'
    const made = await makeSession(dir, sid)
    const services = makeSessionServices([{ sessionId: sid, running: true, cwd: '/Users/adam/demo' }])
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...services })
    const response = await call(instance.route, 'POST', '/trash/move', { sessionId: sid })
    check('a running session answers 409', response.statusCode === 409, String(response.statusCode))
    equal('a running session is reported', JSON.parse(response.body).error, 'session-running')
    check('a running session keeps its files', await stat(made.dir).then(() => true, () => false))
    instance.dispose()
  }

  // U2. A loaded-but-idle session stays deletable: a live Agent alone is not a turn.
  {
    const dir = await caseDir('case-trash-idle')
    process.env.DSH_HOME = dir
    const sid = 'sess-idle'
    const made = await makeSession(dir, sid)
    const services = makeSessionServices([{ sessionId: sid, running: false, cwd: '/Users/adam/demo' }])
    const instance = mount({
      registry: makeWorkspaceRegistry([]),
      ...services,
      agents: { get: (id) => (id === sid ? { id } : undefined) },
    })
    const inspected = JSON.parse((await call(instance.route, 'POST', '/trash/inspect', { sessionId: sid })).body)
    equal('a loaded idle session is not reported as running', inspected.running, false)
    equal('the controller is the running source', inspected.runningSource, 'controller')
    equal('the session is reported as loaded', inspected.loaded, true)
    const response = await call(instance.route, 'POST', '/trash/move', { sessionId: sid })
    check('a loaded idle session can be trashed', response.statusCode === 200, String(response.statusCode))
    check('the idle session left the sessions tree', await stat(made.dir).then(() => false, () => true))
    instance.dispose()
  }

  // U3. Without controller rows the live-agent check is the conservative fallback.
  {
    const dir = await caseDir('case-trash-no-controller')
    process.env.DSH_HOME = dir
    const sid = 'sess-no-controller'
    await makeSession(dir, sid)
    const instance = mount({
      registry: makeWorkspaceRegistry([]),
      agents: { get: (id) => (id === sid ? { id } : undefined) },
    })
    const inspected = JSON.parse((await call(instance.route, 'POST', '/trash/inspect', { sessionId: sid })).body)
    equal('without controller rows a live agent is treated as running', inspected.running, true)
    equal('the agent fallback is reported as the source', inspected.runningSource, 'agent')
    instance.dispose()
  }

  // V. Unlocatable session files fail closed.
  {
    const dir = await caseDir('case-trash-missing')
    process.env.DSH_HOME = dir
    const services = makeSessionServices([{ sessionId: 'sess-ghost', cwd: '/Users/adam/demo' }])
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...services })
    const response = await call(instance.route, 'POST', '/trash/move', { sessionId: 'sess-ghost' })
    check('an unlocatable session answers 500', response.statusCode === 500, String(response.statusCode))
    equal('an unlocatable session reports the reason', JSON.parse(response.body).error, 'session-file-not-found')
    instance.dispose()
  }

  // W. Cascading children, then restoring the parent restores them too.
  {
    const dir = await caseDir('case-trash-children')
    process.env.DSH_HOME = dir
    const parent = 'sess-parent'
    const childA = 'sess-child-a'
    const parentDir = await makeSession(dir, parent)
    const childDir = await makeSession(dir, childA)
    const rows = [
      { sessionId: parent, title: 'Parent', cwd: '/Users/adam/demo' },
      { sessionId: childA, title: 'Child', parentSessionId: parent, cwd: '/Users/adam/demo' },
    ]
    const services = makeSessionServices(rows)
    const reg = makeWorkspaceRegistry([{ id: 'ws-1', title: 'Demo', path: '/Users/adam/demo', sessionIds: [parent, childA] }])
    const instance = mount({ registry: reg, ...services })
    const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: parent, includeChildren: true })).body)
    check('cascade move answers ok', moved.ok === true, JSON.stringify(moved))
    equal('the parent manifest records the child entry', moved.entry.children.length, 1)
    check('the child left the sessions tree', await stat(childDir.dir).then(() => false, () => true))
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('the trash lists the parent and the child', listed.entries.length, 2)
    const restored = JSON.parse((await call(instance.route, 'POST', '/trash/restore', { entryIds: [moved.entry.entryId] })).body)
    check('restoring the parent answers ok', restored.ok === true, JSON.stringify(restored))
    equal('restoring the parent also restored the child', restored.restored.length, 2)
    check('the parent is back on disk', await stat(parentDir.dir).then(() => true, () => false))
    check('the child is back on disk', await stat(childDir.dir).then(() => true, () => false))
    equal('restore re-attached both sessions', reg.calls.attached.slice().sort(), [childA, parent].sort())
    const after = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('the trash is empty after restoring', after.entries.length, 0)
    instance.dispose()
  }

  // X. Orphan mode leaves children on disk; purge removes the entry.
  {
    const dir = await caseDir('case-trash-orphan')
    process.env.DSH_HOME = dir
    const parent = 'sess-orphan'
    const child = 'sess-orphan-child'
    await makeSession(dir, parent)
    const childDir = await makeSession(dir, child)
    const rows = [
      { sessionId: parent, cwd: '/Users/adam/demo' },
      { sessionId: child, parentSessionId: parent, cwd: '/Users/adam/demo' },
    ]
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...makeSessionServices(rows) })
    const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: parent, includeChildren: false })).body)
    equal('orphan mode records the orphaned child', moved.entry.orphanedChildren.map((item) => item.sessionId), [child])
    check('the orphaned child stays on disk', await stat(childDir.dir).then(() => true, () => false))
    const purged = JSON.parse((await call(instance.route, 'POST', '/trash/purge', { entryIds: [moved.entry.entryId] })).body)
    check('purge answers ok', purged.ok === true, JSON.stringify(purged))
    equal('purge reports the tombstoned session id', purged.removedSessionIds, [parent])
    equal('an orphaned session that was not purged is not tombstoned',
      JSON.parse((await call(instance.route, 'GET', '/state')).body).purgedSessionIds, [parent])
    equal('the trash is empty after purging', JSON.parse((await call(instance.route, 'GET', '/trash')).body).entries.length, 0)
    instance.dispose()
  }

  // Y. Empty clears every entry and never touches sessions/.
  {
    const dir = await caseDir('case-trash-empty')
    process.env.DSH_HOME = dir
    const keep = 'sess-keep'
    const keepDir = await makeSession(dir, keep)
    const one = 'sess-empty-a'
    await makeSession(dir, one)
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...makeSessionServices([{ sessionId: one, cwd: '/Users/adam/demo' }]) })
    await call(instance.route, 'POST', '/trash/move', { sessionId: one })
    const emptied = JSON.parse((await call(instance.route, 'POST', '/trash/empty', {})).body)
    equal('empty reports one removed entry', emptied.removed, 1)
    equal('empty reports the tombstoned session id', emptied.removedSessionIds, [one])
    equal('empty persists the tombstone in the state API',
      JSON.parse((await call(instance.route, 'GET', '/state')).body).purgedSessionIds, [one])
    equal('the tombstone is on disk',
      JSON.parse(await readFile(stateAt(dir), 'utf8')).purgedSessionIds, [one])
    equal('the trash is empty after emptying', JSON.parse((await call(instance.route, 'GET', '/trash')).body).entries.length, 0)
    check('an untouched session is still on disk', await stat(keepDir.dir).then(() => true, () => false))
    instance.dispose()
  }

  // Z. Purging a cascaded parent tombstones parent and child; tombstones are
  //    reloadable, idempotent, and removable (the restore/reuse path).
  {
    const dir = await caseDir('case-trash-tombstones')
    process.env.DSH_HOME = dir
    const parent = 'sess-purge-parent'
    const child = 'sess-purge-child'
    await makeSession(dir, parent)
    await makeSession(dir, child)
    const rows = [
      { sessionId: parent, title: 'Parent', cwd: '/Users/adam/demo' },
      { sessionId: child, title: 'Child', parentSessionId: parent, cwd: '/Users/adam/demo' },
    ]
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...makeSessionServices(rows) })
    const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: parent, includeChildren: true })).body)
    const purged = JSON.parse((await call(instance.route, 'POST', '/trash/purge', { entryIds: [moved.entry.entryId] })).body)
    equal('cascaded purge reports every removed session id', purged.removedSessionIds.slice().sort(), [child, parent].sort())
    equal('cascaded purge persists both tombstones',
      JSON.parse(await readFile(stateAt(dir), 'utf8')).purgedSessionIds.slice().sort(), [child, parent].sort())
    const again = JSON.parse((await call(instance.route, 'POST', '/mutate', {
      type: 'addPurgedSessions', sessionIds: [parent, parent, ''],
    })).body)
    equal('adding an existing tombstone is idempotent', again.purgedSessionIds.slice().sort(), [child, parent].sort())
    const partial = JSON.parse((await call(instance.route, 'POST', '/mutate', {
      type: 'removePurgedSessions', sessionIds: [parent],
    })).body)
    equal('removePurgedSessions removes only the named tombstone', partial.purgedSessionIds, [child])
    const missing = await call(instance.route, 'POST', '/mutate', { type: 'addPurgedSessions', sessionIds: [] })
    check('an empty tombstone payload answers 400', missing.statusCode === 400, String(missing.statusCode))
    instance.dispose()
    const reloaded = mount({ registry: makeWorkspaceRegistry([]) })
    equal('tombstones reload from disk after a Host restart',
      JSON.parse((await call(reloaded.route, 'GET', '/state')).body).purgedSessionIds, [child])
    reloaded.dispose()
  }

  // Z2. The durable tombstone list keeps the newest 5,000 ids.
  {
    const dir = await caseDir('case-tombstone-cap')
    process.env.DSH_HOME = dir
    const instance = mount({ registry: makeWorkspaceRegistry([]) })
    const ids = Array.from({ length: 5005 }, (_, index) => 'g' + index)
    const capped = JSON.parse((await call(instance.route, 'POST', '/mutate', {
      type: 'addPurgedSessions', sessionIds: ids,
    })).body)
    equal('tombstones are capped at 5,000', capped.purgedSessionIds.length, 5000)
    check('the newest tombstones are kept', capped.purgedSessionIds[0] === 'g5'
      && capped.purgedSessionIds[4999] === 'g5004')
    instance.dispose()
  }

  // Z3. A stale Host prune must not overwrite a tombstone written by another
  //     Host process that this one has not polled yet.
  {
    const dir = await caseDir('case-tombstone-prune-race')
    process.env.DSH_HOME = dir
    const initial = {
      version: 1,
      hidden: ['w-stale'],
      purgedSessionIds: [],
      showHidden: false,
      legacyCleanupDone: false,
      updatedAt: null,
    }
    await writeFile(stateAt(dir), JSON.stringify(initial), 'utf8')
    const hostA = mount({ registry: makeWorkspaceRegistry([]) })
    const hostB = mount({ registry: makeWorkspaceRegistry([]) })
    // Seed B's in-memory state from disk without triggering a prune or write.
    const seeded = JSON.parse((await call(hostB.route, 'POST', '/mutate', { type: 'setShowHidden', value: false })).body)
    equal('host B seeded its local state before host A writes', seeded.hidden, ['w-stale'])
    const wrote = JSON.parse((await call(hostA.route, 'POST', '/mutate', {
      type: 'addPurgedSessions', sessionIds: ['ghost-live'],
    })).body)
    equal('host A persisted the tombstone', wrote.purgedSessionIds, ['ghost-live'])
    // B's GET /state runs pruneStale against its old snapshot.
    const pruned = JSON.parse((await call(hostB.route, 'GET', '/state')).body)
    equal('B prunes its stale hidden workspace', pruned.hidden, [])
    equal('B merges the other Host tombstone instead of overwriting it', pruned.purgedSessionIds, ['ghost-live'])
    const onDisk = JSON.parse(await readFile(stateAt(dir), 'utf8'))
    equal('the tombstone survives B writing the pruned state', onDisk.purgedSessionIds, ['ghost-live'])
    hostA.dispose()
    hostB.dispose()
  }

  // Z4. Restore cannot interleave with an in-progress purge. The barrier pauses
  //     purge after it read the manifest (and while it owns the trash lock);
  //     the restore must wait, then fail with entry-not-found.
  {
    const dir = await caseDir('case-trash-lock-race')
    process.env.DSH_HOME = dir
    const sid = 'sess-lock-race'
    const made = await makeSession(dir, sid)
    let signalEntered
    const entered = new Promise((resolve) => { signalEntered = resolve })
    let releasePurge
    const hold = new Promise((resolve) => { releasePurge = resolve })
    let paused = false
    const instance = mount({
      registry: makeWorkspaceRegistry([]),
      ...makeSessionServices([{ sessionId: sid, cwd: '/Users/adam/demo' }]),
      trashBarrier: async (stage) => {
        if (stage !== 'purge:after-manifest' || paused) return
        paused = true
        signalEntered()
        await hold
      },
    })
    const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: sid })).body)
    const purgePromise = call(instance.route, 'POST', '/trash/purge', { entryIds: [moved.entry.entryId] })
    await entered
    let restoreFinished = false
    const restorePromise = call(instance.route, 'POST', '/trash/restore', { entryIds: [moved.entry.entryId] })
      .then((response) => { restoreFinished = true; return response })
    await sleep(80)
    check('a restore waits while purge owns the shared trash lock', restoreFinished === false)
    releasePurge()
    const [purgeResponse, restoreResponse] = await Promise.all([purgePromise, restorePromise])
    const purgeBody = JSON.parse(purgeResponse.body)
    const restoreBody = JSON.parse(restoreResponse.body)
    check('purge completes first and tombstones the session', purgeBody.ok === true
      && JSON.stringify(purgeBody.removedSessionIds) === JSON.stringify([sid]))
    check('the waiting restore reports entry-not-found instead of restoring',
      restoreBody.ok === false && restoreBody.restored.length === 0
        && restoreBody.failed.length === 1 && restoreBody.failed[0].error === 'entry-not-found')
    check('the session files are not resurrected by the race', await stat(made.dir).then(() => false, () => true))
    equal('the purge tombstone remains the final state',
      JSON.parse((await call(instance.route, 'GET', '/state')).body).purgedSessionIds, [sid])
    instance.dispose()
  }
  // R1. Retention state: default 30 days, mutation, SSE, validation, reload.
  {
    const dir = await caseDir('case-retention-state')
    process.env.DSH_HOME = dir
    const instance = mount()
    const initial = JSON.parse((await call(instance.route, 'GET', '/state')).body)
    equal('trash retention defaults to 30 days', initial.trashRetentionDays, 30)
    const stream = await call(instance.route, 'GET', '/stream')
    const changed = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setTrashRetentionDays', days: 7 })).body)
    equal('setTrashRetentionDays updates the state', changed.trashRetentionDays, 7)
    equal('SSE broadcasts the new retention', lastFrame(stream).trashRetentionDays, 7)
    equal('retention is persisted on disk', JSON.parse(await readFile(join(dir, 'storages', 'dsh-enhancer.json'), 'utf8')).trashRetentionDays, 7)
    let badAccepted = 0
    for (const value of [0, -1, 1.5, '7', null, true, 36501]) {
      const response = await call(instance.route, 'POST', '/mutate', { type: 'setTrashRetentionDays', days: value })
      if (response.statusCode !== 400) badAccepted += 1
    }
    equal('invalid retention values are rejected', badAccepted, 0)
    equal('rejected values leave the retention untouched', JSON.parse((await call(instance.route, 'GET', '/state')).body).trashRetentionDays, 7)
    const same = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setTrashRetentionDays', days: 7 })).body)
    equal('saving the same retention is idempotent', same.trashRetentionDays, 7)
    instance.dispose()
    const reload = mount()
    equal('retention reloads from disk after a Host restart', JSON.parse((await call(reload.route, 'GET', '/state')).body).trashRetentionDays, 7)
    reload.dispose()
  }

  // R2. Opening the trash sweeps only entries past the retention; tombstones follow.
  {
    const dir = await caseDir('case-retention-sweep')
    process.env.DSH_HOME = dir
    const rows = [
      { sessionId: 'old', title: 'Old', cwd: '/tmp/demo' },
      { sessionId: 'young', title: 'Young', cwd: '/tmp/demo' },
      { sessionId: 'undated', title: 'Undated', cwd: '/tmp/demo' },
    ]
    const services = makeSessionServices(rows)
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...services })
    const manifests = {}
    for (const row of rows) {
      await makeSession(dir, row.sessionId)
      const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: row.sessionId })).body)
      manifests[row.sessionId] = moved.entry
    }
    const now = Date.now()
    await editManifest(dir, manifests.old.entryId, { deletedAt: new Date(now - (30 * DAY + 3600_000)).toISOString() })
    await editManifest(dir, manifests.young.entryId, { deletedAt: new Date(now - (30 * DAY - 3600_000)).toISOString() })
    await editManifest(dir, manifests.undated.entryId, { deletedAt: undefined })
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('retention sweep removes only entries past 30 days', listed.entries.map((item) => item.sessionId), ['young', 'undated'])
    equal('the trash listing reports the effective retention', listed.retentionDays, 30)
    check('the expired trash entry directory is permanently removed', await stat(join(dir, 'trash', 'sessions', manifests.old.entryId)).then(() => false, () => true))
    check('a younger entry stays on disk', await stat(join(dir, 'trash', 'sessions', manifests.young.entryId)).then(() => true, () => false))
    check('an entry with an unreadable date is never auto-deleted', await stat(join(dir, 'trash', 'sessions', manifests.undated.entryId)).then(() => true, () => false))
    const stateAfter = JSON.parse(await readFile(join(dir, 'storages', 'dsh-enhancer.json'), 'utf8'))
    equal('the expired session is tombstoned so opened ghosts stay hidden', stateAfter.purgedSessionIds, ['old'])
    check('a non-expired session is not tombstoned', !stateAfter.purgedSessionIds.includes('young'))
    instance.dispose()
  }

  // R3. Shortening the retention sweeps right away, before the mutation answers.
  {
    const dir = await caseDir('case-retention-shorten')
    process.env.DSH_HOME = dir
    const services = makeSessionServices([{ sessionId: 'ret-10d', title: 'Ten days', cwd: '/tmp/demo' }])
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...services })
    await makeSession(dir, 'ret-10d')
    const moved = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: 'ret-10d' })).body)
    await editManifest(dir, moved.entry.entryId, { deletedAt: new Date(Date.now() - 10 * DAY).toISOString() })
    equal('a 10-day-old entry stays under the default 30-day retention', JSON.parse((await call(instance.route, 'GET', '/trash')).body).entries.length, 1)
    const shortened = JSON.parse((await call(instance.route, 'POST', '/mutate', { type: 'setTrashRetentionDays', days: 7 })).body)
    equal('shortening the retention immediately tombstones newly expired sessions', shortened.purgedSessionIds, ['ret-10d'])
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('the trash is empty right after shortening', listed.entries.length, 0)
    equal('the effective retention is 7', listed.retentionDays, 7)
    check('the shortened entry directory is gone', await stat(join(dir, 'trash', 'sessions', moved.entry.entryId)).then(() => false, () => true))
    instance.dispose()
  }

  // R4. A parent cascade expires as a unit; a child's expiry never outruns its parent.
  {
    const dir = await caseDir('case-retention-cascade')
    process.env.DSH_HOME = dir
    const parent = 'ret-parent'
    const child = 'ret-child'
    const late = 'ret-other-parent'
    const early = 'ret-early-child'
    const services = makeSessionServices([
      { sessionId: parent, title: 'Parent', cwd: '/tmp/demo' },
      { sessionId: child, title: 'Child', cwd: '/tmp/demo', parentSessionId: parent },
      { sessionId: late, title: 'Other parent', cwd: '/tmp/demo' },
      { sessionId: early, title: 'Old child of young parent', cwd: '/tmp/demo', parentSessionId: late },
    ])
    const instance = mount({ registry: makeWorkspaceRegistry([]), ...services })
    for (const id of [child, parent, early, late]) await makeSession(dir, id)
    const movedParent = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: parent, includeChildren: true })).body)
    const movedLate = JSON.parse((await call(instance.route, 'POST', '/trash/move', { sessionId: late, includeChildren: true })).body)
    // Parent expired long ago, its child moved "recently": the whole group goes.
    await editManifest(dir, movedParent.entry.entryId, { deletedAt: new Date(Date.now() - 40 * DAY).toISOString() })
    const parentManifest = JSON.parse(await readFile(join(dir, 'trash', 'sessions', movedParent.entry.entryId, 'manifest.json'), 'utf8'))
    for (const item of parentManifest.children) await editManifest(dir, item.entryId, { deletedAt: new Date().toISOString() })
    // Young parent with a child manifest that claims to be old: wait for the parent.
    await editManifest(dir, movedLate.entry.entryId, { deletedAt: new Date(Date.now() - 2 * DAY).toISOString() })
    const lateManifest = JSON.parse(await readFile(join(dir, 'trash', 'sessions', movedLate.entry.entryId, 'manifest.json'), 'utf8'))
    for (const item of lateManifest.children) await editManifest(dir, item.entryId, { deletedAt: new Date(Date.now() - 40 * DAY).toISOString() })
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('an expired parent group cascades to its recent child while a young parent keeps its old child',
      listed.entries.map((item) => item.sessionId).sort(), [early, late].sort())
    const stateAfter = JSON.parse(await readFile(join(dir, 'storages', 'dsh-enhancer.json'), 'utf8'))
    equal('cascade tombstones include parent and child of the expired group only', stateAfter.purgedSessionIds.slice().sort(), [child, parent].sort())
    check('the young parent keeps its entry directory', await stat(join(dir, 'trash', 'sessions', movedLate.entry.entryId)).then(() => true, () => false))
    instance.dispose()
  }

  // R5. The sweep timer runs with no client attached and no trash request.
  {
    const dir = await caseDir('case-retention-timer')
    process.env.DSH_HOME = dir
    const services = makeSessionServices([{ sessionId: 'ret-timer', title: 'Timer', cwd: '/tmp/demo' }])
    const mover = mount({ registry: makeWorkspaceRegistry([]), ...services })
    await makeSession(dir, 'ret-timer')
    const moved = JSON.parse((await call(mover.route, 'POST', '/trash/move', { sessionId: 'ret-timer' })).body)
    mover.dispose()
    await editManifest(dir, moved.entry.entryId, { deletedAt: new Date(Date.now() - 31 * DAY).toISOString() })
    const sweeper = mount({ registry: makeWorkspaceRegistry([]), retentionIntervalMs: 25 })
    let gone = false
    for (let attempt = 0; attempt < 60 && !gone; attempt += 1) {
      await sleep(25)
      gone = await stat(join(dir, 'trash', 'sessions', moved.entry.entryId)).then(() => false, () => true)
    }
    check('the retention timer removes an expired entry with no trash request and no client', gone)
    let tombstoned = false
    for (let attempt = 0; attempt < 60 && !tombstoned; attempt += 1) {
      const state = JSON.parse(await readFile(join(dir, 'storages', 'dsh-enhancer.json'), 'utf8'))
      tombstoned = state.purgedSessionIds.includes('ret-timer')
      if (!tombstoned) await sleep(25)
    }
    check('the timer sweep persists the tombstone too', tombstoned)
    sweeper.dispose()
  }

  // R6. No count or size cap: every trash entry is listed.
  {
    const dir = await caseDir('case-retention-nocap')
    process.env.DSH_HOME = dir
    const total = 1005
    const root = join(dir, 'trash', 'sessions')
    await mkdir(root, { recursive: true })
    const nowIso = new Date().toISOString()
    for (let batchStart = 0; batchStart < total; batchStart += 100) {
      const jobs = []
      for (let index = batchStart; index < Math.min(total, batchStart + 100); index += 1) {
        const entryId = `nocap-${String(index).padStart(4, '0')}`
        const entryDir = join(root, entryId)
        jobs.push(mkdir(entryDir, { recursive: true }).then(() => writeFile(join(entryDir, 'manifest.json'), JSON.stringify({
          entryId, sessionId: `nocap-session-${index}`, title: `Entry ${index}`, deletedAt: nowIso, sizeBytes: 1, children: [],
        }), 'utf8')))
      }
      await Promise.all(jobs)
    }
    const instance = mount({ registry: makeWorkspaceRegistry([]) })
    const listed = JSON.parse((await call(instance.route, 'GET', '/trash')).body)
    equal('the trash lists all entries beyond the old 1000-entry cap', listed.entries.length, total)
    check('no listing cap is applied to the first or last entry',
      listed.entries.some((item) => item.entryId === 'nocap-0000') && listed.entries.some((item) => item.entryId === 'nocap-1004'))
    instance.dispose()
  }

} finally {
  await rm(home, { recursive: true, force: true })
}

const failed = checks.filter((item) => !item.pass)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) {
  console.error('\nFailures:')
  for (const item of failed) console.error(` - ${item.name}${item.detail === undefined ? '' : ` (${item.detail})`}`)
  process.exit(1)
}
