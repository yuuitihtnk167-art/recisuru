import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function installOffsetCamera(page: Page, nonOverlapping: boolean, differentDistance = false, segments = 2) {
  await page.addInitScript(({ nonOverlapping, differentDistance, segments }) => {
    const w = 1080
    const h = 1920
    const sheet = document.createElement('canvas')
    sheet.width = w
    sheet.height = Math.max(differentDistance ? 4800 : 3600, h + (segments - 1) * (nonOverlapping ? 1600 : 1181) + 120)
    const paper = sheet.getContext('2d')!
    paper.fillStyle = '#282828'
    paper.fillRect(0, 0, w, sheet.height)
    paper.fillStyle = '#fff'
    paper.fillRect(183, 0, 714, sheet.height)
    paper.fillStyle = '#111'
    paper.font = '37px system-ui'
    const names = ['RICE', 'TEA', 'SOUP', 'PAPER', 'SOAP', 'APPLE', 'BEANS']
    for (let i = 0, y = 57; y < sheet.height - 40; i++, y += 47 + i * 31 % 27) {
      paper.fillText(`${i + 1} ${names[i % names.length]}`, 216, y)
      paper.fillText(String(100 + i * 83 % 700), 726, y)
      paper.fillRect(390 + i * 149 % 220, y - 26, 15 + i * 111 % 90, 13 + i % 15)
    }
    paper.fillStyle = '#b21a8c'
    paper.fillRect(510, 24, 48, 22)
    paper.fillRect(510, 3058, 48, 22)
    paper.fillStyle = '#087552'
    paper.fillRect(535, 1440, 46, 12)
    paper.fillRect(535, 1650, 46, 12)
    let opened = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const camera = document.createElement('canvas')
        camera.width = w
        camera.height = h
        const ctx = camera.getContext('2d')!
        const index = opened++
        const second = index > 0
        const stream = camera.captureStream(0)
        const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
        const timer = window.setInterval(() => {
          if (track.readyState === 'ended') return window.clearInterval(timer)
          ctx.fillStyle = '#282828'
          ctx.fillRect(0, 0, w, h)
          ctx.save()
          if (differentDistance) {
            const zoom = second ? 0.66 : 1.16
            ctx.translate(w / 2, 0)
            ctx.scale(zoom, zoom)
            ctx.translate(-w / 2, 0)
            ctx.drawImage(sheet, 0, second ? -1720 : 0)
          } else {
            if (second && !nonOverlapping) {
              ctx.translate(w / 2 + 22, h / 2)
              ctx.rotate(1.2 * Math.PI / 180)
              ctx.translate(-w / 2, -h / 2)
            }
            const top = index * (nonOverlapping ? 1600 : 1181)
            ctx.drawImage(sheet, 0, top, w, h, 0, 0, w, h)
          }
          ctx.restore()
          track.requestFrame()
        }, 100)
        return stream
      },
    })
  }, { nonOverlapping, differentDistance, segments })
}

async function captureTwoSegments(page: Page) {
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()
}

test('共通入口から続けて3区間を撮り、各回の重ね帯を経て合成できる', async ({ page }) => {
  await installOffsetCamera(page, false, false, 3)
  await page.goto('/?p07=capture')
  await expect(page.getByRole('button', { name: '長いレシートを撮る' })).toHaveCount(0)
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await expect(page.locator('.p07-overlap')).toHaveCount(0)
  for (let count = 1; count <= 3; count++) {
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await expect(page.getByRole('button', { name: '撮影を完了' })).toBeVisible()
    await expect(page.getByRole('button', { name: '撮影を続ける' })).toBeVisible()
    if (count < 3) {
      await page.getByRole('button', { name: '撮影を続ける' }).click()
      await expect(page.getByText(`${count} 区間を撮影済み`)).toBeVisible()
      await expect(page.locator('.p07-overlap img')).toBeVisible()
      await expect(page.locator('.p07-overlap img')).toHaveCSS('opacity', '0.8')
      expect(await page.locator('.p07-overlap').evaluate(band => band.style.height)).toBe('25%')
    }
  }
  await page.getByRole('button', { name: '撮影を完了' }).click()
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toBeVisible()
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/区間 3 .*紙幅/)).toBeVisible()
})

