#!/usr/bin/env node
/*
 * Builds the sanitized README images/GIFs.
 *
 * - Uses a standalone, synthetic demo page (no real workspace/session data).
 * - Inlines the DSH theme tokens, the plugin's own extracted CSS and the four
 *   production SVG status glyphs, so the rendered badges match the real UI.
 * - Drives one local headless Chrome over the DevTools protocol, captures
 *   deterministic frames, and assembles GIFs with Pillow.
 *
 * Run: node scripts/readme-media/build.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const outRoot = join(root, 'docs', 'assets')
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

const LANGS = ['en', 'zh']
const SCENES = [
  { name: 'hero', scene: 'hero', width: 1200, height: 720, dpr: 2, kind: 'png' },
  { name: 'workspace-menu', scene: 'workspace-menu', width: 880, height: 380, dpr: 2, kind: 'png' },
  { name: 'workspace-status', scene: 'status', width: 640, height: 300, dpr: 1, kind: 'gif', frames: 24, duration: 100 },
  { name: 'multi-select', scene: 'multiselect', width: 760, height: 440, dpr: 1, kind: 'gif', frames: 30, duration: 160 },
  { name: 'trash-retention', scene: 'trash', width: 900, height: 500, dpr: 2, kind: 'png' },
  { name: 'trash-retention', scene: 'trash-gif', width: 760, height: 560, dpr: 1, kind: 'gif', frames: 26, duration: 140 },
]

function extractPluginCss(clientSource) {
  const match = clientSource.match(/const CSS = `([\s\S]*?)`\n/)
  if (!match) throw new Error('Could not locate the injected CSS template in lib/client.js')
  return match[1]
    .replaceAll('${ROW_FLAG}', 'data-dsh-enh-hidden-row')
    .replaceAll('${WS_ACTIVE_ATTR}', 'data-dsh-enh-multi-active')
    .replaceAll('${SELECTED_ATTR}', 'data-dsh-enh-selected')
}

async function composeHtml(tempDir) {
  const client = await readFile(join(root, 'lib/client.js'), 'utf8')
  const themeDir = join(root, 'test/fixtures/dsh-0.3.0-rc.3/theme')
  const theme = (await Promise.all(['base.css', 'design-platform.css', 'gradient-shadow-text.css']
    .map((file) => readFile(join(themeDir, file), 'utf8')))).join('\n')
  const scene = await readFile(join(here, 'scene.html'), 'utf8')
  const demoCss = await readFile(join(here, 'demo.css'), 'utf8')
  const demoJs = await readFile(join(here, 'demo.js'), 'utf8')
  const html = scene
    .replace('/*__THEME__*/', () => theme)
    .replace('/*__PLUGIN_CSS__*/', () => extractPluginCss(client))
    .replace('/*__DEMO_CSS__*/', () => demoCss)
    .replace('/*__DEMO_JS__*/', () => demoJs)
  const file = join(tempDir, 'index.html')
  await writeFile(file, html, 'utf8')
  return file
}

