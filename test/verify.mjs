/**
 * Zero-dependency self-check for the browser half.
 *
 * Evaluates `lib/client.js` in a `vm` sandbox with a fake `__ModuleLoader__`,
 * React, document, fetch, EventSource and localStorage. It covers the loader
 * contract, the pure projection, the in-memory store, the Host bridge
 * (bootstrap / increments / SSE / one-shot legacy cleanup), the workspace-menu
 * DOM entries (Open folder + Hide, including the missing-directory copy) and a
 * full `apply()` run against a fake Cordis context.
 *
 * Run: node test/verify.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const PACKAGE_NAME = '@adamcjm/dsh-enhancer'
const STATE_URL = '/dsh-enhancer/state'
const MUTATE_URL = '/dsh-enhancer/mutate'
const OPEN_URL = '/dsh-enhancer/open-workspace'
const TRASH_URL = '/dsh-enhancer/trash'
const TRASH_INSPECT_URL = TRASH_URL + '/inspect'
const TRASH_MOVE_URL = TRASH_URL + '/move'
const TRASH_RESTORE_URL = TRASH_URL + '/restore'
const TRASH_PURGE_URL = TRASH_URL + '/purge'
const TRASH_EMPTY_URL = TRASH_URL + '/empty'
const STREAM_URL = '/dsh-enhancer/stream'
const LEGACY_STORAGE_KEY = 'dsh-enhancer.state.v1'

/* ------------------------------------------------------------------ *
 * Fake browser                                                       *
 * ------------------------------------------------------------------ */
function makeElement(tag) {
  const element = {
    tagName: String(tag).toUpperCase(),
    tag,
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    children: [],
    parentElement: null,
    attributes: {},
    style: {},
    appendChild(child) {
      child.parentElement = element
      element.children.push(child)
      return child
    },
    insertBefore(child, reference) {
      const existing = element.children.indexOf(child)
      if (existing >= 0) element.children.splice(existing, 1)
      let index = reference === null || reference === undefined ? -1 : element.children.indexOf(reference)
      if (index < 0) index = element.children.length
      element.children.splice(index, 0, child)
      child.parentElement = element
      return child
    },
    removeAttribute(name) { delete element.attributes[name] },
    setAttribute(name, value) { element.attributes[name] = String(value) },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(element.attributes, name) ? element.attributes[name] : null
    },
    addEventListener() {},
    removeEventListener() {},
    remove() {
      const parent = element.parentElement
      if (parent === null) return
      const index = parent.children.indexOf(element)
      if (index >= 0) parent.children.splice(index, 1)
      element.parentElement = null
    },
    querySelector() { return null },
    querySelectorAll() { return [] },
    closest() { return null },
    dispatchEvent() { return true },
  }
  return element
}

function makeDocument() {
  const head = makeElement('head')
  const documentStub = {
    head,
    documentElement: makeElement('html'),
    body: makeElement('body'),
    activeElement: null,
    createElement: makeElement,
    getElementById(id) {
      return head.children.find((child) => child.id === id) ?? null
    },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return [] },
  }
  documentStub.activeElement = documentStub.body
  return documentStub
}

/**
 * A richer element for the DOM-bridge test: selectors resolve through an
 * explicit map, children keep parent links, and listeners can be dispatched.
 */
function makeRichElement(tag, selectors = {}) {
  const element = {
    tagName: String(tag).toUpperCase(),
    tag,
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    type: '',
    children: [],
    attributes: {},
    style: {},
    parentElement: null,
    listeners: {},
    get nextElementSibling() {
      const parent = element.parentElement
      if (parent === null || parent === undefined || !Array.isArray(parent.children)) return null
      const index = parent.children.indexOf(element)
      return index >= 0 && index + 1 < parent.children.length ? parent.children[index + 1] : null
    },
    appendChild(child) {
      child.parentElement = element
      element.children.push(child)
      return child
    },
    insertBefore(child, reference) {
      const existing = element.children.indexOf(child)
      if (existing >= 0) element.children.splice(existing, 1)
      let index = reference === null || reference === undefined ? -1 : element.children.indexOf(reference)
      if (index < 0) index = element.children.length
      element.children.splice(index, 0, child)
      child.parentElement = element
      return child
    },
    remove() {
      const parent = element.parentElement
      if (parent === null) return
      const index = parent.children.indexOf(element)
      if (index >= 0) parent.children.splice(index, 1)
      element.parentElement = null
    },
    setAttribute(name, value) { element.attributes[name] = String(value) },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(element.attributes, name) ? element.attributes[name] : null
    },
    removeAttribute(name) { delete element.attributes[name] },
    addEventListener(type, listener) {
      if (element.listeners[type] === undefined) element.listeners[type] = []
      element.listeners[type].push(listener)
    },
    removeEventListener() {},
    dispatchEvent() { return true },
    /** Fire the recorded click listeners like a real button press. */
    click() {
      const event = { preventDefault() {}, stopPropagation() {}, target: element }
      for (const listener of element.listeners.click ?? []) listener(event)
    },
    querySelector(selector) {
      return Object.prototype.hasOwnProperty.call(selectors, selector) ? selectors[selector] : null
    },
    querySelectorAll() { return [] },
    closest() { return null },
  }
  return element
}

/** A fake menu portal plus a document that exposes it to the bridge scan. */
function makeMenuDocument(menu) {
  const documentListeners = {}
  const body = makeRichElement('body')
  const documentStub = {
    head: makeRichElement('head'),
    body,
    documentElement: makeRichElement('html'),
    activeElement: body,
    createElement(tag) { return makeRichElement(tag) },
    getElementById() { return null },
    addEventListener(type, listener) {
      if (documentListeners[type] === undefined) documentListeners[type] = []
      documentListeners[type].push(listener)
    },
    removeEventListener() {},
    querySelectorAll(selector) {
      return selector === '[role="menu"]' ? [menu] : []
    },
    /** Test seam: fire one captured document listener. */
    emit(type, event) {
      for (const listener of documentListeners[type] ?? []) listener(event)
    },
  }
  return documentStub
}

/** A shipped-looking workspace menu that the bridge can recognise and fill. */
function makeWorkspaceMenu() {
  const sampleItem = makeRichElement('button', {
    span: makeRichElement('span'),
    'span:last-child': makeRichElement('span'),
  })
  sampleItem.className = 'shipped-menu-item'
  const sampleWrap = makeRichElement('div')
  sampleWrap.appendChild(sampleItem)
  const menu = makeRichElement('div')
  menu.textContent = '重命名删除工作区'
  menu.setAttribute('role', 'menu')
  menu.querySelector = function (selector) {
    if (selector === '[role="menuitem"]') return sampleItem
    if (selector === '[data-dsh-enh-item]') {
      return menu.children.find((child) => child.getAttribute('data-dsh-enh-item') !== null) ?? null
    }
    return null
  }
  menu.querySelectorAll = function (selector) {
    if (selector === '[data-dsh-enh-item]') {
      return menu.children.filter((child) => child.getAttribute('data-dsh-enh-item') !== null)
    }
    return []
  }
  return menu
}

function makeLocalStorage() {
  const removed = []
  const written = []
  return {
    removed,
    written,
    getItem() { return null },
    setItem(key, value) { written.push([key, String(value)]) },
    removeItem(key) { removed.push(key) },
  }
}

function makeMutationObserver() {
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback }
    observe() {}
    disconnect() {}
  }
  return FakeMutationObserver
}

function makeReact() {
  return {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot() },
  }
}

/**
 * A tiny Host simulator: the same state object the real `lib/index.js` would
 * keep in memory, with the three routes the client uses.
 */
function makeHost(options = {}) {
  const state = {
    version: 1,
    hidden: Array.isArray(options.hidden) ? [...options.hidden] : [],
    purgedSessionIds: Array.isArray(options.purgedSessionIds) ? [...options.purgedSessionIds] : [],
    showHidden: options.showHidden === true,
    legacyCleanupDone: options.legacyCleanupDone === true,
    trashRetentionDays: Number.isInteger(options.trashRetentionDays) ? options.trashRetentionDays : 30,
    updatedAt: null,
  }
  const calls = { state: 0, mutate: [], open: [] }
  const openResponse = options.openResponse ?? { status: 200, body: { ok: true } }
  const trash = { calls: [], entries: [], inspector: null }
  const sources = []
  function broadcast() {
    for (const source of sources) {
      if (typeof source.onmessage === 'function' && !source.closed) {
        source.onmessage({ data: JSON.stringify(state) })
      }
    }
  }
  function mutate(mutation) {
    calls.mutate.push(mutation)
    if (mutation.type === 'setHidden') {
      const hidden = new Set(state.hidden)
      if (mutation.value === true) hidden.add(mutation.workspaceId)
      else hidden.delete(mutation.workspaceId)
      state.hidden = Array.from(hidden)
    } else if (mutation.type === 'setShowHidden') {
      state.showHidden = mutation.value === true
    } else if (mutation.type === 'setLegacyCleanupDone') {
      state.legacyCleanupDone = mutation.value === true
    } else if (mutation.type === 'setTrashRetentionDays' && Number.isInteger(mutation.days)) {
      state.trashRetentionDays = mutation.days
    } else if (mutation.type === 'addPurgedSessions' && Array.isArray(mutation.sessionIds)) {
      const purged = new Set(state.purgedSessionIds)
      for (const id of mutation.sessionIds) purged.add(id)
      state.purgedSessionIds = Array.from(purged)
    } else if (mutation.type === 'removePurgedSessions' && Array.isArray(mutation.sessionIds)) {
      const removed = new Set(mutation.sessionIds)
      state.purgedSessionIds = state.purgedSessionIds.filter((id) => !removed.has(id))
    }
    broadcast()
    return state
  }
  async function fetchFn(url, init) {
    const method = init && init.method ? init.method : 'GET'
    if (url === STATE_URL && method === 'GET') {
      calls.state += 1
      return { ok: true, status: 200, json: async () => state }
    }
    if (url === MUTATE_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      return { ok: true, status: 200, json: async () => mutate(body) }
    }
    if (url === TRASH_URL && method === 'GET') {
      trash.calls.push('list')
      return { ok: true, status: 200, json: async () => ({ ok: true, entries: trash.entries, retentionDays: state.trashRetentionDays }) }
    }
    if (url === TRASH_INSPECT_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      trash.calls.push('inspect:' + body.sessionId)
      let inspector
      if (typeof trash.inspectors === 'function') inspector = trash.inspectors(body.sessionId)
      else if (trash.inspectors && Object.prototype.hasOwnProperty.call(trash.inspectors, body.sessionId)) inspector = trash.inspectors[body.sessionId]
      else inspector = trash.inspector
      inspector = inspector ?? { exists: true, running: false, title: '', workspaceTitle: '', children: [] }
      return { ok: true, status: 200, json: async () => Object.assign({ ok: true }, inspector) }
    }
    if (url === TRASH_MOVE_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      trash.calls.push('move:' + body.sessionId + ':' + body.includeChildren)
      if (!Array.isArray(trash.moveBodies)) trash.moveBodies = []
      trash.moveBodies.push(body)
      if (trash.moveFailures && Object.prototype.hasOwnProperty.call(trash.moveFailures, body.sessionId)) {
        const code = trash.moveFailures[body.sessionId]
        return { ok: false, status: 409, json: async () => ({ ok: false, error: code }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, entry: { entryId: 'entry-' + body.sessionId, sessionId: body.sessionId } }) }
    }
    if (url === TRASH_RESTORE_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      trash.calls.push('restore:' + body.entryIds.join(','))
      const failedIds = new Set(Array.isArray(trash.restoreFailures) ? trash.restoreFailures : [])
      const restored = body.entryIds
        .filter((id) => !failedIds.has(id))
        .map((id) => ({ entryId: id, sessionId: 's-' + id }))
      const failed = body.entryIds
        .filter((id) => failedIds.has(id))
        .map((id) => ({ entryId: id, error: 'entry-not-found' }))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: failed.length === 0,
          restored,
          failed,
        }),
      }
    }
    if (url === TRASH_PURGE_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      trash.calls.push('purge:' + body.entryIds.join(','))
      const failedIds = new Set(Array.isArray(trash.purgeFailures) ? trash.purgeFailures : [])
      const purgedEntryIds = new Set(body.entryIds.filter((id) => !failedIds.has(id)))
      const removedSessionIds = trash.entries
        .filter((entry) => purgedEntryIds.has(entry.entryId) || purgedEntryIds.has(entry.parentEntryId))
        .map((entry) => entry.sessionId)
      const failed = body.entryIds
        .filter((id) => failedIds.has(id))
        .map((id) => ({ entryId: id, error: 'purge-failed' }))
      return { ok: true, status: 200, json: async () => ({ ok: failed.length === 0, purged: [], failed, removedSessionIds }) }
    }
    if (url === TRASH_EMPTY_URL && method === 'POST') {
      trash.calls.push('empty')
      const removedSessionIds = trash.entries.map((entry) => entry.sessionId)
      return { ok: true, status: 200, json: async () => ({ ok: true, removed: 1, removedSessionIds }) }
    }
    if (url === OPEN_URL && method === 'POST') {
      const body = JSON.parse(init.body)
      calls.open.push(body)
      const resolved = typeof openResponse === 'function' ? openResponse(body) : openResponse
      return {
        ok: resolved.status < 400,
        status: resolved.status,
        json: async () => resolved.body,
      }
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
  }
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.closed = false
      FakeEventSource.instances.push(this)
      sources.push(this)
    }
    close() { this.closed = true }
  }
  FakeEventSource.instances = []
  return { state, calls, fetchFn, FakeEventSource, sources, trash }
}

function loadBundle(options = {}) {
  const code = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')
  const document = makeDocument()
  const localStorage = options.localStorage ?? makeLocalStorage()
  const host = options.host ?? makeHost()
  const entries = []
  const sandbox = {
    console,
    Date,
    JSON,
    Math,
    Array,
    Object,
    Set,
    Map,
    Symbol,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    document,
    window: {
      __ModuleLoader__: { load(entry) { entries.push(entry) } },
      localStorage,
      fetch: host.fetchFn,
      EventSource: host.FakeEventSource,
      MutationObserver: makeMutationObserver(),
      KeyboardEvent: class FakeKeyboardEvent { constructor(type, init) { this.type = type; this.key = init?.key } },
    },
    React: makeReact(),
  }
  sandbox.globalThis = sandbox
  runInNewContext(code, sandbox)
  if (entries.length !== 1) throw new Error(`expected one loader entry, got ${entries.length}`)
  const entry = entries[0]
  const exports = entry.factory((id) => {
    if (id === 'react') return makeReact()
    throw new Error(`unexpected dependency: ${id}`)
  })
  return { entry, exports, document, localStorage, host }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ------------------------------------------------------------------ *
 * Mini test harness                                                    *
 * ------------------------------------------------------------------ */
const checks = []
function check(name, pass, detail) {
  checks.push({ name, pass, detail })
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail === undefined ? '' : `  (${detail})`}`)
}
function equal(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${JSON.stringify(actual)}`)
}

