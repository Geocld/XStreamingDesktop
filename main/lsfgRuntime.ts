import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, copyFile, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { RuntimeInfo } from './videoRuntimes'
import { isVulkanDll, validateLsfg } from './lsfgFile.js'

const run = promisify(execFile)

// The helper reads shader resources as data. Never execute a user-selected DLL.
// A cache miss (including after macOS clears caches) is repaired automatically.
export async function lsfgRuntime(dir: string, path: string, vulkan = false): Promise<RuntimeInfo['status']> {
    const status = await validateLsfg(path, vulkan)
    if (status !== 'ready') return status
    try {
        if (vulkan) {
            await run(join(dir, 'lsfg-worker'), [path], { timeout: 15000 })
            return 'ready'
        }
        await run(join(dir, 'lsfg-metal'), [path], {
            env: { HOME: homedir(), NODE_ENV: process.env.NODE_ENV, PATH: '' },
            timeout: 60000,
        })
        return 'ready'
    } catch {
        return 'invalid'
    }
}

// Only replace a working import after the new copy passes the backend check.
export async function importLsfg(dir: string, userData: string, source: string, vulkan = false) {
    if (await validateLsfg(source, vulkan) !== 'ready') return
    const folder = join(userData, 'lsfg')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const staging = await mkdtemp(join(folder, 'import-'))
    try {
        const name = isVulkanDll(source) ? 'lsfg-vk.dll' : 'Lossless.dll'
        const temp = join(staging, name)
        await copyFile(source, temp)
        await chmod(temp, 0o600)
        if (await lsfgRuntime(dir, temp, vulkan) !== 'ready') return
        const path = join(folder, name)
        await rename(temp, path)
        return path
    } finally {
        await rm(staging, { recursive: true, force: true })
    }
}
