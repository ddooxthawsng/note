export type SaveCallResult<TNote> =
  | { kind: 'saved'; note: TNote | null; fallbackUpdatedAt?: number | null }
  | { kind: 'conflict'; serverNote: TNote | null }
  | { kind: 'error'; error: unknown }

export interface SaveOutcome<TNote> {
  status: 'skipped' | 'saved' | 'conflict' | 'error'
  note?: TNote | null
  serverNote?: TNote | null
  error?: unknown
  showToast: boolean
}

export interface SaveRequest {
  expectedUpdatedAt: number | null
  forceOverwrite: boolean
}

export type SaveRunner<TNote> = (req: SaveRequest) => Promise<SaveCallResult<TNote>>

export interface SaveOptions {
  expectedSeq?: number | null
  forceOverwrite?: boolean
  showToast?: boolean
}

export interface CloseFlushResult<TNote> {
  canClose: boolean
  conflictNote?: TNote | null
  error?: unknown
}

interface InFlightExecution<TNote> {
  promise: Promise<SaveOutcome<TNote>>
  seq: number | null
  force: boolean
  toastClaimed: boolean
}

/**
 * Coordinates serialized note saves, external metadata mutations, optimistic timestamp
 * tracking, and close flushing so concurrent actions never race into false 409 conflicts.
 */
export class NoteSaveCoordinator<TNote extends { updatedAt?: number | null }> {
  baseUpdatedAt: number | null
  editSeq = 0
  dirty = false
  saving = false
  conflictNote: TNote | null = null

  private inFlight: InFlightExecution<TNote> | null = null
  private queued = false
  private forceQueued = false
  private queuedShowToast = false

  constructor(initialUpdatedAt: number | null = null) {
    this.baseUpdatedAt = initialUpdatedAt
  }

  private hasInFlight(): boolean {
    return this.inFlight !== null
  }

  markDirty(): number {
    this.editSeq += 1
    this.dirty = true
    return this.editSeq
  }

  syncServerMeta(
    serverUpdatedAt: number | null,
    options?: { isBrandNewUntouched?: boolean },
  ): boolean {
    if (
      this.baseUpdatedAt !== null &&
      serverUpdatedAt !== null &&
      serverUpdatedAt < this.baseUpdatedAt
    ) {
      return false
    }
    if (
      (!this.dirty && !this.saving) ||
      this.baseUpdatedAt === null ||
      options?.isBrandNewUntouched === true
    ) {
      this.baseUpdatedAt = serverUpdatedAt
      return true
    }
    return false
  }

  recordExternalMutation(savedUpdatedAt: number | null): void {
    if (typeof savedUpdatedAt === 'number') {
      this.baseUpdatedAt = savedUpdatedAt
    }
  }

  async runSerializedMutation<T>(
    fn: (baseUpdatedAt: number | null) => Promise<{ result: T; updatedAt: number | null }>,
  ): Promise<T> {
    while (this.inFlight) {
      await this.inFlight.promise.catch(() => undefined)
    }

    let resolveInFlight!: (outcome: SaveOutcome<TNote>) => void
    const promise = new Promise<SaveOutcome<TNote>>((resolve) => {
      resolveInFlight = resolve
    })

    this.saving = true
    this.inFlight = {
      promise,
      seq: null,
      force: false,
      toastClaimed: false,
    }

    try {
      const res = await fn(this.baseUpdatedAt)
      if (typeof res.updatedAt === 'number') {
        this.baseUpdatedAt = res.updatedAt
      }
      this.inFlight = null
      this.saving = false
      resolveInFlight({ status: 'saved', note: null, showToast: false })
      return res.result
    } catch (error) {
      this.inFlight = null
      this.saving = false
      resolveInFlight({ status: 'error', error, showToast: false })
      throw error
    }
  }

