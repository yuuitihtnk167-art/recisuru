export type ReceiptEdit = {
  rect: { top: number; bottom: number; left: number; right: number }
  x: number
  y: number
  scale: number
  angle: number
}

type Dimensions = { width: number; height: number }

export function initialReceiptEdit(image: Dimensions, rect?: ReceiptEdit['rect']): ReceiptEdit {
  return { rect: rect ?? { left: 0, top: 0, right: image.width, bottom: image.height }, x: 0, y: 0, scale: 1, angle: 0 }
}

export function scaleReceiptEdit(edit: ReceiptEdit, width: number, height: number): ReceiptEdit {
  const { left, top, right, bottom } = edit.rect
  return { ...edit, x: edit.x * width, y: edit.y * height,
    rect: { left: left * width, top: top * height, right: right * width, bottom: bottom * height } }
}

export function applyReceiptEdit(ctx: CanvasRenderingContext2D, image: Dimensions, edit: ReceiptEdit) {
  const { rect, angle, x, y, scale } = edit
  ctx.translate(image.width / 2 + x - rect.left, image.height / 2 + y - rect.top)
  ctx.rotate(angle)
  ctx.scale(scale, scale)
  ctx.translate(-image.width / 2, -image.height / 2)
}
