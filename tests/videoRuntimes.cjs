// Run with Node 22.18+ after packaging Windows x64.
const assert = require('node:assert/strict')
const { join, resolve } = require('node:path')
const { defaultRuntime, inspectRuntime } = require('../main/videoRuntimes.ts')

async function main() {
  const resources = resolve(process.argv[2] || 'dist/win-unpacked/resources')
  const intel = join(resources, 'video/build/intel')
  delete process.env.XSTREAMING_INTEL_XEFG_DIR
  assert.equal(defaultRuntime('intel', resources), intel)
  assert.equal(await inspectRuntime('intel', intel), 'ready')
  assert.equal(await inspectRuntime('cuda', intel), 'invalid')
  assert.equal(await inspectRuntime('lsfg', join(intel, 'libxell.dll')), 'invalid')
  assert.equal(await inspectRuntime('lsfg', ''), 'missing')
  assert.equal(await inspectRuntime('intel', resources), 'missing')
  process.env.XSTREAMING_INTEL_XEFG_DIR = 'alternate'
  assert.equal(defaultRuntime('intel', resources), 'alternate')
  console.log('Verified Intel discovery, hash checks, invalid and missing files, and path override')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
