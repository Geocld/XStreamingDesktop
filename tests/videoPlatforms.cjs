// Run after building the Electron preload. Exercise routing with a stub
// addon even on hosts that cannot load the other platform's native code.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { createVideoRoute } = require('../renderer/lib/directVideo.ts')
const bundle = fs.readFileSync(path.resolve(__dirname, '../app/preload.js'), 'utf8')

function checkVideoRoute() {
  const frame = (timestamp, type = 'delta') => ({timestamp, type, data: new ArrayBuffer(4)})
  let active = true, requests = 0
  const native = []
  const forward = createVideoRoute((data, timestamp, key) => {
    assert.ok(data instanceof Uint8Array)
    if (!active) return null
    native.push([timestamp, key])
    return true
  }, () => { ++requests })
  // Returning only the first keyframe can stall reception after a few seconds.
  const browser = [frame(1, 'key'), frame(2), frame(3, 'key'), frame(4)].filter(forward)
  assert.deepEqual(native, [[1,true], [2,false], [3,true], [4,false]])
  assert.deepEqual(browser.map(frame => frame.timestamp), [1,3])
  assert.equal(requests, 0)
  active = false
  assert.equal(forward(frame(5)), false)
  assert.equal(requests, 1)
  assert.equal(forward(frame(6, 'key')), true)
  assert.equal(forward(frame(7)), true)
  active = true
  assert.equal(forward(frame(8)), true)
  forward.resume()
  assert.equal(forward(frame(9, 'key')), true)
  assert.equal(forward(frame(10)), false)
  assert.deepEqual(native.slice(-2), [[9,true], [10,false]])
}