for (const count of [2, 3, 4, 5, 6]) {
  test(`${count}区間を撮影し、すべての継ぎ目を選び直して合成できる`, async ({ page }) => {
    await installOffsetCamera(page, false, false, count)
    await page.goto('/?p07=capture')
    await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
    for (let index = 1; index <= count; index++) {
      await page.getByRole('button', { name: '撮影', exact: true }).click()
      if (index < count) {
        await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
        await expect(page.locator('.p07-overlap img')).toBeVisible()
      }
    }
    await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
    const list = page.getByRole('region', { name: '継ぎ目一覧' })
    await expect(list.getByRole('button')).toHaveCount(count - 1)
    const overlay = page.getByRole('group', { name: '継ぎ目の重ね合わせ' })
    const modes = page.getByRole('group', { name: '継ぎ目の操作モード' })
    const result = page.getByRole('img', { name: '合成結果', exact: true })
    const readPose = () => overlay.locator('.p07-seam-moving').evaluate((node: HTMLElement) => {
      const matrix = new DOMMatrix(getComputedStyle(node).transform)
      return { x: matrix.e / node.parentElement!.clientWidth, scale: Math.hypot(matrix.a, matrix.b), rotation: Math.atan2(matrix.b, matrix.a) }
    })
    const open = async (index: number) => {
      await list.getByRole('button', { name: `区間 ${index} と ${index + 1} を調整`, exact: true }).click()
      await expect(page.getByText(`区間 ${index} と ${index + 1} の継ぎ目`, { exact: true })).toBeVisible()
    }
    const move = async (mode: string, key: string, times: number) => {
      await modes.getByRole('button', { name: mode, exact: true }).click()
      for (let step = 0; step < times; step++) await overlay.press(key)
    }
    const returnToList = async () => {
      await page.getByRole('button', { name: '継ぎ目をプレビュー', exact: true }).click()
      await expect(page.getByRole('img', { name: '継ぎ目の合成プレビュー' })).toBeVisible()
      await expect(page.getByRole('button', { name: '欠け・重複なしで確定', exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: '継ぎ目一覧に戻る', exact: true }).click()
    }
    const last = count - 1
    await open(last)
    await move('左右移動', 'ArrowRight', 7)
    const earlierLast = await readPose()
    expect(earlierLast.x).toBeCloseTo(0.035, 3)
    await returnToList()
    await expect(list.getByText('調整済み', { exact: true })).toHaveCount(1)

    let carried = earlierLast
    if (count > 2) {
      await open(1)
      await move('左右移動', 'ArrowRight', 4)
      await move('拡大・縮小', 'ArrowUp', 3)
      await move('回転', 'ArrowRight', 2)
      await returnToList()
      await expect(list.getByText('調整済み', { exact: true })).toHaveCount(2)
      await open(last)
      carried = await readPose()
      // The previous segment's rotation shifts its lower edge sideways, too.
      expect(Math.abs(carried.x - earlierLast.x)).toBeGreaterThan(0.003)
      expect(carried.scale).toBeCloseTo(1.03, 3)
      expect(carried.rotation).toBeCloseTo(Math.PI / 180, 3)
      await returnToList()
      for (let index = 2; index < last; index++) {
        await open(index)
        await move('左右移動', 'ArrowRight', 1)
        await returnToList()
      }
      await open(last)
      carried = await readPose()
      await returnToList()
    }

    await expect(list.getByText('調整済み', { exact: true })).toHaveCount(last)
    await expect(result).toBeVisible()
    const before = await result.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
    await open(1)
    await move('左右移動', 'ArrowRight', 3)
    await returnToList()
    await expect(list.getByText('調整済み', { exact: true })).toHaveCount(last)
    await expect.poll(() => result.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(before)
    await open(last)
    const revisited = await readPose()
    expect(revisited.x).toBeCloseTo(carried.x + 0.015, 3)
    expect(revisited.scale).toBeCloseTo(carried.scale, 4)
    expect(revisited.rotation).toBeCloseTo(carried.rotation, 4)
    await page.getByRole('button', { name: '初期状態に戻す', exact: true }).click()
    await returnToList()
    await open(last)
    await page.getByRole('button', { name: '取り消し', exact: true }).click()
    expect(await readPose()).toEqual(revisited)
    await returnToList()
    await expect(result).toBeVisible()
    await page.getByRole('button', { name: 'レシート全体を確定', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'レシート全体を確定しました' })).toBeVisible()
    await expect(list).toHaveCount(0)

    if (count === 5) {
      await page.getByRole('button', { name: '調整に戻る', exact: true }).click()
      await page.getByText('撮影した区間を確認', { exact: true }).click()
      await page.getByRole('button', { name: '区間 2 を撮り直す', exact: true }).click()
      await page.getByRole('button', { name: '撮影', exact: true }).click()
      await page.getByRole('button', { name: 'この画像に差し替える', exact: true }).click()
      for (const index of [3, 4]) {
        const row = list.getByRole('listitem').filter({ hasText: `区間 ${index} と ${index + 1}` })
        await expect(row).toHaveText(/調整済み|再確認が必要/)
        await open(index)
        await expect(page.getByRole('button', { name: '初期状態に戻す' })).toBeEnabled()
      }
    }
  })
}

test('横ずれと傾きがあるダミー映像を25%で自動合成する', async ({ page }) => {
  await installOffsetCamera(page, false)
  await captureTwoSegments(page)

  const result = page.getByRole('img', { name: '合成結果', exact: true })
  await expect(result).toBeVisible()
  await expect.poll(() => result.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.height)).toBeGreaterThan(2756)
  const quality = await result.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!
    const ends = [0, canvas.height - 95].map((top) => ctx.getImageData(0, top, canvas.width, 95).data
      .some((value, i, pixels) => i % 4 === 0 && value > 100 && pixels[i + 2] - pixels[i + 1] > 55))
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let bands = 0
    let previousRowMarked = false
    for (let y = 0; y < canvas.height; y++) {
      let marked = 0
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4
        if (pixels[i + 1] - pixels[i] > 70 && pixels[i + 1] - pixels[i + 2] > 22) marked++
      }
      const rowMarked = marked > 16
      if (rowMarked && !previousRowMarked) bands++
      previousRowMarked = rowMarked
    }
    return { ends, bands }
  })
  expect(quality).toEqual({ ends: [true, true], bands: 2 })
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/継ぎ目 1 自動候補 25%/)).toBeVisible()
})