/* ------------------------------------------------------------------ *
 * 1. Loader contract                                                   *
 * ------------------------------------------------------------------ */
const loaded = loadBundle()
equal('loader entry id is the package name', loaded.entry.id, PACKAGE_NAME)
check('factory publishes apply', typeof loaded.exports.apply === 'function')
equal('inject keeps the base services required and leaves reading status optional', loaded.exports.inject,
  ['locale', 'workspaces', 'sessions', 'slots'])
const t = loaded.exports.__test
check('test seam is exported', t !== undefined && typeof t.filterProjection === 'function'
  && typeof t.installSync === 'function' && typeof t.normalizeRemoteState === 'function')
check('no localStorage persistence helpers remain', t.parseStored === undefined && t.serializeState === undefined)

/* ------------------------------------------------------------------ *
 * 2. Host payload normalization                                        *
 * ------------------------------------------------------------------ */
equal('normalizeRemoteState(junk) is empty', t.normalizeRemoteState(null), {
  hidden: [], purgedSessionIds: [], showHidden: false, legacyCleanupDone: false, trashRetentionDays: 30,
})
equal('normalizeRemoteState dedupes and validates ids', t.normalizeRemoteState({
  hidden: ['a', '', null, 7, 'a', 'b'],
  purgedSessionIds: ['s1', '', null, 's1', 's2'],
  showHidden: true, legacyCleanupDone: false,
}), { hidden: ['a', 'b'], purgedSessionIds: ['s1', 's2'], showHidden: true, legacyCleanupDone: false, trashRetentionDays: 30 })
equal('normalizeRemoteState keeps the cleanup flag', t.normalizeRemoteState({ legacyCleanupDone: true }).legacyCleanupDone, true)
equal('normalizeRemoteState tolerates a state without tombstones', t.normalizeRemoteState({ hidden: ['w1'] }).purgedSessionIds, [])

/* ------------------------------------------------------------------ *
 * 3. Snapshot projection                                               *
 * ------------------------------------------------------------------ */
const raw = {
  state: 'ready',
  items: [
    { workspaceId: 'w1', path: '/one', title: 'one', sessionIds: ['s1', 's2'] },
    { workspaceId: 'w2', path: '/two', title: 'two', sessionIds: ['s3'] },
  ],
  archivedSessionIds: ['s9'],
  pinnedSessionIds: ['s1', 's3'],
}
const projected = t.filterProjection(raw, new Set(['w1']))
equal('hidden workspace leaves items', projected.items.map((item) => item.workspaceId), ['w2'])
equal('hidden sessions join the view-only archive set', projected.archivedSessionIds, ['s9', 's1', 's2'])
equal('hidden sessions lose their pin', projected.pinnedSessionIds, ['s3'])
equal('nothing hidden returns the same snapshot object', t.filterProjection(raw, new Set()), raw)
equal('mergeArchived dedupes and keeps base order', t.mergeArchived(['a', 'b'], ['b', 'c']), ['a', 'b', 'c'])

/* ------------------------------------------------------------------ *
 * 4. Menu recognition (zh + en)                                        *
 * ------------------------------------------------------------------ */
equal('recognizes the shipped workspace menu (zh)', t.menuKindFromText('重命名删除工作区'), 'workspace')
equal('recognizes the shipped workspace menu (en)', t.menuKindFromText('RenameDelete workspace'), 'workspace')
equal('recognizes the DSH 0.4 workspace menu (zh)', t.menuKindFromText('编辑工作区…删除工作区'), 'workspace')
equal('recognizes the DSH 0.4 workspace menu (en)', t.menuKindFromText('Edit workspace…Delete workspace'), 'workspace')
equal('recognizes the shipped view options menu (zh)', t.menuKindFromText('分组方式按工作区'), 'viewOptions')
equal('recognizes the shipped view options menu (en)', t.menuKindFromText('Group byWorkspace'), 'viewOptions')
equal('unknown menu text is ignored', t.menuKindFromText('Copy Session ID'), null)

/* 4b. Hidden count in the View options label. */
{
  const fakeT = (key, vars) => key === 'viewOptions.showHiddenCount'
    ? `Show hidden workspaces (${vars.n})`
    : key
  equal('view options label carries the hidden count', t.showHiddenLabelText(fakeT, 3), 'Show hidden workspaces (3)')
  equal('view options label shows zero', t.showHiddenLabelText(fakeT, 0), 'Show hidden workspaces (0)')
}

/* ------------------------------------------------------------------ *
 * 5. In-memory store (no browser persistence)                          *
 * ------------------------------------------------------------------ */
{
  const store = t.createStore()
  const mutations = []
  const offSink = store.setMutationSink((mutation) => mutations.push(mutation))
  const before = store.getState()
  check('snapshot is referentially stable while unchanged', store.getState() === before)
  check('applyRemoteState marks the store ready', store.applyRemoteState({
    hidden: ['w1'], showHidden: false, legacyCleanupDone: false,
  }) === true && store.getState().ready === true)
  check('echoing the same state does not repaint', store.applyRemoteState({
    hidden: ['w1'], showHidden: false, legacyCleanupDone: false,
  }) === false)
  check('setHidden is optimistic', store.setHidden('w2', true) === true && store.isHidden('w2'))
  check('setHidden reports the mutation for the Host', mutations.length === 1
    && mutations[0].type === 'setHidden' && mutations[0].workspaceId === 'w2' && mutations[0].value === true)
  check('hiding closes the show-hidden switch and tells the Host', (() => {
    store.applyRemoteState({ hidden: ['w1', 'w2'], showHidden: true })
    const beforeCount = mutations.length
    store.setHidden('w3', true)
    const emitted = mutations.slice(beforeCount)
    return store.getState().showHidden === false
      && emitted.some((m) => m.type === 'setShowHidden' && m.value === false)
  })())
  check('setShowHidden reports the mutation', (() => {
    const beforeCount = mutations.length
    store.setShowHidden(true)
    return mutations.length === beforeCount + 1 && mutations[mutations.length - 1].type === 'setShowHidden'
  })())
  check('prune removes stale ids and tells the Host', (() => {
    store.applyRemoteState({ hidden: ['w1', 'w9'], showHidden: false })
    const beforeCount = mutations.length
    const changed = store.prune(new Set(['w1', 'w2', 'w3']))
    const last = mutations[mutations.length - 1]
    return changed === true && store.getState().hidden.size === 1
      && mutations.length === beforeCount + 1 && last.type === 'setHidden' && last.workspaceId === 'w9' && last.value === false
  })())
  offSink()
  check('sink deregistration stops forwarding', (() => {
    const beforeCount = mutations.length
    store.setHidden('w4', true)
    return mutations.length === beforeCount
  })())
}

/* ------------------------------------------------------------------ *
 * 6. Host bridge: bootstrap, increments, SSE, one-shot legacy cleanup  *
 * ------------------------------------------------------------------ */
{
  const localStorage = makeLocalStorage()
  const host = makeHost({ hidden: ['w1'], showHidden: false, legacyCleanupDone: false })
  const bridge = loadBundle({ localStorage, host })
  const store = bridge.exports.__test.createStore()
  const dispose = bridge.exports.__test.installSync({}, store, { warn: () => {} })
  await sleep(30)
  check('bootstrap fetched the state once', host.calls.state === 1)
  check('bootstrap applied the Host state', store.isHidden('w1'))
  check('legacy key removed exactly once', localStorage.removed.length === 1 && localStorage.removed[0] === LEGACY_STORAGE_KEY)
  check('legacy cleanup recorded on the Host', host.state.legacyCleanupDone === true
    && host.calls.mutate.some((m) => m.type === 'setLegacyCleanupDone'))
  check('browser state is never persisted', localStorage.written.length === 0)

  const source = host.FakeEventSource.instances[0]
  check('SSE stream connected', source !== undefined && source.url === STREAM_URL)
  source.onmessage({ data: JSON.stringify({ hidden: ['w2'], showHidden: true, legacyCleanupDone: true }) })
  check('SSE state applied to the store', store.isHidden('w2') && store.getState().showHidden === true && !store.isHidden('w1'))

  store.setHidden('w3', true)
  await sleep(30)
  check('local mutation sent as an increment', host.calls.mutate.some((m) => m.type === 'setHidden' && m.workspaceId === 'w3' && m.value === true))
  check('increments kept the pre-existing Host ids', host.state.hidden.includes('w1') && host.state.hidden.includes('w3'))
  check('legacy key was not touched again', localStorage.removed.length === 1)

  dispose()
  check('dispose closes the SSE stream', source.closed === true)
}

/* ------------------------------------------------------------------ *
 * 7. Full apply() with a fake Cordis context                           *
 * ------------------------------------------------------------------ */
{
  const localStorage = makeLocalStorage()
  const host = makeHost({ hidden: ['w1'], showHidden: false, legacyCleanupDone: false })
  const loadedApply = loadBundle({ localStorage, host })
  const model = {
    getSnapshot() { return raw },
    subscribe() { return () => {} },
  }
  const sessionsRaw = { phase: 'ready', ids: ['s1'], byId: { s1: { sessionId: 's1' } } }
  const sessionsModel = {
    getSnapshot() { return sessionsRaw },
    subscribe() { return () => {} },
  }
  const effects = []
  const registrations = []
  const dictionaries = []
  let statusSubscriptions = 0
  let statusUnsubscribes = 0
  const statusService = {
    getSnapshot() { return new Map() },
    subscribe() { statusSubscriptions += 1; return () => { statusUnsubscribes += 1 } },
  }
  const fakeCtx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => { if (typeof dispose === 'function') dispose() }
    },
    get(name) {
      if (name === 'workspaces') return { list: model }
      if (name === 'sessions') return { list: sessionsModel }
      return null
    },
    inject(deps, callback) {
      if (deps.includes('uiSession.sessionStatus')) {
        callback({
          uiSession: { sessionStatus: statusService },
          effect(fn, label) {
            const dispose = fn()
            effects.push({ label, dispose })
            return () => { if (typeof dispose === 'function') dispose() }
          },
        })
      }
      return () => {}
    },
    locale: {
      register(ns, dict) { dictionaries.push({ ns, dict }); return () => {} },
      bind(ns) {
        return (key) => {
          const dict = dictionaries.find((item) => item.ns === ns)?.dict
          const active = dict?.zh ?? dict?.en ?? {}
          return active[key] ?? key
        }
      },
    },
    slots: {
      inject(slotName, factory) {
        const result = factory()
        return () => { if (typeof result?.dispose === 'function') result.dispose() }
      },
      register(options, Component) {
        registrations.push({ options, Component })
        return { dispose() {} }
      },
    },
    logger: { warn() {} },
  }
  loadedApply.exports.apply(fakeCtx)
  await sleep(40)
  check('apply registers the namespace dictionary', dictionaries.length === 1
    && dictionaries[0].ns === 'dsh-enhancer' && dictionaries[0].dict.zh && dictionaries[0].dict.en)
  check('apply subscribes to the shipped reading table once', statusSubscriptions === 1)
  check('apply registers the five trash slots', (() => {
    const names = registrations.map((item) => item.options && item.options.name).sort()
    return names.join(',') === 'plugins.tab,shell.overlay,shell.overlay,sidebar.footer.action,sidebar.workspaces.session.menu.item'
  })(), JSON.stringify(registrations.map((item) => item.options && item.options.name)))
  check('Host state is projected onto the sidebar model', model.getSnapshot().items.length === 1
    && model.getSnapshot().items[0].workspaceId === 'w2')
  check('apply injects exactly one stylesheet', loadedApply.document.getElementById('dsh-enhancer/style') !== null)
  check('apply removed the legacy key once', localStorage.removed.length === 1 && localStorage.removed[0] === LEGACY_STORAGE_KEY)
  check('apply never wrote localStorage', localStorage.written.length === 0)

  for (const effect of effects) {
    if (typeof effect.dispose === 'function') effect.dispose()
  }
  check('effect disposal unsubscribes from the reading table', statusUnsubscribes === 1)
  check('effect disposal restores the raw model', model.getSnapshot() === raw)
  check('effect disposal removes the stylesheet', loadedApply.document.getElementById('dsh-enhancer/style') === null)
  check('store.dispose effect is registered last', effects.map((e) => e.label).includes('dsh-enhancer: store'))
}

/* 7a. The base plugin loads even when the optional reading table never appears. */
{
  const host = makeHost()
  const loadedNoStatus = loadBundle({ host })
  const wsModel = { getSnapshot() { return { phase: 'ready', state: 'idle', items: [], archivedSessionIds: [], pinnedSessionIds: [] } }, subscribe() { return () => {} } }
  const sessionsModel = { getSnapshot() { return { phase: 'ready', ids: [], byId: {} } }, subscribe() { return () => {} } }
  const effects = []
  const registrations = []
  let injectCalls = 0
  const ctxNoStatus = {
    effect(fn, label) { const dispose = fn(); effects.push(dispose); return () => { if (typeof dispose === 'function') dispose() } },
    get(name) {
      if (name === 'workspaces') return { list: wsModel }
      if (name === 'sessions') return { list: sessionsModel }
      return null
    },
    inject() { injectCalls += 1; return () => {} },
    locale: { register() { return () => {} }, bind() { return (key) => key } },
    slots: {
      inject(slotName, factory) { const result = factory(); return () => { if (typeof result?.dispose === 'function') result.dispose() } },
      register(options) { registrations.push(options && options.name); return { dispose() {} } },
    },
  }
  loadedNoStatus.exports.apply(ctxNoStatus)
  await sleep(20)
  check('missing reading services do not block the base plugin or its slots',
    injectCalls === 1 && registrations.length === 5 && registrations.includes('sidebar.workspaces.session.menu.item'))
  for (const dispose of effects) { if (typeof dispose === 'function') dispose() }
}

