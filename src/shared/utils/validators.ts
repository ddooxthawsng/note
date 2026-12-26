const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validateEmail(email: string): string | null {
  return EMAIL_RE.test(email.trim()) ? null : 'Enter a valid email'
}

export function validateSignIn(input: { email: string; password: string }): string | null {
  const emailErr = validateEmail(input.email)
  if (emailErr) return emailErr
  if (input.password.length < 1) return 'Password is required'
  if (input.password.length > 256) return 'Password must be at most 256 characters'
  return null
}

export function validateSignUp(input: {
  displayName: string
  email: string
  password: string
  confirm: string
}): string | null {
  if (input.displayName.trim().length < 2) return 'Name must be at least 2 characters'
  const emailErr = validateEmail(input.email)
  if (emailErr) return emailErr
  if (input.password.length < 8) return 'Password must be at least 8 characters'
  if (input.password.length > 256) return 'Password must be at most 256 characters'
  if (input.password !== input.confirm) return 'Passwords do not match'
  return null
}

/** Rough password strength score 0–4 for the meter. */
export function passwordStrength(pw: string): number {
  let score = 0
  if (pw.length >= 6) score++
  if (pw.length >= 10) score++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++
  return score
}
