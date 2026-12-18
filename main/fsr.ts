declare const __FSR_EASU__: string
declare const __FSR_RCAS__: string

export function fragmentProgram(gl: WebGL2RenderingContext, fragment: string) {
    const pass = gl.createProgram()
    function attach(type: number, source: string) {
        const shader = gl.createShader(type)
        gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
        gl.attachShader(pass, shader)
        gl.deleteShader(shader)
    }
    attach(gl.VERTEX_SHADER, `
        void main() {
            vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
            gl_Position = vec4(pos * 2.0 - 1.0, 0, 1);
        }`)
    attach(gl.FRAGMENT_SHADER, fragment)
    gl.linkProgram(pass)
    if (!gl.getProgramParameter(pass, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pass))
    return {
        pass,
        resolution: gl.getUniformLocation(pass, 'iResolution'),
        sharpness: gl.getUniformLocation(pass, 'sharpness'),
    }
}

// Keep the EASU intermediate on the GPU. RCAS sharpens the upscaled texture.
export function createFsr(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
    if (!gl) throw new Error('WebGL 2 unavailable')

    function texture() {
        const t = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        return t
    }

    // WebGL flips typed-array uploads on the CPU. Invert the texture
    // coordinate in the EASU sampler instead, keeping the RGBA rows intact.
    const sourceShader = __FSR_EASU__.replace(/texture\(iChannel0,\s*p\)/g,
        'texture(iChannel0, vec2(p.x, 1.0 - p.y))')
    const easu = fragmentProgram(gl, sourceShader)
    const rcas = fragmentProgram(gl, __FSR_RCAS__)
    const source = texture()
    const scaled = texture()
    const target = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scaled, 0)
    if (sourceShader === __FSR_EASU__) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    let inputWidth = 0, inputHeight = 0
    let outputWidth = 0, outputHeight = 0

    return {
        draw(pixels: ArrayBuffer, width: number, height: number, video: HTMLVideoElement, sharpness: number) {
            if (gl.isContextLost()) throw new Error('WebGL context lost')
            gl.activeTexture(gl.TEXTURE0)
            const sx = video.clientWidth * window.devicePixelRatio / width
            const sy = video.clientHeight * window.devicePixelRatio / height
            const scale = Math.min(3, Math.max(1, video.style.objectFit === 'contain'
                ? Math.min(sx, sy) : Math.max(sx, sy)))
            const w = Math.round(width * scale), h = Math.round(height * scale)
            if (w !== outputWidth || h !== outputHeight) {
                canvas.width = outputWidth = w
                canvas.height = outputHeight = h
                gl.bindTexture(gl.TEXTURE_2D, scaled)
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
                gl.bindFramebuffer(gl.FRAMEBUFFER, target)
                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                    throw new Error('FSR framebuffer unavailable')
            }
            gl.viewport(0, 0, w, h)
            gl.bindTexture(gl.TEXTURE_2D, source)
            if (width !== inputWidth || height !== inputHeight) {
                inputWidth = width
                inputHeight = height
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
            }
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA,
                gl.UNSIGNED_BYTE, new Uint8Array(pixels))
            gl.bindFramebuffer(gl.FRAMEBUFFER, target)
            gl.useProgram(easu.pass)
            gl.uniform2f(easu.resolution, w, h)
            gl.drawArrays(gl.TRIANGLES, 0, 3)

            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
            gl.bindTexture(gl.TEXTURE_2D, scaled)
            gl.useProgram(rcas.pass)
            gl.uniform2f(rcas.resolution, w, h)
            gl.uniform1f(rcas.sharpness, sharpness / 10)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
        },
        dispose() {
            gl.deleteTexture(source)
            gl.deleteTexture(scaled)
            gl.deleteFramebuffer(target)
            gl.deleteProgram(easu.pass)
            gl.deleteProgram(rcas.pass)
        },
    }
}