test('撮影距離が異なる区間も重ね帯を変形せず、手動調整前に紙幅を揃える', async ({ page }) => {
  await installOffsetCamera(page, true, true)
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  const overlay = page.locator('.p07-overlap img')
  await expect(overlay).toBeVisible()
  await expect.poll(() => overlay.evaluate((img: HTMLImageElement) => parseFloat(img.style.width))).toBeLessThan(88)
  const band = await overlay.evaluate((img: HTMLImageElement) => {
    const box = img.getBoundingClientRect()
    const strip = img.parentElement!.getBoundingClientRect()
    const guide = img.parentElement!.parentElement!.getBoundingClientRect()
    return { ratio: box.width / box.height, native: img.naturalWidth / img.naturalHeight, fraction: strip.height / guide.height }
  })
  expect(band.ratio).toBeCloseTo(band.native, 2)
  expect(band.fraction).toBeCloseTo(0.25, 2)
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()
  const fixed = page.getByRole('img', { name: '前の区間の下端' }).locator('canvas')
  const moving = page.getByRole('img', { name: '次の区間の上端' }).locator('canvas')
  const paperWidth = (canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!
    return Math.max(...[0.15, 0.3, 0.45, 0.6].map((fraction) => {
      const row = ctx.getImageData(0, Math.round(canvas.height * fraction), canvas.width, 1).data
      const white = Array.from({ length: canvas.width }, (_, x) => x)
        .filter((x) => row[x * 4] > 200 && row[x * 4 + 3] > 240)
      return white.length ? white.at(-1)! - white[0] : 0
    }))
  }
  const first = await fixed.evaluate(paperWidth)
  const second = await moving.evaluate(paperWidth)
  expect(first).toBeGreaterThan(310)
  expect(second / first).toBeCloseTo(1, 1)
  await expect(moving.locator('..').locator('..')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/区間 1 撮影枠幅 778 px、切り抜き幅 1080 px、紙幅 8\d\d px/)).toBeVisible()
  await expect(page.getByText(/区間 2 撮影枠幅 778 px、切り抜き幅 778 px、紙幅 4\d\d px、基準倍率 1\.[56789]\d×/)).toBeVisible()
})

