// Use changes between adjacent decoded frames. A stable 30-in-60 stream
// alternates small and large differences even when the repeat phase changes.
export class Cadence {
    detected = 0
    private lastTime = -Infinity
    private lastChange = 0
    private previous?: Uint8Array
    private votes: number[] = []
    private candidate = 0
    private stable = 0

    reset() {
        this.previous = undefined
        this.votes.length = 0
        this.lastTime = -Infinity
        this.lastChange = this.candidate = this.stable = this.detected = 0
    }

    add(time: number, rgba: Uint8Array) {
        const elapsed = time - this.lastTime
        if (elapsed <= 0 || elapsed > 100 || this.previous?.length !== rgba.length) {
            this.reset()
            this.previous = rgba.slice()
            this.lastTime = time
            return
        }
        this.lastTime = time
        let difference = 0
        for (let i = 0; i < rgba.length; i++) {
            // Each channel contains luma. Ignore small compression changes
            // and limit the influence of bright flashes and animated HUDs.
            const delta = Math.abs(rgba[i] - this.previous[i])
            difference += Math.min(64, Math.max(0, delta - 4))
        }
        this.previous.set(rgba)
        const change = difference / rgba.length
        const peak = Math.max(this.lastChange, change)
        const ratio = peak ? Math.min(change, this.lastChange) / peak : 0
        this.lastChange = change
        if (peak < 0.05 || peak > 30 || elapsed < 7 || elapsed > 45) return
        // Do not interpret isolated dropped or delayed frames as repeats.
        const vote = elapsed > 26 ? 0 : ratio < 0.24 ? 30 : ratio > 0.38 ? 60 : -1
        this.votes.push(vote)
        if (this.votes.length > 42) this.votes.shift()
        const n = this.votes.length
        if (n < 24) return
        const slow = this.votes.filter(v => v === 0).length
        const repeats = this.votes.filter(v => v === 30).length
        const unique = this.votes.filter(v => v === 60).length
        const count = n - slow
        const candidate = slow >= 0.85 * n ? 30 : count < 16 ? 0 :
            repeats > count * 0.68 ? 30 : unique > count * 0.66 ? 60 : 0
        this.stable = candidate === this.candidate ? this.stable + 1 : 1
        this.candidate = candidate
        if (candidate && this.stable >= (this.detected ? 10 : 4)) this.detected = candidate
    }
}
