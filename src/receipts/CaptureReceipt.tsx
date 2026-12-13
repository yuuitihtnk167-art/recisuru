import { useRef } from 'react'
import { Prototype } from '../prototype/p07/Prototype'
import type { FinishedCapture } from '../prototype/p07/Prototype'
import { encodeReceiptImage, receiptThumbnail } from './receiptImages'
import { saveReceipt } from './storage'
import type { AssetDraft, ReceiptDraft } from './storage'

async function prepareCapture(input: FinishedCapture): Promise<ReceiptDraft> {
  const long = input.originals.length > 1
  const sources: AssetDraft[] = []
  // Bound concurrent encoders when several full-size original frames are held.
  for (const image of input.originals) sources.push(await encodeReceiptImage(image, long ? 'segment' : 'original'))
  const display: AssetDraft[] = []
  if (input.displayPages) {
    for (const page of input.displayPages()) {
      try { display.push(await encodeReceiptImage(page, 'composite')) }
      finally { page.width = page.height = 1 }
    }
  } else display.push(await encodeReceiptImage(input.image, long ? 'composite' : 'corrected'))
  const thumbnail = await receiptThumbnail(input.image)
  return {
    receiptId: crypto.randomUUID(), imageVersionId: crypto.randomUUID(),
    fields: { purchaseDate: null, merchant: null, memo: null, totalYen: null },
    sources, display, thumbnail, recipe: { kind: 'capture', guideWidth: input.guideWidth, finish: input.finish, seams: input.seams },
  }
}

export function CaptureReceipt() {
  const prepared = useRef(new WeakMap<HTMLCanvasElement, { originals: HTMLCanvasElement[]; draft: ReceiptDraft }>())

  async function save(input: FinishedCapture) {
    const cached = prepared.current.get(input.image)
    const unchanged = cached && cached.originals.length === input.originals.length
      && cached.originals.every((image, index) => image === input.originals[index])
    const draft = unchanged ? cached.draft : await prepareCapture(input)
    prepared.current.set(input.image, { originals: input.originals, draft })
    const receipt = await saveReceipt(draft)
    return `?view=receipts&receipt=${encodeURIComponent(receipt.receiptId)}`
  }

  return <Prototype onSave={save} />
}
