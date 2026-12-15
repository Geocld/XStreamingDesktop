// Run on Windows with a local Steam installation after npm run build:video.
const assert = require('node:assert/strict')
const generate = require('./build/Release/effects.node')
const dll = process.env.XSTREAMING_LSFG_DLL ||
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Lossless Scaling\\Lossless.dll'

async function test(w, h) {
  const input = new Uint32Array(w * h)
  const output = new Uint32Array(w * h)
  const times = []
  for (let i = 0; i < 40; ++i) {
    const start = 100 + i * 16
    input.fill(0xff101010)
    for (let y = 200; y < 360; ++y) {
      input.fill(0xffeeeeee, y * w + start, y * w + start + 160)
    }
    const before = performance.now()
    const valid = await generate(dll, w, h, input.buffer, output.buffer, i === 20, 0, 30)
    assert.equal(valid, i !== 0 && i !== 20)
    if (!valid || i < 4) continue
    times.push(performance.now() - before)
    // At half time the moving edge should be 8 pixels behind the new frame.
    const row = output.subarray(280 * w, 281 * w)
    const left = row.findIndex(pixel => (pixel & 255) > 128)
    assert.ok(Math.abs(left - (start - 8)) <= 3, 'Expected edge at ' + (start - 8) + ', got ' + left)
    assert.ok((row[start - 5] & 255) > 180 && (row[start - 12] & 255) < 60)
  }
  times.sort((a, b) => a - b)
  console.log(h + 'p median ' + times[Math.floor(times.length / 2)].toFixed(2) + ' ms')
}

async function testXe(factor, intel = false) {
  const dir = intel ? process.env.XSTREAMING_INTEL_XEFG_DIR : process.env.XSTREAMING_XEFG_DIR ||
    require('node:path').join(process.env.APPDATA, 'dev.openplayer.app', 'storage', 'video-runtimes', 'xefg')
  const w = 1280, h = 720
  const input = new Uint32Array(w * h)
  const output = new Uint32Array(w * h)
  const samples = []
  const timer = setInterval(() => {
    // Allow an occasional skipped sample if the test process was descheduled.
    for (let i = 0; i < 2; ++i) {
      const number = generate(output.buffer)
      if (!number) break
      const x = output.subarray(280 * w, 281 * w).findIndex(p => (p & 255) > 128)
      samples.push({ number, x })
    }
  }, 2)
  try {
    for (let i = 0; i < 14; ++i) {
      input.fill(0xff101010)
      const x = 100 + 24 * i
      for (let y = 200; y < 360; ++y)
        input.fill(0xffeeeeee, y * w + x, y * w + x + 160)
      await generate(dir, w, h, input.buffer, output.buffer, !i, factor, 30, intel)
      await new Promise(resolve => setTimeout(resolve, 33))
    }
    await new Promise(resolve => setTimeout(resolve, 120))
  } finally {
    clearInterval(timer)
    generate()
  }
  const interpolated = samples.filter(({ number, x }) => {
    const step = number - 1
    return step % factor && Math.abs(x - (100 + step * 24 / factor)) <= 2
  })
  console.log((intel ? 'Intel XeFG ' : 'CUDA XeMFG ') + factor + '×', samples.length, 'samples,', interpolated.length, 'verified intermediates')
  assert.ok(interpolated.length >= 5, JSON.stringify(samples.slice(-8)))
}

async function main() {
  if (process.argv[2] === 'intel') return testXe(2, true)
  if (process.argv[2] !== 'xe') {
    await test(1280, 720)
    await test(1920, 1080)
    generate()
  }
  if (process.argv[2] !== 'lsfg')
    for (const factor of [2, 4, 6]) await testXe(factor)
}

main().finally(() => generate())
