import { Cadence } from './cadence'
import { fragmentProgram } from './fsr'

// Pack a 192 × 108 grid of luma samples into 96 × 54 RGBA pixels.
// Independent of frame generation, this only measures the source cadence.
const width = 96, height = 54
const sample = `
uniform sampler2D source;
out vec4 color;
float luma(vec2 uv) { return dot(texture(source, uv).rgb, vec3(.2126, .7152, .0722)); }
void main() {
    vec2 size = vec2(${width}., ${height}.);
    vec2 uv = gl_FragCoord.xy / size;
    vec2 d = vec2(.25) / size;
    color = vec4(luma(uv-d), luma(uv+d), luma(uv+vec2(d.x,-d.y)), luma(uv+vec2(-d.x,d.y)));
}`

export function createCadenceProbe() {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
    if (!gl) throw new Error('WebGL 2 unavailable')
    const cadence = new Cadence()
    const program = fragmentProgram(gl, sample).pass
    gl.useProgram(program)
    // Keep the readback independent of the browser's composited back buffer.
    const target = gl.createFramebuffer()
    const luma = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, luma)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, luma)
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const thumbnail = new Uint8Array(width * height * 4)
    const transfers: { buffer: WebGLBuffer, fence?: WebGLSync, time?: number }[] = []
    for (let i = 0; i < 3; ++i) {
        const buffer = gl.createBuffer()
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
        gl.bufferData(gl.PIXEL_PACK_BUFFER, thumbnail.byteLength, gl.STREAM_READ)
        transfers.push({ buffer })
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    let inputWidth = 0, inputHeight = 0

    function reset() {
        cadence.reset()
        for (const slot of transfers) {
            if (slot.fence) gl.deleteSync(slot.fence)
            slot.fence = undefined
        }
    }

    return {
        get detected() { return cadence.detected },
        reset,
        observe(frame: VideoFrame, time: number) {
            if (gl.isContextLost()) throw new Error('Cadence probe context lost')
            if (inputWidth !== frame.visibleRect.width || inputHeight !== frame.visibleRect.height) {
                reset()
                inputWidth = frame.visibleRect.width
                inputHeight = frame.visibleRect.height
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, inputWidth, inputHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
            }
            // Poll without blocking. Skip a sample if every transfer is still pending.
            while (transfers[0].fence) {
                const front = transfers[0]
                const status = gl.clientWaitSync(front.fence, 0, 0)
                if (status === gl.TIMEOUT_EXPIRED) break
                gl.deleteSync(front.fence)
                front.fence = undefined
                if (status !== gl.WAIT_FAILED) {
                    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, front.buffer)
                    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, thumbnail)
                    cadence.add(front.time, thumbnail)
                }
                transfers.push(transfers.shift())
            }
            const next = transfers.find(item => !item.fence)
            if (!next) return
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, next.buffer)
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0)
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
            next.time = time
            next.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
            gl.flush()
        },
        dispose() {
            reset()
            transfers.forEach(t => gl.deleteBuffer(t.buffer))
            gl.deleteFramebuffer(target)
            gl.deleteRenderbuffer(luma)
            gl.deleteTexture(texture)
            gl.deleteProgram(program)
        },
    }
}
