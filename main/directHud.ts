// Only rasterize the UI. Video pixels never cross back to the CPU.
// Each control record has the same 16-byte envelope as an access unit.
export function createDirectHud(write: (data: Uint8Array) => void) {
    let signature = '', toastKey = '', painted = false
    const canvas = document.createElement('canvas')
    function update(tag: number, a: number, b: number, bytes = 0) {
        const packet = Buffer.allocUnsafe(16)
        packet.writeUInt32LE(tag, 0)
        packet.writeUInt32LE(bytes, 4)
        packet.writeUInt32LE(a, 8)
        packet.writeUInt32LE(b, 12)
        write(packet)
    }

    function notices(scale: number) {
        const toast = document.querySelector<HTMLElement>('.stream-notices > :last-child [data-toast], .stream-notices > [data-toast]:last-child')
        const rect = toast?.getBoundingClientRect()
        const pack = (x: number, y: number) => ((Math.max(0, x) << 16) | Math.max(0, y)) >>> 0
        const origin = rect ? pack(Math.floor(rect.left * scale), Math.floor(rect.top * scale)) : 0
        const size = rect ? pack(Math.ceil(rect.width * scale), Math.ceil(rect.height * scale)) : 0
        const key = size ? origin + '/' + size : ''
        if (key !== toastKey) update(0xfffffffe, origin, size)
        toastKey = key
    }

    return (panel: HTMLElement | null, rect: DOMRect | undefined) => {
        const scale = window.devicePixelRatio || 1
        notices(scale)
        const width = Math.ceil((rect?.width || 0) * scale)
        const height = Math.ceil((rect?.height || 0) * scale)
        const key = panel && width && height && width <= 8192 && height <= 8192 && width * height <= 393216
            ? [panel.id, width, height, scale, panel.textContent].join('/') : ''
        if (key === signature) return painted
        signature = key
        if (key) {
            try {
                canvas.width = width
                canvas.height = height
                const ctx = canvas.getContext('2d', { willReadFrequently: true })
                ctx.scale(scale, scale)
                ctx.fillStyle = 'rgba(5, 9, 15, .58)'
                ctx.fillRect(0, 0, rect.width, rect.height)
                ctx.fillStyle = '#fff'
                ctx.textBaseline = 'middle'
                for (const line of panel.querySelectorAll<HTMLElement>(':scope > div, :scope > span > span')) {
                    const style = getComputedStyle(line)
                    ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
                    const box = line.getBoundingClientRect()
                    ctx.fillText(line.textContent, box.left - rect.left + parseFloat(style.paddingLeft),
                        box.top - rect.top + box.height / 2)
                }
                const pixels = ctx.getImageData(0, 0, width, height).data
                update(0xffffffff, width, height, pixels.byteLength)
                write(new Uint8Array(pixels.buffer))
                return painted = true
            } catch { /* Fall back to the opaque Chromium panel. */ }
        }
        if (painted) update(0xffffffff, 0, 0)
        return painted = false
    }
}
