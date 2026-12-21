import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {} from 'electron'
import { ipcRenderer } from 'electron'

import { vulkanWorker } from './vulkanWorker'
import { canTryDirectVideo, directVideo, hasVideoTap, releaseVideo } from './dma'
import { advanceDisplayClock, lsfgMultiplier, lsfgPhases } from './lsfgFrames'
import { createFsr } from './fsr'
import { createCadenceProbe } from './cadenceProbe'
import { frameGenerator } from '../shared/frameGeneration'
import type { Engine, RuntimeInfo } from './videoRuntimes'

declare const __non_webpack_require__: NodeRequire
declare const MediaStreamTrackProcessor: new (options: { track: MediaStreamTrack, maxBufferSize: number }) => {
    readable: ReadableStream<VideoFrame>
}

function binaryPath(binary: string) {
    const packaged = join(process.resourcesPath, 'video', binary)
    return existsSync(packaged) ? packaged : join(__dirname, '../native/video', binary)
}

export function hasVulkanWorker() {
    return existsSync(binaryPath(process.platform === 'win32' ? 'build/Release/lsfg-worker.exe' : 'build/linux/lsfg-worker'))
}

interface Generator {
    (): void
    produced(): number
    (pixels: ArrayBuffer): number
    (path: string, width: number, height: number, source: ArrayBuffer, output: ArrayBuffer | ArrayBuffer[],
        reset: boolean, xeFactor: number, fps: number, intel: boolean): Promise<boolean> | boolean
}

type Frame = { pixels: ArrayBuffer, width: number, height: number }
type Status = 'active' | 'missing' | 'failed' | 'vulkan_failed'
type Options = { mode: string, fps: number, flow?: number, lsfgModel?: '3.1' | '4.0', lsfgFactor?: number, lsfgBackend?: string, fsr: boolean, sharpness: number }
let stopSession: (() => void) | undefined
let sharpness = 2

let generation = 0

export function videoRuntime(action: 'choose' | 'check' | 'reset', key: Engine, model?: '3.1' | '4.0'): Promise<RuntimeInfo> {
    return ipcRenderer.invoke('video-runtime', action, key, model)
}

export function setSharpness(value: number) {
    if (Number.isFinite(value)) sharpness = Math.max(0, Math.min(10, value))
}

// Only the optional H.264 tap crosses contextBridge. The native child
// receives its parent window ID and DLL path from the main process.
export const directPath = process.platform === 'linux' && canTryDirectVideo(binaryPath('build/linux/lsfg-dmabuf'))

