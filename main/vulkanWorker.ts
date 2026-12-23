import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, openSync, readSync, statfsSync, unlinkSync, writeSync } from 'node:fs'

// A single shared slot is sufficient: the worker uploads the entire source
// before writing any results. Only the request and completion bytes use pipes.
function sharedSlot(bytes: number) {
    if (process.platform !== 'linux' || process.env.XS_LSFG_PIPE === '1') return -1
    let fd = -1
    try {
        const { bavail, bsize } = statfsSync('/dev/shm')
        if (bavail * bsize < bytes + 16 * 1024 * 1024) return -1
        const path = '/dev/shm/xstreaming-' + randomUUID()
        fd = openSync(path, 'wx+', 0o600)
        unlinkSync(path)
        return fd
    } catch {
        if (fd >= 0) closeSync(fd)
        return -1
    }
}

// One frame in flight. The isolated preload owns the executable path and
// the main process supplies the validated DLL path. No shell or DLL execution.
export function vulkanWorker(binary: string, dll: string, flow = 0) {
    const env = flow === 75 || flow === 100 ? { ...process.env, XS_LSFG_FLOW: String(flow) } : process.env
    let child: ChildProcessWithoutNullStreams | undefined
    let slot = -1
    let pipesOnly = false
    const request = Buffer.from([1])
    const rebase = Buffer.from([2])
    let config = '', produced = 0
    let receive: ((data: Buffer) => void) | undefined
    let rejectFrame: ((reason: Error) => void) | undefined

    function close(reason = 'stopped') {
        child?.kill('SIGKILL')
        child = undefined
        if (slot >= 0) {
            closeSync(slot)
            slot = -1
        }
        receive = undefined
        rejectFrame?.(new Error('Video worker ' + reason))
        rejectFrame = undefined
    }

    function generate(_path?: string, width?: number, height?: number, source?: ArrayBuffer,
        target?: ArrayBuffer | ArrayBuffer[], reset?: boolean) {
        if (!source) return close()
        const frames = Array.isArray(target) ? target : [target]
        const key = [width, height, frames.length].join('/')
        // Shader compilation can take longer than the stream gap threshold.
        // Keep the pipelines and discard just the pair across a discontinuity.
        if (key !== config) close()
        if (!child) {
            config = key
            if (!pipesOnly) slot = sharedSlot(source.byteLength * frames.length)
            const args = [dll, String(width), String(height), String(frames.length)]
            if (slot < 0) args.push('--framed')
            const proc = child = slot < 0 ? spawn(binary, args, { env }) :
                spawn(binary, [...args, '--shm'], { env, stdio: ['pipe', 'pipe', 'pipe', slot] }) as ChildProcessWithoutNullStreams
            const failed = () => { if (child === proc) close('exited') }
            proc.on('error', failed).on('exit', failed)
            proc.stdin.on('error', failed)
            proc.stdout.on('error', failed).on('data', (data: Buffer) => {
                if (child === proc) receive?.(data)
            })
            proc.stderr.resume()
        }
        return new Promise<boolean>((resolve, reject) => {
            const timeout = process.env.XS_TEST_SOFTWARE_VK ? 180000 : 12000
            const timer = setTimeout(() => close('timeout'), timeout)
            rejectFrame = error => { clearTimeout(timer); reject(error) }
            let count = -1, index = 0, offset = 0
            const transferFailed = () => {
                pipesOnly = true
                close('exited during shared transfer')
            }
            receive = chunk => {
                let pos = 0
                if (count < 0) count = chunk[pos++]
                if (count !== 0 && count !== frames.length) return close('invalid frame count')
                if (slot >= 0) {
                    try {
                        for (; index < count; index++) {
                            const dest = new Uint8Array(frames[index])
                            if (readSync(slot, dest, 0, dest.length, index * dest.length) !== dest.length)
                                return transferFailed()
                        }
                    } catch { return transferFailed() }
                }
                while (pos < chunk.length) {
                    if (index >= count) return close('invalid frame length')
                    const dest = new Uint8Array(frames[index])
                    const size = Math.min(dest.length - offset, chunk.length - pos)
                    dest.set(chunk.subarray(pos, pos + size), offset)
                    pos += size
                    offset += size
                    if (offset === dest.length) { index++; offset = 0 }
                }
                if (index !== count) return
                clearTimeout(timer)
                receive = rejectFrame = undefined
                produced += reset ? 1 : 1 + count
                resolve(!reset && count > 0)
            }
            const command = reset ? rebase : request
            if (slot < 0) {
                child.stdin.write(command)
                child.stdin.write(new Uint8Array(source))
            } else {
                try {
                    if (writeSync(slot, new Uint8Array(source), 0, source.byteLength, 0) !== source.byteLength)
                        return transferFailed()
                    child.stdin.write(command)
                } catch { transferFailed() }
            }
        })
    }
    generate.produced = () => produced
    return generate
}
