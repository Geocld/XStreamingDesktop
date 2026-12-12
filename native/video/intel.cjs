// Windows packaging hook. Only the upstream, unmodified Intel XeSS 3.0.2
// binaries and both notices are eligible for redistribution here.
const { createHash } = require('node:crypto')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { basename, join } = require('node:path')
const { execFileSync } = require('node:child_process')

const sources = {
  'LICENSE.txt': '784be42c39a4a4d03cf85d88e15e59d75828fca773ce45b8dbfffbd7eaf208df',
  'third-party-programs.txt': 'e8d8899dbfc4de0e8ca25560be9358e03c1405d7c956d20a1838c3c709b9b51c',
  'bin/libxell.dll': 'd2030dcd694fda8f2ec7e044b13e6db8f0b56d4ba9113a5efad334e3f3ded8c7',
  'bin/libxess_fg.dll': 'ec5e0c65e075570c6ede72618bb666d0be0c2e10b2ea9762c0fe8cb8e375ab27',
}

module.exports = async function prepareIntel({ electronPlatformName, arch }) {
  if (electronPlatformName !== 'win32' || arch !== require('electron-builder').Arch.x64) return
  const dest = join(__dirname, 'build', 'intel')
  await mkdir(dest, { recursive: true })
  const base = 'https://raw.githubusercontent.com/intel/xess/8fe81bdbbaf00b3c1b733fd0d830c333dc84e6f0/'
  for (const [file, expected] of Object.entries(sources)) {
    const output = join(dest, basename(file))
    const valid = b => b && createHash('sha256').update(b).digest('hex') === expected
    if (valid(await readFile(output).catch(() => null))) continue
    let bytes
    try {
      const response = await fetch(base + file, { signal: AbortSignal.timeout(90000) })
      if (!response.ok) throw new Error('Intel SDK ' + file + ' HTTP ' + response.status)
      bytes = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      // On Windows use the system certificate store and proxy as a fallback.
      if (process.platform !== 'win32') throw error
      bytes = execFileSync('curl.exe', ['--fail', '--silent', '--show-error', '--max-time', '90', base + file],
        { windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
    }
    if (!valid(bytes)) throw new Error('Invalid Intel SDK digest for ' + file)
    await writeFile(output, bytes)
  }
}
