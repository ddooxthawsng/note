import type { K8sEnvScanStatus } from './K8sCheckPanel'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  type K8sEnvConfig,
  type K8sSourceType
} from '../localBuildAgentClient'
import type { TemplateEnvironment } from '@/tools/build/buildTemplateSchema'

interface Props {
  env: TemplateEnvironment
  cfg: K8sEnvConfig
  onUpdateEnvConfig: (envId: string, patch: Partial<K8sEnvConfig>) => void
  status: K8sEnvScanStatus
}

export function K8sEnvironmentConfig({
  env,
  cfg,
  onUpdateEnvConfig,
  status,
}: Props) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5">
      <CustomSelect
        size="sm"
        ariaLabel={`Nguồn K8s cho ${env.label}`}
        value={cfg.sourceType}
        onChange={(v) => onUpdateEnvConfig(env.id, { sourceType: v as K8sSourceType })}
        options={[
          { value: 'auto', label: 'Tự nhận diện' },
          { value: 'kubeconfig', label: 'Kubeconfig (Agent)' },
          { value: 'manifest', label: 'Manifest YAML' },
          { value: 'web-api', label: 'K8s API trực tiếp Web' },
          { value: 'web-file', label: 'Chỉ file đã lưu' },
        ]}
        className="w-[155px] shrink-0"
      />
      <input
        type="text"
        value={cfg.path}
        onChange={(e) => onUpdateEnvConfig(env.id, { path: e.target.value })}
        placeholder={cfg.sourceType === 'web-api' ? 'https://k8s-api:6443' : 'Đường dẫn file/thư mục (tuỳ chọn)'}
        className="min-w-[140px] flex-1 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[10px] outline-none focus:border-accent"
      />
      <input
        type="text"
        value={cfg.namespace || ''}
        onChange={(e) => onUpdateEnvConfig(env.id, { namespace: e.target.value })}
        placeholder="Namespace"
        className="w-[95px] rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[10px] outline-none focus:border-accent"
      />
      {cfg.sourceType === 'web-api' ? (
        <input
          type="password"
          value={cfg.token || ''}
          onChange={(e) => onUpdateEnvConfig(env.id, { token: e.target.value })}
          placeholder="Bearer Token"
          className="w-[115px] rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[10px] outline-none focus:border-accent"
        />
      ) : status?.contexts && status.contexts.length > 0 ? (
        <CustomSelect
          size="sm"
          ariaLabel={`Context kubeconfig cho ${env.label}`}
          value={cfg.context || ''}
          onChange={(v) => onUpdateEnvConfig(env.id, { context: v })}
          options={[
            { value: '', label: '(current-context)' },
            ...status.contexts.map((ctx) => ({ value: ctx, label: ctx })),
          ]}
          className="w-[130px] shrink-0"
        />
      ) : (
        <input
          type="text"
          value={cfg.context || ''}
          onChange={(e) => onUpdateEnvConfig(env.id, { context: e.target.value })}
          placeholder="Context"
          className="w-[95px] rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[10px] outline-none focus:border-accent"
        />
      )}
    </div>
  )
}
