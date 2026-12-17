/**
 * Zero-dependency dual-theme check for the browser half.
 *
 * The injected stylesheet is captured from a real `apply()` run in a vm sandbox
 * (fake DOM, no browser). It is then evaluated against the actual DSH
 * 0.3.0-rc.2 theme sheets vendored under `test/fixtures/dsh-0.3.0-rc.2/theme/`:
 *
 *   - every `var(--dsw-*)` token used by the plugin must exist and resolve in
 *     both the light (`body`) and dark (`body[data-ds-dark-theme]`) palettes;
 *   - no color fallback, hex/rgb literal or dark-only selector may remain;
 *   - key surfaces, text and borders are resolved to real RGB values and their
 *     WCAG contrast ratios are checked in both palettes;
 *   - the same captured stylesheet flips correctly when only the palette token
 *     environment changes, which models DSH toggling the theme at runtime
 *     (and resolving `system` through `prefers-color-scheme` into that same
 *     `data-ds-dark-theme` attribute).
 *
 * Run: node test/theme.mjs
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const fixtureDir = join(here, 'fixtures', 'dsh-0.3.0-rc.3', 'theme')
const THEME_FILES = ['base.css', 'design-platform.css', 'gradient-shadow-text.css']
const DSH_VERSION = '0.3.0-rc.3'

const checks = []
function check(name, pass, detail) {
  checks.push({ name, pass, detail })
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail === undefined ? '' : `  (${detail})`}`)
}
function equal(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${JSON.stringify(actual)}`)
}
function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/* ------------------------------------------------------------------ *
 * 1. Capture the stylesheet really injected by lib/client.js          *
 * ------------------------------------------------------------------ */