/* ------------------------------------------------------------------ *
 * 7b. DSH 0.3.0 client API compatibility (rc.2 contract, re-verified on rc.3)                          *
 * ------------------------------------------------------------------ */
{
  // 0.3.0-rc.2 exposes a ready Workspace baseline as { phase: 'ready', state: 'idle' }.
  const host = makeHost({ hidden: ['w-gone', 'w1'], legacyCleanupDone: true })
  const bridge = loadBundle({ host })
  const test = bridge.exports.__test
  const store = test.createStore()
  store.applyRemoteState({ hidden: ['w-gone', 'w1'], showHidden: false, legacyCleanupDone: true })
  const snapshot = {
    phase: 'ready', state: 'idle', items: [{ workspaceId: 'w1', path: '/one', title: 'one', sessionIds: [] }],
    archivedSessionIds: [], pinnedSessionIds: [],
  }
  const model = { getSnapshot() { return snapshot }, subscribe() { return () => {} } }
  let pruneCalls = 0
  const originalPrune = store.prune
  store.prune = (valid) => { pruneCalls += 1; return originalPrune(valid) }
  const originalGetSnapshot = model.getSnapshot
  const dispose = test.installWorkspaceProjection(
    { get: (name) => (name === 'workspaces' ? { list: model } : null) }, store, { warn() {} },
  )
  check('0.3 snapshot getSnapshot is wrapped', model.getSnapshot !== originalGetSnapshot)
  model.getSnapshot()
  await sleep(10)
  check('a ready 0.3 Workspace baseline prunes stale hidden ids', pruneCalls === 1
    && !store.isHidden('w-gone') && store.isHidden('w1'))
  dispose()

  const pendingStore = test.createStore()
  pendingStore.applyRemoteState({ hidden: ['w1'], legacyCleanupDone: true })
  const pendingModel = {
    getSnapshot() { return { phase: 'pending', state: 'loading', items: [], archivedSessionIds: [], pinnedSessionIds: [] } },
    subscribe() { return () => {} },
  }
  const disposePending = test.installWorkspaceProjection(
    { get: (name) => (name === 'workspaces' ? { list: pendingModel } : null) }, pendingStore, { warn() {} },
  )
  pendingModel.getSnapshot()
  await sleep(10)
  check('a pending 0.3 Workspace baseline never prunes hidden ids', pendingStore.isHidden('w1'))
  disposePending()

  let refreshCalls = 0
  let legacyCalls = 0
  const refreshResult = test.refreshClientSessions({
    refresh() { refreshCalls += 1; return Promise.resolve('fresh') },
    refreshList() { legacyCalls += 1; return Promise.resolve('legacy') },
  })
  check('the 0.3 sessions.refresh() is preferred', refreshCalls === 1 && legacyCalls === 0
    && (await refreshResult) === 'fresh')
  const legacyResult = test.refreshClientSessions({
    refreshList() { legacyCalls += 1; return Promise.resolve('legacy') },
  })
  check('the old refreshList() name remains a fallback', legacyCalls === 1 && (await legacyResult) === 'legacy')
  check('a missing sessions service is a no-op', test.refreshClientSessions(null) === null)

  let freshCalls = 0
  let releaseStale
  const stalePull = new Promise((resolve) => { releaseStale = resolve })
  const freshResult = test.refreshClientSessionsFresh({
    refresh() {
      freshCalls += 1
      return freshCalls === 1 ? stalePull : Promise.resolve('post-mutation')
    },
  })
  await sleep(10)
  check('a fresh refresh waits for the in-flight pull before starting another', freshCalls === 1)
  releaseStale('stale')
  check('the second pull starts only after the first settles and wins',
    (await freshResult) === 'post-mutation' && freshCalls === 2)

  let rejectedCalls = 0
  const afterReject = await test.refreshClientSessionsFresh({
    refresh() {
      rejectedCalls += 1
      return rejectedCalls === 1 ? Promise.reject(new Error('stale failure')) : Promise.resolve('recovered')
    },
  })
  check('a failed first pull still gets a fresh post-mutation retry', rejectedCalls === 2 && afterReject === 'recovered')
  check('fresh refresh is a no-op without a refresh-capable service', test.refreshClientSessionsFresh(null) === null)
}

/* ------------------------------------------------------------------ *
 * 8. Workspace menu DOM: Open folder + Hide                            *
 * ------------------------------------------------------------------ */
{
  const ZH = {
    'menu.openFolder': '打开文件夹',
    'menu.openFolderMissing': '目录不存在',
    'menu.openFolderFailed': '打开失败',
    'menu.hide': '隐藏工作区',
    'menu.unhide': '取消隐藏工作区',
    'menu.select': '多选会话',
  }
  const translate = () => (key) => ZH[key] ?? key
  let openStatus = 200
  const host = makeHost({
    openResponse: () => (openStatus === 200
      ? { status: 200, body: { ok: true, path: '/Users/adam/projects/demo' } }
      : { status: 409, body: { ok: false, error: 'missing-dir' } }),
  })
  const bridge = loadBundle({ host })
  const test = bridge.exports.__test
  const store = test.createStore()
  const menu = makeWorkspaceMenu()
  const documentStub = makeMenuDocument(menu)
  const win = {
    fetch: host.fetchFn,
    MutationObserver: undefined,
    KeyboardEvent: class { constructor(type, init) { this.type = type; this.key = init?.key } },
  }
  const dispose = test.installDomBridge(documentStub, win, store, translate, { warn() {} })

  // Press the row menu trigger, then let the scheduled scan run.
  const row = makeRichElement('div')
  row.setAttribute('data-row-key', 'workspace:w1')
  row.closest = (selector) => (selector === '[data-row-key^="workspace:"]' ? row : null)
  documentStub.emit('pointerdown', { target: row })
  store.applyRemoteState({ hidden: [], showHidden: false, legacyCleanupDone: false })
  await sleep(10)

  const entries = menu.children.filter((child) => child.getAttribute('data-dsh-enh-item') !== null)
  equal('the workspace menu gains the multi-select entry',
    entries.map((entry) => entry.getAttribute('data-dsh-enh-kind')), ['open', 'hide', 'select'])
  const openEntry = entries[0]
  const hideEntry = entries[1]
  const selectEntry = entries[2]
  const openButton = openEntry.children[0]
  const openLabel = openButton.children[1]
  equal('the open entry uses the localized copy', openLabel.textContent, '打开文件夹')
  equal('the hide entry uses the localized copy', hideEntry.children[0].children[1].textContent, '隐藏工作区')
  equal('the select entry uses the localized copy', selectEntry.children[0].children[1].textContent, '多选会话')

  openButton.click()
  await sleep(10)
  equal('open asks the Host with the workspace id only', host.calls.open, [{ workspaceId: 'w1' }])
  check('a successful open keeps the normal label', openLabel.textContent === '打开文件夹', openLabel.textContent)

  openStatus = 409
  openButton.click()
  await sleep(10)
  check('a missing folder is reported on the entry', openLabel.textContent === '目录不存在', openLabel.textContent)
  equal('both clicks carried the workspace id', host.calls.open.map((call) => call.workspaceId), ['w1', 'w1'])

  hideEntry.children[0].click()
  check('the hide entry toggles the hidden set', store.isHidden('w1') === true)
  dispose()
}

