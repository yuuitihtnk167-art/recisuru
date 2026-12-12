import { useEffect, useRef, useState } from 'react'

function cameraMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'カメラが許可されていません。Chrome のサイト情報で権限を確認してください。'
    if (error.name === 'NotFoundError') return 'カメラが見つかりません。接続または端末を確認してください。'
    if (error.name === 'NotReadableError') return 'カメラを開けません。カメラを使用中のアプリを閉じて再試行してください。'
  }
  return 'カメラを開始できませんでした。開き直して再試行してください。'
}

export function useCamera(active: boolean, attempt: number) {
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState({ error: '', width: 0, height: 0, milliseconds: 0 })

  useEffect(() => {
    const element = video.current
    if (!active || !element) return
    setState({ error: '', width: 0, height: 0, milliseconds: 0 })
    if (!navigator.mediaDevices?.getUserMedia) {
      setState({ error: 'カメラには安全な接続が必要です。USB 転送した localhost を開いてください。', width: 0, height: 0, milliseconds: 0 })
      return
    }

    let closed = false
    let stream: MediaStream | undefined
    const started = performance.now()
    const updateSize = () => {
      if (closed || !element.videoWidth) return
      setState((current) => ({
        ...current, width: element.videoWidth, height: element.videoHeight,
        milliseconds: current.milliseconds || performance.now() - started,
      }))
    }
    const onEnded = () => {
      if (!closed) setState({ error: 'カメラが停止しました。再試行できます。', width: 0, height: 0, milliseconds: 0 })
    }

    element.addEventListener('resize', updateSize)
    const open = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        })
        if (closed) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        stream.getVideoTracks().forEach((track) => track.addEventListener('ended', onEnded))
        element.srcObject = stream
        await element.play()
        updateSize()
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop())
        if (!closed) setState({ error: cameraMessage(error), width: 0, height: 0, milliseconds: 0 })
      }
    }
    void open()

    return () => {
      closed = true
      element.removeEventListener('resize', updateSize)
      stream?.getTracks().forEach((track) => track.stop())
      element.srcObject = null
    }
  }, [active, attempt])

  return { video, ...state }
}
