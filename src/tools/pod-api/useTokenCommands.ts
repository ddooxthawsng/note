import { useMemo } from 'react'
import { type CloudApiTokenPreset, type CloudShellCommand } from '@/tools/build/buildApiClient'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import {
  extractCurlMethod,
  maskSecretsInText
} from '@/tools/build/curlParser'
import {
  detectPresetEnv,isTokenEndpointCommand
} from '@/tools/build/podApiTokenLinks'
import {
  buildResolvedExternalHttpCommands,
  buildTokenCurlFromTemplate
} from '@/tools/build/podHttpValidator'

interface Options {
  draft: TokenPresetDraft
  mergedVars: Record<string, string>
  secretValues: string[]
  selectedPreset: CloudApiTokenPreset | null
  apiCommands: CloudShellCommand[]
  currentUserId: string
  isAdmin: boolean
}

export function useTokenCommands({
  draft,
  mergedVars,
  secretValues,
  selectedPreset,
  apiCommands,
  currentUserId,
  isAdmin,
}: Options) {
  const liveTokenCommands = useMemo(() => {
    if (!draft.config.url.trim()) return null
    try {
      const rawUnmaskedCurl = buildTokenCurlFromTemplate({
        method: draft.config.method,
        url: draft.config.url,
        placement: draft.config.placement,
        headers: draft.config.headers,
        bodyTemplate: draft.config.bodyTemplate,
        senderApp: draft.senderApp || '<APP_SEND>',
        receiverApp: draft.receiverApp || '<APP_RECV>',
        secret: draft.secret || '<APP_SECRET>',
        vars: mergedVars,
        insecure: draft.config.insecure,
      })
      const built = buildResolvedExternalHttpCommands({
        rawCommand: rawUnmaskedCurl,
        vars: mergedVars,
      })
      const curlFull = built.ok ? built.curl : built.fallbackCommand
      const wgetFull = built.ok ? built.wget : ''
      const basicAuthVal =
        draft.senderApp && draft.secret
          ? (() => {
              try {
                const bytes = new TextEncoder().encode(`${draft.senderApp}:${draft.secret}`)
                let bin = ''
                for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
                return btoa(bin)
              } catch {
                return ''
              }
            })()
          : ''
      const maskList = basicAuthVal ? [...secretValues, basicAuthVal] : secretValues
      return {
        curlFull,
        wgetFull,
        curlMasked: maskSecretsInText(curlFull, maskList),
        wgetMasked: wgetFull ? maskSecretsInText(wgetFull, maskList) : '',
        errorVi: built.ok ? null : built.errorVi,
      }
    } catch {
      return null
    }
  }, [draft, mergedVars, secretValues])
  const attachableApiOptions = useMemo(() => {
    if (!selectedPreset) return []
    const presetEnv = detectPresetEnv(selectedPreset)
    return apiCommands
      .filter((c) => {
        if (c.meta?.tokenPresetId === selectedPreset.id) return false
        if (isTokenEndpointCommand({ id: c.id, name: c.name, command: c.command })) return false
        const canEdit =
          c.scope === 'personal' ? c.userId === currentUserId : c.userId === currentUserId || isAdmin
        return canEdit
      })
      .sort((a, b) => {
        if (presetEnv) {
          const aMatch = new RegExp(`^\\[${presetEnv}\\]`, 'i').test(a.name.trim()) ? 0 : 1
          const bMatch = new RegExp(`^\\[${presetEnv}\\]`, 'i').test(b.name.trim()) ? 0 : 1
          if (aMatch !== bMatch) return aMatch - bMatch
        }
        return a.name.localeCompare(b.name)
      })
      .map((c) => ({
        value: c.id,
        label: `[${extractCurlMethod(c.command)}] ${c.name}${c.meta?.tokenPresetId ? ' (đang gắn preset khác)' : ''}`,
      }))
  }, [apiCommands, currentUserId, isAdmin, selectedPreset])

  return {
    liveTokenCommands,
    attachableApiOptions,
  }
}