  async save(
    runSave: SaveRunner<TNote>,
    options?: SaveOptions,
  ): Promise<SaveOutcome<TNote>> {
    const forceOverwrite = Boolean(options?.forceOverwrite)
    const showToast = Boolean(options?.showToast)

    if (!this.dirty && !forceOverwrite) {
      return { status: 'skipped', showToast: false }
    }
    if (!forceOverwrite && this.conflictNote) {
      return { status: 'skipped', showToast: false }
    }
    if (options?.expectedSeq != null && this.editSeq !== options.expectedSeq) {
      return { status: 'skipped', showToast: false }
    }

    if (this.inFlight) {
      const active = this.inFlight
      if (active.seq !== null && this.editSeq === active.seq && (!forceOverwrite || active.force)) {
        const claimToast = showToast && !active.toastClaimed
        if (claimToast) active.toastClaimed = true
        const outcome = await active.promise
        return {
          ...outcome,
          showToast: outcome.status === 'saved' ? claimToast : false,
        }
      }

      this.queued = true
      if (forceOverwrite) this.forceQueued = true
      if (showToast) this.queuedShowToast = true

      const prevOutcome = await active.promise
      if (prevOutcome.status === 'conflict' && !this.forceQueued && !forceOverwrite) {
        return { status: 'skipped', showToast: false }
      }

      if (this.hasInFlight()) {
        return this.save(runSave, {
          expectedSeq: null,
          forceOverwrite: forceOverwrite || this.forceQueued,
          showToast: showToast || this.queuedShowToast,
        })
      }

      const nextForce = forceOverwrite || this.forceQueued
      const nextToast = showToast || this.queuedShowToast
      this.queued = false
      this.forceQueued = false
      this.queuedShowToast = false

      if (!this.dirty && !nextForce) {
        return { status: 'skipped', showToast: false }
      }
      if (!nextForce && this.conflictNote) {
        return { status: 'skipped', showToast: false }
      }
      return this.executeSave(runSave, nextForce, nextToast)
    }

    return this.executeSave(runSave, forceOverwrite, showToast)
  }

  private executeSave(
    runSave: SaveRunner<TNote>,
    forceOverwrite: boolean,
    showToast: boolean,
  ): Promise<SaveOutcome<TNote>> {
    const seqAtStart = this.editSeq
    this.queued = false
    this.forceQueued = false
    this.queuedShowToast = false
    this.saving = true

    const runPromise = (async (): Promise<SaveOutcome<TNote>> => {
      try {
        const result = await runSave({
          expectedUpdatedAt: this.baseUpdatedAt,
          forceOverwrite,
        })

        if (result.kind === 'saved') {
          this.baseUpdatedAt =
            result.note?.updatedAt ?? result.fallbackUpdatedAt ?? this.baseUpdatedAt
          this.conflictNote = null
          if (this.editSeq === seqAtStart && !this.queued) {
            this.dirty = false
          }
          return {
            status: 'saved',
            note: result.note,
            showToast,
          }
        }

        if (result.kind === 'conflict') {
          this.conflictNote = result.serverNote
          this.queued = false
          this.forceQueued = false
          this.queuedShowToast = false
          return {
            status: 'conflict',
            serverNote: result.serverNote,
            showToast: false,
          }
        }

        return {
          status: 'error',
          error: result.error,
          showToast: false,
        }
      } catch (error) {
        return {
          status: 'error',
          error,
          showToast: false,
        }
      } finally {
        this.saving = false
        this.inFlight = null
      }
    })()

    this.inFlight = {
      promise: runPromise,
      seq: seqAtStart,
      force: forceOverwrite,
      toastClaimed: showToast,
    }
    return runPromise
  }

  async flushBeforeClose(
    runSave: SaveRunner<TNote>,
  ): Promise<CloseFlushResult<TNote>> {
    while (this.inFlight) {
      await this.inFlight.promise.catch(() => undefined)
    }
    if (this.conflictNote) {
      return { canClose: false, conflictNote: this.conflictNote }
    }

    while (this.dirty && !this.conflictNote) {
      const outcome = await this.save(runSave, { showToast: false })
      if (outcome.status === 'conflict') {
        return { canClose: false, conflictNote: this.conflictNote }
      }
      if (outcome.status === 'error') {
        return { canClose: false, error: outcome.error }
      }
      if (outcome.status === 'skipped') {
        break
      }
    }

    return { canClose: true }
  }

  async resolveKeepMine(
    runSave: SaveRunner<TNote>,
  ): Promise<SaveOutcome<TNote>> {
    if (!this.dirty && !this.conflictNote) {
      return { status: 'skipped', showToast: false }
    }
    return this.save(runSave, { forceOverwrite: true, showToast: true })
  }

  resolveLoadServer(serverUpdatedAt: number | null): void {
    this.baseUpdatedAt = serverUpdatedAt
    this.dirty = false
    this.conflictNote = null
    this.queued = false
    this.forceQueued = false
    this.queuedShowToast = false
  }
}