/* ------------------------------------------------------------------ *
 * 9. Session trash: controller, dialog and panel                      *
 * ------------------------------------------------------------------ */
{
  const DICT = {
    'menu.trash': '移到回收站',
    'dialog.trashTitle': '移到回收站',
    'dialog.trashBody': '将「{name}」移到回收站？会话不会立即删除，可在「设置 → 插件 → 回收站」里恢复；超过 {days} 天会自动彻底删除。',
    'dialog.batchTitle': '删除所选会话',
    'dialog.batchBody': '将选中的 {n} 个会话移到回收站？会话不会立即删除，可在「设置 → 插件 → 回收站」里恢复；超过 {days} 天会自动彻底删除。',
    'dialog.trashConfirm': '移到回收站',
    'dialog.trashOnlyParent': '只删当前会话',
    'dialog.trashWithChildren': '连同 {n} 个子会话',
    'dialog.childrenAsk': '这个会话有 {n} 个子会话。',
    'dialog.running': '「{name}」正在运行，无法删除。',
    'dialog.inspecting': '正在检查会话…',
    'dialog.purgeTitle': '永久删除',
    'dialog.purgeBody': '永久删除选中的 {n} 个会话？',
    'dialog.purgeConfirm': '永久删除',
    'dialog.emptyTitle': '清空回收站',
    'dialog.emptyBody': '清空全部 {n} 项？',
    'dialog.emptyConfirm': '清空',
    'common.cancel': '取消',
    'common.close': '关闭',
    'common.untitled': '未命名会话',
    'common.noWorkspace': '无工作区',
    'trash.title': '回收站',
    'trash.hint': '删除的会话先放在这里，可在保留期内恢复。',
    'trash.empty': '回收站是空的。',
    'trash.predict': 'x',
    'trash.loading': '正在加载…',
    'trash.refresh': '刷新',
    'trash.selectAll': '全选',
    'trash.restore': '恢复',
    'trash.purge': '永久删除',
    'trash.emptyTrash': '清空回收站 ({n})',
    'trash.restoreCount': '恢复 ({n})',
    'trash.purgeCount': '永久删除 ({n})',
    'trash.workspace': '工作区：{name}',
    'trash.childrenCount': '含 {n} 个子会话',
    'trash.daysLeft': '还剩 {n} 天',
    'trash.expiringSoon': '即将自动删除',
    'retention.label': '回收站保留期',
    'retention.unit': '天',
    'retention.save': '保存',
    'retention.saving': '保存中…',
    'retention.hint': '移入回收站超过 {days} 天的项目会自动彻底删除，之后不再保留。',
    'retention.dirty': '保存后生效',
    'retention.invalid': '请输入大于 0 的整数天数。',
    'error.retention-invalid': '请输入大于 0 的整数天数',
    'diagnostics.title': '兼容性诊断（已验证目标 DSH 0.4.0-alpha.1）',
    'diagnostics.hint': '以下功能或注入点未在当前 DSH 中命中，其余功能继续运行：',
    'time.justNow': '刚刚',
    'time.minutesAgo': '{n} 分钟前',
    'time.hoursAgo': '{n} 小时前',
    'time.daysAgo': '{n} 天前',
  }
  const translate = (key, vars) => {
    const value = DICT[key] ?? key
    if (vars === undefined) return value
    return value.replace(/\{(\w+)\}/g, (match, name) => (vars[name] === undefined ? match : String(vars[name])))
  }
  const host = makeHost()
  const bridge = loadBundle({ host })
  const test = bridge.exports.__test
  const store = test.createTrashStore()
  const sessionRefreshes = { count: 0 }
  const restoredChecks = []
  const ui = test.createTrashController(store, () => translate, {
    refreshSessions: () => { sessionRefreshes.count += 1 },
    ensureSessions: (ids) => { restoredChecks.push(ids.slice()) },
  })

  check('the trash store starts empty', store.getSnapshot().entries.length === 0
    && store.getSnapshot().dialog === null)

  ui.beginDelete('sess-1', 'hello')
  check('beginDelete opens a loading dialog', store.getSnapshot().dialog !== null
    && store.getSnapshot().dialog.loading === true)
  await sleep(20)
  const inspected = store.getSnapshot().dialog
  equal('the inspect answer is applied', inspected.inspect !== null && inspected.inspect.running, false)
  equal('inspect was requested once', host.trash.calls.filter((call) => call.startsWith('inspect:')), ['inspect:sess-1'])

  host.trash.inspector = { exists: true, running: true, title: 'busy', workspaceTitle: 'W', children: [] }
  ui.beginDelete('sess-busy', 'busy')
  await sleep(20)
  const runningTree = test.TrashDialog({ ui: ui, t: translate })
  check('a running session renders the blocked copy',
    JSON.stringify(runningTree).includes('正在运行，无法删除'),
    JSON.stringify(runningTree).slice(0, 120))

  host.trash.inspector = { exists: true, running: false, title: 'hello', workspaceTitle: 'W', children: [] }
  ui.beginDelete('sess-1', 'hello')
  await sleep(20)
  const confirmTree = test.TrashDialog({ ui: ui, t: translate })
  check('a deletable session renders the confirmation buttons',
    JSON.stringify(confirmTree).includes('移到回收站'))
  ui.confirmDelete(false)
  await sleep(20)
  check('confirmDelete closes the dialog', store.getSnapshot().dialog === null)
  equal('confirmDelete sent the move request',
    host.trash.calls.filter((call) => call.startsWith('move:')), ['move:sess-1:false'])

  host.trash.inspector = { exists: true, running: false, title: 'parent', workspaceTitle: 'W', children: [{ sessionId: 'c1', title: 'child' }] }
  ui.beginDelete('sess-parent', 'parent')
  await sleep(20)
  const cascadeTree = test.TrashDialog({ ui: ui, t: translate })
  check('a session with children offers both choices',
    JSON.stringify(cascadeTree).includes('只删当前会话')
      && JSON.stringify(cascadeTree).includes('连同 1 个子会话'))
  ui.confirmDelete(true)
  await sleep(20)
  equal('the cascade choice is forwarded',
    host.trash.calls.filter((call) => call.startsWith('move:sess-parent')), ['move:sess-parent:true'])

  host.trash.entries = [
    { entryId: 'e1', sessionId: 's1', title: 'Alpha', workspaceTitle: 'W', deletedAt: new Date().toISOString(), sizeBytes: 2048 },
    { entryId: 'e2', sessionId: 's2', title: 'Child', parentEntryId: 'e1' },
  ]
  ui.loadTrash()
  await sleep(20)
  equal('loadTrash stores every entry', store.getSnapshot().entries.length, 2)
  const panelTree = test.TrashPanel({ ui: ui, t: translate })
  const panelJson = JSON.stringify(panelTree)
  check('the panel renders the root entry', panelJson.includes('Alpha'))
  check('the panel does not list a cascaded child as a root row', !panelJson.includes('"Child"'))
  const panelChildren = Array.isArray(panelTree.children) ? panelTree.children.filter(Boolean) : []
  const listNode = panelChildren.find((child) => child.props && child.props.className === 'dsh-enh-trash-list')
  const footNode = panelChildren.find((child) => child.props && child.props.className === 'dsh-enh-trash-foot')
  check('the trash list lives in its own scroll container, not in the shrinking modal panel itself',
    listNode !== undefined && JSON.stringify(listNode).includes('Alpha') && !JSON.stringify(listNode).includes('清空回收站'))
  check('the empty-trash footer is a separate direct sibling of the scrollable list',
    footNode !== undefined && JSON.stringify(footNode).includes('清空回收站')
      && panelTree.children.includes(listNode) && panelTree.children.includes(footNode)
      && panelTree.children.indexOf(footNode) === panelTree.children.indexOf(listNode) + 1)

  ui.toggleSelect('e1')
  equal('toggleSelect selects one entry', store.getSnapshot().selected, ['e1'])
  ui.toggleSelect('e1')
  equal('toggleSelect deselects it again', store.getSnapshot().selected, [])
  ui.selectAll(['e1'])
  equal('selectAll selects every root', store.getSnapshot().selected, ['e1'])

  const refreshesBeforeRestore = sessionRefreshes.count
  ui.restoreSelected()
  await sleep(20)
  equal('restore sends the selected entry ids',
    host.trash.calls.filter((call) => call.startsWith('restore:')), ['restore:e1'])
  equal('restore clears the selection', store.getSnapshot().selected, [])
  equal('restore asks the sessions model to re-pull', sessionRefreshes.count, refreshesBeforeRestore + 1)
  equal('restore asks for a post-restore verification', restoredChecks, [['s-e1']])

  ui.toggleSelect('e1')
  ui.askPurge()
  check('askPurge opens the purge dialog', store.getSnapshot().dialog !== null
    && store.getSnapshot().dialog.type === 'purge')
  ui.confirmPurge()
  await sleep(20)
  equal('purge sends the selected entry ids',
    host.trash.calls.filter((call) => call.startsWith('purge:')), ['purge:e1'])
  check('purge closes the dialog', store.getSnapshot().dialog === null)

  ui.askEmpty()
  check('askEmpty opens the empty dialog', store.getSnapshot().dialog !== null
    && store.getSnapshot().dialog.type === 'empty')
  ui.confirmEmpty()
  await sleep(20)
  check('empty was requested', host.trash.calls.includes('empty'))

  let menuClosed = false
  const menuItem = test.TrashMenuItem({
    sessionId: 'sess-1',
    displayTitle: 'hello',
    ui: ui,
    t: translate,
    closeMenu: () => { menuClosed = true },
  })
  check('the menu item renders a menuitem button', menuItem.type === 'button' && menuItem.props.role === 'menuitem')
  check('the menu item carries the localized label', JSON.stringify(menuItem).includes('移到回收站'))
  check('the move-to-trash menu item paints its button, icon and label with the danger role',
    menuItem.props.className.includes('dsh-enh-menu-item-danger')
      && menuItem.children[0].props.className.includes('dsh-enh-menu-danger-color')
      && menuItem.children[1].props.className.includes('dsh-enh-menu-danger-color'))
  menuItem.props.onClick({ preventDefault: () => {}, stopPropagation: () => {} })
  await sleep(20)
  check('clicking the menu item asks the Host to inspect', host.trash.calls.includes('inspect:sess-1'))
  check('clicking the menu item closes the menu', menuClosed === true)
  ui.closeDialog()

  // Sidebar foot entry + floating panel.
  ui.togglePanel()
  check('togglePanel opens the trash panel', store.getSnapshot().panelOpen === true)
  await sleep(20)
  const panelOverlay = test.TrashPanelOverlay({ ui: ui, t: translate })
  check('the panel overlay renders the modal shell',
    JSON.stringify(panelOverlay).includes('dsh-enh-trash-modal'))
  const panelBody = test.TrashPanel({ ui: ui, t: translate })
  check('the trash panel renders the root entry', JSON.stringify(panelBody).includes('Alpha'))
  store.set({ notice: 'noticeHidden' })
  const panelWithNotice = test.TrashPanel({ ui: ui, t: translate })
  check('the trash panel renders the restore notice',
    JSON.stringify(panelWithNotice).includes('trash.noticeHidden'))
  ui.dismissNotice()
  check('dismissNotice clears the notice', store.getSnapshot().notice === '')
  const footerButton = test.TrashSidebarButton({ ui: ui, t: translate })
  check('the footer entry renders a pressed button', footerButton.type === 'button'
    && footerButton.props['aria-pressed'] === 'true'
    && footerButton.props.className === 'dsh-enh-footer-button')
  ui.togglePanel()
  check('togglePanel closes the trash panel', store.getSnapshot().panelOpen === false)
  check('the closed panel renders nothing', test.TrashPanelOverlay({ ui: ui, t: translate }) === null)

  equal('formatBytes renders bytes', test.formatBytes(512), '512 B')
  equal('formatBytes renders kilobytes', test.formatBytes(2048), '2.0 KB')
  equal('formatBytes renders megabytes', test.formatBytes(3 * 1024 * 1024), '3.0 MB')
  equal('relativeTimeText renders just now', test.relativeTimeText(translate, new Date().toISOString()), '刚刚')
  equal('relativeTimeText renders minutes',
    test.relativeTimeText(translate, new Date(Date.now() - 5 * 60 * 1000).toISOString()), '5 分钟前')

  // R. Trash retention: default 30 days, explanations, countdown, save, validation.
  equal('normalizeRetentionDays falls back to 30 for invalid values',
    [test.normalizeRetentionDays(undefined), test.normalizeRetentionDays(0), test.normalizeRetentionDays(7.5), test.normalizeRetentionDays('7'), test.normalizeRetentionDays(1), test.normalizeRetentionDays(30)],
    [30, 30, 30, 30, 1, 30])
  const fixedNow = Date.parse('2026-12-17T00:00:00.000Z')
  equal('retentionRemainingDays rounds up whole days left',
    [test.retentionRemainingDays(new Date(fixedNow - 29.5 * 86400000).toISOString(), 30, fixedNow),
      test.retentionRemainingDays(new Date(fixedNow).toISOString(), 30, fixedNow),
      test.retentionRemainingDays(new Date(fixedNow - 31 * 86400000).toISOString(), 30, fixedNow),
      test.retentionRemainingDays('not-a-date', 30, fixedNow)],
    [1, 30, 0, null])
  equal('the trash store reports the Host retention after loading', store.getSnapshot().retentionDays, 30)
  const defaultSetting = test.RetentionSetting({ ui: ui, t: translate, days: 30, saving: false, error: '' })
  const defaultSettingJson = JSON.stringify(defaultSetting)
  check('the retention control shows the default 30 days and an adjacent permanent-delete explanation',
    defaultSettingJson.includes('回收站保留期') && defaultSettingJson.includes('"value":"30"')
      && defaultSettingJson.includes('移入回收站超过 30 天的项目会自动彻底删除，之后不再保留。'))
  const hintNode = defaultSetting.children.find((child) => child !== null && child.props !== undefined && child.props.className === 'dsh-enh-retention-hint')
  check('the explanation is a permanent hint below the input row, not conditional on an error',
    hintNode !== undefined && hintNode.children.includes('移入回收站超过 30 天的项目会自动彻底删除，之后不再保留。'))
  const recentEntry = { entryId: 'e-recent', sessionId: 's-recent', title: 'Recent', workspaceTitle: 'W', deletedAt: new Date().toISOString(), sizeBytes: 10 }
  const row30 = test.TrashRow({ entry: recentEntry, t: translate, selected: false, disabled: false, retentionDays: 30, onToggle: function () {} })
  check('a fresh trash row shows its remaining days', JSON.stringify(row30).includes('还剩 30 天'))
  const rowOld = test.TrashRow({ entry: Object.assign({}, recentEntry, { deletedAt: '2020-01-01T00:00:00.000Z' }), t: translate, selected: false, disabled: false, retentionDays: 30, onToggle: function () {} })
  check('an overdue row that is awaiting the sweep says it is about to be deleted', JSON.stringify(rowOld).includes('即将自动删除'))
  const rowUndated = test.TrashRow({ entry: Object.assign({}, recentEntry, { deletedAt: undefined }), t: translate, selected: false, disabled: false, retentionDays: 30, onToggle: function () {} })
  check('a row without a readable date shows no countdown', !JSON.stringify(rowUndated).includes('还剩') && !JSON.stringify(rowUndated).includes('即将自动删除'))

  host.trash.inspector = { exists: true, running: false, title: 'hello', workspaceTitle: 'W', children: [] }
  ui.beginDelete('sess-1', 'hello')
  await sleep(20)
  check('the move-to-trash confirmation mentions the 30-day automatic permanent deletion',
    JSON.stringify(test.TrashDialog({ ui: ui, t: translate })).includes('超过 30 天会自动彻底删除。'))
  ui.closeDialog()
  host.trash.inspector = null

  const beforeSaveMutations = host.calls.mutate.length
  const saved7 = await ui.setRetentionDays(7)
  await sleep(20)
  check('saving a new retention sends the mutation and stores the Host value', saved7 === true
    && JSON.stringify(host.calls.mutate[beforeSaveMutations]) === JSON.stringify({ type: 'setTrashRetentionDays', days: 7 })
    && host.state.trashRetentionDays === 7 && store.getSnapshot().retentionDays === 7 && store.getSnapshot().retentionError === '')
  const setting7 = JSON.stringify(test.RetentionSetting({ ui: ui, t: translate, days: store.getSnapshot().retentionDays, saving: false, error: store.getSnapshot().retentionError }))
  check('the explanation updates immediately to the saved 7-day retention', setting7.includes('移入回收站超过 7 天的项目会自动彻底删除，之后不再保留。'))
  const row7 = test.TrashRow({ entry: recentEntry, t: translate, selected: false, disabled: false, retentionDays: 7, onToggle: function () {} })
  check('row countdowns follow the new retention', JSON.stringify(row7).includes('还剩 7 天'))
  const mutationsBeforeInvalid = host.calls.mutate.length
  check('an invalid retention is rejected without touching the Host',
    (await ui.setRetentionDays(0)) === false && (await ui.setRetentionDays(1.5)) === false && (await ui.setRetentionDays(40000)) === false
      && host.calls.mutate.length === mutationsBeforeInvalid && store.getSnapshot().retentionDays === 7)
  check('the invalid state surfaces a readable error under the control', store.getSnapshot().retentionError === 'retention-invalid'
    && JSON.stringify(test.RetentionSetting({ ui: ui, t: translate, days: 7, saving: false, error: store.getSnapshot().retentionError })).includes('请输入大于 0 的整数天数'))
  const savedAgain = await ui.setRetentionDays(10)
  await sleep(20)
  check('a valid save clears the previous validation error', savedAgain === true && store.getSnapshot().retentionError === '' && store.getSnapshot().retentionDays === 10 && host.state.trashRetentionDays === 10)
  const mutationsBeforeSame = host.calls.mutate.length
  check('saving the already effective value does not send another mutation', (await ui.setRetentionDays(10)) === true && host.calls.mutate.length === mutationsBeforeSame)
  const freshPanel = test.TrashPanel({ ui: ui, t: translate })
  const retentionChild = freshPanel.children.find((child) => child !== null && child !== undefined && child.props !== undefined && typeof child.props.days === 'number' && child.props.ui === ui)
  check('the plugins page trash panel renders the retention control with the effective days',
    retentionChild !== undefined && retentionChild.props.days === 10 && retentionChild.props.saving === false)

  ui.noteDiagnostic('slots 不可用：会话回收站 UI 未启用 / slots unavailable; trash UI is off')
  const diagPanel = JSON.stringify(test.TrashPanel({ ui: ui, t: translate }))
  check('the trash panel shows captured compatibility diagnostics with the verified DSH target',
    diagPanel.includes('兼容性诊断（已验证目标 DSH 0.4.0-alpha.1）') && diagPanel.includes('slots 不可用：会话回收站 UI 未启用'))
  ui.noteDiagnostic('slots 不可用：会话回收站 UI 未启用 / slots unavailable; trash UI is off')
  check('duplicate compatibility diagnostics are deduplicated', ui.getDiagnostics().length === 1)
}

/* ------------------------------------------------------------------ *
 * 10. Trash projection over sessions.list                             *
 * ------------------------------------------------------------------ */
{
  const raw = {
    phase: 'ready',
    ids: ['s1', 's2', 's3'],
    byId: { s1: { sessionId: 's1' }, s2: { sessionId: 's2' }, s3: { sessionId: 's3' } },
  }
  const listeners = []
  const model = {
    getSnapshot() { return raw },
    subscribe(listener) { listeners.push(listener); return () => {} },
  }
  const trashStore = t.createTrashStore()
  const dispose = t.installTrashProjection(
    { get: (name) => (name === 'sessions' ? { list: model } : null) },
    trashStore,
    { warn() {} },
  )
  check('an empty trash returns the raw snapshot', model.getSnapshot() === raw)
  trashStore.set({ entries: [{ entryId: 'e1', sessionId: 's2' }] })
  const filtered = model.getSnapshot()
  equal('a trashed session leaves the id list', filtered.ids, ['s1', 's3'])
  equal('a trashed session leaves byId', Object.keys(filtered.byId), ['s1', 's3'])
  check('the raw snapshot object is never mutated', raw.ids.length === 3 && Object.keys(raw.byId).length === 3)
  check('the filtered snapshot is cached while unchanged', model.getSnapshot() === filtered)
  let notified = 0
  const off = model.subscribe(() => { notified += 1 })
  trashStore.set({ entries: [] })
  check('the trash store notifies model subscribers', notified === 1)
  equal('clearing the trash restores the raw snapshot', model.getSnapshot(), raw)
  off()
  dispose()
  check('dispose restores the original model', model.getSnapshot() === raw)
}

