import { createDirectHud } from './directHud'
import { spawn } from 'node:child_process'
import { accessSync, constants, readdirSync } from 'node:fs'
import { createInterface } from 'node:readline'

type AccessUnit = { data: Uint8Array, timestamp: number, key: boolean }
let send: ((unit: AccessUnit) => boolean) | undefined
let pending: AccessUnit[] = []
let size = 0
let collecting = false
let prepared = false

export function hasVideoTap() { return prepared }

// Do not enable WebRTC insertable streams on machines without a usable
// render node. The helper verifies the actual codec, GPU and window later.
export function canTryDirectVideo(binary: string) {
    if (!process.env.DISPLAY || /^(0|off)$/i.test(process.env.XS_DMABUF || '')) return false
    try {
        accessSync(binary, constants.X_OK)
        return readdirSync('/dev/dri').some(name => {
            if (!/^renderD\d+$/.test(name)) return false
            try {
                accessSync('/dev/dri/' + name, constants.R_OK | constants.W_OK)
                return true
            } catch { return false }
        })
    } catch { return false }
}

export function releaseVideo() {
    prepared = collecting = false
    pending = []
    size = 0
    send = undefined
}

export function prepareVideo() {
    prepared = true
    pending = []
    size = 0
    collecting = true
}

export function compressedVideo(data: Uint8Array, timestamp: number, key: boolean) {
    if (!prepared) return null
    if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > 4194304) return false
    const unit = { data, timestamp, key }
    if (send) return send(unit)
    // The first IDR may arrive before the player signals "connected".
    if (!collecting) return false
    if (key) prepareVideo()
    if (!key && !pending.length) return false
    if (pending.length >= 100 || size + data.byteLength > 8388608) {
        prepareVideo()
        return false
    }
    pending.push(unit)
    size += data.byteLength
    // Keep the whole GOP for the native probe. The receiver also forwards
    // keyframes to keep Chromium's WebRTC receive pipeline progressing.
    return true
}

export function directVideo(path: string, dll: string, xid: number, factor: number, active: () => void, fallback: () => void, lsfg4 = false, fps = 30, flow = 0) {
    const env: NodeJS.ProcessEnv = { ...process.env, XS_DMABUF_FPS: String(fps) }
    if (flow === 75 || flow === 100) env.XS_LSFG_FLOW = String(flow)
    let stop = startPresenter(path, dll, xid, factor, active, wasPresenting => {
        // One restart on the existing connection, only for a proven device.
        // Re-arm synchronously so the tap waits for a new IDR instead of
        // permanently switching to Chromium between the two processes.
        if (wasPresenting) {
            prepareVideo()
            try {
                stop = startPresenter(path, dll, xid, factor, () => {}, fallback, lsfg4, env)
                return
            } catch { releaseVideo() }
        }
        fallback()
    }, lsfg4, env)
    return () => stop()
}

function startPresenter(path: string, dll: string, xid: number, factor: number, active: () => void, fallback: (ready: boolean) => void, lsfg4: boolean, env: NodeJS.ProcessEnv) {
    const worker = spawn(path, [dll, String(xid), String(factor)], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    const marker = document.createElement('span')
    marker.hidden = true
    marker.id = 'video-effects'
    document.body.appendChild(marker)
    // The X11 cutouts expose Chromium, which receives only keyframes.
    // Use opaque controls for the lifetime of the direct presenter.
    document.documentElement.dataset.directVideo = 'true'
    let ready = false, stopped = false, waiting = true
    let last = performance.now(), lastPacket = 0, arrivalMax = 0
    function stop() {
        if (stopped) return
        stopped = true
        window.removeEventListener('pagehide', stop)
        clearInterval(watchdog)
        marker.remove()
        delete document.documentElement.dataset.directVideo
        releaseVideo()
        worker.kill('SIGKILL')
    }
    function fail() {
        if (stopped) return
        stop()
        fallback(ready)
    }
    const watchdog = setInterval(() => {
        if (performance.now() - last > (ready ? 3000 : 9000)) fail()
    }, 500)
    window.addEventListener('pagehide', stop)
    worker.once('error', fail)
    worker.once('exit', fail)
    worker.stdin.on('error', fail)
    worker.stderr.on('data', data => {
        if (process.env.XS_PROFILE) console.info('DMA native', String(data).trim().slice(0, 180))
    })
    createInterface({ input: worker.stdout }).on('line', line => {
        if (stopped) return
        try {
            const s = JSON.parse(line)
            if (!ready && s.presented === true) {
                last = performance.now()
                ready = true
                active()
                return
            }
            if (!ready || ![s.input, s.output, s.display].every(Number.isFinite)) return
            last = performance.now()
            marker.dataset.rates = JSON.stringify({
                engine: `VA-API · Vulkan${lsfg4 ? ' · LSFG 4.0' : /lsfg-vk\.dll$/i.test(dll) ? ' · LSFG 3.1' : ''} ${factor}×${s.flow ? ' · ' + s.flow + '%' : ''}`, input: Math.round(s.input), output: Math.round(s.output),
                detected: env.XS_DMABUF_FPS === '0' ? s.detected || 0 : undefined,
                display: Math.round(s.display), direct: { ...s, arrivalMax: Math.round(arrivalMax * 100) / 100 },
            })
            arrivalMax = 0
        } catch { /* Ignore non-metric output. */ }
    })
    const hud = createDirectHud(bytes => worker.stdin.write(bytes))
    send = ({ data, timestamp, key }) => {
        if (stopped || (waiting && !key)) return false
        waiting = false
        if (worker.stdin.writableLength > 2097152) {
            fail()
            return false
        }
        const now = performance.now()
        if (lastPacket) arrivalMax = Math.max(arrivalMax, now - lastPacket)
        lastPacket = now
        const element = document.querySelector<HTMLElement>('#performances, #performances-x')
        const panel = element?.getBoundingClientRect()
        hud(element, panel)
        const menu = document.querySelector('#actionBar')?.getBoundingClientRect()
        const css = (value: number) => Math.min(65535, Math.ceil(value * window.devicePixelRatio))
        const mask = panel ? ((css(panel.right) << 16) | css(panel.bottom)) >>> 0 : 0
        // Chromium only decodes keyframes during direct playback. Keep the
        // presenter mapped behind the drawer and cut out its right-hand strip.
        const dialog = document.querySelector('[role="dialog"]')
        const drawer = dialog?.querySelector('[data-stream-menu="right"]')
        let controls = menu ? ((css(menu.width) << 16) | css(menu.bottom)) >>> 0 : 0
        if (drawer) {
            const width = Math.max(0, window.innerWidth - dialog.getBoundingClientRect().left)
            controls = ((css(width) << 16) | css(window.innerHeight)) >>> 0
        } else if (dialog) {
            controls = 0xffffffff
        }
        // Batch the header and the isolated world's existing Uint8Array.
        // Do not concatenate another copy of every H.264 access unit.
        const header = Buffer.allocUnsafe(16)
        header.writeUInt32LE(data.byteLength)
        header.writeUInt32LE(timestamp >>> 0, 4)
        header.writeUInt32LE(mask, 8)
        header.writeUInt32LE(controls, 12)
        worker.stdin.cork()
        try {
            worker.stdin.write(header)
            worker.stdin.write(data)
        } catch {
            fail()
            return false
        } finally {
            worker.stdin.uncork()
        }
        // Packet ownership is separate from confirming successful presentation.
        // On failure releaseVideo() switches the receiver back at an IDR.
        return true
    }
    collecting = false
    for (const unit of pending) send?.(unit)
    pending = []
    return stop
}
