// Build the same pinned Vulkan backends as build.sh. No SDK,
// import library or system-wide Vulkan installation is needed at build time.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
process.chdir(__dirname)
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
const out = '../build/Release'
fs.mkdirSync(out, { recursive: true })
if (process.env.XSTREAMING_SKIP_VULKAN === '1') {
  fs.rmSync(path.join(out, 'lsfg-worker.exe'), { force: true })
  return
}
function unpack(repo, rev, digest, name, dir) {
  const file = 'build/' + name + '.tar.gz'
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(file)) {
    run('curl.exe', '-fsSL', '--retry', '3', 'https://codeload.github.com/' + repo + '/tar.gz/' + rev, '-o', file + '.tmp')
    fs.renameSync(file + '.tmp', file)
  }
  if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== digest)
    throw new Error('Checksum mismatch: ' + file)
  run('tar.exe', '-xzf', file, '--strip-components=1', '-C', dir)
}
fs.mkdirSync('build', { recursive: true })
const src = '../build/lsfg-vk-mit'
unpack('PancakeTAS/lsfg-vk', 'ff1a0f72a7d6d08b84d58b7b4dc5f05c9f904f98',
  'a17df3d09c7f41d38ca5c6564ef692e0cb3956810c0203c6c977231746863d47', 'lsfg-vk', src)
unpack('AreChen/LSFG4-VK', 'a99dd2faa08751df7bf56b4657cbdeedb8dfc9ef',
  '1b196837f9291d3083caeb6960fadb14bc12c9ce31d2813e07ad3e8b0993702e', 'lsfg4', '../build/lsfg4-vk')
unpack('KhronosGroup/Vulkan-Headers', 'refs/tags/v1.4.321',
  '7c1874f9186d9e7d5245e279cdccaa77a66ed8f52871b428630aeb771dc7623c', 'headers', 'build/headers')
// Restore blank context lines and apply outside the parent Git index.
for (const [cwd, patch] of [[src, 'stream.patch'], ['../build/lsfg4-vk', 'model.patch']]) execFileSync('git', ['apply', '-'], {
  cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.resolve(src, '..') },
  input: fs.readFileSync(patch, 'utf8').replace(/\r/g, '').replace(/\n\n/g, '\n \n')
})
run('cmake', '-S', '.', '-B', '../build/vk-objects', '-A', 'x64')
run('cmake', '--build', '../build/vk-objects', '--config', 'Release', '--parallel', '4')
const volk = fs.readFileSync(src + '/framegen/include/thirdparty/volk.h', 'utf8')
fs.writeFileSync(out + '/LICENSE-volk', volk.slice(volk.indexOf('Copyright (c) 2018-2025 Arseny')))
fs.copyFileSync('build/headers/LICENSES/Apache-2.0.txt', out + '/LICENSE-Vulkan-Headers')