async function installShortCamera(page: Page) {
  await page.addInitScript(() => {
    let scenario = 'aligned'
    let n = 0
    window.addEventListener('test-capture', (event) => { scenario = (event as CustomEvent<string>).detail })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const image = document.createElement('canvas')
        image.width = 480
        image.height = 640
        const ctx = image.getContext('2d')!
        const stream = image.captureStream(0)
        const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
        const timer = window.setInterval(() => {
          if (track.readyState === 'ended') return window.clearInterval(timer)
          ctx.fillStyle = scenario === 'blackout' ? '#000' : scenario === 'dim-correctable' || scenario === 'dark' ? '#101010' : '#202020'
          ctx.fillRect(0, 0, 480, 640)
          if (scenario === 'dark' || scenario === 'blackout') {
            track.requestFrame()
            return
          }
          ctx.save()
          if (scenario === 'clipped') ctx.translate(130, 0)
          if (scenario === 'moving') ctx.translate(++n % 2 ? 21 : -21, 0)
          if (scenario === 'tilted' || scenario === 'far' || scenario === 'dim-correctable') {
            ctx.translate(240, 320)
            if (scenario === 'tilted') ctx.rotate(21 * Math.PI / 180)
            if (scenario === 'dim-correctable') {
              ctx.rotate(8 * Math.PI / 180)
              ctx.scale(0.88, 0.76)
            }
            if (scenario === 'far') ctx.scale(0.4, 0.4)
            ctx.translate(-240, -320)
          }
          ctx.fillStyle = scenario === 'dim-correctable' ? '#5c5c5c' : '#fff'
          ctx.beginPath()
          ctx.moveTo(scenario === 'trapezoid' ? 164 : scenario === 'dim-correctable' ? 143 : 126, 108)
          ctx.lineTo(scenario === 'trapezoid' ? 316 : scenario === 'dim-correctable' ? 337 : 354, 96)
          ctx.lineTo(364, 532)
          ctx.lineTo(116, 544)
          ctx.closePath()
          ctx.fill()
          ctx.fillStyle = '#a02020'
          ctx.fillRect(219, 288, 28, 26)
          ctx.strokeStyle = '#333'
          for (let y = 170; y <= 490; y += 32) {
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.moveTo(168, y)
            ctx.lineTo(311, y)
            ctx.stroke()
          }
          ctx.restore()
          track.requestFrame()
        }, 80)
        return stream
      },
    })
  })
}

async function captureShort(page: Page) {
  await installShortCamera(page)
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await expect(page.getByRole('button', { name: '撮影を続ける' })).toBeVisible()
  await page.getByRole('button', { name: '撮影を完了' }).click()
}

test('暗転だけを止め、輪郭未確定・暗さ・傾き・手ぶれの注意でも撮影できる', async ({ page }) => {
  await installShortCamera(page)
  await page.goto('/?p07=capture&diagnostics=1')
  const show = (scenario: string) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-capture', { detail })), scenario)
  await show('blackout')
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  const shutter = page.getByRole('button', { name: '撮影', exact: true })
  const status = page.getByRole('status')
  await expect(status).toContainText('ほぼ真っ黒')
  await page.getByText('撮影判定の測定値（開発用）', { exact: true }).click()
  const row = (name: string) => page.getByRole('rowheader', { name, exact: true }).locator('..')
  await expect(row('映像の暗転')).toContainText('撮影禁止')
  await expect(row('明るさ')).toContainText('注意・撮影可')
  await expect(row('安定待ち')).toContainText('0 ms')
  await expect(shutter).toBeDisabled()
  for (const [scenario, metric] of [
    ['dark', '明るさ'], ['clipped', '輪郭'], ['far', '見かけの大きさ'], ['trapezoid', '台形のゆがみ'], ['tilted', '傾き'],
  ]) {
    await show(scenario)
    await expect(row(metric)).toContainText('注意・撮影可')
    await expect(status).toContainText('撮影できます')
    await expect(shutter).toBeEnabled()
  }
  await show('aligned')
  await expect(shutter).toBeEnabled()
  await expect(page.locator('.p07-guide')).toHaveAttribute('data-status', 'ready')
  await show('moving')
  await expect(row('映像の動き')).toContainText('注意・撮影可')
  await expect(shutter).toBeEnabled()
  await shutter.click()
  await expect(page.getByRole('heading', { name: '撮影した画像を確認' })).toBeVisible()
})

test('長尺の紙端が未検出でも撮影でき、続く区間の継ぎ目は確認を求める', async ({ page }) => {
  await installShortCamera(page)
  await page.goto('/?p07=capture')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-capture', { detail: 'dark' })))
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await expect(page.locator('.p07-guide')).toHaveAttribute('data-status', 'caution')
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await expect(page.getByText('紙の左右と文字を確認してください。必要な場合はここで撮り直せます。')).toBeVisible()
  await page.getByRole('button', { name: '撮影を完了' }).click()
  await expect(page.getByRole('alert')).toContainText('紙端や傾きが不確かな区間')
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)
})

