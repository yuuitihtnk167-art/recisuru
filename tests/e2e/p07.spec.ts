import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function installOffsetCamera(page: Page, nonOverlapping: boolean) {
  await page.addInitScript(({ nonOverlapping }) => {
    const w = 1080
    const h = 1920
    const sheet = document.createElement('canvas')
    sheet.width = w
    sheet.height = 3600
    const paper = sheet.getContext('2d')!
    paper.fillStyle = '#282828'
    paper.fillRect(0, 0, w, sheet.height)
    paper.fillStyle = '#fff'
    paper.fillRect(183, 0, 714, sheet.height)
    paper.fillStyle = '#111'
    paper.font = '37px system-ui'
    const names = ['RICE', 'TEA', 'SOUP', 'PAPER', 'SOAP', 'APPLE', 'BEANS']
    for (let i = 0, y = 57; y < 3560; i++, y += 47 + i * 31 % 27) {
      paper.fillText(`${i + 1} ${names[i % names.length]}`, 216, y)
      paper.fillText(String(100 + i * 83 % 700), 726, y)
      paper.fillRect(390 + i * 149 % 220, y - 26, 15 + i * 111 % 90, 13 + i % 15)
    }
    let opened = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const camera = document.createElement('canvas')
        camera.width = w
        camera.height = h
        const ctx = camera.getContext('2d')!
        const second = opened++ > 0
        const stream = camera.captureStream(0)
        const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
        const timer = window.setInterval(() => {
          if (track.readyState === 'ended') return window.clearInterval(timer)
          ctx.fillStyle = '#282828'
          ctx.fillRect(0, 0, w, h)
          ctx.save()
          if (second && !nonOverlapping) {
            ctx.translate(w / 2 + 22, h / 2)
            ctx.rotate(1.2 * Math.PI / 180)
            ctx.translate(-w / 2, -h / 2)
          }
          const top = second ? (nonOverlapping ? 1600 : 1181) : 0
          ctx.drawImage(sheet, 0, top, w, h, 0, 0, w, h)
          ctx.restore()
          track.requestFrame()
        }, 100)
        return stream
      },
    })
  }, { nonOverlapping })
}

async function captureTwoSegments(page: Page) {
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()
}

test('横ずれと傾きがあるダミー映像を25%で自動合成する', async ({ page }) => {
  await installOffsetCamera(page, false)
  await captureTwoSegments(page)

  const result = page.getByRole('img', { name: '合成結果', exact: true })
  await expect(result).toBeVisible()
  await expect(result.locator('canvas')).toHaveAttribute('height', '2756')
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/継ぎ目 1 自動候補 25%/)).toBeVisible()
})

test('短尺の補正前後と適用状態を切り替えて確認できる', async ({ page }) => {
  await installOffsetCamera(page, false)
  await page.goto('/?p07=capture')
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()
  await expect(page.getByRole('img', { name: '補正後の画像' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('紙の位置に合わせて')
  await page.getByRole('button', { name: '補正前', exact: true }).click()
  await expect(page.getByRole('img', { name: '補正前の画像' }).locator('canvas')).toHaveAttribute('width', '1080')
  await page.getByRole('button', { name: '補正後', exact: true }).click()
  await expect(page.getByRole('img', { name: '補正後の画像' }).locator('canvas')).toHaveAttribute('width', '778')
})

test('見た目の似た明細でも、重なりがなければ合成を保留する', async ({ page }) => {
  await installOffsetCamera(page, true)
  await captureTwoSegments(page)
  await expect(page.getByRole('alert')).toContainText('重なりを確認できません')
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /区間 2 を撮り直す/ })).toBeVisible()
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
  await page.getByRole('button', { name: 'カメラを開く' }).click()
  await expect(page.getByRole('status')).toHaveText('✓ 撮影できます')
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける' }).click()
  await expect(page.getByText('前の画像', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()

  await expect(page.getByRole('alert')).toContainText('重なりを確認できません')
  await expect(page.getByRole('img', { name: '前の区間の下端' })).toBeVisible()
  await expect(page.getByRole('img', { name: '次の区間の上端' })).toBeVisible()
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)

  const overlay = page.getByRole('group', { name: '継ぎ目の重ね合わせ' })
  await overlay.scrollIntoViewIfNeeded()
  const moving = overlay.locator('.p07-seam-moving')
  const transform = () => moving.getAttribute('style')
  const initial = await transform()
  const box = (await overlay.boundingBox())!
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 20, y: y - 16, id: 1 }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(transform).not.toBe(initial)
  await page.getByRole('button', { name: '取り消し' }).click()
  await expect.poll(transform).toBe(initial)

  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: x - 32, y, id: 1 }, { x: x + 32, y, id: 2 }],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: x - 43, y: y - 11, id: 1 }, { x: x + 43, y: y + 11, id: 2 }],
  })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(transform).not.toBe(initial)
  await expect.poll(() => moving.evaluate((el) => {
    const matrix = new DOMMatrix(getComputedStyle(el).transform)
    return Math.hypot(matrix.a, matrix.b) > 1 && matrix.b > 0
  })).toBe(true)
  await page.getByRole('button', { name: '初期状態に戻す' }).click()
  await expect.poll(transform).toBe(initial)
  await page.getByRole('button', { name: '取り消し' }).click()
  await expect.poll(transform).not.toBe(initial)
  const adjusted = await transform()

  await page.getByRole('button', { name: '継ぎ目をプレビュー' }).click()
  await expect(page.getByRole('img', { name: '継ぎ目の合成プレビュー' })).toBeVisible()
  await expect(overlay).toHaveCount(0)
  await page.getByRole('button', { name: '閲覧用に拡大' }).click()
  await expect(page.getByRole('img', { name: '合成結果', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '調整に戻る' }).click()
  await expect.poll(transform).toBe(adjusted)
  await page.getByRole('button', { name: '継ぎ目をプレビュー' }).click()
  await page.getByRole('button', { name: '欠け・重複なしで確定' }).click()
  await expect(page.getByRole('img', { name: '合成結果' })).toBeVisible()
  await expect.poll(() => page.getByRole('img', { name: '合成結果' }).locator('canvas')
    .evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(346)

  const section = page.getByText('区間と継ぎ目を確認', { exact: true })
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
  await page.getByRole('button', { name: 'カメラを開く' }).click()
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
