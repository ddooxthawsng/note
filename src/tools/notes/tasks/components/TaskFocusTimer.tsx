import { useEffect, useRef } from 'react'
import { Pause, Play, RotateCcw, Timer } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/shared/ui'

export const POMODORO_WORK_SECONDS = 25 * 60
export const POMODORO_BREAK_SECONDS = 5 * 60

interface TaskFocusTimerProps {
  mode: 'work' | 'break'
  secondsLeft: number
  running: boolean
  onModeChange: (mode: 'work' | 'break') => void
  onSecondsChange: (updater: (prev: number) => number) => void
  onToggleRunning: () => void
  onReset: () => void
}

export default function TaskFocusTimer({
  mode,
  secondsLeft,
  running,
  onModeChange,
  onSecondsChange,
  onToggleRunning,
  onReset,
}: TaskFocusTimerProps) {
  const onSecondsChangeRef = useRef(onSecondsChange)
  const onModeChangeRef = useRef(onModeChange)
  const onToggleRunningRef = useRef(onToggleRunning)

  useEffect(() => {
    onSecondsChangeRef.current = onSecondsChange
    onModeChangeRef.current = onModeChange
    onToggleRunningRef.current = onToggleRunning
  }, [onSecondsChange, onModeChange, onToggleRunning])

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => {
      onSecondsChangeRef.current((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(id)
  }, [running])

  useEffect(() => {
    if (!running || secondsLeft !== 0) return
    const nextMode = mode === 'work' ? 'break' : 'work'
    onToggleRunningRef.current()
    onModeChangeRef.current(nextMode)
    onSecondsChangeRef.current(() =>
      nextMode === 'work' ? POMODORO_WORK_SECONDS : POMODORO_BREAK_SECONDS,
    )
    toast.success(
      nextMode === 'break'
        ? 'Hoàn thành 25 phút tập trung! Nghỉ giải lao 5 phút nhé.'
        : 'Hết giờ nghỉ, sẵn sàng phiên tập trung tiếp theo!',
    )
  }, [running, secondsLeft, mode])

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0')
  const ss = String(secondsLeft % 60).padStart(2, '0')

  return (
    <div className="rounded-xl border border-line bg-rail p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Timer size={15} className="text-accent-text" />
          <span className="text-xs font-semibold text-ink">
            Pomodoro · {mode === 'work' ? 'Tập trung (25p)' : 'Nghỉ ngơi (5p)'}
          </span>
        </div>
        <span className="font-mono text-lg font-semibold tabular-nums text-ink">
          {mm}:{ss}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant={running ? 'outline' : 'primary'}
          size="sm"
          onClick={onToggleRunning}
        >
          {running ? <Pause size={13} /> : <Play size={13} />}
          {running ? 'Tạm dừng' : 'Bắt đầu'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onReset}>
          <RotateCcw size={13} />
          Đặt lại
        </Button>
        <button
          type="button"
          onClick={() => onModeChange(mode === 'work' ? 'break' : 'work')}
          className="ml-auto rounded-md border border-line bg-panel px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
        >
          Chuyển sang {mode === 'work' ? 'Nghỉ 5p' : 'Làm 25p'}
        </button>
      </div>
    </div>
  )
}
