import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, copyFile, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { RuntimeInfo } from './videoRuntimes'
import { identifyLsfg, isVulkanDll } from './lsfgFile.js'

const run = promisify(execFile)

// The helper reads shader resources as data. Never execute a user-selected DLL.
// A cache miss (including after macOS clears caches) is repaired automatically.
export async function lsfgInfo(dir: string | undefined, path: string, vulkan: boolean): Promise<Pick<RuntimeInfo, 'status' | 'lsfg4'>> {
    const model = await identifyLsfg(path, vulkan)
    if (model === 'invalid' || model === 'missing') return { status: model }
    const lsfg4 = model === 'lsfg4'
    // Windows starts its worker via the native addon at playback time.
    if (!dir) return { status: path.length >= 1024 ? 'invalid' : 'ready', lsfg4 }
    try {
        if (vulkan) {
            await run(join(dir, 'lsfg-worker'), [path], { timeout: 15000 })
            return { status: 'ready', lsfg4 }
        }
        await run(join(dir, 'lsfg-metal'), [path], {
            env: { HOME: homedir(), NODE_ENV: process.env.NODE_ENV, PATH: '' },
            timeout: 60000,
        })
        return { status: 'ready' }
    } catch {
        return { status: 'invalid', lsfg4 }
    }
}

export async function lsfgRuntime(dir: string, path: string, vulkan = false) {
    return (await lsfgInfo(dir, path, vulkan)).status
}

// Only search app imports and paths approved by the main process. A renderer
// can select a version for this session, never supply a filesystem path.
export async function resolveLsfg(current: string, alternatives: string[], requested?: string) {
    const paths = new Map<'3.1' | '4.0', string>()
    for (const file of new Set([current, ...alternatives])) {
        if (!file) continue
        const kind = await identifyLsfg(file, true)
        if (kind === 'missing' || kind === 'invalid') continue
        const version = kind === 'lsfg4' ? '4.0' : '3.1'
        if (!paths.has(version)) paths.set(version, file)
        if (paths.size === 2) break
    }
    const path = requested === '3.1' || requested === '4.0' ? paths.get(requested) || '' : current
    return { path, models: Array.from(paths.keys()) }
}

// Only replace a working import after the new copy passes the backend check.
export async function importLsfg(dir: string, userData: string, source: string, vulkan = false) {
    const kind = await identifyLsfg(source, vulkan)
    if (kind === 'invalid' || kind === 'missing') return
    // The two generations both ship a Lossless.dll. Preserve a classic import.
    const four = kind === 'lsfg4'
    const folder = four ? join(userData, 'lsfg', '4.0') : join(userData, 'lsfg')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const staging = await mkdtemp(join(folder, 'import-'))
    try {
        const name = isVulkanDll(source) ? 'lsfg-vk.dll' : 'Lossless.dll'
        const temp = join(staging, name)
        await copyFile(source, temp)
        await chmod(temp, 0o600)
        const checked = await lsfgInfo(dir, temp, vulkan)
        if (checked.status !== 'ready' || !!checked.lsfg4 !== four) return
        const path = join(folder, name)
        await rename(temp, path)
        return path
    } finally {
        await rm(staging, { recursive: true, force: true })
    }
}
