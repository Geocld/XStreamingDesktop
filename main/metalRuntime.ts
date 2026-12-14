import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { inspectRuntime, type RuntimeInfo } from './videoRuntimes'

const run = promisify(execFile)

// Translation only runs on an explicit file selection. Keep shaders local,
// in the same content-addressed cache used by lsfg-metal's Swift bridge.
export async function metalRuntime(dir: string, path: string, prepare = false): Promise<RuntimeInfo['status']> {
    const status = await inspectRuntime('lsfg', path)
    if (status !== 'ready') return status
    try {
        if ((await stat(path)).size > 64 * 1024 * 1024) return 'invalid'
        const hash = createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 16)
        const root = join(homedir(), 'Library', 'Caches', 'lsfg-metal')
        const cache = join(root, hash)
        const ready = () => ['groups.txt', 'lsfg.metallib'].every(file => existsSync(join(cache, file)))
        if (prepare) {
            const cli = join(dir, 'lsfg-metal')
            const env = {
                NODE_ENV: process.env.NODE_ENV, HOME: homedir(), LSFG_DLL: path, LSFG_CACHE: root, CLI: cli,
                PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',
            }
            // The pinned LSFG 3.1 translator can leave a partial library if a
            // compiler invocation failed. Retry incomplete caches on selection.
            const complete = async () => {
                const { stdout } = await run(cli, ['check'], { env, encoding: 'utf8', timeout: 60000 })
                return stdout.startsWith('98 pipelines built')
            }
            if (ready() && await complete().catch(() => false)) return 'ready'
            await run('/bin/bash', [join(dir, 'translate.sh')], { env, timeout: 180000 })
            if (!await complete()) return 'invalid'
        }
        return ready() ? 'ready' : 'invalid'
    } catch {
        return 'invalid'
    }
}