/* ------------------------------------------------------------------ *
 * 10b. Durable tombstones for permanently-deleted live sessions        *
 * ------------------------------------------------------------------ */
{
  const store = t.createStore()
  const mutations = []
  const offSink = store.setMutationSink((mutation) => { mutations.push(mutation) })
  const stateListeners = []
  const offState = store.subscribe(() => { stateListeners.push(1) })
  check('a fresh store carries no tombstones', store.purgedIds().length === 0 && store.isPurged('g1') === false)
  check('addPurged dedupes ids, notifies and emits one incremental mutation',
    store.addPurged(['g1', '', 'g1', 'g2']) === true
      && JSON.stringify(store.purgedIds()) === JSON.stringify(['g1', 'g2'])
      && JSON.stringify(mutations[0]) === JSON.stringify({ type: 'addPurgedSessions', sessionIds: ['g1', 'g2'] })
      && stateListeners.length === 1)
  check('adding an already-purged id is a no-op', store.addPurged(['g1']) === false && mutations.length === 1)
  check('remote state replaces tombstones authoritatively',
    store.applyRemoteState({ hidden: [], purgedSessionIds: ['g2', 'g3'], showHidden: false, legacyCleanupDone: false }) === true
      && JSON.stringify(store.purgedIds()) === JSON.stringify(['g2', 'g3']))
  check('an identical remote state does not repaint', store.applyRemoteState({
    hidden: [], purgedSessionIds: ['g2', 'g3'], showHidden: false, legacyCleanupDone: false,
  }) === false)
  check('removePurged emits one incremental mutation',
    store.removePurged(['g2', 'missing']) === true
      && JSON.stringify(store.purgedIds()) === JSON.stringify(['g3'])
      && JSON.stringify(mutations[mutations.length - 1]) === JSON.stringify({ type: 'removePurgedSessions', sessionIds: ['g2'] }))
  offSink()
  offState()

  let raw = {
    phase: 'ready',
    ids: ['s-live', 's-keep'],
    byId: { 's-live': { sessionId: 's-live' }, 's-keep': { sessionId: 's-keep' } },
  }
  let modelNotified = 0
  const model = {
    getSnapshot() { return raw },
    subscribe() { return () => {} },
  }
  const trashStore = t.createTrashStore()
  const ghostStore = t.createStore()
  const dispose = t.installTrashProjection(
    { get: (name) => (name === 'sessions' ? { list: model } : null) },
    trashStore,
    { warn() {}, purgedStore: ghostStore },
  )
  trashStore.set({ entries: [{ entryId: 'e1', sessionId: 's-live' }] })
  equal('a trashed live session is hidden while its trash entry exists', model.getSnapshot().ids, ['s-keep'])
  trashStore.set({ entries: [] })
  equal('clearing trash without a tombstone re-exposes the live Host ghost', model.getSnapshot().ids, ['s-live', 's-keep'])
  const offNotify = model.subscribe(() => { modelNotified += 1 })
  ghostStore.addPurged(['s-live'])
  equal('a durable tombstone hides the ghost even after the trash entry is gone', model.getSnapshot().ids, ['s-keep'])
  check('tombstone changes reach sessions.list subscribers', modelNotified === 1)
  offNotify()
  raw = {
    phase: 'ready',
    ids: ['s-live', 's-keep', 's-new'],
    byId: {
      's-live': { sessionId: 's-live' },
      's-keep': { sessionId: 's-keep' },
      's-new': { sessionId: 's-new' },
    },
  }
  equal('a fresh raw snapshot after refresh is still filtered by the tombstone', model.getSnapshot().ids, ['s-keep', 's-new'])
  ghostStore.removePurged(['s-live'])
  equal('clearing a tombstone lets an intentionally restored/reused session show again',
    model.getSnapshot().ids, ['s-live', 's-keep', 's-new'])
  dispose()
  check('dispose restores the raw sessions model', model.getSnapshot() === raw)
}

/* ------------------------------------------------------------------ *
 * 11. Workspace multi-select: state, menu, rows, locking and badge     *
 * ------------------------------------------------------------------ */
const MS_DICT = {
  'menu.openFolder': '打开文件夹',
  'menu.hide': '隐藏工作区',
  'menu.unhide': '取消隐藏工作区',
  'menu.select': '多选会话',
  'menu.bulkDelete': '删除所选({n})会话',
  'menu.cancelSelect': '取消多选会话',
  'menu.selectAllInWorkspace': '全选本工作区',
  'menu.selectArchived': '只选已归档',
  'selection.badge': '多选模式',
  'selection.selectSession': '选择「{name}」',
  'wsStatus.group': '工作区状态',
  'wsStatus.waitingTitle': '等待你处理：{n} 个会话（审批 {approval}、计划确认 {planReview}、回答 {question}）',
  'wsStatus.running': '运行中：{n} 个会话',
  'wsStatus.failedUnread': '失败未读：{n} 个会话',
  'wsStatus.successUnread': '成功未读：{n} 个会话',
  'common.untitled': '未命名会话',
  'common.cancel': '取消',
  'common.close': '关闭',
  'dialog.inspecting': '正在检查会话…',
  'dialog.batchTitle': '删除所选会话',
  'dialog.batchBody': '将选中的 {n} 个会话移到回收站？',
  'dialog.batchChildrenAsk': '其中 {n} 个所选会话有子会话。',
  'dialog.batchOnlySelected': '仅删除所选 {n} 个会话',
  'dialog.batchWithChildren': '连同子会话一起删除',
  'dialog.batchConfirm': '移到回收站',
  'dialog.batchBack': '返回选择',
  'dialog.batchBlocked': '以下会话现在不能删除：',
  'dialog.batchChildRunning': '子会话「{name}」正在运行，无法连同删除',
  'dialog.batchPartial': '已删除 {succeeded} 个所选会话，{failed} 个失败；失败的会话仍保持选中。',
  'error.session-running': '会话正在运行，无法删除',
  'error.child-running': '有子会话正在运行，无法删除',
  'error.session-not-found': '会话不存在',
  'error.session-file-not-found': '找不到会话文件',
  'error.inspect-failed': '检查会话失败',
  'error.request-failed': '请求失败',
  'error.trash-failed': '移到回收站失败',
}
const msTranslate = (key, vars) => {
  let value = MS_DICT[key] ?? key
  if (vars !== undefined) value = value.replace(/\{(\w+)\}/g, (match, name) => (vars[name] === undefined ? match : String(vars[name])))
  return value
}
{
  const store = t.createSelectionStore()
  let notifications = 0
  const off = store.subscribe(() => { notifications += 1 })
  check('selection starts inactive and empty', store.isActive() === false && store.count() === 0)
  check('enter activates the first workspace', store.enter('w1') === true && store.activeWorkspaceId() === 'w1')
  check('another workspace is refused while w1 is active', store.enter('w2') === false && store.activeWorkspaceId() === 'w1')
  store.toggle('s1')
  store.toggle('s2')
  equal('toggle selects session ids in insertion order', store.selectedIds(), ['s1', 's2'])
  check('count and has agree with the selected set', store.count() === 2 && store.has('s1') === true && store.has('s3') === false)
  store.toggle('s1')
  equal('toggling a selected id removes it', store.selectedIds(), ['s2'])
  store.toggle('s1')
  store.removeIds(['s1', 'missing'])
  equal('removeIds drops only selected ids', store.selectedIds(), ['s2'])
  check('exit clears workspace and selection', store.exit() === true && store.isActive() === false && store.count() === 0)
  check('w2 can enter after w1 exits', store.enter('w2') === true && store.activeWorkspaceId() === 'w2')
  check('a fresh selection is empty', store.count() === 0)
  check('subscriptions saw every mutation', notifications >= 8)
  off()
  store.dispose()
}
{
  const holder = { menu: null, workspaceRows: [], sessionRows: [] }
  const documentStub = (() => {
    const listeners = {}
    const body = makeRichElement('body')
    return {
      head: makeRichElement('head'), body, documentElement: makeRichElement('html'), activeElement: body,
      createElement(tag) { return makeRichElement(tag) },
      getElementById() { return null },
      addEventListener(type, listener) {
        if (listeners[type] === undefined) listeners[type] = []
        listeners[type].push(listener)
      },
      removeEventListener() {},
      querySelectorAll(selector) {
        if (selector === '[role="menu"]') return holder.menu === null ? [] : [holder.menu]
        if (selector === '[data-row-key^="workspace:"]') return holder.workspaceRows
        if (selector === '[data-row-key^="session:"]') return holder.sessionRows
        return []
      },
      emit(type, event) { for (const listener of listeners[type] ?? []) listener(event) },
    }
  })()
  const makeWorkspaceRow = (id) => {
    const row = makeRichElement('div')
    row.setAttribute('data-row-key', 'workspace:' + id)
    row.closest = (selector) => (selector === '[data-row-key^="workspace:"]' ? row : null)
    return row
  }
  const makeSessionRow = (id, titleText) => {
    const row = makeRichElement('div')
    row.setAttribute('data-row-key', 'session:' + id)
    const title = makeRichElement('span')
    title.textContent = titleText
    row.appendChild(title)
    row.addEventListener('click', () => { row.openCount = (row.openCount || 0) + 1 })
    return { row, title }
  }
  const ws1 = makeWorkspaceRow('w1')
  const ws2 = makeWorkspaceRow('w2')
  const s1 = makeSessionRow('s1', 'Alpha')
  const s2 = makeSessionRow('s2', 'Beta')
  const blank = makeSessionRow('blank1', '新会话')
  const s3 = makeSessionRow('s3', 'Gamma')
  const s4 = makeSessionRow('s4', 'Delta')
  const sArch = makeSessionRow('s-arch', 'Archived')
  holder.workspaceRows = [ws1, ws2]
  holder.sessionRows = [s1.row, s2.row, blank.row, s3.row, s4.row, sArch.row]
  const wsSessions = { w1: ['s1', 's2', 'blank1', 's-arch'], w2: ['s3', 's4'] }
  const sessionInfo = {
    s1: { blank: false, title: 'Alpha' }, s2: { blank: false, title: 'Beta' }, blank1: { blank: true, title: '' },
    s3: { blank: false, title: 'Gamma' }, s4: { blank: false, title: 'Delta' }, 's-arch': { blank: false, title: 'Archived' },
  }
  const archivedIds = ['s-arch']
  const bulkCalls = []
  const store = t.createStore()
  const selection = t.createSelectionStore()
  let observerCallback = null
  const win = {
    MutationObserver: class {
      constructor(callback) { observerCallback = callback }
      observe() {}
      disconnect() {}
    },
    KeyboardEvent: class { constructor(type, init) { this.type = type; this.key = init?.key } },
  }
  const dispose = t.installDomBridge(documentStub, win, store, () => msTranslate, {
    warn() {},
    selection,
    beginBulkDelete: (ids, workspaceId) => { bulkCalls.push({ ids: ids.slice(), workspaceId }) },
    getWorkspaceSessionIds: (id) => (Object.prototype.hasOwnProperty.call(wsSessions, id) ? wsSessions[id].slice() : null),
    getSessionInfo: (id) => sessionInfo[id] ?? null,
    getArchivedSessionIds: () => archivedIds.slice(),
  })
  const openMenu = async (row) => {
    holder.menu = makeWorkspaceMenu()
    documentStub.emit('pointerdown', { target: row })
    // In DSH the menu portal appears through a React commit; the observer is
    // what notices it. Trigger that same callback in this fake DOM.
    if (observerCallback !== null) observerCallback()
    await sleep(10)
    return holder.menu
  }
  const entriesOf = (menu) => menu.children.filter((child) => child.getAttribute('data-dsh-enh-item') !== null)
  const kindsOf = (menu) => entriesOf(menu).map((entry) => entry.getAttribute('data-dsh-enh-kind'))
  const labelOf = (entry) => entry.children[0].children[1].textContent
  const buttonOf = (entry) => entry.children[0]
  const entryOf = (menu, kind) => entriesOf(menu).find((entry) => entry.getAttribute('data-dsh-enh-kind') === kind)
  const badgeOf = (row) => row.children.find((child) => child.className === 'dsh-enh-ws-badge') ?? null
  const checkOf = (row) => row.children.find((child) => child.className === 'dsh-enh-row-check') ?? null
  const fireClick = (element, options) => {
    let stopped = false
    const event = {
      target: element,
      shiftKey: options !== undefined && options !== null && options.shiftKey === true,
      preventDefault() {},
      stopPropagation() { stopped = true },
    }
    let node = element
    while (node !== null && node !== undefined && !stopped) {
      for (const listener of node.listeners.click ?? []) listener(event)
      node = node.parentElement
    }
  }
  await sleep(10)

  const menu1 = await openMenu(ws1)
  equal('inactive workspace menu adds the multi-select entry', kindsOf(menu1), ['open', 'hide', 'select'])
  equal('multi-select entry is localized', labelOf(entryOf(menu1, 'select')), '多选会话')
  buttonOf(entryOf(menu1, 'select')).click()
  await sleep(10)
  check('clicking multi-select activates w1', selection.activeWorkspaceId() === 'w1' && selection.count() === 0)
  check('w1 visible non-blank rows get unchecked checkboxes',
    checkOf(s1.row) !== null && checkOf(s2.row) !== null && checkOf(s1.row).checked === false && checkOf(s2.row).checked === false)
  check('the blank New session row gets no checkbox', checkOf(blank.row) === null)
  check('the other workspace rows get no checkbox', checkOf(s3.row) === null && checkOf(s4.row) === null)
  check('the active workspace title row shows the badge', badgeOf(ws1) !== null && badgeOf(ws1).textContent === '多选模式' && ws1.getAttribute('data-dsh-enh-multi-active') !== null)
  check('inactive workspace rows have no badge', badgeOf(ws2) === null && ws2.getAttribute('data-dsh-enh-multi-active') === null)
  check('the checkbox sits first and has an accessible label',
    s1.row.children[0] === checkOf(s1.row) && checkOf(s1.row).getAttribute('aria-label') === '选择「Alpha」')
  const activeBadge = badgeOf(ws1)
  const badgeWrites = { count: 0 }
  let badgeText = activeBadge.textContent
  Object.defineProperty(activeBadge, 'textContent', {
    configurable: true,
    get() { return badgeText },
    set(value) { badgeWrites.count += 1; badgeText = String(value) },
  })
  observerCallback()
  await sleep(10)
  observerCallback()
  await sleep(10)
  check('stable scans do not rewrite the badge text', badgeWrites.count === 0 && activeBadge.textContent === '多选模式')

  fireClick(checkOf(s1.row))
  await sleep(10)
  check('checkbox click selects without opening the session', selection.has('s1') === true && s1.row.openCount === undefined && checkOf(s1.row).checked === true)
  check('a selected row receives the highlight marker', s1.row.getAttribute('data-dsh-enh-selected') !== null && s2.row.getAttribute('data-dsh-enh-selected') === null)
  fireClick(checkOf(s2.row))
  await sleep(10)
  equal('checkbox clicks accumulate the selection', selection.selectedIds(), ['s1', 's2'])
  const beforeTitleClick = selection.selectedIds()
  fireClick(s2.title)
  await sleep(5)
  check('clicking the title still opens the session', s2.row.openCount === 1 && selection.selectedIds().join(',') === beforeTitleClick.join(','))
  fireClick(s1.title)
  check('opening a session does not exit multi-select', selection.activeWorkspaceId() === 'w1' && s1.row.openCount === 1)

  const oldCheckbox = checkOf(s1.row)
  oldCheckbox.remove()
  observerCallback()
  await sleep(10)
  const regained = checkOf(s1.row)
  check('a repainted row regains a checked checkbox', regained !== null && regained !== oldCheckbox && regained.checked === true && s1.row.children[0] === regained)

  const menu2 = await openMenu(ws2)
  equal('another workspace keeps only its disabled multi-select entry', kindsOf(menu2), ['open', 'hide', 'select'])
  check('the other workspace multi-select button is disabled', buttonOf(entryOf(menu2, 'select')).disabled === true)
  buttonOf(entryOf(menu2, 'select')).click()
  await sleep(10)
  check('clicking the disabled entry changes nothing', selection.activeWorkspaceId() === 'w1' && selection.count() === 2 && bulkCalls.length === 0 && checkOf(s3.row) === null)

  const menu3 = await openMenu(ws1)
  equal('active workspace menu shows presets, bulk delete and cancel', kindsOf(menu3), ['open', 'hide', 'selectAll', 'selectArchived', 'bulk', 'cancelSelect'])
  equal('select-all preset is localized', labelOf(entryOf(menu3, 'selectAll')), '全选本工作区')
  equal('archived-only preset is localized', labelOf(entryOf(menu3, 'selectArchived')), '只选已归档')
  check('presets are enabled for the active workspace', buttonOf(entryOf(menu3, 'selectAll')).disabled === false && buttonOf(entryOf(menu3, 'selectArchived')).disabled === false)
  equal('bulk delete carries the selected count', labelOf(entryOf(menu3, 'bulk')), '删除所选(2)会话')
  const bulkButton = buttonOf(entryOf(menu3, 'bulk'))
  check('bulk delete paints its button, icon and label with the danger role',
    bulkButton.className.includes('dsh-enh-menu-item-danger')
      && bulkButton.children[0].className.includes('dsh-enh-menu-danger-color')
      && bulkButton.children[1].className.includes('dsh-enh-menu-danger-color'))
  equal('cancel entry is localized', labelOf(entryOf(menu3, 'cancelSelect')), '取消多选会话')
  check('bulk delete is enabled with two selected', buttonOf(entryOf(menu3, 'bulk')).disabled === false)

  buttonOf(entryOf(menu3, 'selectArchived')).click()
  await sleep(10)
  equal('archived-only selects exactly the archived sessions of this workspace', selection.selectedIds(), ['s-arch'])
  check('visible checkboxes follow the archived-only preset', checkOf(sArch.row).checked === true && checkOf(s1.row).checked === false && checkOf(s2.row).checked === false)
  equal('the open menu count updates after the preset', labelOf(entryOf(menu3, 'bulk')), '删除所选(1)会话')
  buttonOf(entryOf(menu3, 'selectAll')).click()
  await sleep(10)
  equal('select all in this workspace selects every eligible main session, archived included, and skips blank', selection.selectedIds(), ['s1', 's2', 's-arch'])
  check('all eligible visible rows are checked after select all', checkOf(s1.row).checked === true && checkOf(s2.row).checked === true && checkOf(sArch.row).checked === true && checkOf(blank.row) === null)
  equal('the open menu count follows select all', labelOf(entryOf(menu3, 'bulk')), '删除所选(3)会话')
  buttonOf(entryOf(menu3, 'selectArchived')).click()
  await sleep(10)
  equal('archived-only replaces a previous selection', selection.selectedIds(), ['s-arch'])
  fireClick(checkOf(sArch.row))
  await sleep(10)
  equal('plain clicking the archived checkbox clears the selection', selection.selectedIds(), [])
  fireClick(checkOf(s1.row))
  await sleep(10)
  fireClick(checkOf(s2.row), { shiftKey: true })
  await sleep(10)
  equal('Shift-click selects the range from the anchor to the clicked row', selection.selectedIds(), ['s1', 's2'])
  fireClick(checkOf(sArch.row), { shiftKey: true })
  await sleep(10)
  equal('a second Shift-click extends the range from the same anchor and skips out-of-scope rows', selection.selectedIds(), ['s1', 's2', 's-arch'])
  fireClick(checkOf(sArch.row))
  await sleep(10)
  equal('plain click on one member deselects only that row', selection.selectedIds().slice().sort(), ['s1', 's2'])
  fireClick(checkOf(s1.row))
  await sleep(10)
  const menu4 = await openMenu(ws1)
  equal('the menu count follows deselection', labelOf(entryOf(menu4, 'bulk')), '删除所选(1)会话')
  buttonOf(entryOf(menu4, 'bulk')).click()
  equal('bulk delete hands only this workspace and its selected ids to the dialog', bulkCalls, [{ ids: ['s2'], workspaceId: 'w1' }])

  const menu5 = await openMenu(ws1)
  buttonOf(entryOf(menu5, 'cancelSelect')).click()
  await sleep(10)
  check('cancel clears the selection and leaves multi-select', selection.isActive() === false && selection.count() === 0)
  check('cancel removes every checkbox and the badge', checkOf(s1.row) === null && checkOf(s2.row) === null && badgeOf(ws1) === null && ws1.getAttribute('data-dsh-enh-multi-active') === null)

  const menu6 = await openMenu(ws2)
  check('w2 becomes clickable after cancel', buttonOf(entryOf(menu6, 'select')).disabled === false)
  buttonOf(entryOf(menu6, 'select')).click()
  await sleep(10)
  check('w2 enters multi-select with only its own rows', selection.activeWorkspaceId() === 'w2' && checkOf(s3.row) !== null && checkOf(s4.row) !== null && checkOf(s1.row) === null && badgeOf(ws2) !== null && badgeOf(ws1) === null)
  const menuW2 = await openMenu(ws2)
  equal('the active w2 menu shows presets too', kindsOf(menuW2), ['open', 'hide', 'selectAll', 'selectArchived', 'bulk', 'cancelSelect'])
  check('w2 archived-only is disabled when w2 has no archived sessions', buttonOf(entryOf(menuW2, 'selectArchived')).disabled === true && buttonOf(entryOf(menuW2, 'selectAll')).disabled === false)
  buttonOf(entryOf(menuW2, 'selectArchived')).click()
  await sleep(10)
  check('clicking the disabled archived preset changes nothing', selection.selectedIds().length === 0)
  fireClick(checkOf(s3.row))
  fireClick(checkOf(s4.row))
  await sleep(10)
  equal('both w2 sessions can be selected', selection.selectedIds(), ['s3', 's4'])
  delete sessionInfo.s4
  observerCallback()
  await sleep(10)
  check('a session removed elsewhere silently leaves the selection',
    selection.activeWorkspaceId() === 'w2' && selection.selectedIds().join(',') === 's3' && checkOf(s4.row) === null && checkOf(s3.row).checked === true)
  sessionInfo.s4 = { blank: false, title: 'Delta' }
  observerCallback()
  await sleep(10)
  fireClick(checkOf(s4.row))
  await sleep(10)
  equal('both w2 sessions can be selected again', selection.selectedIds(), ['s3', 's4'])
  wsSessions.w2 = ['s3']
  observerCallback()
  await sleep(10)
  check('a session moved out of the active workspace leaves the selection and count',
    selection.activeWorkspaceId() === 'w2' && selection.count() === 1 && selection.selectedIds().join(',') === 's3' && checkOf(s4.row) === null && checkOf(s3.row).checked === true)

  store.setHidden('w2', true)
  await sleep(10)
  check('hiding the active workspace exits multi-select', selection.isActive() === false && checkOf(s3.row) === null && badgeOf(ws2) === null && badgeOf(ws1) === null)

  store.setHidden('w2', false)
  await sleep(10)
  const menu7 = await openMenu(ws2)
  buttonOf(entryOf(menu7, 'select')).click()
  await sleep(10)
  check('w2 can enter again after unhide', selection.activeWorkspaceId() === 'w2' && checkOf(s3.row) !== null)
  delete wsSessions.w2
  fireClick(checkOf(s3.row))
  await sleep(10)
  check('a deleted workspace exits multi-select', selection.isActive() === false && checkOf(s3.row) === null && badgeOf(ws2) === null)
  wsSessions.w2 = ['s3', 's4']
  sessionInfo.s4 = { blank: false, title: 'Delta' }
  const menu8 = await openMenu(ws2)
  buttonOf(entryOf(menu8, 'select')).click()
  await sleep(10)
  check('the bridge can enter multi-select again before teardown', selection.activeWorkspaceId() === 'w2' && checkOf(s3.row) !== null && badgeOf(ws2) !== null)
  dispose()
  check('disposing the bridge removes injected checkboxes and the badge and exits the mode',
    selection.isActive() === false && checkOf(s3.row) === null && badgeOf(ws2) === null && ws2.getAttribute('data-dsh-enh-multi-active') === null)
}

