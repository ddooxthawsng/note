import { twMerge, type ClassNameValue } from 'tailwind-merge'

/** Merge conditional + conflicting Tailwind classes. */
export function cn(...inputs: ClassNameValue[]) {
  return twMerge(...inputs)
}
