import { matchPrint } from './printMatch'
import type { PrintImage } from './printMatch'

self.onmessage = ({ data }: MessageEvent<[PrintImage, PrintImage]>) => {
  self.postMessage(matchPrint(...data))
}
