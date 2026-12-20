import { inspectSavedFrame } from '../prototype/p07/captureQuality'
import {
  context2d, createResult, edgeContext, findSegmentPaper, guideFrame, inspectReceipt, makeCanvas,
  makeSamplers, measurePaperWidth, previewPlan,
} from '../prototype/p07/images'
import { prepareLongSegment } from '../prototype/p07/longSegment'
import { getAsset } from './storage'
import type { getReceipt } from './storage'

export type Detail = NonNullable<Awaited<ReturnType<typeof getReceipt>>>
export type Source = ReturnType<typeof previewPlan>

export async function decodeImage(blob: Blob) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const { width, height } = bitmap
    const ratio = Math.min(1, 8192 / Math.max(width, height), Math.sqrt(10_000_000 / (width * height)))
    const image = makeCanvas(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)))
    const ctx = context2d(image)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, image.width, image.height)
    ctx.drawImage(bitmap, 0, 0, image.width, image.height)
    return { image, width, height }
  } finally { bitmap.close() }
}

export function displaySource(pages: HTMLCanvasElement[]) {
  if (!pages.length || pages.some(p => p.width !== pages[0].width)) throw new Error('画像の寸法が不正です。')
  return previewPlan({
    width: pages[0].width, height: pages.reduce((h, p) => h + p.height, 0),
    draw(ctx) {
      let top = 0
      for (const page of pages) {
        ctx.drawImage(page, 0, top)
        top += page.height
      }
    },
  })
}

export function rotateSource(source: Source, turns: number) {
  const { plan } = source
  if (!turns) return source
  const width = turns % 2 ? plan.height : plan.width
  const height = turns % 2 ? plan.width : plan.height
  if (width > 8192) return undefined
  return previewPlan({ width, height, draw(ctx) {
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.rotate(turns * Math.PI / 2)
    ctx.translate(-plan.width / 2, -plan.height / 2)
    plan.draw(ctx)
    ctx.restore()
  } })
}

export async function loadSource({ receipt, version }: Detail, original: boolean) {
  const ids = original ? receipt.originalAssetIds : version?.displayAssetIds
  if (!ids?.length) throw new Error('画像がありません。')
  const pages: HTMLCanvasElement[] = []
  for (const id of ids) {
    const asset = await getAsset(receipt, id)
    if (!asset) throw new Error('画像がありません。')
    pages.push((await decodeImage(asset.blob)).image)
  }
  if (!original || pages.length === 1) return displaySource(pages)
  const recipe = version?.recipe
  if (recipe?.kind !== 'capture' || recipe.seams.length !== pages.length - 1) {
    throw new Error('継ぎ目の情報がありません。')
  }
  const frame = guideFrame(recipe.guideWidth ?? 0.72)
  const shots = pages.map(image => {
    const inspected = inspectReceipt(image, image, frame, makeSamplers())
    const { useFullFrame } = inspectSavedFrame(inspected, frame, image.width / image.height)
    const crop = useFullFrame ? { left: 0, top: 0, width: 1, height: 1, rotation: 0 } : inspected.crop
    const paper = measurePaperWidth(image, edgeContext())
    return prepareLongSegment({
      image, crop, sourceWidth: image.width, sourceHeight: image.height, elapsedMs: 0,
      profile: inspected.profile, detail: inspected.detail, guideWidth: frame.width * image.width,
      paperWidth: paper && paper * image.width, paperArea: useFullFrame ? undefined : findSegmentPaper(image, crop),
    }).shot
  })
  return createResult(shots, recipe.seams)
}
