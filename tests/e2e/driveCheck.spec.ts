import { expect, test, type Page } from '@playwright/test'
import { register, snapshot } from './p08Fixture'

type Fault = 'delay' | 'entries' | 'persistent' | 'cancel' | 'permission' | 'corrupt' | 'changed'
type Evidence = { creates: number; opens: number; closes: number; reads: number; file?: File }

async function folder(page: Page, fault: Fault) {
  // Simulate the provider boundary only. Real ZIP writer, hashes, DB and reader.
  await page.addInitScript((mode: Fault) => {
    const stats: Evidence = { creates: 0, opens: 0, closes: 0, reads: 0 }
    const chunks: BlobPart[] = []
    const handle = {
      async createWritable() {
        stats.opens++
        return {
          async write(chunk: Uint8Array) { chunks.push(chunk.slice()) },
          async close() {
            stats.closes++
            stats.file = new File(chunks, 'dummy.zip', { type: 'application/zip' })
          },
        }
      },
      async getFile() {
        const file = stats.file
        if (!file) return new File([], 'dummy.zip')
        stats.reads++
        if (mode === 'permission' && stats.reads === 1) throw new DOMException('private-path', 'NotAllowedError')
        if (mode === 'corrupt') return new File([new Uint8Array(file.size)], file.name)
        if (mode === 'entries' && stats.reads === 1) {
          // Pixel: sequential SHA-256 succeeds, then the provider refuses a ZIP read.
          let scanned = false
          return new class extends File {
            override slice(start?: number, end?: number, type?: string) {
              if (scanned) throw new DOMException('private-path', 'NotReadableError')
              scanned = (end ?? this.size) >= this.size
              return super.slice(start, end, type)
            }
          }([file], file.name)
        }
        if (mode === 'delay' && stats.reads === 1) {
          return { size: file.size, slice: () => ({ arrayBuffer: async () => {
            throw new DOMException('private-path', 'NotReadableError')
          } }) }
        }
        if (mode === 'persistent' || mode === 'cancel') throw new DOMException('private-path', 'NotFoundError')
        if (mode === 'changed') {
          await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('recisuru')
            request.onsuccess = () => {
              const db = request.result
              const tx = db.transaction('meta', 'readwrite')
              const store = tx.objectStore('meta')
              const query = store.get('activeDataset')
              query.onsuccess = () => store.put({ ...query.result, revision: query.result.revision + 1 })
              tx.oncomplete = () => { db.close(); resolve() }
              tx.onabort = () => reject(tx.error)
            }
          })
        }
        return file
      },
    }
    let writtenName = ''
    Object.assign(window, { stats, showDirectoryPicker: async () => ({
      name: '見本用',
      async getFileHandle(name: string, options?: { create?: boolean }) {
        if (options?.create) { stats.creates++; writtenName = name }
        if (name !== writtenName) throw new DOMException('missing', 'NotFoundError')
        return handle
      },
    }) })
  }, fault)
}

for (const fault of ['delay', 'entries', 'persistent', 'cancel', 'permission', 'corrupt', 'changed'] as const) {
  test('直接保存は一度だけ、再読込と照合 ' + fault, async ({ page }) => {
    await folder(page, fault)
    await page.goto('/?view=receipts')
    await register(page, '照合テスト', 'long')
    const before = await snapshot(page)
    await page.goto('/?view=backup')
    await page.getByText('フォルダーを選んで保存').click()
    if (fault === 'cancel') {
      await expect(page.getByText(/秒後にもう一度/)).toBeVisible()
      await expect(page.getByRole('progressbar')).toBeVisible()
      await expect(page.getByRole('status')).toContainText('保存済み ・ 照合中')
      await expect(page.locator('.verified')).toHaveCount(0)
      await page.getByText('中止', { exact: true }).click()
    }
    const success = page.locator('.verified')
    const alert = page.getByRole('alert')
    const recovers = fault === 'delay' || fault === 'entries'
    if (recovers) {
      await expect(success).toContainText('全1件の内容を照合済み')
      await expect(page.locator('details')).toContainText(
        (fault === 'entries' ? 'ZIP内部の検査' : 'ZIP全体の読込') + ' / NotReadableError')
      await expect(alert).toHaveCount(0)
    } else {
      await expect(alert).toContainText({
        persistent: '読み込めません', cancel: '中止', permission: '許可', corrupt: '一致しません', changed: '変わりました',
      }[fault], { timeout: 16000 })
      if (fault === 'changed') {
        await expect(page.getByText('最新の内容を読み込む')).toBeVisible()
      } else {
        await expect(page.getByText('保存済み ・ 未照合')).toBeVisible()
        await expect(page.getByText('保存したZIPを選んで照合')).toBeVisible()
      }
      if (!['changed', 'cancel'].includes(fault)) {
        await expect(page.getByText('照合できませんでした')).toBeVisible()
        await expect(page.getByRole('button', { name: 'もう一度照合する' })).toBeVisible()
        await expect(page.getByText('もう一度保存する')).toHaveCount(0)
      }
      await expect(success).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('バックアップ完了')
      await expect(page.locator('body')).not.toContainText('private-path')
      if (fault === 'permission') {
        await page.getByRole('button', { name: 'もう一度照合する' }).click()
        await expect(success).toContainText('バックアップ完了')
        await expect(page.getByText('もう一度照合する')).toHaveCount(0)
        await expect(page.getByText(/照合日時/)).toBeVisible()
      }
      if (fault === 'persistent' || fault === 'cancel') {
        await page.evaluate(() => {
          const files = new DataTransfer()
          files.items.add((window as unknown as { stats: Evidence }).stats.file!)
          const picker = document.querySelector<HTMLInputElement>('input[type=file]')!
          picker.files = files.files
          picker.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await expect(success).toContainText('全1件の内容を照合済み')
        await expect(alert).toHaveCount(0)
      }
    }
    expect(await page.evaluate(() => {
      const { creates, opens, closes, reads } = (window as unknown as { stats: Evidence }).stats
      return { creates, opens, closes, reads }
    })).toEqual({ creates: 1, opens: 1, closes: 1, reads: recovers || fault === 'permission' ? 2 : fault === 'persistent' ? 4 : 1 })
    if (fault !== 'changed') expect(await snapshot(page)).toEqual(before)
  })
}