class Cdp {
  constructor(url) {
    this.nextId = 0
    this.pending = new Map()
    this.ws = new WebSocket(url)
  }
  async open() {
    await new Promise((resolvePromise, reject) => {
      this.ws.addEventListener('open', resolvePromise, { once: true })
      this.ws.addEventListener('error', () => reject(new Error('DevTools WebSocket failed to open')), { once: true })
    })
    this.ws.addEventListener('message', (event) => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      if (message.id === undefined) return
      const entry = this.pending.get(message.id)
      if (entry === undefined) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message || 'CDP error'}`))
      else entry.resolve(message.result || {})
    })
  }
  send(method, params = {}) {
    const id = this.nextId += 1
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  close() {
    try { this.ws.close() } catch { /* already closed */ }
  }
}

async function launchChrome(tempDir) {
  const profileDir = await mkdtemp(join(tmpdir(), 'dsh-enh-chrome-'))
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--mute-audio', '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] })
  const portFile = join(profileDir, 'DevToolsActivePort')
  let port = null
  for (let attempt = 0; attempt < 150; attempt += 1) {
    await sleep(80)
    if (chrome.exitCode !== null) throw new Error(`Chrome exited early with code ${chrome.exitCode}`)
    if (!existsSync(portFile)) continue
    const text = await readFile(portFile, 'utf8').catch(() => '')
    const first = text.split('\n')[0].trim()
    if (/^\d+$/.test(first)) { port = Number(first); break }
  }
  if (port === null) throw new Error('Chrome did not expose a DevTools port')
  let target = null
  for (let attempt = 0; attempt < 50 && target === null; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null)
    if (response !== null && response.ok) {
      const list = await response.json()
      target = list.find((item) => item.type === 'page' && typeof item.webSocketDebuggerUrl === 'string') || null
    }
    if (target === null) await sleep(100)
  }
  if (target === null) throw new Error('No Chrome page target available')
  const cdp = new Cdp(target.webSocketDebuggerUrl)
  await cdp.open()
  return { chrome, cdp, profileDir }
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise })
  if (result.exceptionDetails) {
    throw new Error(`Evaluation failed: ${result.exceptionDetails.text || ''} ${JSON.stringify(result.exceptionDetails.exception?.description || '')}`)
  }
  return result.result?.value
}

function assembleGif(framesDir, outFile, durationMs) {
  const script = [
    'import os, sys',
    'from PIL import Image',
    'frames_dir, out, duration = sys.argv[1], sys.argv[2], int(sys.argv[3])',
    'names = sorted(n for n in os.listdir(frames_dir) if n.endswith(".png"))',
    'frames = [Image.open(os.path.join(frames_dir, n)).convert("RGB") for n in names]',
    'w, h = frames[0].size',
    'montage = Image.new("RGB", (w, h * len(frames)))',
    'for i, frame in enumerate(frames): montage.paste(frame, (0, i * h))',
    'palette = montage.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)',
    'indexed = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]',
    'indexed[0].save(out, save_all=True, append_images=indexed[1:], duration=duration, loop=0, optimize=True, disposal=1)',
  ].join('\n')
  const result = spawnSync('python3', ['-c', script, framesDir, outFile, String(durationMs)], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`GIF assembly failed: ${result.stderr || result.stdout}`)
}

function optimizePng(file) {
  const temp = `${file}.tmp.png`
  const result = spawnSync('magick', [file, '-strip', '-define', 'png:compression-level=9', temp], { encoding: 'utf8' })
  if (result.status === 0 && existsSync(temp)) {
    return temp
  }
  return null
}

async function main() {
  const tempDir = await mkdtemp(join(tmpdir(), 'dsh-enh-media-'))
  let chromeHandle = null
  try {
    const htmlFile = await composeHtml(tempDir)
    chromeHandle = await launchChrome(tempDir)
    const { cdp } = chromeHandle
    const baseUrl = pathToFileURL(htmlFile).href
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    const report = []
    for (const lang of LANGS) {
      const outDir = join(outRoot, lang)
      await mkdir(outDir, { recursive: true })
      for (const scene of SCENES) {
        const version = `${lang}-${scene.scene}-${Date.now()}`
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: scene.width, height: scene.height, deviceScaleFactor: scene.dpr, mobile: false,
        })
        const url = `${baseUrl}?lang=${lang}&scene=${scene.scene}&v=${version}`
        await cdp.send('Page.navigate', { url })
        let ready = false
        for (let attempt = 0; attempt < 160 && !ready; attempt += 1) {
          await sleep(40)
          ready = await evaluate(cdp, `location.href.includes(${JSON.stringify(`v=${version}`)}) && window.__READY__ === true`).catch(() => false)
        }
        if (!ready) throw new Error(`Scene did not become ready: ${lang}/${scene.scene}`)
        // Give web fonts/theme tokens a beat to settle before the first capture.
        await evaluate(cdp, 'document.fonts.ready.then(() => true)', true).catch(() => {})
        const ext = scene.kind === 'gif' ? 'gif' : 'png'
        const outFile = join(outDir, `${scene.name}.${ext}`)
        if (scene.kind === 'gif') {
          const framesDir = join(tempDir, `${lang}-${scene.scene}`)
          await mkdir(framesDir, { recursive: true })
          for (let frame = 0; frame < scene.frames; frame += 1) {
            await evaluate(cdp, `window.__renderFrame(${frame}, ${scene.frames})`, true)
            const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
            await writeFile(join(framesDir, `frame-${String(frame).padStart(3, '0')}.png`), Buffer.from(shot.data, 'base64'))
          }
          assembleGif(framesDir, outFile, scene.duration)
        } else {
          await evaluate(cdp, 'window.__renderFrame(0, 1)', true)
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
          const rawFile = join(tempDir, `${lang}-${scene.scene}.png`)
          await writeFile(rawFile, Buffer.from(shot.data, 'base64'))
          const optimized = optimizePng(rawFile)
          if (optimized !== null) await writeFile(outFile, await readFile(optimized))
          else await writeFile(outFile, await readFile(rawFile))
        }
        const bytes = (await readFile(outFile)).length
        const sha = createHash('sha256').update(await readFile(outFile)).digest('hex').slice(0, 12)
        report.push({ lang, file: `${lang}/${scene.name}.${ext}`, bytes, sha })
        console.log(`${lang}/${scene.name}.${ext}  ${(bytes / 1024).toFixed(1)} KB  sha256:${sha}`)
      }
    }
  } finally {
    if (chromeHandle !== null) {
      chromeHandle.cdp.close()
      try { chromeHandle.chrome.kill('SIGTERM') } catch { /* already exited */ }
      await sleep(100)
      await rm(chromeHandle.profileDir, { recursive: true, force: true }).catch(() => {})
    }
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
