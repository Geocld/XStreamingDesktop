import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, stat, copyFile, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type { RuntimeInfo } from './videoRuntimes'

const run = promisify(execFile)

async function validateFile(path: string): Promise<RuntimeInfo['status']> {
    if (!path) return 'missing'
    if (basename(path).toLowerCase() !== 'lossless.dll') return 'invalid'
    const file = await stat(path).catch(() => null)
    if (!file) return 'missing'
    return file.isFile() && file.size > 0 && file.size <= 64 * 1024 * 1024 ? 'ready' : 'invalid'
}

// The helper reads shader resources as data. Never execute a user-selected DLL.
// A cache miss (including after macOS clears caches) is repaired automatically.
export async function metalRuntime(dir: string, path: string): Promise<RuntimeInfo['status']> {
    const status = await validateFile(path)
    if (status !== 'ready') return status
    try {
        await run(join(dir, 'lsfg-metal'), [path], {
            env: { HOME: homedir(), NODE_ENV: process.env.NODE_ENV, PATH: '' },
            timeout: 60000,
        })
        return 'ready'
    } catch {
        return 'invalid'
    }
}

// Only replace a working import after the new copy has compiled on this GPU.
export async function importMetal(dir: string, userData: string, source: string) {
    if (await validateFile(source) !== 'ready') return
    const folder = join(userData, 'lsfg')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const staging = await mkdtemp(join(folder, 'import-'))
    try {
        const temp = join(staging, 'Lossless.dll')
        await copyFile(source, temp)
        await chmod(temp, 0o600)
        if (await metalRuntime(dir, temp) !== 'ready') return
        const path = join(folder, 'Lossless.dll')
        await rename(temp, path)
        return path
    } finally {
        await rm(staging, { recursive: true, force: true })
    }
}
