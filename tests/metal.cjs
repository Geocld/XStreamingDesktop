// macOS 15+, Apple Silicon, Node 22.18+. No network or external shader tools.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { importMetal, metalRuntime } = require('../main/metalRuntime.ts')

function checkFrames(dir, dll) {
  process.env.LSFG_DLL = dll
  const generate = require(join(dir, 'effects.node'))
  const width = 1280, height = 720
  const src = new Uint32Array(width * height)
  const run = dst => generate('', width, height, src.buffer, dst, false)
  assert.throws(() => run([]))
  assert.throws(() => run(Array(4).fill(src.buffer)))
  assert.throws(() => run([src.buffer, new ArrayBuffer(2)]))
  for (const n of [2, 3, 4, 2]) {
    const frames = Array.from({ length: n - 1 }, () => new ArrayBuffer(src.byteLength))
    const before = generate.produced()
    for (let i = 0; i < 12; i++) {
      const x = 100 + i * 16
      src.fill(0xff111111)
      for (let y = 200; y < 360; y++) src.fill(0xffeeeeee, y * width + x, y * width + x + 160)
      const ready = run(n === 2 ? frames[0] : frames)
      assert.equal(ready, i >= 2)
      if (!ready) continue
      let previous = x - 16
      frames.forEach((pixels, j) => {
        const row = new Uint32Array(pixels, 280 * width * 4, width)
        const left = row.findIndex(v => (v & 255) > 128)
        assert.ok(left > previous && left < x)
        assert.ok(Math.abs(left - (x - 16 + 16 * (j + 1) / n)) <= 2)
        previous = left
      })
    }
    assert.equal(generate.produced() - before, 2 + 10 * n)
  }
  generate()
  console.log('Verified Metal 2×, 3×, 4×, ordered motion and multiplier changes')
}

async function test() {
  const dir = resolve(process.argv[2] || 'native/video/build/metal')
  const dll = process.env.XSTREAMING_LSFG_DLL
  assert.ok(dll, 'Set XSTREAMING_LSFG_DLL to your own Lossless.dll')
  const tmp = fs.mkdtempSync(join(tmpdir(), 'Metal import '))
  try {
    const input = join(tmp, 'Lossless.dll')
    fs.copyFileSync(dll, input)
    execFileSync(join(dir, 'lsfg-metal'), [input], {
      env: { HOME: tmp, PATH: '', DEVELOPER_DIR: '/nonexistent', LSFG_CACHE: join(tmp, 'cache') }
    })
    const saved = await importMetal(dir, tmp, input)
    assert.equal(saved, join(tmp, 'lsfg', 'Lossless.dll'))
    fs.unlinkSync(input)
    assert.equal(await metalRuntime(dir, saved), 'ready')
    checkFrames(dir, saved)
    fs.writeFileSync(input, 'invalid')
    assert.equal(await importMetal(dir, tmp, input), undefined)
    assert.deepEqual(fs.readFileSync(saved), fs.readFileSync(dll))
    console.log('Verified offline conversion, private copy and invalid replacement rollback')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
