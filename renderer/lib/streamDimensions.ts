type MessageChannel = { sendMessage: (path: string, data: Record<string, unknown>) => void }

// xstreaming-player 0.3.4 sends a hard-coded 1080p message before flushing
// queued messages. Change that first message on this connection only.
export function configureDimensions(channel: MessageChannel, resolution: number) {
  if (resolution !== 1440) return
  const send = channel.sendMessage.bind(channel)
  channel.sendMessage = (path, data) => {
    if (path === '/streaming/characteristics/dimensionschanged') {
      data = {
        ...data,
        horizontal: 2560, vertical: 1440, preferredWidth: 2560, preferredHeight: 1440,
        safeAreaLeft: 0, safeAreaTop: 0, safeAreaRight: 2560, safeAreaBottom: 1440,
        supportsCustomResolution: true,
      }
    }
    return send(path, data)
  }
}