async function check(platform, arch, scenario = 'auto') {
  const manual = { 'manual-3x': 3, 'manual-4x': 4 }[scenario]
  const enabled = !!manual || ['auto', 'lsfg4', 'opt-in', 'failed', 'exit', 'no-xid', 'spawn-error', 'high-refresh', 'auto-fps', '60fps'].includes(scenario)
  const api = {}
  const native = []
  const noop = () => {}
  // The automatic FPS probe initializes WebGL before any video frames arrive.
  const gl = new Proxy({}, { get: () => () => true })
  const input = []
  let worker, marker, launches = 0
  const lsfg4 = scenario === 'lsfg4' || scenario === 'missing-vulkan4'
  const missingVulkan = scenario === 'missing-vulkan' || scenario === 'missing-vulkan4'
  const mock = {
    contextBridge: { exposeInMainWorld: (name, value) => { api[name] = value } },
    ipcRenderer: { invoke: async () => ({lsfg4, path: lsfg4 ? 'Lossless.dll' : missingVulkan ? 'C:\\local\\lsfg-vk.dll' : 'test.dll', status: 'ready',
      refreshHz: scenario === 'high-refresh' || scenario === 'failed' ? 119.93 : 60, xid: scenario === 'no-xid' ? undefined : 123}) },
  }
  const context = {
    module: {exports: {}}, exports: {}, console, __dirname, performance, Buffer, Uint8Array, setInterval, clearInterval,
    process: { platform, arch, getSystemVersion: () => '15.1', resourcesPath: '/app',
      env: { DISPLAY: scenario === 'headless' ? '' : ':0',
        XS_DMABUF: scenario === 'off' ? '0' : scenario === 'opt-in' ? '1' : undefined } },
    require(name) {
      if (name === 'electron') return mock
      if (name === 'node:fs') return { ...fs, existsSync: file => !missingVulkan || !file.endsWith('lsfg-worker.exe'),
        readdirSync: () => scenario === 'no-gpu' ? ['card0'] : ['renderD128'],
        accessSync(file) {
          if (scenario === 'missing' && file.endsWith('lsfg-dmabuf')) throw Error('ENOENT')
          if (scenario === 'denied' && file.startsWith('/dev/')) throw Error('EACCES')
        } }
      if (name.endsWith('.node')) { native.push(name.replaceAll('\\','/')); return noop }
      if (name === 'node:child_process') return { spawn(binary, args, options) {
        assert.ok(platform === 'linux' && enabled)
        assert.ok(binary.endsWith('lsfg-dmabuf'))
        assert.equal(args[2], String(manual || 2))
        assert.equal(options.env.XS_DMABUF_FPS, scenario === 'auto-fps' ? '0' : scenario === '60fps' ? '60' : '30')
        if (manual) assert.equal(options.env.XS_LSFG_FLOW, manual === 3 ? '75' : '100')
        if (scenario === 'spawn-error') throw Error('spawn failed')
        launches++
        worker = Object.assign(new EventEmitter(), {
          stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: noop,
        })
        worker.stdin.on('data', data => input.push(data))
        return worker
      } }
      return require(name)
    },
    window: { addEventListener: noop, removeEventListener: noop },
    document: { documentElement: { dataset: {} }, body: {appendChild: el => { marker = el }}, querySelector: () => null, createElement: () => ({
      dataset: {}, getContext: type => type === 'webgl2' ? gl : {scale: noop, fillRect: noop, getImageData: () => ({data: new Uint8Array(72)})}, addEventListener: noop, remove: noop,
    }) },
    requestAnimationFrame: () => 1, cancelAnimationFrame: noop,
  }
  context.global = context
  vm.runInNewContext(bundle, context)
  const video = api.videoEffects
  if (platform === 'darwin' && arch !== 'arm64') return assert.equal(video, undefined)
  assert.equal(video.metal, platform === 'darwin')
  assert.equal(video.windowsVulkan, platform === 'win32' && !missingVulkan)
  assert.equal(video.vulkan, platform === 'linux')
  for (const method of ['prepareVideo', 'compressedVideo'])
    assert.equal(typeof video[method], platform === 'linux' && enabled ? 'function' : 'undefined')
  if (platform !== 'linux') {
    const statuses = []
    await video.start({mode:'lsfg', fps:30, lsfgFactor:2, fsr:false, sharpness:2}, s=>statuses.push(s))
    if (missingVulkan) {
      assert.deepEqual(statuses, ['vulkan_failed'])
      assert.equal(native.length, 0)
      return
    }
    assert.deepEqual(statuses, [])
    assert.equal(native.length, 1)
    assert.ok(native[0].endsWith(platform === 'darwin' ? '/metal/effects.node' : '/Release/effects.node'))
  } else if (enabled) {
    const unit = new Uint8Array([0, 0, 1, 0x65])
    video.prepareVideo()
    const statuses = []
    const lsfgFactor = manual || (['auto', 'high-refresh', 'failed'].includes(scenario) ? 0 : 2)
    const fps = scenario === 'auto-fps' ? 0 : scenario === '60fps' ? 60 : 30
    // The first keyframe may arrive before the connected event starts the worker.
    if (scenario === 'auto') assert.equal(video.compressedVideo(unit, 2, true), true)
    let multiplierEnabled
    await video.start({mode:'lsfg', fps, lsfgFactor, flow:manual === 3 ? 75 : manual === 4 ? 100 : 0, fsr:false, sharpness:2}, (s, models, version, multiplier) => {
      statuses.push(s)
      multiplierEnabled = multiplier
    })
    try {
      if (scenario === 'no-xid' || scenario === 'spawn-error') {
        assert.equal(launches, 0)
        assert.equal(video.compressedVideo(unit, 1, true), null)
        return
      }
      assert.equal(launches, 1)
      assert.equal(context.document.documentElement.dataset.directVideo, 'true')
      if (scenario !== 'auto') {
        assert.equal(video.compressedVideo(unit, 1, false), false)
        assert.equal(video.compressedVideo(unit, 2, true), true)
      }
      worker.stdout.write('{"input":30,"output":60,"display":60}\n')
      assert.deepEqual(statuses, [])
      if (scenario === 'failed') {
        worker.emit('error', Error('missing VA decoder'))
        assert.equal(launches, 1)
        assert.equal(video.compressedVideo(unit, 3, false), null)
        return
      }
      worker.stdout.write('{"presented":true}\n')
      assert.deepEqual(statuses, ['active'])
      assert.equal(multiplierEnabled, true)
      const factor = manual || 2
      worker.stdout.write(JSON.stringify({detected: 30, input: 30, output: 30 * factor, display: 60}) + '\n')
      const rates = JSON.parse(marker.dataset.rates)
      assert.equal(rates.engine, lsfg4 ? 'VA-API · Vulkan · LSFG 4.0 2×' : `VA-API · Vulkan ${factor}×`)
      assert.equal(rates.output, 30 * factor)
      assert.equal(rates.display, 60)
      assert.equal(rates.detected, fps === 0 ? 30 : undefined)
      assert.equal(video.compressedVideo(unit, 3, false), true)
      const packets = Buffer.concat(input)
      assert.equal(packets.length, 40)
      assert.equal(packets.readUInt32LE(0), 4)
      assert.equal(packets.readUInt32LE(4), 2)
      assert.equal(packets.readUInt32LE(24), 3)
      assert.deepEqual(packets.subarray(16,20), Buffer.from(unit))
      if (scenario === 'auto') {
        Object.assign(context.window, {innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1.5})
        let drawer = true
        const dialog = {
          querySelector: selector => drawer && selector === '[data-stream-menu="right"]',
          getBoundingClientRect: () => ({left: 960}),
        }
        context.document.querySelector = selector => selector === '[role="dialog"]' ? dialog : null
        assert.equal(video.compressedVideo(unit, 4, false), true)
        assert.equal(Buffer.concat(input).readUInt32LE(52), (480 << 16) | 1080)
        drawer = false
        assert.equal(video.compressedVideo(unit, 5, false), true)
        assert.equal(Buffer.concat(input).readUInt32LE(72), 0xffffffff)
        // Both overlays share stdin with compressed packets. At 150% DPI,
        // update only changed regions and never consume an RTP timestamp.
        const panel = {
          id: 'performances', textContent: '60 FPS',
          getBoundingClientRect: () => ({width: 4, height: 2, right: 4, bottom: 2}),
          querySelectorAll: () => [],
        }
        const notice = {getBoundingClientRect: () => ({left: 100, top: 60, width: 90, height: 30})}
        context.document.querySelector = selector => selector.startsWith('#performances') ? panel :
          selector.startsWith('.stream-notices') ? notice : null
        input.length = 0
        assert.equal(video.compressedVideo(unit, 6, false), true)
        const overlays = Buffer.concat(input)
        assert.equal(overlays.readUInt32LE(0), 0xfffffffe)
        assert.equal(overlays.readUInt32LE(8), (150 << 16) | 90)
        assert.equal(overlays.readUInt32LE(12), (135 << 16) | 45)
        assert.equal(overlays.readUInt32LE(16), 0xffffffff)
        assert.equal(overlays.readUInt32LE(20), 72)
        assert.equal(overlays.readUInt32LE(108), 6)
        input.length = 0
        assert.equal(video.compressedVideo(unit, 7, false), true)
        assert.equal(Buffer.concat(input).length, 20)
        input.length = 0
        context.document.querySelector = () => null
        assert.equal(video.compressedVideo(unit, 8, false), true)
        const clear = Buffer.concat(input)
        assert.equal(clear.length, 52)
        assert.equal(clear.readUInt32LE(0), 0xfffffffe)
        assert.equal(clear.readUInt32LE(12), 0)
        assert.equal(clear.readUInt32LE(16), 0xffffffff)
        assert.equal(clear.readUInt32LE(20), 0)
        assert.equal(clear.readUInt32LE(36), 8)
      }
      if (scenario === 'exit' || manual) {
        worker.emit('exit', 1)
        assert.equal(launches, 2)
        assert.equal(video.compressedVideo(unit, 4, false), false)
        assert.equal(video.compressedVideo(unit, 5, true), true)
        worker.stdout.write('{"presented":true}\n')
        assert.deepEqual(statuses, ['active'])
        worker.emit('exit', 1)
        assert.equal(launches, 2)
        assert.equal(video.compressedVideo(unit, 6, false), null)
      }
    } finally {
      video.stop()
      assert.equal(context.document.documentElement.dataset.directVideo, undefined)
    }
    assert.equal(video.compressedVideo(unit, 4, true), null)
  }
}

;(async () => {
  checkVideoRoute()
  for (const scenario of ['auto','lsfg4','opt-in','off','missing','headless','no-gpu','denied','no-xid','failed','exit','spawn-error','high-refresh','manual-3x','manual-4x','auto-fps','60fps']) {
    await check('linux','x64',scenario)
  }
  await check('win32','x64')
  await check('win32','x64','missing-vulkan')
  await check('win32','x64','missing-vulkan4')
  await check('darwin','arm64')
  await check('darwin','x64')
  console.log('Preload platform isolation passed')
})().catch(error => {console.error(error);process.exitCode=1})
