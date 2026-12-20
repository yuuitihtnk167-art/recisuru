export function installLongReceiptCamera(curved: boolean | 'right' | 'faint' = false) {
  const width = 1080, height = 1920, sectionStep = 1338
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height + sectionStep * 5
  const paper = sheet.getContext('2d')!
  paper.fillStyle = '#182b39'
  paper.fillRect(0, 0, width, sheet.height)
  paper.fillStyle = '#fff'
  paper.fillRect(181, 64, 718, sheet.height - 128)
  paper.fillStyle = '#202122'
  paper.font = '28px sans-serif'
  for (let i = 0, y = 120; y < sheet.height - 95; i++, y += 27 + i * 41 % 51) {
    paper.fillText(`${i + 1} ${['TEA', 'RICE', 'PAPER', 'SOUP', 'SOAP'][i % 5]}`, 213, y)
    paper.fillText(String(100 + i * 157 % 800), 733, y)
    paper.fillRect(388 + i * 83 % 170, y - 18, 14 + i * 57 % 91, 6 + i * 7 % 15)
  }
  for (const y of [88, 1200, 4000, 4160, 7350, 8240, 8430]) {
    paper.fillStyle = '#b21a8c'
    paper.fillRect(249, y, 39, 12)
  }

  if (curved === 'faint') {
    // Keep the printed overlap but remove both paper edges below it.
    paper.fillStyle = '#fafafa'
    paper.fillRect(0, height, 181, sheet.height - height)
    paper.fillRect(899, height, 181, sheet.height - height)
  }
  if (curved === 'right') paper.fillRect(249, 2800, 39, 12)
  if (curved) {
    // Continuous lateral drift, no changes to line spacing or glyph widths.
    const rows = paper.getImageData(0, 0, width, sheet.height)
    for (let y = 0; y < sheet.height; y++) {
      const dx = curved !== true ? Math.round(Math.min(32, Math.max(0, y - 2340) * 0.034))
        : Math.round(10 * Math.cos((y - height / 2) * Math.PI * 2 / sectionStep))
      paper.putImageData(rows, dx, 0, 0, y, width, 1)
    }
  }
  let opened = 0
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    const frame = document.createElement('canvas')
    frame.width = width
    frame.height = height
    const ctx = frame.getContext('2d')!
    const top = opened++ * sectionStep
    const stream = frame.captureStream(0)
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    const timer = window.setInterval(() => {
      if (track.readyState === 'ended') return window.clearInterval(timer)
      ctx.drawImage(sheet, 0, top, width, height, 0, 0, width, height)
      track.requestFrame()
    }, 110)
    return stream
  } })
}

export function installPaperWidthCamera(paperMm: 58 | 80) {
  const width = 640, height = 900, step = 554
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height + step
  const print = sheet.getContext('2d')!
  const left = (width - paperMm * 5.2) / 2
  const right = width - left
  print.fillStyle = '#292626'
  print.fillRect(0, 0, width, sheet.height)
  print.fillStyle = '#fff'
  print.fillRect(left, 70, right - left, sheet.height - 140)
  print.fillStyle = '#909090'
  print.font = '21px sans-serif'
  for (let i = 0, y = 109; y < sheet.height - 105; i++, y += 23 + i * 13 % 25) {
    print.fillText(`${i + 1} ${['TEA', 'RICE', 'APPLE', 'SOAP'][i % 4]}`, left + 18, y)
    print.fillText(String(100 + i * 79 % 755), right - 61, y)
    print.fillRect(left + 111 + i * 41 % 70, y - 11, 9 + i * 23 % 62, 5 + i % 8)
  }
  print.fillStyle = '#b6208e'
  for (const y of [94, 525, 686, 978, 1342]) print.fillRect(right - 37, y, 14, 8)

  let counter = 0
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    const frame = document.createElement('canvas')
    frame.width = width
    frame.height = height
    const ctx = frame.getContext('2d')!
    const index = counter++
    const shadow = ctx.createLinearGradient(0, 0, width / 3, height * 0.3)
    shadow.addColorStop(0, 'rgb(147,147,147)')
    shadow.addColorStop(0.6, 'rgb(196,196,196)')
    shadow.addColorStop(1, 'rgb(242,242,242)')
    const stream = frame.captureStream(0)
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    const timer = window.setInterval(() => {
      if (track.readyState === 'ended') return window.clearInterval(timer)
      ctx.drawImage(sheet, 0, index * step, width, height, 0, 0, width, height)
      if (index) {
        ctx.globalCompositeOperation = 'multiply'
        ctx.fillStyle = shadow
        ctx.fillRect(0, 0, width, height)
        ctx.globalCompositeOperation = 'source-over'
      }
      track.requestFrame()
    }, 90)
    return stream
  } })
}