function captureInjectedCss() {
  const head = {
    children: [],
    appendChild(child) { this.children.push(child); child.parentElement = head; return child },
  }
  function makeElement(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      id: '',
      textContent: '',
      children: [],
      parentElement: null,
      appendChild(child) { this.children.push(child); child.parentElement = this; return child },
      remove() {
        const parent = this.parentElement
        if (parent === null) return
        const index = parent.children.indexOf(this)
        if (index >= 0) parent.children.splice(index, 1)
        this.parentElement = null
      },
      setAttribute() {},
      getAttribute() { return null },
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null },
      querySelectorAll() { return [] },
    }
  }
  const document = {
    head,
    body: makeElement('body'),
    documentElement: makeElement('html'),
    activeElement: null,
    createElement: makeElement,
    getElementById(id) { return head.children.find((child) => child.id === id) ?? null },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null },
    querySelectorAll() { return [] },
  }
  document.activeElement = document.body
  const win = { __ModuleLoader__: { load(entry) { entries.push(entry) } } }
  const entries = []
  const fakeReact = {
    createElement(type, props, ...children) { return { type, props, children } },
    useState(value) { return [value, () => {}] },
    useEffect() {},
    useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot() },
  }
  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    Date, JSON, Math, Array, Object, Set, Map, Symbol, String, Number, Boolean, Error, Promise,
    setTimeout, clearTimeout, document, window: win, React: fakeReact,
  }
  sandbox.globalThis = sandbox
  runInNewContext(readFileSync(join(root, 'lib', 'client.js'), 'utf8'), sandbox)
  if (entries.length !== 1) throw new Error(`expected one loader entry, got ${entries.length}`)
  const moduleExports = entries[0].factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected dependency: ${id}`)
  })
  const disposers = []
  const fakeCtx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => { if (typeof dispose === 'function') dispose() }
    },
    get() { return null },
    locale: {
      register() { return () => {} },
      bind() { return (key) => key },
    },
    logger: { warn() {} },
  }
  moduleExports.apply(fakeCtx)
  const style = document.getElementById('dsh-enhancer/style')
  if (style === null || typeof style.textContent !== 'string') {
    throw new Error('client did not inject #dsh-enhancer/style')
  }
  const css = style.textContent
  for (const dispose of disposers) {
    try { dispose() } catch { /* best effort */ }
  }
  return css
}

/* ------------------------------------------------------------------ *
 * 2. Parse the vendored DSH 0.3.0-rc.3 theme sheets                    *
 * ------------------------------------------------------------------ */
/** Split declarations at top-level semicolons (parentheses can hold commas/colons). */
function splitDeclarations(block) {
  const out = []
  let current = ''
  let depth = 0
  for (const ch of block) {
    if (ch === '(') depth += 1
    if (ch === ')') depth = Math.max(0, depth - 1)
    if (ch === ';' && depth === 0) {
      if (current.trim() !== '') out.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim() !== '') out.push(current.trim())
  return out
}

/** Brace-aware top-level rule scanner for the theme stylesheets. */
function parseCssRules(text) {
  const cleaned = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  let cursor = 0
  while (cursor < cleaned.length) {
    const open = cleaned.indexOf('{', cursor)
    if (open === -1) break
    const selector = cleaned.slice(cursor, open).trim()
    let depth = 1
    let index = open + 1
    while (index < cleaned.length && depth > 0) {
      if (cleaned[index] === '{') depth += 1
      else if (cleaned[index] === '}') depth -= 1
      index += 1
    }
    const block = cleaned.slice(open + 1, index - 1)
    rules.push({ selector: selector.replace(/\s+/g, ' '), block })
    cursor = index
  }
  return rules
}

function selectorList(selector) {
  return selector.split(',').map((part) => part.trim()).filter(Boolean)
}

/**
 * Build the token maps in cascade order. Light palette: `:root`, `body`,
 * `body *`. Dark palette additionally applies `body[data-ds-dark-theme]`
 * blocks afterwards. Platform-specific (`html[data-platform=...]`) and nested
 * overrides are deliberately out of scope: the plugin consumes no platform
 * token.
 */
function loadThemePalettes() {
  const env = { light: {}, dark: {} }
  for (const file of THEME_FILES) {
    const rules = parseCssRules(readFileSync(join(fixtureDir, file), 'utf8'))
    for (const { selector, block } of rules) {
      const parts = selectorList(selector)
      const isRoot = parts.includes(':root')
      const isBaseBody = parts.includes('body') || parts.includes('body *')
      const isExactDark = parts.length === 1 && parts[0] === 'body[data-ds-dark-theme]'
      if (!isRoot && !isBaseBody && !isExactDark) continue
      for (const declaration of splitDeclarations(block)) {
        const colon = declaration.indexOf(':')
        if (colon === -1) continue
        const property = declaration.slice(0, colon).trim()
        if (!property.startsWith('--dsw-')) continue
        const value = declaration.slice(colon + 1).trim().replace(/\s+/g, ' ')
        // :root and body rules are the light defaults. In the dark environment
        // the dark blocks are applied after those same defaults.
        if (isExactDark) env.dark[property] = value
        else {
          env.light[property] = value
          env.dark[property] = value
        }
      }
    }
  }
  return env
}

function resolveToken(name, env, stack = []) {
  if (!Object.prototype.hasOwnProperty.call(env, name)) {
    throw new Error(`unknown token ${name} (stack: ${stack.join(' -> ') || 'root'})`)
  }
  if (stack.includes(name)) throw new Error(`cyclic token ${name}`)
  const raw = env[name]
  const nextStack = [...stack, name]
  const unresolved = []
  const resolved = raw.replace(/var\((--[a-z0-9-]+)\)/g, (match, dependency) => {
    try {
      return resolveToken(dependency, env, nextStack)
    } catch (error) {
      unresolved.push(String(error.message || error))
      return match
    }
  })
  if (unresolved.length > 0) throw new Error(unresolved[0])
  if (/\bvar\(/.test(resolved)) {
    // Only fallback-bearing var() calls can reach here, and none is accepted:
    // a token that depends on a missing fallback does not resolve cleanly.
    throw new Error(`unresolved var() in ${name}: ${raw}`)
  }
  return resolved
}

function resolveValue(value, env) {
  const resolved = value.replace(/var\((--[a-z0-9-]+)\)/g, (match, name) => resolveToken(name, env))
  if (/\bvar\(/.test(resolved)) throw new Error(`unresolved var() in value: ${value}`)
  return resolved
}

function parseColor(value) {
  const text = value.trim().toLowerCase()
  if (text === 'transparent') return [0, 0, 0, 0]
  const match = /^rgba?\(([^)]+)\)$/.exec(text)
  if (match === null) throw new Error(`not an rgb()/rgba() color: ${value}`)
  const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3) throw new Error(`not an rgb()/rgba() color: ${value}`)
  const channel = (part) => part.endsWith('%') ? Number(part.slice(0, -1)) * 2.55 : Number(part)
  let alpha = 1
  if (parts.length >= 4) alpha = parts[3].endsWith('%') ? Number(parts[3].slice(0, -1)) / 100 : Number(parts[3])
  const rgba = [channel(parts[0]), channel(parts[1]), channel(parts[2]), alpha]
  if (rgba.some((number) => Number.isNaN(number))) throw new Error(`bad color channel in ${value}`)
  return rgba
}

function colorFromDeclaration(value, env) {
  const resolved = resolveValue(value, env)
  const found = /rgba?\([^)]*\)/.exec(resolved)
  if (found === null) throw new Error(`no color found in declaration: ${value} -> ${resolved}`)
  return parseColor(found[0])
}

function composite(foreground, background) {
  const alpha = foreground[3]
  return [
    foreground[0] * alpha + background[0] * (1 - alpha),
    foreground[1] * alpha + background[1] * (1 - alpha),
    foreground[2] * alpha + background[2] * (1 - alpha),
    1,
  ]
}

function luminance([r, g, b]) {
  const linear = (channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(foreground, background) {
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function sameColor(a, b) {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.5)
}

/* ------------------------------------------------------------------ *
 * 3. Parse the plugin's own injected stylesheet                        *
 * ------------------------------------------------------------------ */
function parsePluginRules(css) {
  const rules = []
  for (const chunk of css.split('}')) {
    const open = chunk.indexOf('{')
    if (open === -1) continue
    const selector = chunk.slice(0, open).trim()
    const block = chunk.slice(open + 1).trim()
    if (selector === '' || block === '') continue
    const declarations = {}
    for (const declaration of block.split(';')) {
      const colon = declaration.indexOf(':')
      if (colon === -1) continue
      declarations[declaration.slice(0, colon).trim().toLowerCase()] = declaration.slice(colon + 1).trim()
    }
    rules.push({ selector, declarations })
  }
  return rules
}

/* ------------------------------------------------------------------ *
 * 4. Checks                                                            *
 * ------------------------------------------------------------------ */
const css = captureInjectedCss()
const manifest = JSON.parse(readFileSync(join(fixtureDir, 'manifest.json'), 'utf8'))
equal('theme fixture records DSH 0.3.0-rc.3', [manifest.dshVersion, manifest.packageVersion], [DSH_VERSION, DSH_VERSION])
check('theme fixture is the ui-theme package', manifest.package === '@deepseek-ai/dsh-client-ui-theme' && manifest.license === 'MIT')

for (const file of THEME_FILES) {
  const text = readFileSync(join(fixtureDir, file), 'utf8')
  check(`vendored ${file} matches manifest SHA-256`, sha256(text) === manifest.files[file]?.sha256)
}

// When the test runs on a machine with DSH 0.3.0-rc.3 installed, prove the
// vendored fixture is byte-identical to the live theme sheets.
const installDir = process.env.DSH_INSTALL_DIR
let liveChecked = false
if (typeof installDir === 'string' && installDir !== '' && existsSync(join(installDir, 'package.json'))) {
  try {
    const installedVersion = JSON.parse(readFileSync(join(installDir, 'package.json'), 'utf8')).version
    if (installedVersion === DSH_VERSION) {
      liveChecked = true
      const mismatches = []
      for (const file of THEME_FILES) {
        const livePath = join(installDir, '..', '..', '@deepseek-ai', 'dsh-client-ui-theme', 'src', 'styles', file)
        if (!existsSync(livePath) || sha256(readFileSync(livePath, 'utf8')) !== sha256(readFileSync(join(fixtureDir, file), 'utf8'))) {
          mismatches.push(file)
        }
      }
      check('vendored theme sheets match the installed DSH 0.3.0-rc.3 sources', mismatches.length === 0, mismatches.join(', '))
    }
  } catch (error) {
    console.log(`info  live DSH theme comparison skipped: ${String(error.message || error)}`)
  }
}
// A packaged Desktop installation lives inside app.asar, which plain Node
// cannot read. When the session exposes the Electron runtime, use it as Node
// just for this hash-only comparison; failure falls back to the vendored copy.
if (!liveChecked && typeof installDir === 'string' && installDir !== ''
  && typeof process.env.DSH_NODE_EXECUTABLE === 'string' && existsSync(process.env.DSH_NODE_EXECUTABLE)) {
  const probe = [
    "const fs=require('fs'),p=require('path'),c=require('crypto');",
    'const d=process.env.DSH_INSTALL_DIR;',
    "const out={version:JSON.parse(fs.readFileSync(p.join(d,'package.json'),'utf8')).version,files:{}};",
    "const theme=p.resolve(d,'../..','@deepseek-ai/dsh-client-ui-theme');",
    "out.themeVersion=JSON.parse(fs.readFileSync(p.join(theme,'package.json'),'utf8')).version;",
    `for(const f of ${JSON.stringify(THEME_FILES)}) out.files[f]=c.createHash('sha256').update(fs.readFileSync(p.join(theme,'src/styles',f))).digest('hex');`,
    'console.log(JSON.stringify(out));',
  ].join(' ')
  const result = spawnSync(process.env.DSH_NODE_EXECUTABLE, ['-e', probe], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 15000,
  })
  if (result.status === 0) {
    try {
      const live = JSON.parse(result.stdout.trim().split('\n').at(-1))
      if (live.version === DSH_VERSION && live.themeVersion === DSH_VERSION) {
        liveChecked = true
        const mismatches = THEME_FILES.filter((file) => live.files[file] !== manifest.files[file]?.sha256)
        check('vendored theme sheets match the installed DSH 0.3.0-rc.3 sources', mismatches.length === 0, mismatches.join(', '))
      }
    } catch (error) {
      console.log(`info  live DSH theme comparison skipped: ${String(error.message || error)}`)
    }
  }
}
if (!liveChecked) console.log('info  DSH_INSTALL_DIR does not point at 0.3.0-rc.3; using vendored theme sheets only')

const palettes = loadThemePalettes()
check('fixture parser found both palettes', Object.keys(palettes.light).length > 150 && Object.keys(palettes.dark).length > 150,
  `light=${Object.keys(palettes.light).length} dark=${Object.keys(palettes.dark).length}`)
for (const token of ['--dsw-alias-bg-layer-2', '--dsw-alias-label-primary', '--dsw-alias-border-l3', '--dsw-alias-state-warn-tertiary', '--dsw-elevation-prominent', '--dsw-radius-sm']) {
  check(`fixture defines ${token} in both palettes`, palettes.light[token] !== undefined && palettes.dark[token] !== undefined)
}

const rules = parsePluginRules(css)
const ruleBySelector = new Map(rules.map((rule) => [rule.selector, rule]))
function declaration(selector, property) {
  const rule = ruleBySelector.get(selector)
  if (rule === undefined) throw new Error(`missing rule ${selector}`)
  const value = rule.declarations[property]
  if (value === undefined) throw new Error(`missing ${property} in ${selector}`)
  return value
}
function colorDeclaration(selector, property, env) {
  return colorFromDeclaration(declaration(selector, property), env)
}
function tokenColor(token, env) {
  return parseColor(resolveToken(token, env))
}

check('client injects a non-trivial stylesheet', rules.length >= 20 && css.includes('--dsw-'), `${rules.length} rules`)

const referenced = [...new Set([...css.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((match) => match[1]))].sort()
const missingLight = referenced.filter((token) => palettes.light[token] === undefined)
const missingDark = referenced.filter((token) => palettes.dark[token] === undefined)
check('every used --dsw-* token exists in the light palette', missingLight.length === 0, missingLight.join(', '))
check('every used --dsw-* token exists in the dark palette', missingDark.length === 0, missingDark.join(', '))
check('every used --dsw-* token resolves to a concrete value in both palettes', (() => {
  const failed = []
  for (const token of referenced) {
    for (const [palette, env] of Object.entries(palettes)) {
      try { resolveToken(token, env) } catch (error) { failed.push(`${palette}:${token}:${error.message}`) }
    }
  }
  if (failed.length > 0) console.log('  resolution failures:', failed.join(' | '))
  return failed.length === 0
})(), `${referenced.length} tokens`)
check('injected CSS has no token fallback values', !/var\(--dsw-[a-z0-9-]+[^)]*,/.test(css))
check('injected CSS has no hex/rgb/hsl color literals', !/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(css))
check('injected CSS has no dark-only or color-scheme selectors', !/data-ds-dark-theme|prefers-color-scheme|color-scheme/i.test(css))
check('injected CSS has no fixed color names outside transparent/inherit/currentColor', (() => {
  const suspicious = []
  const colorProps = new Set(['color', 'background', 'background-color', 'border', 'border-color', 'border-top', 'border-bottom', 'border-left', 'border-right', 'box-shadow', 'accent-color', 'outline', 'outline-color'])
  for (const rule of rules) {
    for (const [property, value] of Object.entries(rule.declarations)) {
      if (!colorProps.has(property)) continue
      if (!value.includes('var(--dsw-') && !/^(?:transparent|inherit|currentColor|0|none)$/.test(value.trim())) {
        suspicious.push(`${rule.selector} ${property}: ${value}`)
      }
    }
  }
  if (suspicious.length > 0) console.log('  literal declarations:', suspicious.join(' | '))
  return suspicious.length === 0
})())

// Surfaces that must keep their selectors / class contract.
const requiredSelectors = [
  '.dsh-enh-menu-item', '.dsh-enh-menu-icon', '.dsh-enh-foot', '.dsh-enh-trash-panel',
  '.dsh-enh-trash-row', '.dsh-enh-trash-check', '.dsh-enh-trash-meta', '.dsh-enh-trash-empty',
  '.dsh-enh-btn', '.dsh-enh-btn-primary', '.dsh-enh-btn-danger', '.dsh-enh-notice',
  '.dsh-enh-overlay', '.dsh-enh-dialog', '.dsh-enh-dialog-body', '.dsh-enh-dialog-error',
  '.dsh-enh-dialog-note', '.dsh-enh-footer-button', '.dsh-enh-footer-badge', '.dsh-enh-icon-button',
  '.dsh-enh-ws-status', '.dsh-enh-ws-status-badge', '.dsh-enh-ws-status-icon',
  '.dsh-enh-retention', '.dsh-enh-retention-label', '.dsh-enh-retention-input', '.dsh-enh-retention-hint',
  '.dsh-enh-ws-status-icon[data-state="warning"]', '.dsh-enh-ws-status-icon[data-state="ongoing"]',
  '.dsh-enh-ws-status-icon[data-state="error"]', '.dsh-enh-ws-status-icon[data-state="done"]',
  '.dsh-enh-ws-status-badge[data-state="warning"]', '.dsh-enh-ws-status-badge[data-state="ongoing"]',
  '.dsh-enh-ws-status-badge[data-state="error"]', '.dsh-enh-ws-status-badge[data-state="done"]',
  '.dsh-enh-trash-list',
  'button.dsh-enh-menu-item-danger', 'button.dsh-enh-menu-item-danger:hover',
  '.dsh-enh-menu-item-danger .dsh-enh-menu-danger-color',
]
const absentSelectors = requiredSelectors.filter((selector) => !ruleBySelector.has(selector))
check('all public UI class selectors remain present', absentSelectors.length === 0, absentSelectors.join(', '))
// Workspace-level status badges: each state has its own tinted pill and
// semantic icon colour; only the running spinner animates. Session rows gain
// no dot styles.
for (const [selector, property, expected] of [
  ['.dsh-enh-ws-status', 'display', 'inline-flex'],
  ['.dsh-enh-ws-status', 'flex', 'none'],
  ['.dsh-enh-ws-status-badge', 'display', 'inline-flex'],
  ['.dsh-enh-ws-status-badge', 'background', 'var(--dsw-alias-interactive-bg-hover)'],
  ['.dsh-enh-ws-status-badge', 'color', 'var(--dsw-alias-label-primary)'],
  ['.dsh-enh-ws-status-badge', 'height', '18px'],
  ['.dsh-enh-ws-status-badge[data-state="warning"]', 'background', 'var(--dsw-alias-state-warn-tertiary)'],
  ['.dsh-enh-ws-status-badge[data-state="error"]', 'background', 'var(--dsw-alias-interactive-bg-hover-danger)'],
  ['.dsh-enh-ws-status-badge[data-state="ongoing"]', 'background', 'var(--dsw-alias-state-business-tertiary)'],
  ['.dsh-enh-ws-status-badge[data-state="done"]', 'background', 'var(--dsw-alias-state-success-tertiary)'],
  ['.dsh-enh-ws-status-icon', 'display', 'inline-flex'],
  ['.dsh-enh-ws-status-icon', 'width', '12px'],
  ['.dsh-enh-ws-status-icon', 'height', '12px'],
  ['.dsh-enh-ws-status-icon[data-state="warning"]', 'color', 'var(--dsw-alias-state-warn-primary)'],
  ['.dsh-enh-ws-status-icon[data-state="ongoing"]', 'color', 'var(--dsw-alias-state-business-primary)'],
  ['.dsh-enh-ws-status-icon[data-state="ongoing"]', 'animation', 'dsh-enh-spin 1.2s linear infinite'],
  ['.dsh-enh-ws-status-icon[data-state="error"]', 'color', 'var(--dsw-alias-state-error-primary)'],
  ['.dsh-enh-ws-status-icon[data-state="done"]', 'color', 'var(--dsw-alias-state-success-primary)'],
]) {
  check(`workspace status badge CSS: ${selector} ${property}`,
    declaration(selector, property) === expected, declaration(selector, property))
}
check('only the running icon animates (one spinner), with a reduced-motion fallback',
  (css.match(/animation:dsh-enh-spin/g) || []).length === 1
    && css.includes('@keyframes dsh-enh-spin')
    && css.includes('to{transform:rotate(360deg)}')
    && css.includes('@media (prefers-reduced-motion: reduce)')
    && css.includes('.dsh-enh-ws-status-icon[data-state="ongoing"]{animation:none}'))
check('session-row blue dot styles, halo and old lone-dot styles are removed',
  !css.includes('dsh-enh-unread-dot') && !css.includes('dsh-enh-ws-done-dot'))
check('the retention control sits below the header and keeps its explanation unstyled by fixed colours',
  declaration('.dsh-enh-retention-hint', 'color') === 'var(--dsw-alias-label-secondary)'
    && declaration('.dsh-enh-retention', 'flex') === 'none'
    && declaration('.dsh-enh-retention-dirty', 'color') === 'var(--dsw-alias-state-warn-label)')
// The modal panel itself must not scroll: only the list scrolls, while the
// header, notice and the empty-trash footer stay fixed inside the dialog.
check('the modal trash panel clips its content and is a shrinkable flex column',
  declaration('.dsh-enh-trash-modal .dsh-enh-trash-panel', 'flex') === '1 1 auto'
    && declaration('.dsh-enh-trash-modal .dsh-enh-trash-panel', 'overflow') === 'hidden'
    && declaration('.dsh-enh-trash-modal .dsh-enh-trash-panel', 'min-height') === '0')
check('only the trash list owns vertical scrolling in the modal',
  declaration('.dsh-enh-trash-modal .dsh-enh-trash-list', 'flex') === '1 1 auto'
    && declaration('.dsh-enh-trash-modal .dsh-enh-trash-list', 'overflow-y') === 'auto'
    && declaration('.dsh-enh-trash-modal .dsh-enh-trash-list', 'min-height') === '0'
    && declaration('.dsh-enh-trash-list', 'display') === 'flex')
check('the modal header, notice and empty-trash footer never shrink away',
  declaration('.dsh-enh-trash-modal .dsh-enh-trash-head,.dsh-enh-trash-modal .dsh-enh-trash-foot,.dsh-enh-trash-modal .dsh-enh-notice', 'flex') === 'none')
check('the bulk-delete workspace menu entry uses danger label and hover tokens',
  declaration('button.dsh-enh-menu-item-danger', 'color') === 'var(--dsw-alias-state-error-primary)'
    && declaration('button.dsh-enh-menu-item-danger:hover', 'background') === 'var(--dsw-alias-interactive-bg-hover-danger)'
    && declaration('.dsh-enh-menu-item-danger .dsh-enh-menu-danger-color', 'color') === 'var(--dsw-alias-state-error-primary)')

/* ------------------------------------------------------------------ *
 * 5. Evaluate real light / dark colors and contrast                    *
 * ------------------------------------------------------------------ */
function evaluatePalette(env, label) {
  const col = (selector, property) => colorDeclaration(selector, property, env)
  const dialogBg = col('.dsh-enh-dialog', 'background')
  const dialogText = col('.dsh-enh-dialog', 'color')
  const dialogSecondary = col('.dsh-enh-dialog-body', 'color')
  const overlay = col('.dsh-enh-overlay', 'background')
  const primaryBg = col('.dsh-enh-btn-primary', 'background')
  const primaryText = col('.dsh-enh-btn-primary', 'color')
  const primaryHoverBg = col('.dsh-enh-btn-primary:hover', 'background')
  const dangerText = col('.dsh-enh-btn-danger', 'color')
  const dangerBorder = colorFromDeclaration(declaration('.dsh-enh-btn-danger', 'border-color'), env)
  const dangerHoverBg = col('.dsh-enh-btn-danger:hover', 'background')
  const errorText = col('.dsh-enh-dialog-error', 'color')
  const errorBg = col('.dsh-enh-dialog-error', 'background')
  const errorBorder = colorFromDeclaration(declaration('.dsh-enh-dialog-error', 'border'), env)
  const noticeBg = col('.dsh-enh-notice', 'background')
  const noticeText = col('.dsh-enh-notice', 'color')
  const rowText = col('.dsh-enh-trash-panel', 'color')
  const rowBorder = colorFromDeclaration(declaration('.dsh-enh-trash-row', 'border'), env)
  const rowHover = col('.dsh-enh-trash-row:hover', 'background')
  const hintText = col('.dsh-enh-trash-hint', 'color')
  const buttonText = col('.dsh-enh-btn', 'color')
  const buttonBorder = colorFromDeclaration(declaration('.dsh-enh-btn', 'border'), env)
  const footerText = col('.dsh-enh-footer-button', 'color')
  const footerPressed = col('.dsh-enh-footer-button[aria-pressed="true"]', 'color')
  const badgeBg = col('.dsh-enh-footer-badge', 'background')
  const badgeText = col('.dsh-enh-footer-badge', 'color')
  const menuText = col('.dsh-enh-menu-item', 'color')
  const menuIcon = col('.dsh-enh-menu-icon', 'color')
  const menuHover = col('.dsh-enh-menu-item:hover', 'background')
  const iconButton = col('.dsh-enh-icon-button', 'color')
  const checkAccent = col('.dsh-enh-trash-check', 'accent-color')

  const base = tokenColor('--dsw-alias-bg-base', env)
  const sidebarFill = tokenColor('--dsw-specific-sidebar-fill', env)
  const menuSurface = composite(tokenColor('--dsw-specific-menu', env), base)
  const errorSurface = composite(errorBg, dialogBg)
  const rowHoverSurface = composite(rowHover, base)
  const dialogBgRgb = [dialogBg[0], dialogBg[1], dialogBg[2], 1]
  const baseRgb = [base[0], base[1], base[2], 1]
  const sidebarRgb = [sidebarFill[0], sidebarFill[1], sidebarFill[2], 1]
  const buttonBorderOnDialog = composite(buttonBorder, dialogBgRgb)
  const rowBorderOnPage = composite(rowBorder, baseRgb)
  const dangerBorderOnDialog = composite(dangerBorder, dialogBgRgb)
  const errorBorderOnDialog = composite(errorBorder, dialogBgRgb)

  const results = {
    dialogBg, dialogText, dialogSecondary, overlay, primaryBg, primaryText, primaryHoverBg,
    dangerText, dangerBorder, dangerHoverBg, errorText, errorBg, errorBorder, noticeBg, noticeText,
    rowBorder, rowHover, buttonBorder, footerText, footerPressed, badgeBg, badgeText, menuHover,
    checkAccent, menuSurface, sidebarFill, base,
  }

  check(`${label}: dialog text contrast`, contrast(dialogText, dialogBgRgb) >= 7, contrast(dialogText, dialogBgRgb).toFixed(2))
  check(`${label}: dialog secondary text contrast`, contrast(dialogSecondary, dialogBgRgb) >= 4.5, contrast(dialogSecondary, dialogBgRgb).toFixed(2))
  check(`${label}: dialog note text contrast`, contrast(col('.dsh-enh-dialog-note', 'color'), dialogBgRgb) >= 4.5)
  check(`${label}: icon button text contrast`, contrast(iconButton, dialogBgRgb) >= 4.5)
  check(`${label}: primary button text contrast`, contrast(primaryText, primaryBg) >= 4.5, contrast(primaryText, primaryBg).toFixed(2))
  check(`${label}: primary button hover keeps text contrast`, contrast(primaryText, composite(primaryHoverBg, dialogBgRgb)) >= 4.5,
    contrast(primaryText, composite(primaryHoverBg, dialogBgRgb)).toFixed(2))
  check(`${label}: primary button hover changes surface`, !sameColor(primaryBg, primaryHoverBg))
  check(`${label}: regular button text contrast`, contrast(buttonText, dialogBgRgb) >= 4.5, contrast(buttonText, dialogBgRgb).toFixed(2))
  check(`${label}: regular button border is visible`, contrast(buttonBorderOnDialog, dialogBgRgb) >= 1.15, contrast(buttonBorderOnDialog, dialogBgRgb).toFixed(2))
  check(`${label}: danger button text contrast`, contrast(dangerText, dialogBgRgb) >= 4.5, contrast(dangerText, dialogBgRgb).toFixed(2))
  check(`${label}: danger button border contrast`, contrast(dangerBorderOnDialog, dialogBgRgb) >= 3, contrast(dangerBorderOnDialog, dialogBgRgb).toFixed(2))
  check(`${label}: danger hover uses a danger wash`, dangerHoverBg[3] > 0 && dangerHoverBg[0] > dangerHoverBg[1] && dangerHoverBg[0] > dangerHoverBg[2])
  check(`${label}: error message text contrast`, contrast(errorText, errorSurface) >= 4.5, contrast(errorText, errorSurface).toFixed(2))
  check(`${label}: error message has an error accent border`, contrast(errorBorderOnDialog, dialogBgRgb) >= 3, contrast(errorBorderOnDialog, dialogBgRgb).toFixed(2))
  check(`${label}: notice text contrast`, contrast(noticeText, noticeBg) >= 4.5, contrast(noticeText, noticeBg).toFixed(2))
  check(`${label}: trash row text contrast on hover`, contrast(rowText, rowHoverSurface) >= 4.5, contrast(rowText, rowHoverSurface).toFixed(2))
  check(`${label}: trash row border differs from page surface`, contrast(rowBorderOnPage, baseRgb) >= 1.15, contrast(rowBorderOnPage, baseRgb).toFixed(2))
  check(`${label}: trash secondary text contrast`, contrast(hintText, baseRgb) >= 4.5, contrast(hintText, baseRgb).toFixed(2))
  check(`${label}: trash meta/empty text contrast`, contrast(col('.dsh-enh-trash-meta', 'color'), baseRgb) >= 4.5
    && contrast(col('.dsh-enh-trash-empty', 'color'), baseRgb) >= 4.5)
  check(`${label}: sidebar footer button contrast`, contrast(footerText, sidebarRgb) >= 4.5, contrast(footerText, sidebarRgb).toFixed(2))
  check(`${label}: pressed sidebar accent contrast`, contrast(footerPressed, sidebarRgb) >= 3, contrast(footerPressed, sidebarRgb).toFixed(2))
  check(`${label}: footer badge text contrast`, contrast(badgeText, badgeBg) >= 4.5, contrast(badgeText, badgeBg).toFixed(2))
  check(`${label}: footer badge separates from the sidebar`, contrast(badgeBg, sidebarRgb) >= 3, contrast(badgeBg, sidebarRgb).toFixed(2))
  check(`${label}: menu item text contrast`, contrast(menuText, menuSurface) >= 4.5, contrast(menuText, menuSurface).toFixed(2))
  check(`${label}: menu icon contrast`, contrast(menuIcon, menuSurface) >= 4.5, contrast(menuIcon, menuSurface).toFixed(2))
  check(`${label}: menu hover background is translucent and non-zero`, menuHover[3] > 0 && menuHover[3] < 1, `alpha=${menuHover[3]}`)
  check(`${label}: overlay mask is translucent and non-zero`, overlay[3] > 0 && overlay[3] < 1, `alpha=${overlay[3]}`)
  check(`${label}: checkbox accent resolves to a theme color`, checkAccent[3] === 1)

  // Shadows / elevation must resolve and the dialog must consume the shared
  // elevation token instead of a bespoke rgba() shadow.
  const shadow = resolveValue(declaration('.dsh-enh-dialog', 'box-shadow'), env)
  check(`${label}: dialog uses the shared elevation shadow`, declaration('.dsh-enh-dialog', 'box-shadow') === 'var(--dsw-elevation-prominent)'
    && shadow.length > 0 && !shadow.includes('var('))

  return results
}

let light
let dark
try {
  light = evaluatePalette(palettes.light, 'light')
  dark = evaluatePalette(palettes.dark, 'dark')
} catch (error) {
  check('palette evaluation completes', false, String(error.stack || error))
  console.error(error)
}

if (light !== undefined && dark !== undefined) {
  check('light and dark dialogs use different palette surfaces', !sameColor(light.dialogBg, dark.dialogBg)
    && luminance(light.dialogBg) > luminance(dark.dialogBg), `${light.dialogBg.slice(0, 3)} vs ${dark.dialogBg.slice(0, 3)}`)
  check('dialog text flips with the palette', !sameColor(light.dialogText, dark.dialogText))
  check('overlay mask darkens in dark mode', dark.overlay[3] > light.overlay[3], `${light.overlay[3]} -> ${dark.overlay[3]}`)
  check('primary button fill flips with the palette', !sameColor(light.primaryBg, dark.primaryBg)
    && luminance(light.primaryBg) < luminance(dark.primaryBg))
  check('footer badge flips with the palette', !sameColor(light.badgeBg, dark.badgeBg))
  check('notice surface flips with the palette', !sameColor(light.noticeBg, dark.noticeBg))
  check('row and button borders flip with the palette', !sameColor(light.rowBorder, dark.rowBorder)
    && !sameColor(light.buttonBorder, dark.buttonBorder))
  check('muted text flips with the palette', !sameColor(light.footerText, dark.footerText))
  check('danger accent flips with the palette', !sameColor(light.dangerBorder, dark.dangerBorder))
  check('checkbox accent flips with the palette', !sameColor(light.checkAccent, dark.checkAccent))
  // The stylesheet was captured once, before either palette was applied: the
  // same declarations resolving differently is exactly what happens when DSH
  // flips `body[data-ds-dark-theme]` (including when `system` follows the OS).
  check('same injected stylesheet adapts when only the theme attribute changes',
    light.dialogBg[0] === 255 && dark.dialogBg[0] < 100)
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
