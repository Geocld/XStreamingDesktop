// Run via Electron after building app/preload.js. No Xbox login needed.
const { app, BrowserWindow, ipcMain, protocol } = require('electron')
const path = require('node:path')
const assert = require('node:assert/strict')

const lsfgOnly = process.platform === 'darwin' || process.platform === 'linux'
if (lsfgOnly) protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }])

const { identifyLsfg } = require('../../main/lsfgFile.js')
let lsfg4 = false
ipcMain.handle('video-runtime', async (_, action, engine) => {
  if (lsfgOnly) {
    const dll = process.env.XSTREAMING_LSFG_DLL
    lsfg4 = await identifyLsfg(dll, true) === 'lsfg4'
    return { path: dll, lsfg4, refreshHz: Number(process.env.REFRESH_HZ || 60), status: dll && engine === 'lsfg' ? 'ready' : 'missing' }
  }
  const paths = {
    lsfg: process.env.XSTREAMING_LSFG_DLL || path.join(process.env['ProgramFiles(x86)'], 'Steam/steamapps/common/Lossless Scaling/Lossless.dll'),
    intel: process.env.XSTREAMING_INTEL_XEFG_DIR || path.join(__dirname, 'build/intel'),
    cuda: process.env.XSTREAMING_XEFG_DIR || path.join(process.env.APPDATA, 'dev.openplayer.app/storage/video-runtimes/xefg')
  }
  lsfg4 = engine === 'lsfg' && await identifyLsfg(paths.lsfg, true) === 'lsfg4'
  return { path: paths[engine], lsfg4, status: 'ready', refreshHz: Number(process.env.REFRESH_HZ || 60) }
})

if (process.env.VULKAN) {
  app.commandLine.appendSwitch('use-vulkan')
  app.commandLine.appendSwitch('enable-features', 'Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiIgnoreDriverChecks,VaapiVideoDecoder,PlatformHEVCDecoderSupport,CanvasOopRasterization')
  app.commandLine.appendSwitch('enable-zero-copy')
  app.commandLine.appendSwitch('ignore-gpu-blocklist')
}

