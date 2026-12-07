const scheduledTimers = new Map<string, number>()

export async function scheduleTaskNotification(
  id: string,
  title: string,
  dueDateStr: string | null,
) {
  if (!dueDateStr || typeof window === 'undefined' || !('Notification' in window)) return

  try {
    const dueTime = new Date(dueDateStr).getTime()
    const delayMs = dueTime - Date.now()
    if (!Number.isFinite(delayMs) || delayMs <= 0) return

    let permission = Notification.permission
    if (permission === 'default') {
      permission = await Notification.requestPermission()
    }
    if (permission !== 'granted') return

    await cancelTaskNotification(id)
    // Cap setTimeout at ~24 days (max 32-bit signed int ms)
    const clampedDelay = Math.min(delayMs, 2_147_483_000)
    const timer = window.setTimeout(() => {
      scheduledTimers.delete(id)
      try {
        new Notification(`Task Due: ${title}`, { body: 'Your task is due now!' })
      } catch {
        // Ignore if blocked by WebView notification policy
      }
    }, clampedDelay)
    scheduledTimers.set(id, timer)
  } catch (err) {
    console.error('Failed to schedule notification:', err)
  }
}

export async function cancelTaskNotification(id: string) {
  const existing = scheduledTimers.get(id)
  if (existing !== undefined) {
    window.clearTimeout(existing)
    scheduledTimers.delete(id)
  }
}
