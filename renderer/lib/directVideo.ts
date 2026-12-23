type VideoTap = (data: Uint8Array, timestamp: number, key: boolean) => boolean | null

// Return true when this encoded frame should also reach Chromium.
export function createVideoRoute(tap: VideoTap, requestKeyframe: () => void) {
  let nativeOwnsVideo = false, bypass = false, lastRequest = -Infinity
  const forward = (frame: { type: string, data: ArrayBuffer, timestamp: number }) => {
    const key = frame.type === 'key'
    if (!bypass) {
      try {
        const taken = tap(new Uint8Array(frame.data), frame.timestamp, key)
        if (taken) {
          nativeOwnsVideo = true
          // WebRTC still needs decode feedback to retire received packets.
          // Suppressing every frame caused recurring H.264 reference gaps
          // on the Ally even with zero network loss. Share only keyframes.
          return key
        }
        bypass = taken === null
      } catch { bypass = true }
    }
    // Chromium missed the intervening deltas. Resume on a fresh keyframe.
    if (nativeOwnsVideo && !key) {
      const now = performance.now()
      if (now - lastRequest > 500) {
        lastRequest = now
        try { requestKeyframe() }
        catch { /* The player also requests a periodic IDR. */ }
      }
      return false
    }
    nativeOwnsVideo = false
    return true
  }
  return Object.assign(forward, { resume() { bypass = false } })
}