async function stream(mode, fsr, loopback, height, duration, pause, motion, auto, sourceRate, change, lsfgFactor, lsfgBackend) {
  const video = document.querySelector('video')
  video.style.width = '1920px'
  video.style.height = '1080px'
  video.style.objectFit = 'contain'
  const source = document.createElement('canvas')
  source.width = height * 16 / 9
  source.height = height
  const ctx = source.getContext('2d')
  let frame = 0
  const emitted = new Float64Array(60)
  const track = new MediaStreamTrackGenerator({ kind: 'video' })
  const writer = track.writable.getWriter()
  let startTime = performance.now()
  let paused = false
  const timer = setInterval(() => {
    if (paused) return
    if (performance.now() - startTime < frame * 1000 / 60) return
    ctx.fillStyle = '#111'
    ctx.fillRect(0, 0, source.width, source.height)
    ctx.fillStyle = '#eee'
    // A stationary patch lets the test detect a black compositor output.
    ctx.fillRect(0, 0, source.width / 4, Math.min(180, source.height / 4))
    const step = sourceRate === 60 ? 1 : 2
    const position = Math.floor(frame / step) % 60
    if (frame % step === 0) emitted[position] = performance.now()
    ctx.fillRect(100 + position * 16, 200, 160, 160)
    writer.write(new VideoFrame(source, { timestamp: Math.round(frame++ * 1e6 / 60) }))
  }, 4)
  const sender = new RTCPeerConnection()
  const receiver = new RTCPeerConnection()
  if (loopback) {
    sender.onicecandidate = e => e.candidate && receiver.addIceCandidate(e.candidate)
    receiver.onicecandidate = e => e.candidate && sender.addIceCandidate(e.candidate)
    receiver.ontrack = e => { video.srcObject = new MediaStream([e.track]) }
    const transceiver = sender.addTransceiver(track, { direction: 'sendonly' })
    if (mode === 'lsfg') {
      const params = transceiver.sender.getParameters()
      params.degradationPreference = 'maintain-resolution'
      params.encodings[0].maxBitrate = 60000000
      await transceiver.sender.setParameters(params)
    }
    const codecs = RTCRtpSender.getCapabilities('video').codecs.filter(c => c.mimeType === 'video/H264')
    if (codecs.length) transceiver.setCodecPreferences(codecs)
    await sender.setLocalDescription(await sender.createOffer())
    await receiver.setRemoteDescription(sender.localDescription)
    await receiver.setLocalDescription(await receiver.createAnswer())
    await sender.setRemoteDescription(receiver.localDescription)
  } else {
    video.srcObject = new MediaStream([track])
  }
  await video.play()
  const statuses = []
  window.videoEffects.start({ mode, lsfgFactor, lsfgBackend, fps: auto ? 0 : sourceRate, fsr, sharpness: 2 }, status => statuses.push(status))
  const start = performance.now()
  while (!statuses.length && performance.now() - start < 15000)
    await new Promise(resolve => setTimeout(resolve, 50))
  console.log('Video status ' + statuses.join(','))
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const detected = []
  if (change) {
    for (const next of [60, 30]) {
      await sleep(3200)
      detected.push(JSON.parse(document.getElementById('video-effects')?.dataset.rates || '{}').detected)
      sourceRate = next
    }
  }
  let waiting = false
  if (pause) {
    await sleep(1600)
    paused = true
    await sleep(2700)
    waiting = document.documentElement.dataset.frameGeneration === 'waiting' &&
      !document.getElementById('video-effects')
    startTime = performance.now() - frame * 1000 / 60
    paused = false
  }
  async function videoStats() {
    const result = {}
    for (const peer of [sender, receiver]) {
      const stats = await peer.getStats()
      stats.forEach(r => {
        if (r.kind !== 'video') return
        if (r.type === 'outbound-rtp') {
          result.encoded = r.framesEncoded
          result.encodeTime = r.totalEncodeTime
        } else if (r.type === 'inbound-rtp') {
          result.decoded = r.framesDecoded
          result.decodeTime = r.totalDecodeTime
          result.negotiated = stats.get(r.codecId)?.mimeType
          result.dropped = r.framesDropped
        }
      })
    }
    return result
  }
  const initial = loopback && await videoStats()
  const samples = []
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const raw = record.target.dataset.rates
      if (record.target.id === 'video-effects' && raw) samples.push(JSON.parse(raw))
    }
  })
  observer.observe(document.getElementById('videoHolder'), { subtree: true, attributes: true, attributeFilter: ['data-rates'] })
  const started = performance.now()
  const firstFrame = frame
  await sleep(duration)
  observer.disconnect()
  const canvas = document.getElementById('video-effects')
  // Freeze playback metrics before captureStream adds a second GPU readback.
  const rates = JSON.parse(canvas?.dataset.rates || 'null')
  let transport
  if (samples.length) {
    const mean = key => +(samples.reduce((sum, r) => sum + r[key], 0) / samples.length).toFixed(1)
    console.log('Playback averages', JSON.stringify({ samples: samples.length, input: mean('input'),
      output: mean('output'), display: mean('display'), minDisplay: Math.min(...samples.map(r => r.display)) }))
  }
  if (loopback) {
    const elapsed = performance.now() - started
    const end = await videoStats()
    const rate = n => +(1000 * n / elapsed).toFixed(1)
    const encoded = end.encoded - initial.encoded
    const decoded = end.decoded - initial.decoded
    transport = { negotiated: end.negotiated, sourceFps: rate(frame - firstFrame),
      encodedFps: rate(encoded), decodedFps: rate(decoded), dropped: end.dropped - initial.dropped,
      encodeMs: encoded ? +(1000 * (end.encodeTime - initial.encodeTime) / encoded).toFixed(2) : undefined,
      decodeMs: decoded ? +(1000 * (end.decodeTime - initial.decodeTime) / decoded).toFixed(2) : undefined }
  }
  // Measure movement in the rendered image. Counting draw calls alone
  // cannot tell whether the same original was shown twice.
  let motionStats
  if (motion && canvas) {
    const [outputTrack] = canvas.captureStream().getVideoTracks()
    const reader = new MediaStreamTrackProcessor({ track: outputTrack }).readable.getReader()
    const width = canvas.width
    const scale = canvas.height / height
    const row = new Uint8Array(width * 4)
    const rect = { x: 0, y: Math.round(330 * scale / 2) * 2, width, height: 1 }
    const start = performance.now()
    let changed = 0, previous = -1, count = 0
    const steps = {}
    const delays = []
    const timeout = setTimeout(() => reader.cancel(), 2600)
    try {
      while (performance.now() - start < 2000) {
        const { value, done } = await reader.read()
        if (done) break
        // For a planar frame the first plane already contains luma.
        const planar = value.format === 'I420' || value.format === 'NV12'
        try {
          await value.copyTo(row, planar ? { rect } : { rect, format: 'RGBA' })
        } finally {
          value.close()
        }
        let left = 0
        while (left < width && row[left * (planar ? 1 : 4)] < 128) ++left
        const delta = Math.round((left - previous) / scale)
        const index = (left / scale - 100) / 16
        if (index >= 0 && index < 59 && emitted[Math.floor(index)]) {
          const age = performance.now() - emitted[Math.floor(index)] - (index % 1) * 1000 / sourceRate
          if (age > 0 && age < 500) delays.push(age)
        }
        if (previous >= 0 && left < width && Math.abs(delta) >= 2) changed++
        steps[delta] = (steps[delta] || 0) + 1
        previous = left
        count++
      }
    } finally {
      clearTimeout(timeout)
      await reader.cancel()
      outputTrack.stop()
    }
    delays.sort((a,b) => a-b)
    motionStats = { captureRates: JSON.parse(canvas.dataset.rates || 'null'),
      count, changesPerSecond: Math.round(1000 * changed / (performance.now() - start)), steps,
      medianMs: Math.round(delays[Math.floor(delays.length * .5)]), p95Ms: Math.round(delays[Math.floor(delays.length * .95)]) }
  }
  const outputHeight = canvas?.height
  const decodedHeight = video.videoHeight
  const before = video.currentTime
  await new Promise(resolve => setTimeout(resolve, 250))
  const playing = video.currentTime > before
  window.videoEffects.stop()
  clearInterval(timer)
  await writer.close()
  video.pause()
  video.srcObject = null
  sender.close()
  receiver.close()
  track.stop()
  if (auto) detected.push(rates?.detected)
  return { statuses, rates, detected, ...transport, motionStats, waiting, decodedHeight, outputHeight, playing, stopped: !document.getElementById('video-effects') }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 360, height: 220, focusable: false, skipTaskbar: true,
    webPreferences: {
      sandbox: false,
      backgroundThrottling: false,
      preload: process.env.BASELINE ? path.resolve(process.env.BASELINE) : path.resolve(__dirname, '../../app/preload.js')
    }
  })
  let pixels
  const diagnostics = []
  ipcMain.on('video-effects-error', (_, mode, reason) => {
    diagnostics.push(reason)
    console.log(mode, reason)
  })
  win.webContents.on('console-message', e => {
    console.log(e.message)
    if (e.message === 'Video status active') {
      pixels = new Promise(resolve => setTimeout(resolve, 1000)).then(async () => {
        const snapshot = (await win.webContents.capturePage()).resize({ width: 320, height: 180 })
        const rgba = snapshot.toBitmap()
        return [rgba[(10 * 320 + 10) * 4], rgba[(10 * 320 + 220) * 4]]
      })
    }
  })
  win.webContents.on('render-process-gone', (_, details) => {
    console.error(details)
    app.exit(1)
  })
  const html = '<style>video,canvas{position:absolute;inset:0;transform:scale(0.16);transform-origin:top left}</style><div id="videoHolder"><video muted></video></div>'
  if (lsfgOnly) protocol.handle('app', () => new Response(html, { headers: { 'content-type': 'text/html' } }))
  await win.loadURL(lsfgOnly ? 'app://./check' : 'data:text/html,' + html)
  win.showInactive()
  for (const mode of (process.env.MODES || (lsfgOnly ? 'lsfg' : 'lsfg,xe2,xe4,xe6')).split(',')) {
    pixels = undefined
    diagnostics.length = 0
    console.log('Starting', mode, 'renderer', win.webContents.getOSProcessId())
    const fsr = process.env.FSR !== '0' && (!!process.env.FSR || ['xe4', 'lsfg', 'intel2'].includes(mode))
    const args = JSON.stringify([mode, fsr, !!process.env.LOOPBACK, Number(process.env.HEIGHT || 720),
      Number(process.env.DURATION || 3200), !!process.env.PAUSE, !!process.env.MOTION,
      !!process.env.AUTO, Number(process.env.SOURCE || 30), !!process.env.CHANGE, Number(process.env.LSFG_FACTOR || process.env.METAL_FACTOR || 0),
      process.env.LSFG_BACKEND || 'auto'])
    const result = await win.webContents.executeJavaScript('(' + stream.toString() + ')(...' + args + ')')
    console.log(mode, result)
    if (mode === 'lsfg') assert.equal(result.decodedHeight, Number(process.env.HEIGHT || 720))
    const [white, black] = await pixels
    console.log('Composited light/dark pixels', white, black)
    assert.ok(white > 160 && black < 80)
    if (process.env.EXPECT_FAILURE) {
      const modern = lsfg4 || /lsfg-vk\.dll$/i.test(process.env.XSTREAMING_LSFG_DLL || '')
      assert.deepEqual(result.statuses, ['active', modern ? 'vulkan_failed' : 'failed'])
      assert.ok(result.playing && result.outputHeight === undefined && result.stopped)
      continue
    }
    assert.deepEqual(result.statuses, ['active'])
    if (process.env.CHANGE) assert.deepEqual(result.detected, [30, 60, 30])
    else if (process.env.AUTO) assert.deepEqual(result.detected, [Number(process.env.SOURCE || 30)])
    if (process.env.RESTART) assert.ok(result.playing && diagnostics.some(msg => msg.includes('Video worker exited')))
    if (process.env.MOTION) assert.ok(result.motionStats.changesPerSecond > 30)
    if (process.env.PAUSE) assert.ok(result.waiting && result.playing)
    if (fsr) assert.ok(result.outputHeight >= 1080)
    const { input, output, display } = result.rates
    if (mode === 'lsfg' && process.env.EXPECT_FACTOR) {
      const factor = Number(process.env.EXPECT_FACTOR)
      const backend = process.env.EXPECT_BACKEND || (process.platform === 'darwin' ? 'Metal' : 'Vulkan')
      assert.equal(result.rates.engine, `LSFG ${lsfg4 ? '4.0' : '3.1'} · ${backend} ${factor}×`)
      assert.ok(Math.abs(output - input * factor) <= factor)
    }
    assert.ok(result.stopped && display > 30 && input > 15)
    assert.ok(output > input * 1.4 && output >= display - 3)
  }
  app.quit()
}).catch(error => {
  console.error(error)
  app.exit(1)
})
