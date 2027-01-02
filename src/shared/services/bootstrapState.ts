import type { BootstrapResponse } from './authService'

export const bootstrapState: { pending: Promise<BootstrapResponse | null> | null } = { pending: null }

export function waitForActiveBootstrap(): Promise<BootstrapResponse | null> {
  return bootstrapState.pending ?? Promise.resolve(null)
}
