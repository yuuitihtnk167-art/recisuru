import { useEffect, useState } from 'react'

export default function Elapsed() {
  const [start] = useState(() => performance.now())
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [start])
  return <span className="elapsed" role="timer" aria-live="off">経過 {Math.floor(seconds / 60)}分{seconds % 60}秒</span>
}
