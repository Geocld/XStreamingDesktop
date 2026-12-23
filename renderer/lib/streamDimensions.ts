type MessageChannel = { sendMessage: (path: string, data: Record<string, unknown>) => void }
type ControlChannel = {
  _state?: string
  _sendControlMessage: (data: Record<string, unknown>) => void
}

export type ResolutionAlias = '720' | '720HQ' | '1080' | '1080HQ' | '1440'

export function sendResolutionUpdate(channel: ControlChannel, alias: ResolutionAlias) {
  if (!channel || channel._state !== 'connected') return false
  channel._sendControlMessage({
    message: 'userRequestedResolutionUpdate',
    resolutionAlias: alias,
  })
  return true
}

export function streamSize(resolution: number) {
  switch (resolution) {
    case 720: return { width: 1280, height: 720 }
    case 1080:
    case 1081: return { width: 1920, height: 1080 } // HQ uses the TV profile at 1080p.
    case 1440: return { width: 2560, height: 1440 }
  }
}

export function configureDimensions(channel: MessageChannel, resolution: number, homeControl?: ControlChannel) {
  const size = streamSize(resolution)
  if (!size) return
  const { width, height } = size

  // Remote Play can ignore dimensionschanged. Match the Android handshake
  // immediately after authorization, before gamepad sync. Never patch xCloud.
  if (homeControl) {
    const send = homeControl._sendControlMessage.bind(homeControl)
    homeControl._sendControlMessage = data => {
      send(data)
      if (data.message !== 'authorizationRequest') return
      send({ message: 'VideoPreference', type: 'VideoPreference', dimensions: size, resolution: size, maxFPS: 60 })
      send({ message: 'userRequestedResolutionUpdate', resolutionAlias: String(height) })
    }
  }

  // xstreaming-player 0.3.4 defaults to 1080p. Override its first message
  // instead of queueing a conflicting second request. Keep cloud behavior.
  if (height === 1080 || (!homeControl && height !== 1440)) return
  const send = channel.sendMessage.bind(channel)
  channel.sendMessage = (path, data) => {
    if (path === '/streaming/characteristics/dimensionschanged') {
      data = {
        ...data,
        horizontal: width, vertical: height, preferredWidth: width, preferredHeight: height,
        safeAreaLeft: 0, safeAreaTop: 0, safeAreaRight: width, safeAreaBottom: height,
        supportsCustomResolution: true,
      }
    }
    return send(path, data)
  }
}
