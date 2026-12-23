// Node 22.18+, Linux. The optional integration test uses a local DLL only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { identifyLsfg } = require('../main/lsfgFile.js')
const { vulkanWorker } = require('../main/vulkanWorker.ts')
const { importLsfg, lsfgRuntime, resolveLsfg } = require('../main/lsfgRuntime.ts')

async function test() {
  const dir = resolve(process.argv[2] || 'native/video/build/linux')
  const binary = join(dir, 'lsfg-worker')
  fs.accessSync(binary, fs.constants.X_OK)
  const tmp = fs.mkdtempSync(join(tmpdir(), 'LSFG Vulkan '))
  const invalid = join(tmp, 'Lossless.dll')
  fs.writeFileSync(invalid, 'invalid')
  const w = 384, h = 256
  const src = new Uint32Array(w * h)
  const run = (worker, dst, reset = false) => worker('', w, h, src.buffer, dst, reset)
  try {
    assert.equal(await lsfgRuntime(dir, invalid, true), 'invalid')
    await assert.rejects(run(vulkanWorker(binary, invalid), new ArrayBuffer(src.byteLength)), /worker exited/)
    console.log('Rejected invalid DLL and handled worker exit')
    const unknown = join(tmp, 'lsfg-vk.dll')
    fs.writeFileSync(unknown, Buffer.alloc(2143232))
    assert.equal(await lsfgRuntime(dir, unknown, true), 'invalid')
    assert.equal(await lsfgRuntime(dir, unknown, false), 'invalid')
    assert.equal(await importLsfg(dir, tmp, unknown, true), undefined)
    await assert.rejects(run(vulkanWorker(binary, unknown), new ArrayBuffer(src.byteLength)), /worker exited/)
    fs.writeFileSync(invalid, Buffer.alloc(6267904))
    assert.equal(await lsfgRuntime(dir, invalid, true), 'invalid')
    assert.equal(await importLsfg(dir, tmp, invalid, true), undefined)
    await assert.rejects(run(vulkanWorker(binary, invalid), new ArrayBuffer(src.byteLength)), /worker exited/)
    const dll = process.env.XSTREAMING_LSFG_DLL
    if (!dll) return
    const four = await identifyLsfg(dll, true) === 'lsfg4'
    if (four) {
      const { lsfgInfo } = require('../main/lsfgRuntime.ts')
      assert.deepEqual(await lsfgInfo(dir, dll, true), { status: 'ready', lsfg4: true })
      assert.deepEqual(await lsfgInfo(undefined, dll, true), { status: 'ready', lsfg4: true })
      assert.equal(await lsfgRuntime(dir, dll, false), 'invalid')
    }
    const saved = await importLsfg(dir, tmp, dll, true)
    assert.equal(saved, join(tmp, 'lsfg', four ? '4.0' : '', /lsfg-vk\.dll$/i.test(dll) ? 'lsfg-vk.dll' : 'Lossless.dll'))
    assert.equal(await importLsfg(dir, tmp, invalid, true), undefined)
    assert.deepEqual(fs.readFileSync(saved), fs.readFileSync(dll))
    const version = four ? '4.0' : '3.1'
    const other = version === '4.0' ? '3.1' : '4.0'
    assert.deepEqual(await resolveLsfg('', [invalid, saved], version), { path: saved, models: [version] })
    assert.equal((await resolveLsfg(saved, [invalid], other)).path, '')
    assert.equal((await resolveLsfg(saved, [], '/untrusted.dll')).path, saved)
    const worker = vulkanWorker(binary, saved)
    try {
      for (const factor of [2, 3, 4]) {
        const outputs = Array.from({ length: factor - 1 }, () => new ArrayBuffer(src.byteLength))
        const before = worker.produced()
        for (let i = 0; i < 5; ++i) {
          const x = 48 + i * 12
          src.fill(0xff111111)
          for (let y = 64; y < 192; ++y) src.fill(0xffeeeeee, y * w + x, y * w + x + 128)
          const ready = await run(worker, factor === 2 ? outputs[0] : outputs)
          assert.equal(ready, i > 0)
          if (!ready) continue
          let previous = x - 12
          for (let j = 0; j < outputs.length; ++j) {
            const row = new Uint32Array(outputs[j], 128 * w * 4, w)
            const left = row.findIndex(v => (v & 255) > 128)
            const expected = x - 12 + 12 * (j + 1) / factor
            assert.ok(left > previous && left < x && Math.abs(left - expected) <= 2,
              `${factor}× frame ${i}, phase ${j + 1}: expected ${expected}, got ${left}`)
            previous = left
          }
        }
        assert.equal(worker.produced() - before, 1 + 4 * factor)
        console.log('Verified ordered motion and output count at', factor + '×')
      }
      const dst = new ArrayBuffer(src.byteLength)
      assert.equal(await run(worker, dst), false) // factor change
      assert.equal(await run(worker, dst), true)
      assert.equal(await run(worker, dst, true), false)
      assert.equal(await run(worker, dst), true)
    } finally {
      worker()
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