test('暗い背景と補正できる傾き・台形を許容し、判定値を確認できる', async ({ page }) => {
  await installShortCamera(page)
  await page.goto('/?p07=capture&diagnostics=1')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-capture', { detail: 'dim-correctable' })))
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  await page.getByText('撮影判定の測定値（開発用）', { exact: true }).click()
  const row = (name: string) => page.getByRole('rowheader', { name, exact: true }).locator('..')
  await expect(row('傾き')).toContainText('許容')
  const tilt = parseFloat((await row('傾き').getByRole('cell').first().textContent())!)
  const taper = parseFloat((await row('台形のゆがみ').getByRole('cell').first().textContent())!)
  const mean = parseFloat((await row('枠内平均輝度').getByRole('cell').first().textContent())!)
  expect(tilt).toBeGreaterThan(3.5)
  expect(taper).toBeGreaterThan(10)
  expect(mean).toBeLessThan(58)
  await expect(row('明るさ')).toContainText('許容')
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()
  const result = page.getByRole('img', { name: 'レシートの仕上がり' }).locator('canvas')
  await expect(result).toBeVisible()
  expect(Number(await result.getAttribute('width'))).toBeLessThan(400)
})

test('短尺の仕上がりには紙の輪郭補正と印字が残る', async ({ page }) => {
  await captureShort(page)
  const output = page.getByRole('img', { name: 'レシートの仕上がり' }).locator('canvas')
  await expect(output).toBeVisible()
  const dimensionsAndPixels = await output.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas
    const ctx = canvas.getContext('2d')!
    return {
      width, height,
      corners: [[8, 8], [width - 9, 8], [width - 9, height - 9], [8, height - 9]]
        .map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[0]),
      text: ctx.getImageData(0, 0, width, height).data
        .some((value, index, pixels) => index % 4 === 0 && value > 100 && value - pixels[index + 1] > 70),
    }
  })
  expect(dimensionsAndPixels.width).toBeGreaterThan(228)
  expect(dimensionsAndPixels.width).toBeLessThan(250)
  expect(dimensionsAndPixels.height).toBeGreaterThan(430)
  expect(dimensionsAndPixels.corners.every((value) => value > 220)).toBe(true)
  expect(dimensionsAndPixels.text).toBe(true)
  await expect(page.getByRole('radio')).toHaveCount(0)
})

test('短尺の辺と画像を直接編集し、仕上がりの確認後に全体を確定する', async ({ page }) => {
  await captureShort(page)
  const after = page.getByRole('img', { name: 'レシートの仕上がり' }).locator('canvas')
  const originalHeight = await after.getAttribute('height')
  await page.getByRole('button', { name: '仕上がりを調整' }).click()
  const topEdge = page.getByRole('button', { name: '上辺' })
  const viewport = page.getByRole('group', { name: '編集する画像' })
  const transformed = viewport.locator('.p07-rect-source')
  const rect = page.locator('.p07-rect-mask rect')
  await topEdge.scrollIntoViewIfNeeded()
  const session = await page.context().newCDPSession(page)
  const stroke = async (from: { x: number; y: number }[], to: { x: number; y: number }[]) => {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: from })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: to })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const originalRect = await rect.getAttribute('y')
  const edgeBox = (await topEdge.boundingBox())!
  const x = Math.round(edgeBox.x + edgeBox.width / 2)
  const y = Math.round(edgeBox.y + edgeBox.height / 2)
  await stroke([{ x, y }], [{ x: x + 20, y: y + 24 }])
  await expect.poll(() => rect.getAttribute('y')).not.toBe(originalRect)
  await page.getByRole('button', { name: '元に戻す' }).click()
  await expect(rect).toHaveAttribute('y', originalRect!)
  const imageBox = (await viewport.boundingBox())!
  const cx = Math.round(imageBox.x + imageBox.width / 2)
  const cy = Math.round(imageBox.y + imageBox.height / 2)
  const initial = await transformed.getAttribute('style')
  await stroke([{ x: cx, y: cy }], [{ x: cx + 15, y: cy + 8 }])
  await expect.poll(() => transformed.getAttribute('style')).not.toBe(initial)
  await stroke([{ x: cx - 23, y: cy }, { x: cx + 23, y: cy }],
    [{ x: cx - 36, y: cy - 10 }, { x: cx + 36, y: cy + 10 }])
  await expect.poll(() => transformed.evaluate((node) => {
    const matrix = new DOMMatrix(getComputedStyle(node).transform)
    return Math.hypot(matrix.a, matrix.b) > 1.2 && Math.abs(matrix.b) > 0.15
  })).toBe(true)
  await topEdge.focus()
  await topEdge.press('ArrowDown')
  await expect(page.getByRole('button', { name: 'レシート全体を確定', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  await expect(after).not.toHaveAttribute('height', originalHeight!)
  const editedHeight = await after.getAttribute('height')
  await page.getByRole('button', { name: '閲覧用に拡大' }).click()
  await expect(after).toHaveAttribute('height', editedHeight!)
  await page.getByRole('button', { name: '撮り直す', exact: true }).click()
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(after).toHaveAttribute('height', editedHeight!)
  await page.getByRole('button', { name: 'レシート全体を確定', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'レシート全体を確定しました' })).toBeVisible()
})

