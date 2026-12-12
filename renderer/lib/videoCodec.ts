// Keep RTX, FEC and the original codecs available to peers that reject HEVC.
export function supportsHevc() {
  return typeof RTCRtpReceiver !== 'undefined' &&
    !!RTCRtpReceiver.getCapabilities('video')?.codecs.some(c => c.mimeType.toLowerCase() === 'video/h265')
}

export function preferHevc(peer?: RTCPeerConnection) {
  if (!supportsHevc()) return false
  const video = peer?.getTransceivers().find(t => t.receiver.track.kind === 'video')
  if (!video?.setCodecPreferences) return false
  const codecs = RTCRtpReceiver.getCapabilities('video').codecs
  const priority = (codec: { mimeType: string }) => {
    switch (codec.mimeType.toLowerCase()) {
      case 'video/h265': return 0
      case 'video/h264': return 1
      default: return 2
    }
  }
  try {
    video.setCodecPreferences([...codecs].sort((a, b) => priority(a) - priority(b)))
    return true
  } catch {
    // A device or driver change can invalidate the reported capabilities.
    return false
  }
}
