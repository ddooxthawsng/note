import { normalizeKey } from './normalizeKey'
import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  upsertSharedEnv, type CloudSharedEnvItem
} from '@/tools/build/buildApiClient'
import type { CreateTargetMode } from './PodEnvManagerTab'

interface Options {
  sharedEnv: CloudSharedEnvItem[]
  onSharedEnvChange: (next: CloudSharedEnvItem[]) => void
}

export function useVariableCreation({ sharedEnv, onSharedEnvChange }: Options) {
  // Inline Create Panel state
  const [createOpen, setCreateOpen] = useState(false)
  const [createTarget, setCreateTarget] = useState<CreateTargetMode>('both')
  const [createBaseKey, setCreateBaseKey] = useState('')
  const [createSitValue, setCreateSitValue] = useState('')
  const [createUatValue, setCreateUatValue] = useState('')
  const [createDesc, setCreateDesc] = useState('')
  const [createIsSecret, setCreateIsSecret] = useState(false)
  const [creating, setCreating] = useState(false)

  const handleCreateVars = async () => {
    const cleanBase = normalizeKey(createBaseKey).replace(/_(SIT|UAT)$/, '')
    if (!cleanBase) {
      toast.error('Nhập tên biến (VD: PAYMENT_K8S_URL).')
      return
    }
    const jobs: Array<{ key: string; value: string; desc: string }> = []
    if (createTarget === 'both') {
      if (!createSitValue.trim() && !createUatValue.trim()) {
        toast.error('Nhập ít nhất giá trị SIT hoặc UAT.')
        return
      }
      if (createSitValue.trim()) {
        jobs.push({
          key: `${cleanBase}_SIT`,
          value: createSitValue.trim(),
          desc: createDesc.trim() || `SIT (${cleanBase})`,
        })
      }
      if (createUatValue.trim()) {
        jobs.push({
          key: `${cleanBase}_UAT`,
          value: createUatValue.trim(),
          desc: createDesc.trim() || `UAT (${cleanBase})`,
        })
      }
    } else if (createTarget === 'sit') {
      if (!createSitValue.trim()) {
        toast.error('Nhập giá trị SIT trước khi lưu.')
        return
      }
      jobs.push({
        key: `${cleanBase}_SIT`,
        value: createSitValue.trim(),
        desc: createDesc.trim() || `SIT (${cleanBase})`,
      })
    } else if (createTarget === 'uat') {
      if (!createUatValue.trim()) {
        toast.error('Nhập giá trị UAT trước khi lưu.')
        return
      }
      jobs.push({
        key: `${cleanBase}_UAT`,
        value: createUatValue.trim(),
        desc: createDesc.trim() || `UAT (${cleanBase})`,
      })
    } else {
      if (!createSitValue.trim()) {
        toast.error('Nhập giá trị biến Env trước khi lưu.')
        return
      }
      jobs.push({
        key: cleanBase,
        value: createSitValue.trim(),
        desc: createDesc.trim(),
      })
    }

    setCreating(true)
    try {
      const updatedMap = new Map(sharedEnv.map((i) => [i.envKey, i]))
      for (const job of jobs) {
        const saved = await upsertSharedEnv(job.key, {
          value: job.value,
          isSecret: createIsSecret,
          description: job.desc,
        })
        updatedMap.set(saved.envKey, saved)
      }
      const next = Array.from(updatedMap.values()).sort((a, b) => a.envKey.localeCompare(b.envKey))
      onSharedEnvChange(next)
      setCreateBaseKey('')
      setCreateSitValue('')
      setCreateUatValue('')
      setCreateDesc('')
      setCreateIsSecret(false)
      setCreateOpen(false)
      toast.success(`Đã lưu ${jobs.map((j) => j.key).join(' & ')}!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được biến mới')
    } finally {
      setCreating(false)
    }
  }

  return {
    setCreateOpen, setCreateTarget, createOpen, createTarget, createBaseKey, setCreateBaseKey,
    createIsSecret, createSitValue, setCreateSitValue, createUatValue, setCreateUatValue,
    createDesc, setCreateDesc, setCreateIsSecret, creating, handleCreateVars,
  }
}
