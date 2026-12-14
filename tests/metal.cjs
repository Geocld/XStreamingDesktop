// macOS 15+, Apple Silicon, Node 22.18+. No network or external shader tools.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { importMetal, metalRuntime } = require('../main/metalRuntime.ts')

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
    fs.writeFileSync(input, 'invalid')
    assert.equal(await importMetal(dir, tmp, input), undefined)
    assert.deepEqual(fs.readFileSync(saved), fs.readFileSync(dll))
    console.log('Verified offline conversion, private copy and invalid replacement rollback')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
