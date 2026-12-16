import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

export type Engine = 'lsfg' | 'intel' | 'cuda'
export type RuntimeInfo = {
    xid?: number
    path: string, custom: boolean, status: 'missing' | 'ready' | 'invalid', rejected?: boolean, refreshHz?: number
}

export function defaultRuntime(key: Engine, resources: string) {
    const steam = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam')
    const appData = process.env.APPDATA || ''
    if (key === 'cuda') return process.env.XSTREAMING_XEFG_DIR ||
        join(appData, 'dev.openplayer.app', 'storage', 'video-runtimes', 'xefg')
    if (key === 'lsfg' && process.env.XSTREAMING_LSFG_DLL) return process.env.XSTREAMING_LSFG_DLL
    if (key === 'intel') {
        if (process.env.XSTREAMING_INTEL_XEFG_DIR) return process.env.XSTREAMING_INTEL_XEFG_DIR
        const bundled = join(resources, 'video', 'build', 'intel')
        if (existsSync(join(bundled, 'libxess_fg.dll'))) return bundled
        const local = join(appData, 'xstreaming', 'video-runtimes', 'xefg')
        if (existsSync(join(local, 'libxess_fg.dll'))) return local
    }
    const libraries = new Set([steam])
    try {
        const vdf = readFileSync(join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8')
        for (const match of vdf.matchAll(/"path"\s+"([A-Za-z]:\\[^"]+)"/g))
            libraries.add(match[1].replace(/\\\\/g, '\\'))
    } catch { /* Steam is optional. */ }
    for (const root of libraries) {
        const games = join(root, 'steamapps', 'common')
        if (key === 'lsfg') {
            const dll = join(games, 'Lossless Scaling', 'Lossless.dll')
            if (existsSync(dll)) return dll
        } else {
            const dir = join(games, 'Arc Raiders', 'PioneerGame', 'Binaries', 'Win64')
            if (existsSync(join(dir, 'libxess_fg.dll')) && existsSync(join(dir, 'libxell.dll'))) return dir
        }
    }
    return ''
}

export async function inspectRuntime(key: Engine, path: string): Promise<RuntimeInfo['status']> {
    if (!path) return 'missing'
    if (path.length >= 1024) return 'invalid'
    try {
        if (key === 'lsfg') {
            if (basename(path).toLowerCase() !== 'lossless.dll') return 'invalid'
            const info = await stat(path)
            // The worker loads only shader resources and checks their format.
            return info.isFile() && info.size > 0 ? 'ready' : 'invalid'
        }
        const check = async (file: string, size: number, hash: string) => {
            const fullPath = join(path, file)
            if ((await stat(fullPath)).size !== size) return false
            return createHash('sha256').update(await readFile(fullPath)).digest('hex') === hash
        }
        const ll = await check('libxell.dll', 415368,
            'd2030dcd694fda8f2ec7e044b13e6db8f0b56d4ba9113a5efad334e3f3ded8c7')
        const fg = key === 'intel'
            ? await check('libxess_fg.dll', 22957432, 'ec5e0c65e075570c6ede72618bb666d0be0c2e10b2ea9762c0fe8cb8e375ab27')
            : await check('libxess_fg.dll', 6684160, '2ae29529f926036708e5908dc5a902f4db05578ae860c4958e39600659a8e415')
        return ll && fg ? 'ready' : 'invalid'
    } catch {
        return 'missing'
    }
}
