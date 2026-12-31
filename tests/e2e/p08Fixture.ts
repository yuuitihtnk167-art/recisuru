import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

export async function register(page: Page, name: string, length: 'short' | 'long' = 'short', date = '', yen = '') {
  await page.getByText('試験用ツール').click()
  await page.getByRole('button', { name: 'サンプルを登録', exact: true }).click()
  await page.getByLabel('レシートの長さ').selectOption(length)
  await page.getByLabel('店舗名', { exact: true }).fill(name)
  await page.getByLabel('購入日', { exact: true }).fill(date)
  await page.getByLabel('金額（円）').fill(yen)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: name || '店舗名未入力', exact: true })).toBeVisible()
}

export function snapshot(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('recisuru')
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    const stores = ['receipts', 'imageVersions', 'imageAssets', 'meta']
    const version = db.version
    const objectStores = Array.from(db.objectStoreNames)
    const records = await new Promise<unknown[][]>((resolve, reject) => {
      const tx = db.transaction(stores)
      const requests = stores.map((store) => tx.objectStore(store).getAll())
      tx.oncomplete = () => { db.close(); resolve(requests.map((request) => request.result)) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    })
    const assets = records[2] as { assetId: string; receiptId: string; blob: Blob }[]
    const hashes = await Promise.all(assets.map(async ({ assetId, receiptId, blob, ...other }) => {
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
      const sha = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      return { assetId, receiptId, sha, ...other }
    }))
    return { version, objectStores, receipts: records[0], versions: records[1], assets: hashes, meta: records[3] }
  })
}