/* ------------------------------------------------------------------ *
 * 12. Batch trash: preflight, confirmation, cascade, partial failure   *
 * ------------------------------------------------------------------ */
{
  const host = makeHost()
  const bridge = loadBundle({ host })
  const test = bridge.exports.__test
  const trashStore = test.createTrashStore()
  const selection = test.createSelectionStore()
  let sessionRefreshes = 0
  const batchEvents = []
  const ui = test.createTrashController(trashStore, () => msTranslate, {
    refreshSessions: () => { sessionRefreshes += 1 },
    onBatchFinished: (result) => {
      batchEvents.push(result)
      if (result.failed.length === 0) selection.exit()
      else selection.removeIds(result.succeeded)
    },
  })
  const dialog = () => trashStore.getSnapshot().dialog
  const moveCalls = () => host.trash.calls.filter((call) => call.startsWith('move:'))
  const moveBodies = () => (Array.isArray(host.trash.moveBodies) ? host.trash.moveBodies : [])
  const treeText = () => JSON.stringify(test.TrashDialog({ ui: ui, t: msTranslate }))
  const idle = (title, children = []) => ({ exists: true, located: true, running: false, title: title, workspaceTitle: 'W', children: children })

  selection.enter('w1')
  selection.toggle('s1')
  selection.toggle('s2')
  host.trash.inspectors = {
    s1: idle('Alpha', [{ sessionId: 'c1', title: 'Child' }]),
    s2: idle('Beta'),
    c1: idle('Child'),
  }
  ui.beginBatchDelete(selection.selectedIds(), 'w1')
  check('batch delete opens a loading dialog', dialog() !== null && dialog().type === 'batch-trash' && dialog().loading === true)
  check('confirming before preflight finishes is ignored', (() => { ui.confirmBatchDelete(false); return moveCalls().length === 0 })())
  await sleep(20)
  const preflight = dialog()
  check('preflight finishes cleanly and counts parents with children', preflight !== null && preflight.loading === false && preflight.issues.length === 0 && preflight.childCount === 1)
  check('preflight inspects direct children as well as selected sessions',
    ['inspect:s1', 'inspect:s2', 'inspect:c1'].every((call) => host.trash.calls.includes(call)))
  const preflightTree = treeText()
  check('the confirmation lists titles and both child choices',
    preflightTree.includes('Alpha') && preflightTree.includes('Beta') && preflightTree.includes('仅删除所选 2 个会话') && preflightTree.includes('连同子会话一起删除'))
  check('preflight alone sends no move request', moveCalls().length === 0)
  ui.closeDialog()
  check('cancelling keeps the selection and sends nothing', dialog() === null && selection.count() === 2 && selection.activeWorkspaceId() === 'w1' && moveCalls().length === 0)

  ui.beginBatchDelete(selection.selectedIds(), 'w1')
  await sleep(20)
  const refreshesBefore = sessionRefreshes
  ui.confirmBatchDelete(false)
  await sleep(30)
  equal('only-selected moves each selected session with includeChildren=false', moveCalls(), ['move:s1:false', 'move:s2:false'])
  equal('move bodies carry the inspected titles as displayTitle', moveBodies().map((body) => [body.sessionId, body.includeChildren, body.displayTitle]), [
    ['s1', false, 'Alpha'], ['s2', false, 'Beta'],
  ])
  check('a fully successful batch closes the dialog and exits the selection', dialog() === null && selection.isActive() === false && selection.count() === 0)
  check('a successful batch refreshes sessions and reports every moved id',
    sessionRefreshes === refreshesBefore + 1 && batchEvents.length === 1
      && batchEvents[0].failed.length === 0 && JSON.stringify(batchEvents[0].succeeded) === JSON.stringify(['s1', 's2']))

  selection.enter('w1')
  selection.toggle('s1')
  selection.toggle('c1')
  selection.toggle('s2')
  ui.beginBatchDelete(selection.selectedIds(), 'w1')
  await sleep(20)
  const movesBeforeCascade = moveCalls().length
  ui.confirmBatchDelete(true)
  await sleep(30)
  equal('cascade deletes via the selected parent and never sends the covered child twice',
    moveCalls().slice(movesBeforeCascade), ['move:s1:true', 'move:s2:true'])
  check('cascade reports the covered child as moved too and exits the selection',
    selection.isActive() === false && batchEvents.length === 2
      && JSON.stringify(batchEvents[1].succeeded) === JSON.stringify(['s1', 'c1', 's2'])
      && dialog() === null)

  selection.enter('w1')
  selection.toggle('r1')
  selection.toggle('s3')
  host.trash.inspectors = {
    r1: Object.assign(idle('Busy'), { running: true }),
    s3: idle('Idle'),
  }
  ui.beginBatchDelete(['r1', 's3'], 'w1')
  await sleep(20)
  check('a running selected session blocks the whole batch',
    dialog().issues.length === 1 && dialog().issues[0].sessionId === 'r1' && dialog().issues[0].reason === 'running')
  const movesBeforeBlocked = moveCalls().length
  ui.confirmBatchDelete(false)
  await sleep(10)
  check('a blocked batch cannot be confirmed', moveCalls().length === movesBeforeBlocked)
  const blockedTree = treeText()
  check('the blocked dialog names the session and explains why', blockedTree.includes('Busy') && blockedTree.includes('会话正在运行，无法删除') && blockedTree.includes('返回选择'))
  ui.closeDialog()
  check('closing a blocked batch keeps the selection', selection.activeWorkspaceId() === 'w1' && selection.selectedIds().join(',') === 'r1,s3')

  selection.exit()
  selection.enter('w1')
  selection.toggle('p1')
  host.trash.inspectors = {
    p1: idle('Parent', [{ sessionId: 'k1', title: 'Kid' }]),
    k1: Object.assign(idle('Kid'), { running: true }),
  }
  ui.beginBatchDelete(['p1'], 'w1')
  await sleep(20)
  check('a running child is reported as child-running',
    dialog().issues.length === 1 && dialog().issues[0].sessionId === 'k1' && dialog().issues[0].reason === 'child-running')
  check('the running child dialog explains the blocked cascade', treeText().includes('子会话「Kid」正在运行，无法连同删除'))
  ui.closeDialog()

  selection.exit()
  selection.enter('w1')
  selection.toggle('m1')
  host.trash.inspectors = { m1: Object.assign(idle('Ghost'), { exists: false }) }
  ui.beginBatchDelete(['m1'], 'w1')
  await sleep(20)
  check('a missing selected session blocks the batch with session-not-found',
    dialog().issues.length === 1 && dialog().issues[0].reason === 'session-not-found' && treeText().includes('Ghost') && treeText().includes('会话不存在'))
  ui.closeDialog()

  selection.exit()
  selection.enter('w1')
  selection.toggle('g1')
  selection.toggle('g2')
  selection.toggle('g3')
  host.trash.inspectors = { g1: idle('One'), g2: idle('Two'), g3: idle('Three') }
  host.trash.moveFailures = { g2: 'session-running' }
  const movesBeforePartial = moveCalls().length
  ui.beginBatchDelete(['g1', 'g2', 'g3'], 'w1')
  await sleep(20)
  const refreshesBeforePartial = sessionRefreshes
  ui.confirmBatchDelete(false)
  ui.confirmBatchDelete(false)
  await sleep(40)
  equal('a partial failure continues with the remaining targets exactly once',
    moveCalls().slice(movesBeforePartial), ['move:g1:false', 'move:g2:false', 'move:g3:false'])
  const partial = dialog()
  check('partial failure keeps the dialog open with failures and succeeded count',
    partial !== null && partial.busy === false && partial.failures.length === 1 && partial.failures[0].sessionId === 'g2' && partial.succeededCount === 2)
  check('successful ids leave the selection while the failed id stays selected',
    selection.activeWorkspaceId() === 'w1' && JSON.stringify(selection.selectedIds()) === JSON.stringify(['g2']))
  check('partial failure refreshes sessions and reports the hook result',
    sessionRefreshes === refreshesBeforePartial + 1 && batchEvents.length === 3 && batchEvents[2].failed.length === 1 && batchEvents[2].succeeded.join(',') === 'g1,g3')
  const partialTree = treeText()
  check('the partial failure dialog lists failed title and reason',
    partialTree.includes('Two') && partialTree.includes('会话正在运行，无法删除') && partialTree.includes('已删除 2 个所选会话，1 个失败'))
  const movesAtPartial = moveCalls().length
  ui.confirmBatchDelete(false)
  await sleep(10)
  check('a failed batch is not resubmitted without reopening it', moveCalls().length === movesAtPartial)
  ui.closeDialog()
  check('closing after partial failure keeps the failed selection', dialog() === null && selection.selectedIds().join(',') === 'g2')

  delete host.trash.moveFailures.g2
  const refreshesBeforeRetry = sessionRefreshes
  ui.beginBatchDelete(selection.selectedIds(), 'w1')
  await sleep(20)
  check('retrying inspects only the remaining selected id',
    dialog().sessionIds.length === 1 && dialog().sessionIds[0] === 'g2' && dialog().issues.length === 0)
  ui.confirmBatchDelete(false)
  await sleep(30)
  equal('retry moves the remaining session', moveCalls().slice(-1), ['move:g2:false'])
  check('successful retry exits the selection and closes the dialog',
    selection.isActive() === false && dialog() === null && sessionRefreshes === refreshesBeforeRetry + 1
      && batchEvents.length === 4 && batchEvents[3].failed.length === 0)

  // Three-level chain P → C → G, all selected: the Host cascade is one level
  // deep, so G needs its own move after its parent C is covered by P.
  selection.enter('w1')
  selection.toggle('p')
  selection.toggle('c')
  selection.toggle('g')
  host.trash.inspectors = {
    p: idle('P', [{ sessionId: 'c', title: 'C' }]),
    c: idle('C', [{ sessionId: 'g', title: 'G' }]),
    g: idle('G'),
  }
  const movesBeforeChain = moveCalls().length
  ui.beginBatchDelete(['p', 'c', 'g'], 'w1')
  await sleep(20)
  ui.confirmBatchDelete(true)
  await sleep(30)
  equal('a three-level selection still sends the selected grandchild',
    moveCalls().slice(movesBeforeChain), ['move:p:true', 'move:g:true'])
  check('the three-level cascade exits cleanly and reports every moved id',
    selection.isActive() === false && dialog() === null && batchEvents.length === 5
      && JSON.stringify(batchEvents[4].succeeded) === JSON.stringify(['p', 'c', 'g']) && batchEvents[4].failed.length === 0)

  // Existing single-delete code path is untouched.
  host.trash.inspectors = undefined
  host.trash.inspector = idle('Solo')
  ui.beginDelete('solo', 'Solo')
  await sleep(20)
  ui.confirmDelete(false)
  await sleep(20)
  check('single delete still sends its original request shape',
    moveCalls().slice(-1).join('') === 'move:solo:false' && moveBodies().slice(-1)[0].displayTitle === 'Solo' && dialog() === null)
}