test('長尺合成を直接編集し、継ぎ目を再調整しても切り抜きと画像の操作を保持する', async ({ page }) => {
  await installOffsetCamera(page, false, false, 5)
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  for (let index = 0; index < 5; index++) {
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    if (index < 4) await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
  }
  await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
  const open = page.getByRole('button', { name: '仕上がりを調整', exact: true })
  const final = page.getByRole('button', { name: 'レシート全体を確定', exact: true })
  const canvas = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const size = () => canvas.evaluate((node: HTMLCanvasElement) => [node.width, node.height])
  const original = await size()
  await open.click()
  await expect(final).toHaveCount(0)
  const stage = page.locator('.p07-rect-stage')
  const scroll = page.locator('.p07-rect-scroll')
  expect(await scroll.evaluate((el) => el.scrollHeight)).toBeGreaterThan(await scroll.evaluate((el) => el.clientHeight))
  const session = await page.context().newCDPSession(page)
  const stroke = async (start: { x: number; y: number }[], end: { x: number; y: number }[]) => {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: start })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: end })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  for (const [label, dx, dy] of [['上辺', 0, 10], ['下辺', 0, -12], ['左辺', 12, 0], ['右辺', -14, 0]] as const) {
    const edge = page.getByRole('button', { name: label, exact: true })
    const handle = edge.locator('span')
    await handle.scrollIntoViewIfNeeded()
    const box = (await handle.boundingBox())!
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    expect(await edge.evaluate((button, point) => button.contains(document.elementFromPoint(point.x, point.y)), { x, y })).toBe(true)
    await stroke([{ x, y }], [{ x: x + dx, y: y + dy }])
  }
  const patch = stage.locator('.p07-rect-source')
  const bounds = (await stage.boundingBox())!
  const viewport = (await scroll.boundingBox())!
  const x = bounds.x + bounds.width / 2, y = viewport.y + viewport.height / 2
  await stroke([{ x, y }], [{ x: x + 7, y: y + 11 }])
  await stroke([{ x: x - 19, y }, { x: x + 19, y }], [{ x: x - 24, y: y - 4 }, { x: x + 24, y: y + 4 }])
  const crop = () => stage.evaluate((el) => {
    const svg = el.querySelector('svg') as SVGSVGElement
    const rect = svg.querySelector('rect')!
    const { width, height } = svg.viewBox.baseVal
    return [rect.x.baseVal.value / width, rect.y.baseVal.value / height, rect.width.baseVal.value / width, rect.height.baseVal.value / height]
  })
  const cropped = await crop()
  expect(cropped[0]).toBeGreaterThan(0)
  expect(cropped[1]).toBeGreaterThan(0)
  expect(cropped[0] + cropped[2]).toBeLessThan(1)
  expect(cropped[1] + cropped[3]).toBeLessThan(1)
  const transform = await patch.getAttribute('style')
  await expect.poll(() => patch.evaluate((node) => {
    const matrix = new DOMMatrix(getComputedStyle(node).transform)
    return Math.hypot(matrix.a, matrix.b) > 1.15 && Math.abs(matrix.b) > 0.1 && Math.abs(matrix.f) > 5
  })).toBe(true)
  await page.getByRole('button', { name: '継ぎ目調整に戻る', exact: true }).click()
  await page.getByRole('button', { name: '区間 1 と 2 を調整', exact: true }).click()
  await page.getByRole('button', { name: '上下移動', exact: true }).click()
  const overlay = page.getByRole('group', { name: '継ぎ目の重ね合わせ' })
  await overlay.press('ArrowUp')
  await page.getByRole('button', { name: '継ぎ目一覧に戻る' }).click()
  if (await page.getByRole('button', { name: 'レシート全体を確認', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'レシート全体を確認', exact: true }).click()
  }
  await open.click()
  const reapplied = await crop()
  for (const [index, limit] of cropped.entries()) expect(reapplied[index]).toBeCloseTo(limit, 6)
  expect((await patch.getAttribute('style'))?.match(/rotate.*$/)?.[0]).toBe(transform?.match(/rotate.*$/)?.[0])
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  const edited = await size()
  expect(edited[0]).toBeLessThan(original[0])
  expect(edited[1]).toBeLessThan(original[1])
  await open.click()
  const untrimmed = await page.getByRole('img', { name: '調整前の画像', exact: true }).locator('canvas')
    .evaluate((node: HTMLCanvasElement) => [node.width, node.height])
  expect(untrimmed[0]).toBeGreaterThan(edited[0])
  expect(untrimmed[1]).toBeGreaterThan(edited[1])
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  expect(await size()).toEqual(edited)
  await final.click()
  await expect(page.getByRole('heading', { name: 'レシート全体を確定しました' })).toBeVisible()
  expect(await size()).toEqual(edited)
})
test('見た目の似た明細でも、重なりがなければ合成を保留する', async ({ page }) => {
  await installOffsetCamera(page, true)
  await captureTwoSegments(page)
  await expect(page.getByRole('alert')).toContainText('重なりを確認できません')
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /区間 2 を撮り直す/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'レシート全体を確定', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'レシート全体を確認', exact: true }).click()
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('確認が必要な継ぎ目')
  await expect(page.getByRole('heading', { name: 'レシート全体を確定しました' })).toHaveCount(0)
})

