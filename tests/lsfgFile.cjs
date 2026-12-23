// Optional arguments are paths to privately owned, supported Steam files.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const { join, basename } = require('node:path')
const { identifyLsfg } = require('../main/lsfgFile.js')

async function test(dir) {
  const file = join(dir, 'Lossless.dll')
  assert.equal(await identifyLsfg(file, true), 'missing')
  for (const size of [0, 3, 2143232, 6267904]) {
    fs.writeFileSync(file, Buffer.alloc(size))
    assert.equal(await identifyLsfg(file, true), 'invalid')
  }

  // Minimal classic resource directories. The legacy backend checks shader contents.
  const pe = Buffer.alloc(1024)
  pe.write('MZ')
  pe.writeUInt32LE(64, 60)
  pe.write('PE', 64)
  pe.writeUInt16LE(1, 70)
  pe.writeUInt16LE(136, 84)
  pe.writeUInt16LE(0x20b, 88)
  pe.writeUInt32LE(4096, 216)
  pe.writeUInt32LE(4096, 236)
  pe.writeUInt32LE(512, 240)
  pe.writeUInt32LE(512, 244)
  pe.writeUInt16LE(1, 526)
  pe.writeUInt32LE(10, 528)
  pe.writeUInt32LE(0x80000020, 532)
  for (let i = 0; i < 26; ++i) {
    pe.writeUInt32LE(i === 25 ? 401 : 255 + i, 560 + 8 * i)
    pe.writeUInt32LE(0x80000180, 564 + 8 * i)
  }
  for (const [count, expected] of [[24,'invalid'], [25,'classic'], [26,'invalid'], [65535,'invalid']]) {
    pe.writeUInt16LE(count, 558)
    fs.writeFileSync(file, pe)
    for (const vulkan of [true, false]) assert.equal(await identifyLsfg(file, vulkan), expected)
  }
  console.log('Checked malformed, classic and incomplete 4.0 resource tables')

  for (const path of process.argv.slice(2)) {
    const kind = await identifyLsfg(path, true)
    assert.ok(['lsfg4','vulkan'].includes(kind))
    const copy = join(dir, basename(path))
    const data = fs.readFileSync(path)
    fs.writeFileSync(copy, data)
    fs.appendFileSync(copy, 'unrelated package metadata')
    assert.equal(await identifyLsfg(copy, true), kind)
    assert.equal(await identifyLsfg(copy, false), 'invalid')
    const wrong = join(dir, kind === 'lsfg4' ? 'lsfg-vk.dll' : 'Lossless.dll')
    fs.copyFileSync(copy, wrong)
    assert.equal(await identifyLsfg(wrong, true), 'invalid')
    // Alter shader payloads while preserving PE directory entries and file size.
    const magic = kind === 'lsfg4' ? Buffer.from('DXBC') : Buffer.from([3,2,35,7])
    for (let i = data.indexOf(magic); i >= 0 && i + 16 < data.length; i = data.indexOf(magic, i + 4))
      data[i + 16] ^= 1
    fs.writeFileSync(copy, data)
    assert.equal(await identifyLsfg(copy, true), 'invalid')
    console.log('Checked repackaged, renamed and changed model data for', kind)
  }
}

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lsfg-check-'))
test(dir).finally(() => fs.rmSync(dir, {recursive:true, force:true}))