/* ------------------------------------------------------------------ *
 * 12b. Trash controller wires tombstones on purge/empty and clears
 *      them on restore, so a live Host ghost never resurfaces.
 * ------------------------------------------------------------------ */
{
  const host = makeHost()
  const bridge = loadBundle({ host })
  const test = bridge.exports.__test
  const store = test.createStore()
  const trashStore = test.createTrashStore()
  const mutations = []
  const offSink = store.setMutationSink((mutation) => { mutations.push(mutation) })
  const ui = test.createTrashController(trashStore, () => msTranslate, {
    rememberPurged: (ids) => store.addPurged(ids),
    forgetPurged: (ids) => store.removePurged(ids),
  })
  let raw = {
    phase: 'ready',
    ids: ['s-live', 's-keep'],
    byId: { 's-live': { sessionId: 's-live' }, 's-keep': { sessionId: 's-keep' } },
  }
  const model = { getSnapshot: () => raw, subscribe: () => () => {} }
  const dispose = test.installTrashProjection(
    { get: (name) => (name === 'sessions' ? { list: model } : null) },
    trashStore,
    { warn() {}, purgedStore: store },
  )

  host.trash.entries = [{ entryId: 'e-live', sessionId: 's-live', title: 'Ghost' }]
  ui.loadTrash()
  await sleep(20)
  equal('the projection hides a trashed live session while the entry exists', model.getSnapshot().ids, ['s-keep'])
  ui.selectAll(['e-live'])
  ui.askPurge()
  ui.confirmPurge()
  await sleep(30)
  host.trash.entries = []
  ui.loadTrash()
  await sleep(20)
  check('purge tombstones the session before its trash entry disappears',
    trashStore.getSnapshot().entries.length === 0
      && JSON.stringify(store.purgedIds()) === JSON.stringify(['s-live'])
      && JSON.stringify(model.getSnapshot().ids) === JSON.stringify(['s-keep'])
      && mutations.some((m) => m.type === 'addPurgedSessions' && m.sessionIds.includes('s-live')))

  raw = {
    phase: 'ready',
    ids: ['s-live', 's-ghost', 's-keep'],
    byId: {
      's-live': { sessionId: 's-live' },
      's-ghost': { sessionId: 's-ghost' },
      's-keep': { sessionId: 's-keep' },
    },
  }
  host.trash.entries = [{ entryId: 'e-ghost', sessionId: 's-ghost', title: 'Ghost 2' }]
  ui.loadTrash()
  await sleep(20)
  equal('after a fresh raw snapshot both the new entry and the old tombstone stay hidden',
    model.getSnapshot().ids, ['s-keep'])
  ui.askEmpty()
  ui.confirmEmpty()
  await sleep(30)
  host.trash.entries = []
  ui.loadTrash()
  await sleep(20)
  check('empty tombstones the removed ids and keeps the refreshed list clean',
    JSON.stringify(store.purgedIds().slice().sort()) === JSON.stringify(['s-ghost', 's-live'])
      && JSON.stringify(model.getSnapshot().ids) === JSON.stringify(['s-keep'])
      && mutations.filter((m) => m.type === 'addPurgedSessions').some((m) => m.sessionIds.includes('s-ghost')))

  store.addPurged(['s-e-restore'])
  raw = {
    phase: 'ready',
    ids: ['s-e-restore', 's-keep'],
    byId: { 's-e-restore': { sessionId: 's-e-restore' }, 's-keep': { sessionId: 's-keep' } },
  }
  host.trash.entries = [{ entryId: 'e-restore', sessionId: 's-e-restore', title: 'To restore' }]
  ui.loadTrash()
  await sleep(20)
  equal('a restored-candidate row is hidden while its tombstone and entry exist', model.getSnapshot().ids, ['s-keep'])
  ui.selectAll(['e-restore'])
  ui.restoreSelected()
  await sleep(30)
  host.trash.entries = []
  ui.loadTrash()
  await sleep(20)
  check('restoring clears any matching tombstone and re-exposes the session',
    !store.isPurged('s-e-restore') && JSON.stringify(model.getSnapshot().ids) === JSON.stringify(['s-e-restore', 's-keep'])
      && mutations.filter((m) => m.type === 'removePurgedSessions').some((m) => m.sessionIds.includes('s-e-restore')))

  // Partial business failures arrive as HTTP 200 / ok:false with a non-empty
  // failed[] list. They must not bypass the new tombstone hooks or the reload.
  host.trash.restoreFailures = ['e-fail']
  host.trash.entries = [
    { entryId: 'e-restored', sessionId: 's-e-restored', title: 'Restorable' },
    { entryId: 'e-fail', sessionId: 's-e-fail', title: 'Already gone' },
  ]
  ui.loadTrash()
  await sleep(20)
  store.addPurged(['s-e-restored'])
  ui.selectAll(['e-restored', 'e-fail'])
  ui.restoreSelected()
  await sleep(40)
  check('a partial restore still forgets restored tombstones and reports partial failure',
    !store.isPurged('s-e-restored') && trashStore.getSnapshot().error === 'restore-partial'
      && trashStore.getSnapshot().selected.length === 0)

  host.trash.purgeFailures = ['e-bad']
  host.trash.entries = [
    { entryId: 'e-good', sessionId: 's-good', title: 'Purgeable' },
    { entryId: 'e-bad', sessionId: 's-bad', title: 'Purge failed' },
  ]
  ui.loadTrash()
  await sleep(20)
  ui.selectAll(['e-good', 'e-bad'])
  ui.askPurge()
  ui.confirmPurge()
  await sleep(40)
  check('a partial purge still remembers only the removed tombstone and reports partial failure',
    store.isPurged('s-good') && !store.isPurged('s-bad')
      && trashStore.getSnapshot().error === 'purge-partial' && trashStore.getSnapshot().dialog === null)

  offSink()
  dispose()
}