test('ダミー映像で長尺を撮影し、継ぎ目の手動調整と区間差し替えができる', async ({ page }) => {
  await page.addInitScript(() => {
    const drawPattern = (ctx: CanvasRenderingContext2D) => {
      ctx.fillStyle = '#222'
      ctx.fillRect(0, 0, 480, 640)
      ctx.fillStyle = '#fff'
      ctx.fillRect(78, 0, 324, 640)
      ctx.fillStyle = '#111'
      for (let y = 4; y < 640; y += 20) {
        ctx.fillRect(90, y, 44, 4)
        ctx.fillRect(146, y, 160, 4)
        ctx.fillRect(330, y, 50, 4)
      }
    }

    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 480
        canvas.height = 640
        const context = canvas.getContext('2d')!
        drawPattern(context)
        const stream = canvas.captureStream(0)
        const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
        const timer = window.setInterval(() => {
          if (track.readyState === 'ended') {
            window.clearInterval(timer)
            return
          }
          drawPattern(context)
          track.requestFrame()
        }, 50)
        return stream
      },
    })
  })

  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('✓ 撮影できます')
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  await expect(page.getByText('↓ 下へ動かし同じ行を重ねる')).toBeVisible()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()

  await expect(page.getByRole('alert')).toContainText('重なりを確認できません')
  await expect(page.getByRole('img', { name: '前の区間の下端' })).toBeVisible()
  await expect(page.getByRole('img', { name: '次の区間の上端' })).toBeVisible()
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)

  const overlay = page.getByRole('group', { name: '継ぎ目の重ね合わせ' })
  const moving = overlay.locator('.p07-seam-moving')
  const transform = () => moving.getAttribute('style')
  const initial = await transform()
  const read = () => moving.evaluate((element) => {
    const style = getComputedStyle(element)
    const inlineScale = (element as HTMLElement).style.transform.match(/scale\(([^)]+)\)/)
    const matrix = new DOMMatrix(style.transform)
    return {
      y: style.top, x: matrix.e, scale: Number(inlineScale?.[1]), angle: Math.atan2(matrix.b, matrix.a),
      pivot: style.transformOrigin,
    }
  })
  const original = await read()
  const session = await page.context().newCDPSession(page)
  const touch = async (from: number[][], to: number[][], origin = overlay, through: number[][][] = []) => {
    await overlay.scrollIntoViewIfNeeded()
    const box = (await origin.boundingBox())!
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    const points = (coords: number[][]) => coords.map(([dx, dy], i) => ({ x: x + dx, y: y + dy, id: i + 1 }))
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) })
    for (const stage of through) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(stage) })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(to) })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const tools = page.getByRole('group', { name: '継ぎ目の操作モード' })
  const select = async (name: string) => {
    const before = await transform()
    const button = tools.getByRole('button', { name, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(transform).toBe(before)
  }
  await expect(tools.getByRole('button', { name: '上下移動' })).toHaveAttribute('aria-pressed', 'true')
  await touch([[0, 0]], [[20, -16]])
  const movedUp = await read()
  expect(movedUp.y).not.toBe(original.y)
  expect(movedUp).toEqual({ ...original, y: movedUp.y })
  await page.getByRole('button', { name: '取り消し' }).click()
  await expect.poll(transform).toBe(initial)
  await touch([[0, 0]], [[20, -16]])

  await select('左右移動')
  await touch([[0, 0]], [[28, 19]])
  const movedRight = await read()
  expect(movedRight.x).toBeGreaterThan(movedUp.x)
  expect(movedRight).toEqual({ ...movedUp, x: movedRight.x })

  await select('拡大・縮小')
  const marker = overlay.locator('.p07-seam-pivot')
  await expect(marker).toBeVisible()
  const pivot = await marker.getAttribute('style')
  await touch([[-30, 0], [30, 0]], [[-38, -4], [52, 23]])
  const enlarged = await read()
  expect(enlarged.scale).toBeGreaterThan(1.25)
  expect(enlarged).toEqual({ ...movedRight, scale: enlarged.scale })
  await expect(marker).toHaveAttribute('style', pivot!)

  await select('回転')
  await touch([[42, 0]], [[60, 0]], marker)
  const radial = await read()
  expect(radial.angle).toBeCloseTo(enlarged.angle, 2)
  expect(radial.scale).toBeCloseTo(enlarged.scale, 5)
  expect(radial).toMatchObject({ y: enlarged.y, x: enlarged.x, pivot: enlarged.pivot })
  await touch([[42, 0]], [[-42, 0]], marker, [[[0, 0]]])
  expect(await read()).toEqual(radial)
  await touch([[48, 0]], [[48, 5]], marker)
  const rotated = await read()
  expect(rotated.angle).toBeGreaterThan(radial.angle)
  expect(rotated.angle).toBeLessThan(Math.PI / 18)
  expect(rotated.scale).toBeCloseTo(enlarged.scale, 5)
  expect(rotated).toMatchObject({ y: enlarged.y, x: enlarged.x, pivot: enlarged.pivot })
  await expect(marker).toHaveAttribute('style', pivot!)
  await touch([[48, 0]], [[48, -3]], marker)
  expect((await read()).angle).toBeLessThan(rotated.angle)
  await page.getByRole('button', { name: '取り消し' }).click()
  expect(await read()).toEqual(rotated)

  const adjusted = await transform()
  await page.getByRole('button', { name: '初期状態に戻す' }).click()
  await expect.poll(transform).toBe(initial)
  await page.getByRole('button', { name: '取り消し' }).click()
  await expect.poll(transform).toBe(adjusted)

  await page.getByRole('button', { name: '継ぎ目をプレビュー' }).click()
  await expect(page.getByRole('img', { name: '継ぎ目の合成プレビュー' })).toBeVisible()
  await expect(overlay).toHaveCount(0)
  await page.getByRole('button', { name: '閲覧用に拡大' }).click()
  await page.getByRole('button', { name: '調整に戻る' }).click()
  await expect.poll(transform).toBe(adjusted)
  await page.getByRole('button', { name: '継ぎ目をプレビュー' }).click()
  await page.getByRole('button', { name: '継ぎ目一覧に戻る', exact: true }).click()
  await expect(page.getByRole('img', { name: '合成結果' })).toBeVisible()
  await expect.poll(() => page.getByRole('img', { name: '合成結果' }).locator('canvas')
    .evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(300)

  const section = page.getByText('撮影した区間を確認', { exact: true })
  if (!await page.getByRole('button', { name: '区間 2 を撮り直す' }).isVisible()) await section.click()
  await page.getByRole('button', { name: '区間 2 を撮り直す' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: 'この画像に差し替える' }).click()
  await expect(page.getByRole('alert')).toContainText('重なりを確認できません')
  await expect(page.getByRole('button', { name: /区間 2 を撮り直す/ })).toBeVisible()
})

test('カメラ権限の拒否を説明し、再試行できる', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => Promise.reject(new DOMException('テスト用の拒否', 'NotAllowedError')),
    })
  })
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('カメラが許可されていません')
  await expect(page.getByRole('button', { name: '再試行' })).toBeEnabled()
})

test('印刷用の短尺・長尺ダミーを開ける', async ({ page }) => {
  await page.goto('/?p07=sample&short&wide')
  await expect(page.getByRole('listitem')).toHaveCount(8)
  await page.getByRole('link', { name: '長尺' }).click()
  await expect(page.getByRole('listitem')).toHaveCount(48)
  await expect(page.getByText('最終行 48　以上')).toBeVisible()
})
