// Allow fractional refresh rates such as 119.88 Hz. Unknown displays keep 2×.
export function lsfgMultiplier(requested: number, fps: number, hz: number) {
    if (requested === 2 || requested === 3 || requested === 4) return requested
    return Math.min(4, Math.max(2, Math.floor(Math.round(hz || 60) / fps)))
}

// Keep the fractional part of a refresh when a frame misses its ideal
// deadline. Half an interval is insufficient for 60 fps on a 75 Hz display.
// Never carry more than one display period through a long stall.
export function advanceDisplayClock(previous: number, now: number, period: number, hz: number) {
    const allowance = Math.min(period, 1000 / (hz || 60))
    return now - previous > period + allowance + 1 ? now : previous + period
}

// Keep the real frame and distribute any remaining display slots across
// the interval. For example, 30 × 4 on 60 Hz presents phases 2 and 4.
export function lsfgPhases(multiplier: number, fps: number, hz: number) {
    const slots = Math.max(1, Math.min(multiplier, Math.round((hz || 60) / fps)))
    return Array.from({ length: slots }, (_, i) => Math.round((i + 1) * multiplier / slots))
}