export async function startFrameGeneration(options: Options, notify: (status: Status, models?: RuntimeInfo['models'], current?: string, multiplier?: boolean) => void, retry = false) {
    stopSession?.()
    const session = ++generation
    const { mode, fsr } = options
    const generator = frameGenerator(mode)
    const metal = process.platform === 'darwin'
    const linux = process.platform === 'linux'
    const lsfgOnly = metal || linux
    if (!generator || (lsfgOnly && mode !== 'lsfg')) return
    const windowsLsfg = process.platform === 'win32' && mode === 'lsfg'
    let vulkan = linux || (windowsLsfg && options.lsfgBackend !== 'd3d11' && hasVulkanWorker())
    const state = document.documentElement.dataset
    state.frameGeneration = 'waiting'
    const canvas = document.createElement('canvas')
    const intel = generator.engine === 'intel'
    const auto = options.fps === 0
    const xe = mode === 'lsfg' ? 0 : intel ? 2 : Number(mode.slice(2))
    let fps = options.fps === 60 ? 60 : 30
    setSharpness(options.sharpness)
    const info = await videoRuntime('check', generator.engine, options.lsfgModel).catch(() => undefined)
    if (session !== generation) return
    const four = mode === 'lsfg' && !!info?.lsfg4
    const report = (status: Status) => notify(status, info?.models, four ? '4.0' : '3.1', metal || vulkan)
    const modern = four || mode === 'lsfg' && /(?:^|[\\/])lsfg-vk\.dll$/i.test(info?.path || '')
    const failure = modern ? 'vulkan_failed' : 'failed'
    if (info?.status !== 'ready') {
        if (linux) releaseVideo()
        state.frameGeneration = 'fallback'
        report(info?.status === 'missing' ? 'missing' : failure)
        return
    }
    const runtime = info.path
    if (modern && windowsLsfg) {
        if (!hasVulkanWorker()) {
            state.frameGeneration = 'fallback'
            report(failure)
            return
        }
        vulkan = true
    }
    // Keep Auto conservative on handhelds. Higher factors are opt-in.
    const directFactor = options.lsfgFactor === 0 ? 2 : options.lsfgFactor
    if (!retry && directPath && info.xid && hasVideoTap() && [0, 30, 60].includes(options.fps) &&
        (directFactor === 2 || directFactor === 3 || directFactor === 4) && !fsr) {
        try {
            stopSession = directVideo(binaryPath('build/linux/lsfg-dmabuf'), runtime, info.xid, directFactor, () => {
                state.frameGeneration = 'active'
                report('active')
            }, () => {
                if (session === generation) void startFrameGeneration(options, notify, true)
            }, four, options.fps, options.flow)
            return
        } catch { /* Spawn can also fail synchronously. Keep the ordinary worker. */ }
    }
    if (linux) releaseVideo()
    const hz = info.refreshHz || 60
    let factor = metal || vulkan ? lsfgMultiplier(options.lsfgFactor, fps, hz) : 2
    canvas.id = 'video-effects'
    const context = fsr ? null : canvas.getContext('2d', { alpha: false })
    let probe: ReturnType<typeof createCadenceProbe>
    let upscaler: ReturnType<typeof createFsr>
    let generate: Generator
    let video: HTMLVideoElement
    let stopped = false, busy = false, announced = false
    let reader: ReadableStreamDefaultReader<VideoFrame> | undefined
    let epoch = 0, lastInput = 0, lastRestart = -Infinity
    let retryAt = 0, useVideoCallback = false
    let vulkanConfig = ''
    let animation = 0, callback = 0
    let lastSource = -Infinity, lastDisplay = -Infinity
    let nextSample = -Infinity
    const paced = () => (linux || (windowsLsfg && vulkan)) && options.fps === 30
    let lastResult = performance.now(), since = lastResult
    let displayed = 0, accepted = 0, baseline = 0
    let phases = metal || vulkan ? lsfgPhases(factor, fps, hz) : [1, 2]
    let xeOutput: Frame
    let xeReady = false
    const pending: Frame[] = []
    const pool: ArrayBuffer[] = []
    const timing = process.env.XS_PROFILE === '1' ? { probe: [], copy: [], worker: [], draw: [], interval: [] } : undefined

    function detachVideo() {
        ++epoch
        busy = false
        video?.cancelVideoFrameCallback(callback)
        reader?.cancel().catch(() => {})
        reader = undefined
        video = undefined
        canvas.remove()
        delete canvas.dataset.rates
        xeOutput = undefined
        xeReady = false
        pending.length = 0
        pool.length = 0
        lastSource = lastDisplay = -Infinity
        nextSample = -Infinity
        probe?.reset()
        vulkanConfig = ''
        generate?.()
    }

    function stop() {
        if (stopped) return
        stopped = true
        cancelAnimationFrame(animation)
        detachVideo()
        upscaler?.dispose()
        probe?.dispose()
        delete state.frameGeneration
        window.removeEventListener('pagehide', stop)
        stopSession = undefined
    }

    function fail(error: unknown) {
        if (stopped) return
        console.warn('Frame generation unavailable', error)
        ipcRenderer.send('video-effects-error', mode, String(error).slice(0, 160))
        stop()
        state.frameGeneration = 'fallback'
        report(failure)
    }

    function recover(reason: string, inputPaused: boolean) {
        const now = performance.now()
        if (!modern && windowsLsfg && vulkan && !inputPaused && options.lsfgBackend !== 'vulkan' &&
            (!announced || now - lastRestart < 15000)) {
            // Stay on D3D11 for the rest of this stream. Avoid repeatedly
            // spawning a Vulkan worker on an unsupported driver.
            vulkan = false
            if (!auto) {
                probe?.dispose()
                probe = undefined
            }
            factor = 2
            phases = [1, 2]
            lastRestart = -Infinity
            reason += ' switching to D3D11'
        }
        // Loading screens can stop delivering decoded frames indefinitely.
        // Only repeated engine failures should disable generation for the session.
        if (!inputPaused && now - lastRestart < 15000) return fail(reason)
        if (!inputPaused) lastRestart = now
        ipcRenderer.send('video-effects-error', mode,
            reason + ' inputAge=' + Math.round(now - lastInput) + 'ms busy=' + busy + ' retry')
        detachVideo()
        state.frameGeneration = 'waiting'
        lastInput = 0
        lastResult = now
        retryAt = now + (inputPaused ? 0 : 350)
    }

    function buffer(bytes: number) {
        const item = pool.pop()
        return item?.byteLength === bytes ? item : new ArrayBuffer(bytes)
    }

    function onVideoFrame(_: number, metadata: VideoFrameCallbackMetadata) {
        if (stopped || !video) return
        callback = video.requestVideoFrameCallback(onVideoFrame)
        if (!busy && !document.hidden) capture(metadata.mediaTime * 1000)
    }

    // Read WebRTC frames independently of compositor visibility. Keep only
    // the newest frame while the worker is busy, without stopping the track.
    async function readTrack(track: MediaStreamTrack, id: number) {
        try {
            const source = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 })
            const current = reader = source.readable.getReader()
            while (id === epoch) {
                const { value, done } = await current.read()
                if (done) break
                if (id !== epoch) { value.close(); return }
                await capture(value.timestamp / 1000, value)
            }
        } catch (error) {
            if (id === epoch) console.warn('Switching to video callbacks', error)
        }
        if (id === epoch) {
            useVideoCallback = true
            recover('Track reader ended', true)
        }
    }

    async function capture(time: number, decoded?: VideoFrame) {
        const id = epoch
        lastInput = performance.now()
        if (lastSource === -Infinity) lastResult = lastInput
        let gap = time - lastSource
        // Sample 30 fps games transported as repeated 60 Hz frames on the
        // media timeline, independent of the monitor's refresh rate.
        // Anchor the 30 Hz sampler to the media timeline. A late 60 Hz
        // delivery should not move all subsequent deadlines by half a frame.
        const early = paced() ? time < nextSample - 250 / fps : gap < 750 / fps
        if (busy || document.hidden || (!auto && gap >= 0 && early)) {
            decoded?.close()
            return
        }
        busy = true
        try {
            const frame = decoded || new VideoFrame(video)
            const { width, height } = frame.visibleRect
            const bytes = width * height * 4
            let source: ArrayBuffer
            try {
                const before = timing && performance.now()
                try {
                    probe?.observe(frame, auto ? time : undefined)
                } catch (error) {
                    if (auto) throw error
                    probe?.dispose()
                    probe = undefined
                }
                timing?.probe.push(performance.now() - before)
                if (auto) {
                    const detected = probe.detected
                    if (detected && detected !== fps) {
                        fps = detected
                        if (metal || vulkan) {
                            factor = lsfgMultiplier(options.lsfgFactor, fps, hz)
                            phases = lsfgPhases(factor, fps, hz)
                        }
                        gap = Infinity
                        xeReady = false
                        pending.length = 0
                        resetCounters(performance.now())
                    }
                    if (gap >= 0 && gap < 750 / fps) return
                }
                if (paced()) {
                    const interval = 1000 / fps
                    nextSample = gap < 0 || time - nextSample > interval * 0.75
                        ? time + interval : nextSample + interval
                }
                lastSource = time
                source = buffer(bytes)
                const copying = timing && performance.now()
                if (!windowsLsfg || !vulkan || !probe?.read(source))
                    await frame.copyTo(source, { format: 'RGBA' })
                timing?.copy.push(performance.now() - copying)
            } finally {
                frame.close()
            }
            if (id !== epoch) return
            if (vulkan) {
                // A factor or resolution change spawns a fresh worker. Let the
                // video play underneath while pipelines compile, using the
                // existing startup timeout instead of the active 1.5 s limit.
                const config = [width, height, factor, windowsLsfg ? phases.length : 0].join('/')
                if (vulkanConfig && config !== vulkanConfig) {
                    canvas.remove()
                    delete canvas.dataset.rates
                    state.frameGeneration = 'waiting'
                    pending.length = 0
                    lastResult = performance.now()
                }
                vulkanConfig = config
            }
            // The Windows bridge can leave unpresentable phases on the GPU.
            // The Vulkan dispatch still generates the full requested sequence.
            const outputs = xe ? [] : Array.from({ length: factor - 1 }, (_, i) =>
                windowsLsfg && vulkan && !phases.includes(i + 1) ? null : buffer(bytes))
            const target = xe ? source : factor > 2 || (windowsLsfg && vulkan) ? outputs : outputs[0]
            let valid: boolean
            try {
                const generating = timing && performance.now()
                valid = await generate(runtime, width, height, source, target, gap > 80 || gap < 0, xe, fps, intel)
                timing?.worker.push(performance.now() - generating)
            } catch (error) {
                if (id !== epoch) return
                if (windowsLsfg && vulkan) return recover(String(error), false)
                throw error
            }
            if (id !== epoch) return
            accepted++
            if (xe) {
                // XeMFG presents asynchronously, including the source frames.
                pool.push(source)
                if (xeOutput?.width !== width || xeOutput.height !== height) {
                    xeOutput = { width, height, pixels: buffer(bytes) }
                    xeReady = false
                }
                xeReady ||= valid
            } else {
                // Bound latency to one pair, even on an overloaded display.
                if (windowsLsfg && vulkan && valid) {
                    // Keep the previous original, never a whole stale pair.
                    // When 75 Hz consumes 2.5 of 3 phases per pair, discard
                    // excess intermediate phases instead of skipping originals.
                    while (pending.length > 1) pool.push(pending.shift().pixels)
                } else if (paced() && valid) {
                    // Absorb one early pair without throwing away both phases.
                    while (pending.length > phases.length) pool.push(pending.shift().pixels)
                } else if (pending.length >= phases.length || !valid) {
                    for (const frame of pending) pool.push(frame.pixels)
                    pending.length = 0
                }
                outputs.forEach((pixels, index) => {
                    if (!pixels) return
                    if (valid && phases.includes(index + 1)) pending.push({ pixels, width, height })
                    else pool.push(pixels)
                })
                pending.push({ pixels: source, width, height })
            }
        } catch (error) {
            if (id !== epoch) return
            if (/Video worker (exited|timeout)/.test(String(error))) recover(String(error), false)
            else if (decoded && !announced) {
                useVideoCallback = true
                recover('Track capture failed', true)
            } else fail(error)
        } finally {
            if (id === epoch) busy = false
        }
    }

    function syncStyle() {
        if (canvas.style.width !== video.style.width) canvas.style.width = video.style.width
        if (canvas.style.height !== video.style.height) canvas.style.height = video.style.height
        if (canvas.style.objectFit !== video.style.objectFit) canvas.style.objectFit = video.style.objectFit
    }

    function draw({ pixels, width, height }: Frame) {
        if (upscaler) {
            upscaler.draw(pixels, width, height, video, sharpness)
        } else {
            if (width !== canvas.width || height !== canvas.height) {
                canvas.width = width
                canvas.height = height
            }
            context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0)
        }
    }

    function resetCounters(now: number) {
        since = now
        displayed = accepted = 0
        baseline = generate.produced()
    }

    // Count outputs queued by the engine before the display drops surplus frames.
    // Never infer output from the selected multiplier or from the monitor Hz.
    function recordRates(now: number) {
        const elapsed = now - since
        if (elapsed < 1000) return
        const total = generate.produced()
        if (timing) {
            const summary = Object.entries(timing).map(([key, times]) => {
                times.sort((a, b) => a - b)
                const at = p => times[Math.floor(times.length * p)]?.toFixed(1)
                const result = key + '=' + at(.5) + '/' + at(.95)
                times.length = 0
                return result
            })
            console.log('Video timing ms p50/p95', ...summary, accepted, total - baseline, displayed)
        }
        if (total >= baseline) {
            const rate = (count: number) => Math.round(count * 1000 / elapsed)
            canvas.dataset.rates = JSON.stringify({
                engine: xe ? generator.label : four ? `LSFG 4.0 · Vulkan ${factor}×` : `LSFG 3.1 · ${metal ? 'Metal' : modern ? 'Vulkan 2.0' : vulkan ? 'Vulkan' : 'D3D11'} ${factor}×`,
                input: rate(accepted), output: rate(total - baseline), display: rate(displayed),
                detected: auto ? probe.detected : undefined,
            })
        }
        since = now
        baseline = total
        displayed = accepted = 0
    }

    function present(now: number) {
        if (stopped) return
        animation = requestAnimationFrame(present)
        if (!video) {
            if (now < retryAt) return
            video = document.querySelector<HTMLVideoElement>('#videoHolder video')
            if (!video) return
            lastResult = now
            const track = video.srcObject instanceof MediaStream && video.srcObject.getVideoTracks()[0]
            if (track && !useVideoCallback && typeof MediaStreamTrackProcessor !== 'undefined') {
                readTrack(track, epoch)
            } else callback = video.requestVideoFrameCallback(onVideoFrame)
            return
        }
        if (!video.isConnected) return recover('Video replaced', true)
        if (document.hidden) {
            lastResult = now
            resetCounters(now)
            return
        }
        if (now - lastResult > (canvas.isConnected ? 1500 : 15000)) {
            const paused = !busy && now - lastInput > 1000
            if (!lastInput && !canvas.isConnected) {
                if (!reader) return
                useVideoCallback = true
            }
            return recover(paused ? 'Input paused' : 'Output stalled', paused)
        }
        const frameTime = 1000 / (fps * (xe || phases.length))
        if (now - lastDisplay < frameTime - 1) return
        try {
            const frame = xe ? xeOutput : pending.shift()
            if (!frame || (xe && (!xeReady || !generate(frame.pixels)))) return
            syncStyle()
            const submitting = timing && performance.now()
            draw(frame)
            timing?.draw.push(performance.now() - submitting)
            timing?.interval.push(now - lastResult)
            if (!xe) pool.push(frame.pixels)
            if (!canvas.isConnected && (xe || pending.length || phases.length === 1)) {
                video.after(canvas)
                resetCounters(now)
                state.frameGeneration = 'active'
                if (!announced) report('active')
                announced = true
            }
        } catch (error) {
            return fail(error)
        }
        lastResult = now
        lastDisplay = windowsLsfg && vulkan
            ? advanceDisplayClock(lastDisplay, now, frameTime, hz)
            : Math.max(now - frameTime / 2, Math.min(now, lastDisplay + frameTime))
        displayed++
        if (canvas.isConnected) recordRates(now)
    }

    stopSession = stop
    try {
        canvas.addEventListener('webglcontextlost', () => fail('WebGL context lost'), { once: true })
        if (fsr) upscaler = createFsr(canvas)
        else if (!context) throw new Error('Canvas unavailable')
        if (auto) probe = createCadenceProbe(windowsLsfg && vulkan)
        else if (windowsLsfg && vulkan) {
            // Fixed-rate playback also works without a WebGL readback path.
            try { probe = createCadenceProbe(true) } catch { /* use VideoFrame.copyTo */ }
        }
        const binary = metal ? 'build/metal/effects.node' : 'build/Release/effects.node'
        if (metal) {
            process.env.LSFG_DLL = runtime
            delete process.env.LSFG_CACHE
        }
        generate = linux
            ? vulkanWorker(binaryPath('build/linux/lsfg-worker'), runtime, options.flow) as Generator
            : __non_webpack_require__(binaryPath(binary))
        window.addEventListener('pagehide', stop)
        animation = requestAnimationFrame(present)
    } catch (error) {
        fail(error)
    }
}

export function stopFrameGeneration() {
    ++generation
    stopSession?.()
    delete document.documentElement.dataset.frameGeneration
}
