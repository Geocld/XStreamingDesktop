import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

// One frame in flight. The isolated preload owns the executable path and
// the main process supplies the validated DLL path. No shell or DLL execution.
export function vulkanWorker(binary: string, dll: string) {
    let child: ChildProcessWithoutNullStreams | undefined
    let config = '', produced = 0
    let receive: ((data: Buffer) => void) | undefined
    let rejectFrame: ((reason: Error) => void) | undefined

    function close(reason = 'stopped') {
        child?.kill('SIGKILL')
        child = undefined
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
            const proc = child = spawn(binary, [dll, String(width), String(height), String(frames.length)])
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
            receive = chunk => {
                let pos = 0
                if (count < 0) count = chunk[pos++]
                if (count !== 0 && count !== frames.length) return close('invalid frame count')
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
            child.stdin.write(new Uint8Array(source))
        })
    }
    generate.produced = () => produced
    return generate
}
