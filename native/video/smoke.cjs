// Run via Electron after building app/preload.js. No Xbox login needed.
const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')
const assert = require('node:assert/strict')

if (process.env.VULKAN) {
  app.commandLine.appendSwitch('use-vulkan')
  app.commandLine.appendSwitch('enable-features', 'Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiIgnoreDriverChecks,VaapiVideoDecoder,PlatformHEVCDecoderSupport,CanvasOopRasterization')
  app.commandLine.appendSwitch('enable-zero-copy')
  app.commandLine.appendSwitch('ignore-gpu-blocklist')
}

async function stream(mode, fsr, loopback, height, duration, pause, motion, codec) {
  const video = document.querySelector('video')
  video.style.width = '1920px'
  video.style.height = '1080px'
  video.style.objectFit = 'contain'
  const source = document.createElement('canvas')
  source.width = height * 16 / 9
  source.height = height
  const ctx = source.getContext('2d')
  let frame = 0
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
    ctx.fillRect(100 + (Math.floor(frame / 2) % 60) * 16, 200, 160, 160)
    writer.write(new VideoFrame(source, { timestamp: Math.round(frame++ * 1e6 / 60) }))
  }, 4)
  const sender = new RTCPeerConnection()
  const receiver = new RTCPeerConnection()
  if (loopback) {
    sender.onicecandidate = e => e.candidate && receiver.addIceCandidate(e.candidate)
    receiver.onicecandidate = e => e.candidate && sender.addIceCandidate(e.candidate)
    receiver.ontrack = e => { video.srcObject = new MediaStream([e.track]) }
    if (codec) {
      receiver.addTransceiver('video', { direction: 'recvonly' })
      if (!window.preferHevc(receiver)) throw new Error('No HEVC receiver')
      await receiver.setLocalDescription(await receiver.createOffer())
      sender.addTrack(track)
      await sender.setRemoteDescription(receiver.localDescription)
      await sender.setLocalDescription(await sender.createAnswer())
      await receiver.setRemoteDescription(sender.localDescription)
    } else {
      const transceiver = sender.addTransceiver(track, { direction: 'sendonly' })
      const codecs = RTCRtpSender.getCapabilities('video').codecs.filter(c => c.mimeType === 'video/H264')
      if (codecs.length) transceiver.setCodecPreferences(codecs)
      await sender.setLocalDescription(await sender.createOffer())
      await receiver.setRemoteDescription(sender.localDescription)
      await receiver.setLocalDescription(await receiver.createAnswer())
      await sender.setRemoteDescription(receiver.localDescription)
    }
  } else {
    video.srcObject = new MediaStream([track])
  }
  await video.play()
  const statuses = []
  window.videoEffects.start({ mode, fps: 30, fsr, sharpness: 2 }, status => statuses.push(status))
  const start = performance.now()
  while (!statuses.length && performance.now() - start < 15000)
    await new Promise(resolve => setTimeout(resolve, 50))
  console.log('Video status ' + statuses.join(','))
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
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
  await sleep(duration)
  const canvas = document.getElementById('video-effects')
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
    const timeout = setTimeout(() => reader.cancel(), 2600)
    try {
      while (performance.now() - start < 2000) {
        const { value, done } = await reader.read()
        if (done) break
        try {
          await value.copyTo(row, { rect, format: 'RGBA' })
        } finally {
          value.close()
        }
        let left = 0
        while (left < width && row[left * 4] < 128) ++left
        const delta = Math.round((left - previous) / scale)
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
    motionStats = { count, changesPerSecond: Math.round(1000 * changed / (performance.now() - start)), steps }
  }
  const rates = JSON.parse(canvas?.dataset.rates || 'null')
  let negotiated
  if (loopback) {
    const stats = await receiver.getStats()
    stats.forEach(r => {
      if (r.type === 'inbound-rtp' && r.kind === 'video') negotiated = stats.get(r.codecId)?.mimeType
    })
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
  return { statuses, rates, negotiated, motionStats, waiting, decodedHeight, outputHeight, playing, stopped: !document.getElementById('video-effects') }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 360, height: 220, focusable: false, skipTaskbar: true,
    webPreferences: {
      sandbox: false,
      backgroundThrottling: false,
      preload: path.resolve(__dirname, '../../app/preload.js')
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
  await win.loadURL('data:text/html,<style>video,canvas{position:absolute;inset:0;transform:scale(0.16);transform-origin:top left}</style><div id="videoHolder"><video muted></video></div>')
  win.showInactive()
  if (process.env.CODEC) {
    const ts = require('typescript')
    const source = require('node:fs').readFileSync(path.resolve(__dirname, '../../renderer/lib/videoCodec.ts'), 'utf8')
    const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
    await win.webContents.executeJavaScript('(function(exports){' + js + '\n})(window)')
  }
  for (const mode of (process.env.MODES || 'lsfg,xe2,xe4,xe6').split(',')) {
    pixels = undefined
    diagnostics.length = 0
    console.log('Starting', mode, 'renderer', win.webContents.getOSProcessId())
    const fsr = mode === 'xe4' || mode === 'lsfg' || mode === 'intel2'
    const args = JSON.stringify([mode, fsr, !!process.env.LOOPBACK, Number(process.env.HEIGHT || 720),
      Number(process.env.DURATION || 3200), !!process.env.PAUSE, !!process.env.MOTION, process.env.CODEC])
    const result = await win.webContents.executeJavaScript('(' + stream.toString() + ')(...' + args + ')')
    console.log(mode, result)
    if (process.env.CODEC) assert.equal(result.negotiated, 'video/' + process.env.CODEC)
    const [white, black] = await pixels
    console.log('Composited light/dark pixels', white, black)
    assert.ok(white > 160 && black < 80)
    if (process.env.EXPECT_FAILURE) {
      assert.deepEqual(result.statuses, ['active', 'failed'])
      assert.ok(result.playing && result.outputHeight === undefined && result.stopped)
      continue
    }
    assert.deepEqual(result.statuses, ['active'])
    if (process.env.RESTART) assert.ok(result.playing && diagnostics.some(msg => msg.includes('Video worker exited')))
    if (process.env.MOTION) assert.ok(result.motionStats.changesPerSecond > 30)
    if (process.env.PAUSE) assert.ok(result.waiting && result.playing)
    if (fsr) assert.ok(result.outputHeight >= 1080)
    const { input, output, display } = result.rates
    assert.ok(result.stopped && display > 30 && input > 15)
    assert.ok(output > input * 1.4 && output >= display - 3)
  }
  app.quit()
}).catch(error => {
  console.error(error)
  app.exit(1)
})
