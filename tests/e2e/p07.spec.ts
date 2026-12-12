import { expect, test } from '@playwright/test'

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
  await page.getByRole('button', { name: '手動で撮影' }).click()
  await page.getByRole('button', { name: '撮影を完了' }).click()

  await expect(page.getByRole('alert')).toContainText('重なりを確認できない')
  await page.getByRole('button', { name: '重なりを手動で調整' }).click()
  await expect(page.getByRole('img', { name: '合成結果' })).toBeVisible()

  const section = page.getByText('区間と継ぎ目を確認', { exact: true })
  if (!await page.getByRole('button', { name: '区間 2 を撮り直す' }).isVisible()) await section.click()
  await page.getByRole('button', { name: '区間 2 を撮り直す' }).click()
  await page.getByRole('button', { name: '手動で撮影' }).click()
  await page.getByRole('button', { name: 'この画像に差し替える' }).click()
  await expect(page.getByRole('alert')).toContainText('重なりを確認できない')
  await expect(page.getByRole('button', { name: '区間 1 を撮り直す' })).toBeVisible()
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
