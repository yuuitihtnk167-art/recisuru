import { useEffect, useRef } from 'react'

export function ImagePreview({ canvas, label, originalSize = false }: {
  canvas: HTMLCanvasElement; label: string; originalSize?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = container.current
    if (!host) return
    host.replaceChildren(canvas)
    return () => host.replaceChildren()
  }, [canvas])
  return (
    <div
      className={originalSize ? 'p07-image p07-image--actual' : 'p07-image'}
      ref={container}
      role="img"
      aria-label={label}
    />
  )
}