/* ------------------------------------------------------------------ *
 * 13. Workspace status badges: running / waiting / failed / unread     *
 * ------------------------------------------------------------------ */
{
  const holder = { workspaceRows: [], sessionRows: [] }
  const documentStub = (() => {
    const body = makeRichElement('body')
    return {
      head: makeRichElement('head'), body, documentElement: makeRichElement('html'), activeElement: body,
      createElement(tag) { return makeRichElement(tag) },
      getElementById() { return null },
      addEventListener() {},
      removeEventListener() {},
      querySelectorAll(selector) {
        if (selector === '[data-row-key^="workspace:"]') return holder.workspaceRows
        if (selector === '[data-row-key^="session:"]') return holder.sessionRows
        return []
      },
    }
  })()
  const makeWorkspaceRow = (id) => {
    const row = makeRichElement('div')
    row.setAttribute('data-row-key', 'workspace:' + id)
    row.closest = (selector) => (selector === '[data-row-key^="workspace:"]' ? row : null)
    const folder = makeRichElement('span')
    folder.className = 'JoiKIa_slot'
    const chevron = makeRichElement('span')
    chevron.className = 'JoiKIa_slot'
    const box = makeRichElement('span')
    box.className = 'JoiKIa_projectText'
    const title = makeRichElement('span')
    title.className = 'JoiKIa_title'
    title.textContent = id.toUpperCase()
    box.appendChild(title)
    const actions = makeRichElement('span')
    actions.className = 'JoiKIa_rowActions'
    row.appendChild(folder)
    row.appendChild(chevron)
    row.appendChild(box)
    row.appendChild(actions)
    row.querySelector = (selector) => {
      if (selector === '[class*="title"]') return title
      if (selector === '[class*="projectText"]') return box
      return null
    }
    return { row, box, title, actions }
  }
  const makeSessionRow = (id, titleText) => {
    const row = makeRichElement('div')
    row.setAttribute('data-row-key', 'session:' + id)
    const slot = makeRichElement('span')
    slot.className = 'JoiKIa_slot'
    const title = makeRichElement('span')
    title.className = 'JoiKIa_title'
    title.textContent = titleText
    row.appendChild(slot)
    row.appendChild(title)
    row.querySelector = (selector) => (selector === '[class*="title"]' ? title : null)
    return { row, title }
  }
  const w1 = makeWorkspaceRow('w1')
  const w2 = makeWorkspaceRow('w2')
  const w3 = makeWorkspaceRow('w3')
  const s1 = makeSessionRow('s1', 'Alpha')
  const s2 = makeSessionRow('s2', 'Beta')
  const sArch = makeSessionRow('s-arch', 'Archived')
  const blank = makeSessionRow('blank1', '新会话')
  const s3 = makeSessionRow('s3', 'Sub')
  const s4 = makeSessionRow('s4', 'Side')
  const allSessions = [s1, s2, sArch, blank, s3, s4]
  holder.workspaceRows = [w1.row, w2.row, w3.row]
  holder.sessionRows = allSessions.map((item) => item.row)
  const wsSessions = { w1: ['s1', 's2', 's-arch', 'blank1'], w2: ['s3'], w3: ['s4'] }
  const sessionInfo = {
    s1: { blank: false, title: 'Alpha', main: true },
    s2: { blank: false, title: 'Beta', main: true },
    's-arch': { blank: false, title: 'Archived', main: true },
    blank1: { blank: true, title: '', main: true },
    s3: { blank: false, title: 'Sub', main: false },
    s4: { blank: false, title: 'Side', main: false },
  }
  const statuses = new Map()
  const archivedIds = ['s-arch']
  let statusListener = null
  let workspaceListener = null
  let observerCallback = null
  const store = t.createStore()
  const selection = t.createSelectionStore()
  const win = {
    MutationObserver: class {
      constructor(callback) { observerCallback = callback }
      observe() {}
      disconnect() {}
    },
    KeyboardEvent: class { constructor(type, init) { this.type = type; this.key = init?.key } },
  }
  const dispose = t.installDomBridge(documentStub, win, store, () => msTranslate, {
    warn() {},
    selection,
    getWorkspaceSessionIds: (id) => (Object.prototype.hasOwnProperty.call(wsSessions, id) ? wsSessions[id].slice() : null),
    getSessionInfo: (id) => sessionInfo[id] ?? null,
    getArchivedSessionIds: () => archivedIds.slice(),
    subscribeWorkspaces: (listener) => {
      workspaceListener = listener
      return () => { workspaceListener = null }
    },
    getSessionStatusSnapshot: () => statuses,
    subscribeSessionStatus: (listener) => {
      statusListener = listener
      return () => { statusListener = null }
    },
  })
  const clusterOf = (row) => row.children.find((child) => child.className === 'dsh-enh-ws-status') ?? null
  const badgesOf = (row) => {
    const cluster = clusterOf(row)
    return cluster === null ? [] : cluster.children.filter((child) => typeof child.className === 'string' && child.className.includes('dsh-enh-ws-status-badge'))
  }
  const badgeOf = (row, state) => badgesOf(row).find((badge) => badge.getAttribute('data-state') === state) ?? null
  const countOf = (badge) => (badge === null ? null : badge.children[1].textContent)
  const glyphOf = (row, state) => {
    const badge = badgeOf(row, state)
    return badge === null ? null : badge.children[0].getAttribute('data-glyph')
  }
  const titleOf = (badge) => (badge === null ? null : badge.getAttribute('title'))
  const statesOf = (row) => badgesOf(row).map((badge) => badge.getAttribute('data-state'))
  const placedAfterBox = (item) => {
    const cluster = clusterOf(item.row)
    if (cluster === null) return false
    return item.row.children.indexOf(cluster) === item.row.children.indexOf(item.box) + 1
      && item.row.children.indexOf(cluster) === item.row.children.indexOf(item.actions) - 1
  }
  const checkOf = (row) => row.children.find((child) => child.className === 'dsh-enh-row-check') ?? null
  const anyUnreadClass = (row) => row.children.some((child) => typeof child.className === 'string' && child.className.includes('unread-dot'))
  const noSessionDots = () => allSessions.every((item) => badgesOf(item.row).length === 0 && !anyUnreadClass(item.row))
  const setStatus = async (id, status) => {
    if (status === null) statuses.delete(id)
    else statuses.set(id, status)
    if (statusListener !== null) statusListener()
    await sleep(10)
  }
  const idleUnread = { completionUnread: true, running: false, completionFailed: false, pendingInteraction: undefined }
  await sleep(10)
  check('no status means no workspace cluster and no injected session marker',
    [w1, w2, w3].every((item) => badgesOf(item.row).length === 0 && clusterOf(item.row) === null) && noSessionDots())

  await setStatus('s1', idleUnread)
  check('a green done session never receives an injected session-row dot', noSessionDots())
  check('the owning workspace gets one done badge with its count',
    statesOf(w1.row).join(',') === 'done' && countOf(badgeOf(w1.row, 'done')) === '1')
  check('each badge starts with an inline SVG icon carrying its state and glyph name',
    badgeOf(w1.row, 'done').children[0].className === 'dsh-enh-ws-status-icon'
      && badgeOf(w1.row, 'done').children[0].getAttribute('data-state') === 'done'
      && glyphOf(w1.row, 'done') === 'check'
      && String(badgeOf(w1.row, 'done').children[0].innerHTML).includes('<svg')
      && badgeOf(w1.row, 'done').children[0].getAttribute('aria-hidden') === 'true')
  check('the cluster is an accessible group with a descriptive badge title',
    clusterOf(w1.row).getAttribute('role') === 'group' && clusterOf(w1.row).getAttribute('aria-label') === '工作区状态'
      && badgeOf(w1.row, 'done').getAttribute('role') === 'img'
      && titleOf(badgeOf(w1.row, 'done')) === '成功未读：1 个会话'
      && badgeOf(w1.row, 'done').getAttribute('aria-label') === '成功未读：1 个会话')
  check('the status cluster sits right after the title box and before the hover row actions', placedAfterBox(w1))
  check('other workspaces show no cluster', badgesOf(w2.row).length === 0 && badgesOf(w3.row).length === 0)

  // React collapses the workspace: session rows leave the DOM. The workspace
  // model and status table alone must still drive the aggregate.
  const savedSessionRows = holder.sessionRows
  holder.sessionRows = []
  archivedIds.push('s1')
  workspaceListener()
  await sleep(10)
  check('archiving the unread session clears its workspace badge while rows are collapsed',
    statesOf(w1.row).length === 0)
  archivedIds.pop()
  workspaceListener()
  await sleep(10)
  check('unarchiving restores the done badge without any session DOM rows', statesOf(w1.row).join(',') === 'done' && holder.sessionRows.length === 0)
  wsSessions.w1 = ['s2', 's-arch', 'blank1']
  workspaceListener()
  await sleep(10)
  check('a workspace-model sessionIds change updates the badge without a status or DOM change', statesOf(w1.row).length === 0)
  wsSessions.w1 = ['s1', 's2', 's-arch', 'blank1']
  workspaceListener()
  await sleep(10)
  check('restoring the sessionIds restores the badge while still collapsed', statesOf(w1.row).join(',') === 'done')
  holder.sessionRows = savedSessionRows
  observerCallback()
  await sleep(10)
  check('expanding the workspace keeps the workspace badge and still injects no session dot',
    statesOf(w1.row).join(',') === 'done' && noSessionDots())

  await setStatus('s1', { completionUnread: true, running: true })
  check('a running unread session counts as both running and success-unread',
    statesOf(w1.row).join(',') === 'ongoing,done' && countOf(badgeOf(w1.row, 'ongoing')) === '1'
      && countOf(badgeOf(w1.row, 'done')) === '1' && titleOf(badgeOf(w1.row, 'ongoing')) === '运行中：1 个会话'
      && glyphOf(w1.row, 'ongoing') === 'spinner'
      && badgeOf(w1.row, 'ongoing').children[0].getAttribute('data-state') === 'ongoing')
  await setStatus('s2', idleUnread)
  check('badges aggregate counts per status across sessions of the workspace',
    statesOf(w1.row).join(',') === 'ongoing,done' && countOf(badgeOf(w1.row, 'done')) === '2'
      && titleOf(badgeOf(w1.row, 'done')) === '成功未读：2 个会话')
  await setStatus('s2', { completionUnread: false, running: false })
  check('reading one session lowers only the success-unread count',
    statesOf(w1.row).join(',') === 'ongoing,done' && countOf(badgeOf(w1.row, 'done')) === '1')
  await setStatus('s1', idleUnread)
  check('finishing a run drops the running badge while keeping unread counts',
    statesOf(w1.row).join(',') === 'done' && countOf(badgeOf(w1.row, 'done')) === '1')
  await setStatus('s2', idleUnread)
  check('two idle successful unread sessions show a done count of 2',
    statesOf(w1.row).join(',') === 'done' && countOf(badgeOf(w1.row, 'done')) === '2')
  await setStatus('s1', { completionUnread: true, running: false, completionFailed: true })
  check('a failed unread session shows an error badge next to the remaining success-unread badge',
    statesOf(w1.row).join(',') === 'error,done' && countOf(badgeOf(w1.row, 'error')) === '1'
      && countOf(badgeOf(w1.row, 'done')) === '1' && titleOf(badgeOf(w1.row, 'error')) === '失败未读：1 个会话'
      && glyphOf(w1.row, 'error') === 'cross')
  await setStatus('s1', { completionUnread: true, running: true, completionFailed: true })
  check('failed-unread sorts ahead of running while keeping distinct glyphs',
    statesOf(w1.row).join(',') === 'error,ongoing,done' && glyphOf(w1.row, 'error') === 'cross'
      && glyphOf(w1.row, 'ongoing') === 'spinner' && countOf(badgeOf(w1.row, 'error')) === '1')
  await setStatus('s1', { completionUnread: false, running: false, completionFailed: false })
  check('reading the failed session clears its error badge', statesOf(w1.row).join(',') === 'done' && countOf(badgeOf(w1.row, 'done')) === '1')
  await setStatus('s2', { completionUnread: false, running: false })
  check('when the last unread session is read the workspace cluster disappears', clusterOf(w1.row) === null && noSessionDots())

  await setStatus('s1', { completionUnread: true, running: undefined, completionFailed: false, pendingInteraction: undefined })
  check('an explicit unread mark on an idle successful session shows success-unread', statesOf(w1.row).join(',') === 'done')

  await setStatus('s1', { completionUnread: false, running: false, pendingInteraction: { kind: 'approval' } })
  await setStatus('s2', { pendingInteraction: { kind: 'question' } })
  check('approval and question both count as waiting with a per-kind title',
    statesOf(w1.row).join(',') === 'warning' && countOf(badgeOf(w1.row, 'warning')) === '2'
      && titleOf(badgeOf(w1.row, 'warning')) === '等待你处理：2 个会话（审批 1、计划确认 0、回答 1）'
      && glyphOf(w1.row, 'warning') === 'exclamation'
      && badgeOf(w1.row, 'warning').children[0].getAttribute('data-state') === 'warning')
  await setStatus('s2', { pendingInteraction: { kind: 'plan-review' } })
  check('plan review is reported separately in the waiting title',
    countOf(badgeOf(w1.row, 'warning')) === '2' && titleOf(badgeOf(w1.row, 'warning')) === '等待你处理：2 个会话（审批 1、计划确认 1、回答 0）')
  await setStatus('s2', { pendingInteraction: { kind: 'not-a-visible-kind' } })
  check('an unknown pending kind is not shown as waiting',
    countOf(badgeOf(w1.row, 'warning')) === '1' && titleOf(badgeOf(w1.row, 'warning')) === '等待你处理：1 个会话（审批 1、计划确认 0、回答 0）')
  await setStatus('s2', { pendingInteraction: { kind: 'question' }, completionUnread: true, running: true })
  check('waiting, running and unread coexist on one workspace with independent counts',
    statesOf(w1.row).join(',') === 'warning,ongoing,done' && countOf(badgeOf(w1.row, 'warning')) === '2'
      && countOf(badgeOf(w1.row, 'ongoing')) === '1' && countOf(badgeOf(w1.row, 'done')) === '1'
      && titleOf(badgeOf(w1.row, 'warning')) === '等待你处理：2 个会话（审批 1、计划确认 0、回答 1）')
  await setStatus('s2', { pendingInteraction: null })
  await setStatus('s1', idleUnread)
  check('resolving pending interactions leaves the unread badges', statesOf(w1.row).join(',') === 'done' && countOf(badgeOf(w1.row, 'done')) === '1')

  await setStatus('s1', { completionUnread: false, running: false })
  await setStatus('s-arch', { running: true, completionUnread: true, pendingInteraction: { kind: 'approval' } })
  check('archived sessions contribute no badges even while running or pending', badgesOf(w1.row).length === 0)
  await setStatus('s3', idleUnread)
  await setStatus('s4', idleUnread)
  check('subagent and side sessions contribute no badges to their workspaces', badgesOf(w2.row).length === 0 && badgesOf(w3.row).length === 0)
  await setStatus('blank1', idleUnread)
  check('a blank session contributes no badge', badgesOf(w1.row).length === 0)
  await setStatus('s2', idleUnread)
  check('one main unread session shows one done badge even with archived/blank/subagent rows present',
    statesOf(w1.row).join(',') === 'done' && badgesOf(w2.row).length === 0 && badgesOf(w3.row).length === 0 && noSessionDots())

  const oldCluster = clusterOf(w1.row)
  oldCluster.remove()
  observerCallback()
  await sleep(10)
  const newCluster = clusterOf(w1.row)
  check('a repainted workspace row regains exactly one correctly placed status cluster',
    newCluster !== undefined && newCluster !== null && newCluster !== oldCluster && badgesOf(w1.row).length === 1 && placedAfterBox(w1) && noSessionDots())
  const stableBadge = badgeOf(w1.row, 'done')
  observerCallback()
  await sleep(10)
  check('a stable scan reuses the same badge nodes', badgeOf(w1.row, 'done') === stableBadge)
  const attached = clusterOf(w1.row)
  w1.row.children.splice(w1.row.children.indexOf(attached), 1)
  w1.row.children.push(attached)
  check('the test setup leaves the status cluster attached but misplaced', placedAfterBox(w1) === false)
  observerCallback()
  await sleep(10)
  check('an attached but misplaced cluster is moved back after the title box before the actions',
    clusterOf(w1.row) === attached && placedAfterBox(w1))

  selection.enter('w1')
  await sleep(10)
  check('multi-select checkboxes coexist with workspace status badges and stay first in session rows',
    checkOf(s2.row) !== null && s2.row.children[0] === checkOf(s2.row) && badgesOf(w1.row).length === 1 && noSessionDots())
  selection.toggle('s2')
  await sleep(10)
  check('selecting a session keeps the workspace cluster intact',
    statesOf(w1.row).join(',') === 'done' && placedAfterBox(w1) && checkOf(s2.row).checked === true)
  selection.exit()
  await sleep(10)
  check('leaving multi-select keeps the cluster and removes the checkbox',
    placedAfterBox(w1) && checkOf(s2.row) === null && noSessionDots())

  dispose()
  check('disposing removes every workspace status cluster and unsubscribes from the reading and workspace tables',
    statusListener === null && workspaceListener === null && noSessionDots()
      && [w1, w2, w3].every((item) => badgesOf(item.row).length === 0 && clusterOf(item.row) === null))
}

/* ------------------------------------------------------------------ *
 * Report                                                               *
 * ------------------------------------------------------------------ */
const failed = checks.filter((item) => !item.pass)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) {
  console.error('\nFailures:')
  for (const item of failed) console.error(` - ${item.name}${item.detail === undefined ? '' : ` (${item.detail})`}`)
  process.exit(1)
}
