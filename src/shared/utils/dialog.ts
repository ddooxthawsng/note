export type DialogRequest =
  | {
      id: number
      kind: 'confirm'
      title: string
      text: string
      confirmText: string
      resolve: (value: boolean) => void
    }
  | {
      id: number
      kind: 'prompt'
      title: string
      placeholder: string
      defaultValue: string
      resolve: (value: string | null) => void
    }

type Listener = (request: DialogRequest | null) => void

let nextId = 1
let queue: DialogRequest[] = []
const listeners = new Set<Listener>()

function notify() {
  const current = queue[0] ?? null
  for (const listener of listeners) {
    listener(current)
  }
}

export function subscribeDialogRequest(listener: Listener): () => void {
  listeners.add(listener)
  listener(queue[0] ?? null)
  return () => {
    listeners.delete(listener)
  }
}

export function resolveActiveDialog(value: boolean | string | null): void {
  const current = queue.shift()
  if (!current) return
  notify()
  if (current.kind === 'confirm') {
    current.resolve(Boolean(value))
  } else {
    current.resolve(typeof value === 'string' ? value : null)
  }
}

export function confirmDialog(
  title: string,
  text: string = '',
  confirmText: string = 'Confirm',
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({
      id: nextId++,
      kind: 'confirm',
      title,
      text,
      confirmText,
      resolve,
    })
    if (queue.length === 1) notify()
  })
}

export function promptDialog(
  title: string,
  placeholder: string = '',
  defaultValue: string = '',
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    queue.push({
      id: nextId++,
      kind: 'prompt',
      title,
      placeholder,
      defaultValue,
      resolve,
    })
    if (queue.length === 1) notify()
  })
}
