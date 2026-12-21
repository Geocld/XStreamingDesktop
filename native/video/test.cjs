// Run on Windows with a local Steam installation after npm run build:video.
const assert = require('node:assert/strict')
const generate = require('./build/Release/effects.node')
const dll = process.env.XSTREAMING_LSFG_DLL ||
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Lossless Scaling\\Lossless.dll'

async function test(w, h, vulkan = 0, midpointOnly = false) {
  const input = new Uint32Array(w * h)
  const factor = vulkan || 2
  const step = vulkan ? 24 : 16
  const outputs = Array.from({ length: factor - 1 }, (_, i) =>
    midpointOnly && i !== 1 ? null : new ArrayBuffer(input.byteLength))
  const times = []
  for (let i = 0; i < 40; ++i) {
    const start = 100 + i * step
    input.fill(0xff101010)
    for (let y = 200; y < 360; ++y) {
      input.fill(0xffeeeeee, y * w + start, y * w + start + 160)
    }
    const before = performance.now()
    const valid = await generate(dll, w, h, input.buffer, vulkan ? outputs : outputs[0], i === 20, 0, 30)
    assert.equal(valid, i !== 0 && i !== 20)
    if (!valid) continue
    if (i >= 4) times.push(performance.now() - before)
    let previous = start - step
    for (const [j, output] of outputs.entries()) {
      if (!output) continue
      const row = new Uint32Array(output, 280 * w * 4, w)
      const left = row.findIndex(pixel => (pixel & 255) > 128)
      const expected = start - step + step * (j + 1) / factor
      assert.ok(left > previous && left < start && Math.abs(left - expected) <= 3,
        'Expected edge at ' + expected + ', got ' + left)
      assert.ok((row[Math.round(expected) + 3] & 255) > 180 && (row[Math.round(expected) - 4] & 255) < 60)
      previous = left
    }
  }
  assert.equal(generate.produced(), 2 + 38 * factor)
  times.sort((a, b) => a - b)
  console.log(vulkan ? 'Vulkan ' + generate.adapter() : 'D3D11', factor + '×', h + 'p', midpointOnly ? '60Hz' : 'all phases',
    'mean/p50/p95 ms', [times.reduce((a,b) => a + b) / times.length,
      times[Math.floor(times.length / 2)], times[Math.ceil(times.length * .95) - 1]].map(x => x.toFixed(2)).join('/'))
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
  if (process.argv[2] === 'vulkan') {
    const src = new ArrayBuffer(128 * 128 * 4)
    for (const invalid of [[], [src, src, src, src], [src, new ArrayBuffer(1)]])
      assert.throws(() => generate(dll, 128, 128, src, invalid, false, 0, 30), TypeError)
    const kind = await require('../../main/lsfgFile.js').identifyLsfg(dll, true)
    assert.ok(['vulkan', 'lsfg4', 'classic'].includes(kind), 'Unrecognized model resources')
    const modern = kind !== 'classic'
    if (modern) {
      // A Vulkan-only runtime is never valid as a D3D11 input.
      await assert.rejects(generate(dll, 128, 128, src, new ArrayBuffer(src.byteLength), false, 0, 30),
        /classic Lossless\.dll/)
      generate()
    }
    for (const height of [720, 1080, 1440])
      for (const factor of modern ? [2, 3, 4] : [0, 2, 3, 4]) await test(height * 16 / 9, height, factor)
    await test(2560, 1440, 4, true)
    return
  }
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
