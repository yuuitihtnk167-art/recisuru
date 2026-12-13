export function installLongGeometryCamera(extreme = false) {
  const width = 480, height = 640
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = 1110
  const paper = sheet.getContext('2d')!
  paper.fillStyle = '#153541'
  paper.fillRect(0, 0, width, sheet.height)
  paper.fillStyle = '#fff'
  paper.fillRect(92, 54, 296, 970)
  paper.fillStyle = '#121212'
  paper.font = '19px sans-serif'
  for (let i = 0, y = 98; y < 988; i++, y += 19 + (i * 13 % 19)) {
    paper.fillText(`${i + 1} ${['TEA', 'RICE', 'PAPER', 'BEANS'][i % 4]}`, 105, y)
    paper.fillText(String(100 + (i * 357 % 880)), 324, y)
    paper.fillRect(196 + i % 5 * 9, y - 8, 31 + i * 53 % 56, 3 + i % 6)
  }
  paper.fillStyle = '#b21a8c'
  for (const y of [66, 200, 422, 485, 690, 990]) {
    paper.fillRect(97, y, 14, 7)
    paper.fillRect(367, y, 14, 7)
  }
  let opened = 0
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    configurable: true,
    value: async () => {
      const first = opened++ === 0
      const band = document.createElement('canvas')
      band.width = width
      band.height = height
      const warped = band.getContext('2d')!
      warped.fillStyle = '#153541'
      warped.fillRect(0, 0, width, height)
      for (let y = 0; y < height; y++) {
        const taper = extreme ? 0.47 : 0.23
        const scale = (first ? 0.98 : 1.035) * (1 + (y / height - 0.5) * (first ? taper : -taper))
        const sourceY = (first ? 0 : 399) + height / 2 + (y - height / 2) / scale
        if (sourceY >= 0 && sourceY < sheet.height - 1) {
          warped.drawImage(sheet, 0, sourceY, width, 1, width / 2 * (1 - scale), y, width * scale, 1)
        }
      }
      const frame = document.createElement('canvas')
      frame.width = width
      frame.height = height
      const context = frame.getContext('2d')!
      context.fillStyle = '#153541'
      context.fillRect(0, 0, width, height)
      context.translate(width / 2 + (first ? -7 : 9), height / 2)
      context.rotate((first ? -3 : 3.4) * Math.PI / 180)
      context.drawImage(band, -width / 2, -height / 2)
      const stream = frame.captureStream(0)
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
      const timer = window.setInterval(() => {
        if (track.readyState === 'ended') return window.clearInterval(timer)
        track.requestFrame()
      }, 50)
      return stream
    },
  })
}
