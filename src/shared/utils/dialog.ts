function createStyledDialog(title: string) {
  const isDark = document.documentElement.classList.contains('dark')
  const dialog = document.createElement('dialog')
  dialog.style.backgroundColor = isDark ? '#181715' : '#faf9f5'
  dialog.style.color = isDark ? '#faf9f5' : '#141413'
  dialog.style.borderColor = isDark ? '#1f2937' : ''
  dialog.className =
    'w-full max-w-md rounded-xl border border-hairline p-6 shadow-xl font-sans backdrop:bg-black/45 backdrop:backdrop-blur-xs'

  const form = document.createElement('form')
  form.method = 'dialog'
  form.className = 'flex flex-col gap-4'

  const heading = document.createElement('h2')
  heading.className = 'text-lg font-serif font-normal text-ink dark:text-gray-100'
  heading.style.color = isDark ? '#f3f4f6' : '#141413'
  heading.textContent = title
  form.appendChild(heading)

  dialog.appendChild(form)

  const createActions = (confirmLabel: string) => {
    const actions = document.createElement('div')
    actions.className = 'mt-1 flex items-center justify-end gap-2'

    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.textContent = 'Cancel'
    cancelBtn.style.backgroundColor = isDark ? '#252320' : '#efe9de'
    cancelBtn.style.color = isDark ? '#d1d5db' : ''
    cancelBtn.className =
      'rounded-md border border-hairline px-4 py-2 text-sm font-medium text-ink-body transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-2 dark:border-gray-800'

    const confirmBtn = document.createElement('button')
    confirmBtn.type = 'submit'
    confirmBtn.textContent = confirmLabel
    confirmBtn.style.backgroundColor = '#cc785c'
    confirmBtn.className =
      'rounded-md px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2'

    actions.append(cancelBtn, confirmBtn)
    return { actions, cancelBtn, confirmBtn }
  }

  return { dialog, form, isDark, createActions }
}

function showDialog<T>(
  dialog: HTMLDialogElement,
  cancelBtn: HTMLButtonElement,
  fallbackValue: T,
  onConfirm: () => T,
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false
    const finish = (value: T) => {
      if (settled) return
      settled = true
      if (dialog.open) dialog.close()
      dialog.remove()
      resolve(value)
    }

    cancelBtn.addEventListener('click', () => finish(fallbackValue))
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault()
      finish(fallbackValue)
    })
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        finish(fallbackValue)
      }
    })
    dialog.querySelector('form')?.addEventListener('submit', (event) => {
      event.preventDefault()
      finish(onConfirm())
    })

    document.body.appendChild(dialog)
    dialog.showModal()
  })
}

export async function confirmDialog(
  title: string,
  text: string = '',
  confirmText: string = 'Confirm',
): Promise<boolean> {
  const { dialog, form, isDark, createActions } = createStyledDialog(title)

  if (text) {
    const body = document.createElement('p')
    body.className = 'whitespace-pre-wrap text-sm font-sans text-ink-body dark:text-gray-300'
    body.style.color = isDark ? '#d1d5db' : ''
    body.textContent = text
    form.appendChild(body)
  }

  const { actions, cancelBtn } = createActions(confirmText)
  form.appendChild(actions)

  return showDialog(dialog, cancelBtn, false, () => true)
}

export async function promptDialog(
  title: string,
  placeholder: string = '',
  defaultValue: string = '',
): Promise<string | null> {
  const { dialog, form, isDark, createActions } = createStyledDialog(title)

  const input = document.createElement('input')
  input.type = 'text'
  input.value = defaultValue
  input.placeholder = placeholder
  input.className =
    'w-full rounded-md border border-hairline px-3 py-2 text-sm font-sans outline-none focus:border-primary dark:border-gray-800'
  input.style.backgroundColor = isDark ? '#252320' : 'rgba(250, 249, 245, 0.5)'
  input.style.color = isDark ? '#f3f4f6' : '#141413'
  form.appendChild(input)

  const { actions, cancelBtn } = createActions('Submit')
  form.appendChild(actions)

  const result = showDialog<string | null>(dialog, cancelBtn, null, () => input.value)
  queueMicrotask(() => {
    input.focus()
    input.select()
  })
  return result
}
