#!/usr/bin/env node
/**
 * Idempotent Direct Seed Script for 8 Viettel CDT Projects — SIT & UAT Integration / IAM / Platform APIs.
 *
 * Reads live SIT and UAT K8s Secrets/ConfigMaps in memory when `--from-k8s` is passed (zero secrets
 * hardcoded in git, zero secret values printed to stdout). Non-`v1:` secrets inserted directly into
 * D1 are automatically sealed to `v1:<nonce>:<ct+hmac>` on the first `/api/build/bootstrap` request.
 *
 * Usage:
 *   node scripts/seed-cdt-pod-apis.mjs --dry-run
 *   node scripts/seed-cdt-pod-apis.mjs --remote --from-k8s
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createKubeconfigParseCache } from '../public/tool-build-agent.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const CLOUDFLARE_DIR = path.join(ROOT_DIR, 'cloudflare')
const D1_DB_NAME = 'tool-note-db'
const DEFAULT_OWNER_UID = 'cZ1ld5mGCGdqVgPOT2Glm66aG652'
const DEFAULT_OWNER_NAME = 'Thắng Đỗ'
const DEFAULT_CONFIG_ID = '4c65d753-b7ea-42e8-b12f-d3fa75eb5476'

const DEFAULT_KUBECONFIGS = {
  sit: 'C:/Users/NEO/Desktop/Work/Viettel/CDT-K8s/cdtnn-cluster.kubeconfig',
  uat: 'C:/Users/NEO/Desktop/Work/Viettel/CDT-K8s/UAT/cdtnn-cluster.kubeconfig',
}

const LEGACY_SHARED_ENV_KEYS = [
  'IAM_POD_URL',
  'FIS_POD_URL',
  'FIS_GW_POD_URL',
  'QLTS_POD_URL',
  'QLVB_POD_URL',
  'WORKFLOW_POD_URL',
  'CDT_SIT_URL',
  'CDT_UAT_URL',
  'QLCB_BASE_URL',
  'QLDTHD_BASE_URL',
  'CDT_STORAGE_URL',
  'NOTIFY_BASE_URL',
  'SIGN_BASE_URL',
  'POD_LOCAL_DMTC',
  'POD_LOCAL_DTXDCB',
  'POD_LOCAL_KSGTC',
  'POD_LOCAL_NVKHSK',
  'POD_LOCAL_FE',
]

const SYNTHETIC = 'SYNTHETIC_SECRET_FOR_DRY_RUN'

function b64(s) {
  return Buffer.from(String(s || ''), 'utf8').toString('base64')
}

function stripSlash(s) {
  return String(s || '').replace(/\/+$/, '')
}

function ensurePrefix(p) {
  const s = String(p || '').trim()
  if (!s) return ''
  return s.startsWith('/') ? stripSlash(s) : `/${stripSlash(s)}`
}

function getDefaultEnvProfile(envId) {
  const isSit = envId === 'sit'
  const ENV = envId.toUpperCase()
  const ingress = isSit ? 'https://cdtnn.vtscloud.vn' : 'https://cdtnn-uat.vtscloud.vn'
  return {
    envId,
    ENV,
    ingress,
    urls: {
      [`IAM_K8S_URL_${ENV}`]: 'http://iam-be.cdt-qtht.svc.cluster.local:3012/iam-be',
      [`IAM_INGRESS_URL_${ENV}`]: `${ingress}/iam-be`,
      [`KEYCLOAK_K8S_URL_${ENV}`]: 'http://keycloak-service.cdt-qtht.svc.cluster.local:8080/sso',
      [`QLDMTC_K8S_URL_${ENV}`]: 'http://qldmtc-service.spec-finance-asset.svc.cluster.local:8080/qldmtc-be',
      [`QLDTXDCB_K8S_URL_${ENV}`]: 'http://qldtxdcb-service.spec-finance-asset.svc.cluster.local:8080/qldtxdcb-be',
      [`QLKSGTC_K8S_URL_${ENV}`]: 'http://qlksgtc-service.spec-finance-asset.svc.cluster.local:8080/qlksgtc-be',
      [`QLNVKHSK_K8S_URL_${ENV}`]: 'http://qlnvkhsk-service.spec-finance-asset.svc.cluster.local:8080/qlnvkhsk-be',
      [`QLTS_K8S_URL_${ENV}`]: 'http://qlts-service.spec-finance-asset.svc.cluster.local:8080/qlts-be',
      [`QLDTHD_K8S_URL_${ENV}`]: `http://qldthd-service.spec-finance-asset.svc.cluster.local:8080${isSit ? '/qldthd-be' : '/qldthd'}`,
      [`FIS_PARTNER_URL_${ENV}`]: isSit
        ? 'http://api-gateway-api.spec-core.svc.cluster.local:8001/data-api/api/open/partner'
        : 'http://data-api-service-api.spec-core.svc.cluster.local:8106/api/open/partner',
      [`FIS_DATA_API_URL_${ENV}`]: 'http://data-api-service-api.spec-core.svc.cluster.local:8106',
      [`FIS_CATEGORY_URL_${ENV}`]: 'http://category-service-api.spec-core.svc.cluster.local:8091',
      [`QLVB_K8S_URL_${ENV}`]: 'http://backend2.cdt-qlvb.svc.cluster.local:8080/qlvb-be',
      [`QLCB_K8S_URL_${ENV}`]: 'http://hr-emp.cdtnn-qlcb.svc.cluster.local:8913',
      [`STORAGE_K8S_URL_${ENV}`]: 'http://storage-service.spec-finance-asset.svc.cluster.local:8080/storage',
      [`WORKFLOW_K8S_URL_${ENV}`]: 'http://workflow-engine.spec-finance-asset.svc.cluster.local:8080/workflow-engine',
      [`NOTIFY_K8S_URL_${ENV}`]: 'http://notify-service-api.common.svc.cluster.local:8097/api',
      [`DMDC_K8S_URL_${ENV}`]: 'http://dmdc-gateway.cdt-dmdc.svc.cluster.local:8080/v1',
      [`KHV_K8S_URL_${ENV}`]: 'http://gateway-service.spec-budget-plan.svc.cluster.local:8080',
      [`SIGN_URL_${ENV}`]: isSit
        ? 'http://sign-service.common.svc.cluster.local:8095'
        : 'https://dtnn-test.dttt.vn/sign/api/sign',
      [`CDT_INGRESS_${ENV}`]: ingress,
    },
    contexts: {
      dmtc: '/qldmtc-be',
      dtxdcb: '/qldtxdcb-be',
      ksgtc: '/qlksgtc-be',
      nvkhsk: '/qlnvkhsk-be',
      qlts: '/qlts-be',
      qldthd: isSit ? '/qldthd-be' : '/qldthd',
      storage: '/storage',
      workflow: '/workflow-engine',
    },
    iamClients: {
      dmtc: { id: 'gsgdck', secret: SYNTHETIC },
      dtxdcb: { id: isSit ? 'GDTCK' : 'gdtck', secret: SYNTHETIC },
      ksgtc: { id: isSit ? 'APP_012' : 'app_012', secret: SYNTHETIC },
      nvkhsk: { id: 'app_019', secret: SYNTHETIC },
      qldthd: { id: 'QLDTHD', secret: SYNTHETIC },
      qlts: { id: 'qlts-s2s', secret: SYNTHETIC },
    },
    qlvbAppCodes: {
      dmtc: 'APP_QLDMTC',
      dtxdcb: 'APP_QLDTXDCB',
      ksgtc: 'APP_QLKSGTT',
      nvkhsk: 'APP_QLNVKHSK',
      qldthd: 'APP_DTHD',
      qlts: 'APP_QLTS',
    },
    qlcbAppCode: 'qtht',
    secrets: {
      [`IAM_BASIC_DMTC_${ENV}`]: b64(`gsgdck:${SYNTHETIC}`),
      [`IAM_BASIC_KSG_${ENV}`]: b64(`${isSit ? 'APP_012' : 'app_012'}:${SYNTHETIC}`),
      [`QLCB_API_KEY_${ENV}`]: SYNTHETIC,
      [`QLDTHD_API_KEY_${ENV}`]: SYNTHETIC,
      [`DMDC_API_KEY_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_DMTC_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_DTXDCB_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_KSGTC_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_NVKHSK_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_DTHD_${ENV}`]: SYNTHETIC,
      [`QLVB_PASS_QLTS_${ENV}`]: SYNTHETIC,
      [`WF_BASIC_DMTC_${ENV}`]: b64(`qldmtc:${SYNTHETIC}`),
      [`WF_BASIC_DTXDCB_${ENV}`]: b64(`qldtxdcb:${SYNTHETIC}`),
      [`WF_BASIC_KSGTC_${ENV}`]: b64(`qlksgtc:${SYNTHETIC}`),
      [`WF_BASIC_NVKHSK_${ENV}`]: b64(`qlnvkhsk:${SYNTHETIC}`),
    },
  }
}

function k8sGetJson(parsed, apiPath) {
  return new Promise((resolve, reject) => {
    const u = new URL(parsed.cluster.server + apiPath)
    const headers = { Accept: 'application/json' }
    if (parsed.user?.token) headers.Authorization = `Bearer ${parsed.user.token}`
    const opts = {
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method: 'GET',
      headers,
      rejectUnauthorized: false,
      timeout: 20000,
    }
    if (parsed.user?.clientCertData) opts.cert = Buffer.from(parsed.user.clientCertData, 'base64')
    if (parsed.user?.clientKeyData) opts.key = Buffer.from(parsed.user.clientKeyData, 'base64')
    if (parsed.cluster?.caData) opts.ca = Buffer.from(parsed.cluster.caData, 'base64')

    const req = https.request(opts, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body))
          } catch (e) {
            reject(e)
          }
        } else {
          reject(new Error(`K8s GET ${apiPath} -> HTTP ${res.statusCode}`))
        }
      })
    })
    req.on('timeout', () => req.destroy(new Error(`K8s GET ${apiPath} timed out`)))
    req.on('error', reject)
    req.end()
  })
}

function decodeSecretData(secretObj) {
  const out = {}
  const raw = secretObj?.data || {}
  for (const [k, v] of Object.entries(raw)) {
    out[k] = Buffer.from(String(v || ''), 'base64').toString('utf8')
  }
  return out
}

async function readSecretSafe(parsed, ns, name) {
  try {
    const obj = await k8sGetJson(parsed, `/api/v1/namespaces/${ns}/secrets/${name}`)
    return decodeSecretData(obj)
  } catch (err) {
    console.warn(`[seed-cdt-pod-apis] Warning: unable to read ${ns}/${name} (${err.message})`)
    return {}
  }
}

async function readDeploymentEnvMapSafe(parsed, ns) {
  const out = {}
  try {
    const list = await k8sGetJson(parsed, `/apis/apps/v1/namespaces/${ns}/deployments`)
    for (const dep of list?.items || []) {
      const name = dep?.metadata?.name
      if (!name) continue
      const envMap = {}
      for (const c of dep?.spec?.template?.spec?.containers || []) {
        for (const e of c?.env || []) {
          if (e?.name && typeof e?.value === 'string') envMap[e.name] = e.value
        }
      }
      out[name] = envMap
    }
  } catch (err) {
    console.warn(`[seed-cdt-pod-apis] Warning: unable to read deployments in ${ns} (${err.message})`)
  }
  return out
}

export async function loadLiveEnvProfile(envId, kubeconfigPath) {
  const profile = getDefaultEnvProfile(envId)
  const ENV = profile.ENV
  const parser = createKubeconfigParseCache()
  const rawKube = fs.readFileSync(kubeconfigPath, 'utf8')
  const parsed = parser.get(rawKube)
  if (!parsed?.cluster?.server) {
    throw new Error(`Invalid kubeconfig for ${ENV}: ${kubeconfigPath}`)
  }

  const [dmtc, dtxdcb, ksgtc, nvkhsk, qldthd, qlts, iamEnv, depEnvs] = await Promise.all([
    readSecretSafe(parsed, 'spec-finance-asset', 'qldmtc-service-secret'),
    readSecretSafe(parsed, 'spec-finance-asset', 'qldtxdcb-service-secret'),
    readSecretSafe(parsed, 'spec-finance-asset', 'qlksgtc-service-secret'),
    readSecretSafe(parsed, 'spec-finance-asset', 'qlnvkhsk-service-secret'),
    readSecretSafe(parsed, 'spec-finance-asset', 'qldthd-service-secret'),
    readSecretSafe(parsed, 'spec-finance-asset', 'qlts-secret'),
    readSecretSafe(parsed, 'cdt-qtht', 'iam-be-env'),
    readDeploymentEnvMapSafe(parsed, 'spec-finance-asset'),
  ])

  // Real context paths (Deployment container env overrides Secret when both exist, e.g. SIT qldtxdcb-service)
  const ctxDmtc = ensurePrefix(depEnvs['qldmtc-service']?.CONTEXT_PATH || dmtc.CONTEXT_PATH) || profile.contexts.dmtc
  const ctxDtxdcb = ensurePrefix(depEnvs['qldtxdcb-service']?.CONTEXT_PATH || dtxdcb.CONTEXT_PATH) || profile.contexts.dtxdcb
  const ctxKsgtc = ensurePrefix(depEnvs['qlksgtc-service']?.CONTEXT_PATH || ksgtc.CONTEXT_PATH) || profile.contexts.ksgtc
  const ctxNvkhsk = ensurePrefix(depEnvs['qlnvkhsk-service']?.CONTEXT_PATH || nvkhsk.CONTEXT_PATH) || profile.contexts.nvkhsk
  const ctxQlts = ensurePrefix(depEnvs['qlts-service']?.CONTEXT_PATH || qlts.CONTEXT_PATH) || profile.contexts.qlts
  const ctxQldthd = ensurePrefix(depEnvs['qldthd-service']?.CONTEXT_PATH || qldthd.CONTEXT_PATH) || profile.contexts.qldthd
  profile.contexts = {
    ...profile.contexts,
    dmtc: ctxDmtc,
    dtxdcb: ctxDtxdcb,
    ksgtc: ctxKsgtc,
    nvkhsk: ctxNvkhsk,
    qlts: ctxQlts,
    qldthd: ctxQldthd,
  }

  // Real URLs from live K8s secrets
  if (dmtc.VTIT_IAM_BASE_URL) profile.urls[`IAM_K8S_URL_${ENV}`] = stripSlash(dmtc.VTIT_IAM_BASE_URL)
  if (dmtc.VTIT_IAM_ISSUER) profile.urls[`IAM_INGRESS_URL_${ENV}`] = stripSlash(dmtc.VTIT_IAM_ISSUER)
  profile.urls[`QLDMTC_K8S_URL_${ENV}`] = `http://qldmtc-service.spec-finance-asset.svc.cluster.local:8080${ctxDmtc}`
  profile.urls[`QLDTXDCB_K8S_URL_${ENV}`] = `http://qldtxdcb-service.spec-finance-asset.svc.cluster.local:8080${ctxDtxdcb}`
  profile.urls[`QLKSGTC_K8S_URL_${ENV}`] = `http://qlksgtc-service.spec-finance-asset.svc.cluster.local:8080${ctxKsgtc}`
  profile.urls[`QLNVKHSK_K8S_URL_${ENV}`] = `http://qlnvkhsk-service.spec-finance-asset.svc.cluster.local:8080${ctxNvkhsk}`
  profile.urls[`QLTS_K8S_URL_${ENV}`] = `http://qlts-service.spec-finance-asset.svc.cluster.local:8080${ctxQlts}`
  profile.urls[`QLDTHD_K8S_URL_${ENV}`] = `http://qldthd-service.spec-finance-asset.svc.cluster.local:8080${ctxQldthd}`
  if (dmtc.QLDMTC_FIS_BASE_URL) profile.urls[`FIS_PARTNER_URL_${ENV}`] = stripSlash(dmtc.QLDMTC_FIS_BASE_URL)
  if (dmtc.QLDMTC_FIS_DATA_API_BASE_URL) profile.urls[`FIS_DATA_API_URL_${ENV}`] = stripSlash(dmtc.QLDMTC_FIS_DATA_API_BASE_URL)
  if (qlts.QLTS_INTEGRATION_FIS_BASE_URL) profile.urls[`FIS_CATEGORY_URL_${ENV}`] = stripSlash(qlts.QLTS_INTEGRATION_FIS_BASE_URL)
  if (dmtc.QLVB_BASE_URL) profile.urls[`QLVB_K8S_URL_${ENV}`] = stripSlash(dmtc.QLVB_BASE_URL)
  if (qlts.CDT_STORAGE_BASE_URL) profile.urls[`STORAGE_K8S_URL_${ENV}`] = stripSlash(qlts.CDT_STORAGE_BASE_URL)
  if (dmtc.WORKFLOW_ENGINE_URL) profile.urls[`WORKFLOW_K8S_URL_${ENV}`] = stripSlash(dmtc.WORKFLOW_ENGINE_URL)
  if (qldthd.DMDC_BASE_URL) profile.urls[`DMDC_K8S_URL_${ENV}`] = stripSlash(qldthd.DMDC_BASE_URL)
  if (qldthd.KHV_INBOUND_BASE_URL) profile.urls[`KHV_K8S_URL_${ENV}`] = stripSlash(qldthd.KHV_INBOUND_BASE_URL)
  if (iamEnv.NOTIFY_API_BASE_URL) profile.urls[`NOTIFY_K8S_URL_${ENV}`] = stripSlash(iamEnv.NOTIFY_API_BASE_URL)

  // Real IAM S2S clients (never logged!)
  profile.iamClients = {
    dmtc: {
      id: dmtc.VTIT_IAM_CLIENT_ID || profile.iamClients.dmtc.id,
      secret: dmtc.VTIT_IAM_CLIENT_SECRET || '',
    },
    dtxdcb: {
      id: dtxdcb.VTIT_IAM_CLIENT_ID || profile.iamClients.dtxdcb.id,
      secret: dtxdcb.VTIT_IAM_CLIENT_SECRET || '',
    },
    ksgtc: {
      id: ksgtc.VTIT_IAM_CLIENT_ID || profile.iamClients.ksgtc.id,
      secret: ksgtc.VTIT_IAM_CLIENT_SECRET || '',
    },
    nvkhsk: {
      id: nvkhsk.VTIT_IAM_CLIENT_ID || profile.iamClients.nvkhsk.id,
      secret: nvkhsk.VTIT_IAM_CLIENT_SECRET || '',
    },
    qldthd: {
      id: qldthd.IAM_S2S_CLIENT_ID || profile.iamClients.qldthd.id,
      secret: qldthd.IAM_S2S_CLIENT_SECRET || '',
    },
    qlts: {
      id: qlts.SYSTEM_PERMISSION_SSO_CLIENT_ID || qlts.QLTS_INTEGRATION_FIS_CLIENT_ID || profile.iamClients.qlts.id,
      secret: qlts.SYSTEM_PERMISSION_SSO_CLIENT_SECRET || qlts.QLTS_INTEGRATION_FIS_CLIENT_SECRET || '',
    },
  }

  profile.qlvbAppCodes = {
    dmtc: dmtc.QLDMTC_QLVB_APP_CODE || 'APP_QLDMTC',
    dtxdcb: dtxdcb.QLVB_APP_CODE || 'APP_QLDTXDCB',
    ksgtc: ksgtc.QLVB_APP_CODE || 'APP_QLKSGTT',
    nvkhsk: nvkhsk.QLVB_APP_CODE || 'APP_QLNVKHSK',
    qldthd: qldthd.QLVB_APP_CODE || 'APP_DTHD',
    qlts: qlts.QLTS_QLVB_APP_CODE || 'APP_QLTS',
  }
  profile.qlcbAppCode = dmtc.QLDMTC_QLCB_APP_CODE || ksgtc.QLKSGTC_QLCB_APP_CODE || 'qtht'

  const setIfVal = (key, val) => {
    profile.secrets[key] = val || ''
  }
  setIfVal(
    `IAM_BASIC_DMTC_${ENV}`,
    profile.iamClients.dmtc.secret ? b64(`${profile.iamClients.dmtc.id}:${profile.iamClients.dmtc.secret}`) : '',
  )
  setIfVal(
    `IAM_BASIC_KSG_${ENV}`,
    profile.iamClients.ksgtc.secret ? b64(`${profile.iamClients.ksgtc.id}:${profile.iamClients.ksgtc.secret}`) : '',
  )
  setIfVal(`QLCB_API_KEY_${ENV}`, dmtc.QLDMTC_QLCB_API_KEY || ksgtc.QLKSGTC_QLCB_API_KEY || qldthd.HR_API_KEY || '')
  setIfVal(`QLDTHD_API_KEY_${ENV}`, dmtc.QLDMTC_QLDTHD_API_KEY || dtxdcb.QLDTXDCB_QLDTHD_API_KEY || qlts.QLTS_INTEGRATION_DTHD_API_KEY || '')
  setIfVal(`DMDC_API_KEY_${ENV}`, qldthd.DMDC_API_KEY || iamEnv.DMDC_API_KEY || '')
  setIfVal(`QLVB_PASS_DMTC_${ENV}`, dmtc.QLDMTC_QLVB_APP_PASSWORD || '')
  setIfVal(`QLVB_PASS_DTXDCB_${ENV}`, dtxdcb.QLVB_APP_PASSWORD || '')
  setIfVal(`QLVB_PASS_KSGTC_${ENV}`, ksgtc.QLVB_APP_PASSWORD || '')
  setIfVal(`QLVB_PASS_NVKHSK_${ENV}`, nvkhsk.QLVB_APP_PASSWORD || '')
  setIfVal(`QLVB_PASS_DTHD_${ENV}`, qldthd.QLVB_APP_PASS || '')
  setIfVal(`QLVB_PASS_QLTS_${ENV}`, qlts.QLTS_QLVB_APP_PASS || '')
  setIfVal(
    `WF_BASIC_DMTC_${ENV}`,
    dmtc.WORKFLOW_ENGINE_SERVICE_SECRET ? b64(`${dmtc.WORKFLOW_ENGINE_SERVICE_ID || 'qldmtc'}:${dmtc.WORKFLOW_ENGINE_SERVICE_SECRET}`) : '',
  )
  setIfVal(
    `WF_BASIC_DTXDCB_${ENV}`,
    dtxdcb.WORKFLOW_ENGINE_SERVICE_SECRET ? b64(`${dtxdcb.WORKFLOW_ENGINE_SERVICE_ID || 'qldtxdcb'}:${dtxdcb.WORKFLOW_ENGINE_SERVICE_SECRET}`) : '',
  )
  setIfVal(
    `WF_BASIC_KSGTC_${ENV}`,
    ksgtc.WORKFLOW_ENGINE_SERVICE_SECRET ? b64(`${ksgtc.WORKFLOW_ENGINE_SERVICE_ID || 'qlksgtc'}:${ksgtc.WORKFLOW_ENGINE_SERVICE_SECRET}`) : '',
  )
  setIfVal(
    `WF_BASIC_NVKHSK_${ENV}`,
    nvkhsk.WORKFLOW_ENGINE_SERVICE_SECRET ? b64(`${nvkhsk.WORKFLOW_ENGINE_SERVICE_ID || 'qlnvkhsk'}:${nvkhsk.WORKFLOW_ENGINE_SERVICE_SECRET}`) : '',
  )

  return profile
}

function makeIamBasicConfig(envId) {
  const ENV = envId.toUpperCase()
  return {
    method: 'POST',
    url: `{{IAM_K8S_URL_${ENV}}}/oauth2/token`,
    placement: 'iam-basic',
    headers: [
      { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
      { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
      { key: 'Accept', value: 'application/json' },
    ],
    bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
    tokenJsonPath: 'access_token',
    injectHeaderName: 'Authorization',
    injectPrefix: 'Bearer ',
    executeTarget: 'same',
    insecure: false,
  }
}

function buildPresetsForEnv(profile) {
  const { envId, ENV, iamClients } = profile
  const pairs = [
    ['dmtc_fis', 'QLDMTC → FIS Quản lý hàng', iamClients.dmtc, 'APP_011'],
    ['dmtc_qlts', 'QLDMTC → QLTS Quản lý tài sản', iamClients.dmtc, 'APP_016'],
    ['dmtc_qldthd', 'QLDMTC → QLĐT-HĐ Đấu thầu HĐ', iamClients.dmtc, 'APP_024'],
    ['dmtc_qlvb', 'QLDMTC → QLVB Quản lý văn bản', iamClients.dmtc, 'APP_025'],
    ['dmtc_iam', 'QLDMTC → IAM Directory', iamClients.dmtc, 'IAM'],
    ['dmtc_self', 'QLDMTC → Self (GSGDCK)', iamClients.dmtc, 'GSGDCK'],
    ['dtxdcb_qldthd', 'QLDTXDCB → QLĐT-HĐ Đấu thầu HĐ', iamClients.dtxdcb, 'APP_024'],
    ['dtxdcb_qlvb', 'QLDTXDCB → QLVB Quản lý văn bản', iamClients.dtxdcb, 'APP_025'],
    ['dtxdcb_iam', 'QLDTXDCB → IAM Directory', iamClients.dtxdcb, 'IAM'],
    ['dtxdcb_self', 'QLDTXDCB → Self (GDTCK)', iamClients.dtxdcb, 'GDTCK'],
    ['ksgtc_dmtc', 'QLKSGTC → QLDMTC Định mức TC', iamClients.ksgtc, 'GSGDCK'],
    ['ksgtc_dtxdcb', 'QLKSGTC → QLDTXDCB Đầu tư XDCB', iamClients.ksgtc, envId === 'sit' ? 'GSGDCK' : 'GDTCK'],
    ['ksgtc_fis', 'QLKSGTC → FIS Quản lý hàng', iamClients.ksgtc, 'APP_011'],
    ['ksgtc_qlvb', 'QLKSGTC → QLVB Quản lý văn bản', iamClients.ksgtc, 'APP_025'],
    ['ksgtc_iam', 'QLKSGTC → IAM Directory', iamClients.ksgtc, 'IAM'],
    ['ksgtc_self', 'QLKSGTC → Self (APP_012)', iamClients.ksgtc, 'APP_012'],
    ['nvkhsk_iam', 'QLNVKHSK → IAM Directory', iamClients.nvkhsk, 'IAM'],
    ['nvkhsk_qlvb', 'QLNVKHSK → QLVB Quản lý văn bản', iamClients.nvkhsk, 'APP_025'],
    ['nvkhsk_self', 'QLNVKHSK → Self (APP_019)', iamClients.nvkhsk, 'APP_019'],
    ['qlts_fis', 'QLTS → FIS Category', iamClients.qlts, 'APP_011'],
    ['qlts_khv', 'QLTS → KHV Kế hoạch vốn', iamClients.qlts, 'dtnn-services'],
    ['qlts_iam', 'QLTS → IAM Directory', iamClients.qlts, 'IAM'],
    ['qldthd_iam', 'QLĐT-HĐ → IAM Directory', iamClients.qldthd, 'IAM'],
  ]
  const cfg = makeIamBasicConfig(envId)
  return pairs.map(([slug, label, caller, audience]) => ({
    id: `preset_${envId}_${slug}`,
    envId,
    name: `[${ENV}] ${label}`,
    senderApp: caller.id,
    receiverApp: audience,
    secret: caller.secret || '',
    config: cfg,
  }))
}

function buildCommandsForEnv(profile, configId) {
  const { envId, ENV, contexts, qlvbAppCodes, qlcbAppCode } = profile
  const pfx = `cdt_${envId}`
  const preset = (slug) => `preset_${envId}_${slug}`
  const tag = `[${ENV}]`

  const podCurl = { configId, envId, namespace: 'spec-finance-asset', selectionMode: 'workload', workload: 'Deployment/qlts-service' }
  const podAltCurl = { configId, envId, namespace: 'spec-finance-asset', selectionMode: 'workload', workload: 'Deployment/qldthd-service' }
  const podLocal = (workload) => ({ configId, envId, namespace: 'spec-finance-asset', selectionMode: 'workload', workload: `Deployment/${workload}` })

  const qlvbHdrs = `-H "X-App-Code: ${qlvbAppCodes.nvkhsk}" \\\n  -H "X-App-Pass: {{QLVB_PASS_NVKHSK_${ENV}}}"`
  const qlcbHdrs = `-H "X-App-Code: ${qlcbAppCode}" \\\n  -H "X-API-Key: {{QLCB_API_KEY_${ENV}}}"`
  const wfHdr = `-H "Authorization: Basic {{WF_BASIC_DMTC_${ENV}}}"`

  const mk = (id, group, name, command, opts = {}) => ({
    id: `${pfx}_${id}`,
    envId,
    group,
    name: `${tag} ${name}`,
    command,
    podTarget: opts.podTarget || podCurl,
    ...(opts.tokenPresetId ? { tokenPresetId: opts.tokenPresetId } : {}),
  })

  return [
    // === 1. IAM (12) ===
    // Run from Deployment/qlts-service (cross-pod) to avoid self-ClusterIP hairpin NAT timeout on iam-be
    mk('iam_token', 'IAM', '[IAM] Lấy S2S Token (client_credentials)',
      `curl -X POST "{{IAM_K8S_URL_${ENV}}}/oauth2/token" \\\n  -H "Authorization: Basic {{IAM_BASIC_DMTC_${ENV}}}" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  -H "Accept: application/json" \\\n  --data-raw 'grant_type=client_credentials&audience=APP_011'`,
      { podTarget: podCurl }),
    mk('iam_token_ksg_dtxdcb', 'IAM', '[IAM] Lấy S2S Token (KSG → DTXDCB)',
      `curl -X POST "{{IAM_K8S_URL_${ENV}}}/oauth2/token" \\\n  -H "Authorization: Basic {{IAM_BASIC_KSG_${ENV}}}" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  -H "Accept: application/json" \\\n  --data-raw 'grant_type=client_credentials&audience=${envId === 'sit' ? 'GSGDCK' : 'GDTCK'}'`,
      { podTarget: podCurl }),
    mk('iam_jwks', 'IAM', '[IAM] Lấy JWKS public keys (K8s)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/.well-known/jwks.json"`,
      { podTarget: podCurl }),
    mk('iam_openid_cfg', 'IAM', '[IAM] OpenID Discovery Config',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/.well-known/openid-configuration"`,
      { podTarget: podCurl }),
    mk('iam_authz_gsgdck', 'IAM', '[IAM] Authz Permissions (GSGDCK)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/authz/permissions?module=GSGDCK"`,
      { podTarget: podCurl, tokenPresetId: preset('dmtc_iam') }),
    mk('iam_authz_gdtck', 'IAM', '[IAM] Authz Permissions (GDTCK)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/authz/permissions?module=GDTCK"`,
      { podTarget: podCurl, tokenPresetId: preset('dtxdcb_iam') }),
    mk('iam_authz_app012', 'IAM', '[IAM] Authz Permissions (APP_012)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/authz/permissions?module=APP_012"`,
      { podTarget: podCurl, tokenPresetId: preset('ksgtc_iam') }),
    mk('iam_authz_app019', 'IAM', '[IAM] Authz Permissions (APP_019)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/authz/permissions?module=APP_019"`,
      { podTarget: podCurl, tokenPresetId: preset('nvkhsk_iam') }),
    mk('iam_module_users', 'IAM', '[IAM] Danh sách User theo Module (GSGDCK)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/integration/modules/GSGDCK/users?statuses=ACTIVE&userTypes=INTERNAL_STAFF&page=1&pageSize=50"`,
      { podTarget: podCurl, tokenPresetId: preset('dmtc_iam') }),
    mk('iam_users_lookup', 'IAM', '[IAM] Tra cứu User Directory (lookup)',
      `curl -X POST "{{IAM_K8S_URL_${ENV}}}/api/v1/integration/users/lookup" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"usernames":["pmvt_ld_cuc"],"userTypes":["INTERNAL_STAFF"]}'`,
      { podTarget: podCurl, tokenPresetId: preset('dmtc_iam') }),
    mk('iam_modules_all', 'IAM', '[IAM] Danh sách tất cả phân hệ (modules/all)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/modules/all"`,
      { podTarget: podCurl, tokenPresetId: preset('dmtc_iam') }),
    mk('iam_health', 'IAM', '[IAM] Actuator Health (iam-be)',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/actuator/health"`,
      { podTarget: podCurl }),

    // === 2. FIS (13) ===
    mk('fis_goods', 'FIS', '[FIS] Danh mục mặt hàng (goods)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/goods?tuNgay=2026-01-01&denNgay=2026-12-31"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_goods_categories', 'FIS', '[FIS] Nhóm mặt hàng (goods-categories)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/goods-categories?tuNgay=2026-01-01&denNgay=2026-12-31"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_warehouses', 'FIS', '[FIS] Danh sách kho (warehouses)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/warehouses?tuNgay=2026-01-01&denNgay=2026-12-31"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_actual_stock', 'FIS', '[FIS] Tồn kho thực tế (actual-stock)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/actual-stock?maKho=DK1_KV1"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_import_decisions', 'FIS', '[FIS] Quyết định nhập (import-decision-list)',
      `curl -X GET "{{FIS_DATA_API_URL_${ENV}}}/api/open/partner/import-decision-list?nam=2026&limit=20"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_export_decisions', 'FIS', '[FIS] Quyết định xuất (export-decision-list)',
      `curl -X GET "{{FIS_DATA_API_URL_${ENV}}}/api/open/partner/export-decision-list?nam=2026&limit=20"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_vouchers', 'FIS', '[FIS] Phiếu nhập/xuất kho (warehouse-vouchers)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/warehouse-vouchers?loaiPhieu=NHAP&limit=50"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_monthly_stock', 'FIS', '[FIS] Tồn kho tháng (monthly-stock)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/monthly-stock?kyBaoCao=2026-12&limit=50"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_preservation_logs', 'FIS', '[FIS] Nhật ký bảo quản (preservation-logs)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/preservation-logs?limit=50"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_domains', 'FIS', '[FIS] Danh mục dùng chung (domains)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/domains?limit=100"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_handover_records', 'FIS', '[FIS] Biên bản bàn giao (handover-records)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/handover-records?limit=20"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_import_vouchers', 'FIS', '[FIS] Phiếu nhập (import-vouchers)',
      `curl -X GET "{{FIS_PARTNER_URL_${ENV}}}/import-vouchers?limit=20"`,
      { tokenPresetId: preset('dmtc_fis') }),
    mk('fis_category_warehouses', 'FIS', '[FIS Category] Kho (QLTS adapter)',
      `curl -X GET "{{FIS_CATEGORY_URL_${ENV}}}/api/partner/warehouses"`,
      { tokenPresetId: preset('qlts_fis') }),

    // === 3. QLVB (15) ===
    mk('qlvb_fields', 'QLVB', '[QLVB] Danh mục lĩnh vực (getListFields)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/DocumentService/getListFields" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"type":0}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_fields_area', 'QLVB', '[QLVB] Lĩnh vực theo khu vực (getListFieldsByArea)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/DocumentService/getListFieldsByArea" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"type":0}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_textbooks', 'QLVB', '[QLVB] Sổ văn bản (getTextBooksOfUser)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/textBookAction/getTextBooksOfUser" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"type":0,"includeInactive":1,"searchForLeader":false}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_search_out', 'QLVB', '[QLVB] Tìm văn bản đi (searchDocumentOut)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/DocumentAction/searchDocumentOut" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"pageSize":20,"startRecord":0}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_doc_detail', 'QLVB', '[QLVB] Chi tiết văn bản (getDocumentDetail)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/DocumentAction/getDocumentDetail" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"documentId":1}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_signers', 'QLVB', '[QLVB] Danh sách người ký (getListSigner)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/textAction/getListSigner" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"keyword":"","startRecord":0,"pageSize":20}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_groups', 'QLVB', '[QLVB] Danh sách nhóm đơn vị (getListGroup)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/DocumentAction/getListGroup" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"pageSize":50,"startRecord":0}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_text_detail', 'QLVB', '[QLVB] Chi tiết dự thảo trình ký (getTextDetail)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/textAction/getTextDetail" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  ${qlvbHdrs} \\\n  --data-raw 'isSecurity=0&data={"textId":1}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_next_step_users', 'QLVB', '[QLVB] Người xử lý bước tiếp theo',
      `curl -X GET "{{QLVB_K8S_URL_${ENV}}}/api/flow-manager/doc-out/get-users-next-step?textId=0&actionIds=1&page=0&size=20" \\\n  ${qlvbHdrs}`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_in_sso', 'QLVB', '[QLVB] Văn bản đến cá nhân (ext-doc SSO)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/ext-doc/get-document-by-sso/in" \\\n  -H "Content-Type: application/json" \\\n  ${qlvbHdrs} \\\n  --data-raw '{"pageNo":1,"pageSize":20,"filter":{}}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_in_org', 'QLVB', '[QLVB] Văn bản đến đơn vị (ext-doc org)',
      `curl -X POST "{{QLVB_K8S_URL_${ENV}}}/ext-doc/get-document-by-org/in" \\\n  -H "Content-Type: application/json" \\\n  ${qlvbHdrs} \\\n  --data-raw '{"pageNo":1,"pageSize":20,"filter":{}}'`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_sign_status', 'QLVB', '[QLVB] Trạng thái kết quả ký',
      `curl -X GET "{{QLVB_K8S_URL_${ENV}}}/api/ext-sign-result/status?objectType=TEXT&transCode=TRANS-001" \\\n  ${qlvbHdrs}`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_sign_events', 'QLVB', '[QLVB] Lịch sử sự kiện ký',
      `curl -X GET "{{QLVB_K8S_URL_${ENV}}}/api/ext-sign-result/events?objectType=TEXT&transCode=TRANS-001" \\\n  ${qlvbHdrs}`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_sign_file', 'QLVB', '[QLVB] Tải file đã ký',
      `curl -X GET "{{QLVB_K8S_URL_${ENV}}}/api/ext-sign-result/files/TEXT/1" \\\n  ${qlvbHdrs}`,
      { tokenPresetId: preset('nvkhsk_qlvb') }),
    mk('qlvb_health', 'QLVB', '[QLVB] Actuator Health (backend2)',
      `curl -X GET "{{QLVB_K8S_URL_${ENV}}}/actuator/health"`),

    // === 4. QLCB (4) ===
    mk('qlcb_tree_k8s', 'QLCB', '[QLCB] Cây đơn vị tổ chức (K8s hr-emp)',
      `curl -X GET "{{QLCB_K8S_URL_${ENV}}}/v1/integration/organizations/tree" \\\n  ${qlcbHdrs}`),
    mk('qlcb_detail', 'QLCB', '[QLCB] Chi tiết đơn vị G12.32',
      `curl -X GET "{{QLCB_K8S_URL_${ENV}}}/v1/integration/organizations/G12.32" \\\n  ${qlcbHdrs}`),
    mk('qlcb_lookup', 'QLCB', '[QLCB] Tra cứu đơn vị (lookup)',
      `curl -X POST "{{QLCB_K8S_URL_${ENV}}}/v1/integration/organizations/lookup" \\\n  -H "Content-Type: application/json" \\\n  ${qlcbHdrs} \\\n  --data-raw '{"codes":["G12.32"]}'`),
    mk('qlcb_tree_ingress', 'QLCB', '[QLCB] Cây đơn vị tổ chức (Ingress)',
      `curl -X GET "{{CDT_INGRESS_${ENV}}}/hr-emp/v1/integration/organizations/tree" \\\n  ${qlcbHdrs}`),

    // === 5. QLTS (3) ===
    // Run from Deployment/qldthd-service to avoid self-ClusterIP hairpin NAT timeout on qlts-service
    mk('qlts_repairs_list', 'QLTS', '[QLTS] Phiếu sửa chữa thiết bị đặc biệt',
      `curl -X GET "{{QLTS_K8S_URL_${ENV}}}/api/v1/integration/standard-norm/special-equipment-repairs?page=0&pageSize=20"`,
      { podTarget: podAltCurl, tokenPresetId: preset('dmtc_qlts') }),
    mk('qlts_repairs_detail', 'QLTS', '[QLTS] Chi tiết phiếu sửa chữa TBĐB',
      `curl -X GET "{{QLTS_K8S_URL_${ENV}}}/api/v1/integration/standard-norm/special-equipment-repairs/TICKET-001?includeDeleted=false"`,
      { podTarget: podAltCurl, tokenPresetId: preset('dmtc_qlts') }),
    mk('qlts_health', 'QLTS', '[QLTS] Actuator Health',
      `curl -X GET "{{QLTS_K8S_URL_${ENV}}}/actuator/health"`,
      { podTarget: podAltCurl }),

    // === 6. QLDTHD (7) ===
    mk('qldthd_contracts', 'QLDTHD', '[QLĐT-HĐ] Danh sách hợp đồng tích hợp',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/api/v1/integrations/contracts?page=1&pageSize=20" \\\n  -H "X-API-Key: {{QLDTHD_API_KEY_${ENV}}}"`),
    mk('qldthd_contract_detail', 'QLDTHD', '[QLĐT-HĐ] Chi tiết hợp đồng',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/api/v1/integrations/contracts/HD-2026-001" \\\n  -H "X-API-Key: {{QLDTHD_API_KEY_${ENV}}}"`),
    mk('qldthd_tender_pkg', 'QLDTHD', '[QLĐT-HĐ] Chi tiết gói thầu tích hợp',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/api/v1/integrations/tender-packages/PKG-2026-001" \\\n  -H "X-API-Key: {{QLDTHD_API_KEY_${ENV}}}"`),
    mk('qldthd_contract_lookup', 'QLDTHD', '[QLĐT-HĐ] Tra cứu hợp đồng (DMTC)',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/api/v1/contracts/HD-2026-001"`,
      { tokenPresetId: preset('dmtc_qldthd') }),
    mk('qldthd_packages_decision', 'QLDTHD', '[QLĐT-HĐ] Gói thầu theo QĐ',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/packages?decisionNo=QD-001"`,
      { tokenPresetId: preset('dmtc_qldthd') }),
    mk('qldthd_disbursements', 'QLDTHD', '[Kế toán] Giải ngân dự án',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/api/v1/integrations/disbursements?projectCode=DA-001" \\\n  -H "X-API-Key: {{QLDTHD_API_KEY_${ENV}}}"`),
    mk('qldthd_health', 'QLDTHD', '[QLĐT-HĐ] Actuator Health',
      `curl -X GET "{{QLDTHD_K8S_URL_${ENV}}}/actuator/health"`),

    // === 7. DMDC-KHV (3) ===
    mk('dmdc_categories', 'DMDC-KHV', '[DMDC] Danh mục dùng chung gateway',
      `curl -X GET "{{DMDC_K8S_URL_${ENV}}}/categories" \\\n  -H "X-API-Key: {{DMDC_API_KEY_${ENV}}}"`),
    mk('dmdc_iam_catalogs', 'DMDC-KHV', '[IAM-DMDC] Danh sách DMDC Catalogs',
      `curl -X GET "{{IAM_K8S_URL_${ENV}}}/api/v1/dmdc-catalogs"`,
      { tokenPresetId: preset('dmtc_iam') }),
    mk('khv_health', 'DMDC-KHV', '[KHV] Kế hoạch vốn Gateway Health',
      `curl -X GET "{{KHV_K8S_URL_${ENV}}}/actuator/health"`),

    // === 8. QLDMTC (22) ===
    mk('dmtc_bid_cost_groups', 'QLDMTC', '[QLDMTC] Bidding: Nhóm khoản mục CP',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/cost-item-groups/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":50}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_bid_cost_items', 'QLDMTC', '[QLDMTC] Bidding: Khoản mục chi phí',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/cost-items/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":50}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_bid_estimates', 'QLDMTC', '[QLDMTC] Bidding: Tra cứu dự toán',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/estimates/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_bid_handovers', 'QLDMTC', '[QLDMTC] Bidding: Biên bản bàn giao',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/handover-reports/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_bid_labor', 'QLDMTC', '[QLDMTC] Bidding: Khối lượng nhân công',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/labor-volume-reports/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_bid_file', 'QLDMTC', '[QLDMTC] Bidding: Tải file đính kèm',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/bidding/files/00000000-0000-0000-0000-000000000001"`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_ext_norms', 'QLDMTC', '[QLDMTC] External: Tra cứu định mức',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/norms/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('ksgtc_dmtc') }),
    mk('dmtc_ext_assets', 'QLDMTC', '[QLDMTC] External: Định mức tài sản (QLTS)',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/external/assets"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_goods', 'QLDMTC', '[QLDMTC] FIS: Danh sách mặt hàng',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/goods/options"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_match', 'QLDMTC', '[QLDMTC] FIS: So khớp mặt hàng',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/goods/match" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"codes":[]}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_sites', 'QLDMTC', '[QLDMTC] FIS: Điểm kho (sites)',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/warehouses/sites"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_descendants', 'QLDMTC', '[QLDMTC] FIS: Kho con (descendants)',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/warehouses/G12/descendants?level=SITE"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_stock', 'QLDMTC', '[QLDMTC] FIS: Tồn kho tại điểm kho',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/stock/DK1_KV1/goods?purpose=STORAGE"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_fis_sync', 'QLDMTC', '[QLDMTC] FIS: Đồng bộ danh mục',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/sync" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_sync_logs', 'QLDMTC', '[QLDMTC] Integration: Nhật ký đồng bộ',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/sync-logs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_capital_plans', 'QLDMTC', '[QLDMTC] Integration: Kế hoạch vốn',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/capital-plans/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_unit_tree', 'QLDMTC', '[QLDMTC] Integration: Cây đơn vị',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/unit-tree/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_voffice_docs', 'QLDMTC', '[QLDMTC] Integration: Văn bản VOffice',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/voffice-docs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_outbound_feeds', 'QLDMTC', '[QLDMTC] Integration: Outbound feeds',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/outbound-feeds"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_inbound_feeds', 'QLDMTC', '[QLDMTC] Integration: Inbound feeds',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/inbound-feeds"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_access_logs', 'QLDMTC', '[QLDMTC] Integration: Access logs',
      `curl -X POST "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/integration/access-logs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('dmtc_qlvb_sign_options', 'QLDMTC', '[QLDMTC] QLVB: Tuỳ chọn trình ký',
      `curl -X GET "{{QLDMTC_K8S_URL_${ENV}}}/api/v1/qlvb/sign-options"`,
      { tokenPresetId: preset('dmtc_self') }),

    // === 9. QLDTXDCB (15) ===
    mk('dtxdcb_ext_projects', 'QLDTXDCB', '[QLDTXDCB] External: Danh sách dự án',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/external/projects"`,
      { tokenPresetId: preset('ksgtc_dtxdcb') }),
    mk('dtxdcb_ext_decisions', 'QLDTXDCB', '[QLDTXDCB] External: QĐ phê duyệt dự án',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/external/project-approval-decisions?investorOrgCode=G12.32"`,
      { tokenPresetId: preset('ksgtc_dtxdcb') }),
    mk('dtxdcb_ext_partial_accept', 'QLDTXDCB', '[QLDTXDCB] External: Nghiệm thu từng phần',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/external/partial-acceptances?contractNo=HD-2026-001"`,
      { tokenPresetId: preset('ksgtc_dtxdcb') }),
    mk('dtxdcb_ext_comp_accept', 'QLDTXDCB', '[QLDTXDCB] External: Nghiệm thu hoàn thành',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/external/completion-acceptances?contractNo=HD-2026-001"`,
      { tokenPresetId: preset('ksgtc_dtxdcb') }),
    mk('dtxdcb_ext_repair_periods', 'QLDTXDCB', '[QLDTXDCB] External: Kỳ dự toán sửa chữa',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/external/repair-estimate-periods?year=2026&periodType=INITIAL"`,
      { tokenPresetId: preset('ksgtc_dtxdcb') }),
    mk('dtxdcb_proj_sync_avail', 'QLDTXDCB', '[QLDTXDCB] Project Sync: Khả dụng',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-projects/PROJECT_ID/sync/availability"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_proj_sync_tender', 'QLDTXDCB', '[QLDTXDCB] Project Sync: KHLCNT',
      `curl -X POST "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-projects/PROJECT_ID/sync/tender-plans" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_proj_sync_results', 'QLDTXDCB', '[QLDTXDCB] Project Sync: Kết quả LCNT',
      `curl -X POST "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-projects/PROJECT_ID/sync/results" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_proj_sync_disb', 'QLDTXDCB', '[QLDTXDCB] Project Sync: Giải ngân',
      `curl -X POST "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-projects/PROJECT_ID/sync/disbursements"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_task_sync_avail', 'QLDTXDCB', '[QLDTXDCB] Task Sync: Khả dụng',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-tasks/TASK_ID/sync/availability"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_task_sync_disb', 'QLDTXDCB', '[QLDTXDCB] Task Sync: Giải ngân',
      `curl -X POST "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/public-tasks/TASK_ID/sync/disbursements"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_qlcb_tree', 'QLDTXDCB', '[QLDTXDCB] QLCB: Cây đơn vị',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/qlcb/organizations/tree"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_qlcb_sync', 'QLDTXDCB', '[QLDTXDCB] QLCB: Đồng bộ đơn vị',
      `curl -X POST "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/qlcb/organizations/sync"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_qlvb_catalogs', 'QLDTXDCB', '[QLDTXDCB] QLVB: Danh mục VB đi',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/qlvb/outgoing-docs/catalogs?type=0"`,
      { tokenPresetId: preset('dtxdcb_self') }),
    mk('dtxdcb_qlvb_sign_options', 'QLDTXDCB', '[QLDTXDCB] QLVB: Tuỳ chọn trình ký',
      `curl -X GET "{{QLDTXDCB_K8S_URL_${ENV}}}/api/v1/qlvb/sign-options"`,
      { tokenPresetId: preset('dtxdcb_self') }),

    // === 10. QLKSGTC (9) ===
    mk('ksgtc_fis_goods', 'QLKSGTC', '[QLKSGTC] FIS: Danh sách mặt hàng',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/goods/options"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_fis_sites', 'QLKSGTC', '[QLKSGTC] FIS: Điểm kho (sites)',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/warehouses/sites"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_fis_sync', 'QLKSGTC', '[QLKSGTC] FIS: Đồng bộ danh mục',
      `curl -X POST "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/fis-catalog/sync" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlcb_tree', 'QLKSGTC', '[QLKSGTC] QLCB: Cây đơn vị',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlcb/organizations/tree"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlvb_catalogs', 'QLKSGTC', '[QLKSGTC] QLVB: Danh mục VB đi',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlvb/outgoing-docs/catalogs?type=0"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlvb_textbooks', 'QLKSGTC', '[QLKSGTC] QLVB: Sổ văn bản',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlvb/outgoing-docs/text-books"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlvb_search', 'QLKSGTC', '[QLKSGTC] QLVB: Tìm văn bản đi',
      `curl -X POST "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlvb/outgoing-docs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":1,"pageSize":20}'`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlvb_sign_options', 'QLKSGTC', '[QLKSGTC] QLVB: Tuỳ chọn trình ký',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlvb/sign-options"`,
      { tokenPresetId: preset('ksgtc_self') }),
    mk('ksgtc_qlvb_sign_status', 'QLKSGTC', '[QLKSGTC] QLVB: Trạng thái ký',
      `curl -X GET "{{QLKSGTC_K8S_URL_${ENV}}}/api/v1/qlvb/sign-results/status?objectType=TEXT"`,
      { tokenPresetId: preset('ksgtc_self') }),

    // === 11. QLNVKHSK (10) ===
    mk('nvkhsk_repo_ready', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Số lượng sẵn sàng',
      `curl -X GET "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/sync/ready-count"`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_repo_sync', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Kích hoạt đồng bộ',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/sync" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_repo_verify', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Xác minh QĐ',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/verify-decision" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"decisionNo":"QD-001"}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_repo_batches', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Lịch sử lô đồng bộ',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/sync-batches/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_repo_logs', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Nhật ký lỗi đồng bộ',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/sync-logs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_repo_search', 'QLNVKHSK', '[QLNVKHSK] Kho SK: Tìm kiếm kho sáng kiến',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/innovation-repository/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":0,"pageSize":20}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_qlvb_incoming', 'QLNVKHSK', '[QLNVKHSK] QLVB: Tra cứu VB đến',
      `curl -X POST "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/qlvb/incoming-docs/search" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"page":1,"pageSize":20}'`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_qlvb_catalogs', 'QLNVKHSK', '[QLNVKHSK] QLVB: Danh mục VB đi',
      `curl -X GET "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/qlvb/outgoing-docs/catalogs?type=0"`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_qlcb_tree', 'QLNVKHSK', '[QLNVKHSK] QLCB: Cây đơn vị',
      `curl -X GET "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/qlcb/organizations/tree"`,
      { tokenPresetId: preset('nvkhsk_self') }),
    mk('nvkhsk_qlvb_sign_options', 'QLNVKHSK', '[QLNVKHSK] QLVB: Tuỳ chọn trình ký',
      `curl -X GET "{{QLNVKHSK_K8S_URL_${ENV}}}/api/v1/qlvb/sign-options"`,
      { tokenPresetId: preset('nvkhsk_self') }),

    // === 12. PLATFORM (11) ===
    mk('plat_storage_url', 'PLATFORM', '[Storage] Lấy URL tải file (download-url)',
      `curl -X GET "{{STORAGE_K8S_URL_${ENV}}}/api/v1/file/download-url/FILE_ID"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('plat_storage_download', 'PLATFORM', '[Storage] Tải file (download-file)',
      `curl -X GET "{{STORAGE_K8S_URL_${ENV}}}/api/v1/file/download-file/FILE_ID"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('plat_storage_delete', 'PLATFORM', '[Storage] Xoá file (delete-file)',
      `curl -X DELETE "{{STORAGE_K8S_URL_${ENV}}}/api/v1/file/delete-file/FILE_ID"`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('plat_storage_health', 'PLATFORM', '[Storage] Actuator Health',
      `curl -X GET "{{STORAGE_K8S_URL_${ENV}}}/actuator/health"`),
    mk('plat_wf_state', 'PLATFORM', '[Workflow] Trạng thái quy trình (state)',
      `curl -X GET "{{WORKFLOW_K8S_URL_${ENV}}}/internal/v1/processes/PROCESS_ID/state" \\\n  ${wfHdr}`),
    mk('plat_wf_tasks', 'PLATFORM', '[Workflow] User tasks đã hoàn thành',
      `curl -X GET "{{WORKFLOW_K8S_URL_${ENV}}}/internal/v1/processes/PROCESS_ID/completed-user-tasks" \\\n  ${wfHdr}`),
    mk('plat_wf_command', 'PLATFORM', '[Workflow] Tra cứu lệnh (commands/{id})',
      `curl -X GET "{{WORKFLOW_K8S_URL_${ENV}}}/internal/v1/commands/COMMAND_ID" \\\n  ${wfHdr}`),
    mk('plat_wf_start', 'PLATFORM', '[Workflow] Khởi chạy quy trình',
      `curl -X POST "{{WORKFLOW_K8S_URL_${ENV}}}/internal/v1/processes/start" \\\n  -H "Content-Type: application/json" \\\n  ${wfHdr} \\\n  --data-raw '{"processKey":"DEMO","businessKey":"BK-001","variables":{}}'`),
    mk('plat_wf_health', 'PLATFORM', '[Workflow] Actuator Health',
      `curl -X GET "{{WORKFLOW_K8S_URL_${ENV}}}/actuator/health"`),
    mk('plat_notify_send', 'PLATFORM', '[Notify] Gửi thông báo REST',
      `curl -X POST "{{NOTIFY_K8S_URL_${ENV}}}/notification/send" \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"moduleCode":"QLDMTC","title":"Test","content":"Ping from Pod API"}'`,
      { tokenPresetId: preset('dmtc_self') }),
    mk('plat_sign_tx', 'PLATFORM', '[Sign CA] Tra cứu giao dịch ký',
      `curl -X GET "{{SIGN_URL_${ENV}}}/transactions/TX_ID"`),

    // === 13. HEALTH-FE (12) ===
    mk('health_pod_dmtc', 'HEALTH-FE', '[Health Pod] qldmtc-service local',
      `curl -X GET "http://127.0.0.1:8080${contexts.dmtc}/actuator/health"`,
      { podTarget: podLocal('qldmtc-service') }),
    mk('health_pod_dtxdcb', 'HEALTH-FE', '[Health Pod] qldtxdcb-service local',
      `curl -X GET "http://127.0.0.1:8080${contexts.dtxdcb}/actuator/health"`,
      { podTarget: podLocal('qldtxdcb-service') }),
    mk('health_pod_ksgtc', 'HEALTH-FE', '[Health Pod] qlksgtc-service local',
      `curl -X GET "http://127.0.0.1:8080${contexts.ksgtc}/actuator/health"`,
      { podTarget: podLocal('qlksgtc-service') }),
    mk('health_pod_nvkhsk', 'HEALTH-FE', '[Health Pod] qlnvkhsk-service local',
      `curl -X GET "http://127.0.0.1:8080${contexts.nvkhsk}/actuator/health"`,
      { podTarget: podLocal('qlnvkhsk-service') }),
    mk('fe_pod_dmtc', 'HEALTH-FE', '[FE Pod] qldmtc-fe /runtime-config.json',
      `curl -X GET "http://127.0.0.1:80/runtime-config.json"`,
      { podTarget: podLocal('qldmtc-fe') }),
    mk('fe_pod_dtxdcb', 'HEALTH-FE', '[FE Pod] qldtxdcb-fe /runtime-config.json',
      `curl -X GET "http://127.0.0.1:80/runtime-config.json"`,
      { podTarget: podLocal('qldtxdcb-fe') }),
    mk('fe_pod_ksgtc', 'HEALTH-FE', '[FE Pod] qlksgtc-fe /runtime-config.json',
      `curl -X GET "http://127.0.0.1:80/runtime-config.json"`,
      { podTarget: podLocal('qlksgtc-fe') }),
    mk('fe_pod_nvkhsk', 'HEALTH-FE', '[FE Pod] qlnvkhsk-fe /runtime-config.json',
      `curl -X GET "http://127.0.0.1:80/runtime-config.json"`,
      { podTarget: podLocal('qlnvkhsk-fe') }),
    mk('health_ing_dmtc', 'HEALTH-FE', '[Health Ingress] qldmtc-be',
      `curl -X GET "{{CDT_INGRESS_${ENV}}}/qldmtc-be/actuator/health"`),
    mk('health_ing_dtxdcb', 'HEALTH-FE', '[Health Ingress] qldtxdcb-be',
      `curl -X GET "{{CDT_INGRESS_${ENV}}}/qldtxdcb-be/actuator/health"`),
    mk('health_ing_ksgtc', 'HEALTH-FE', '[Health Ingress] qlksgtc-be',
      `curl -X GET "{{CDT_INGRESS_${ENV}}}/qlksgtc-be/actuator/health"`),
    mk('health_ing_nvkhsk', 'HEALTH-FE', '[Health Ingress] qlnvkhsk-be',
      `curl -X GET "{{CDT_INGRESS_${ENV}}}/qlnvkhsk-be/actuator/health"`),
  ]
}

export function buildSeedCatalog({
  profiles = [getDefaultEnvProfile('sit'), getDefaultEnvProfile('uat')],
  configId = DEFAULT_CONFIG_ID,
} = {}) {
  const sharedEnv = []
  const tokenPresets = []
  const commands = []

  for (const profile of profiles) {
    const { ENV } = profile
    for (const [key, value] of Object.entries(profile.urls)) {
      sharedEnv.push({ key, value, isSecret: false, desc: `${ENV} K8s URL (${key})` })
    }
    for (const [key, value] of Object.entries(profile.secrets)) {
      sharedEnv.push({ key, value, isSecret: true, desc: `${ENV} K8s Secret (${key})` })
    }
    tokenPresets.push(...buildPresetsForEnv(profile))
    commands.push(...buildCommandsForEnv(profile, configId))
  }

  return {
    sharedEnv,
    sharedEnvMap: Object.fromEntries(sharedEnv.map((e) => [e.key, e.value])),
    tokenPresets,
    commands,
  }
}

// Offline synthetic exports for unit tests
const _defaultCatalog = buildSeedCatalog()
export const SEED_SHARED_ENV = _defaultCatalog.sharedEnv
export const SEED_SHARED_ENV_MAP = _defaultCatalog.sharedEnvMap
export const SEED_TOKEN_PRESETS = _defaultCatalog.tokenPresets
export const SEED_API_COMMANDS = _defaultCatalog.commands

function sqlQuote(value) {
  if (value === null || value === undefined) return 'NULL'
  return `'${String(value).replace(/'/g, "''")}'`
}

export function buildSeedStatements({
  catalog = _defaultCatalog,
  ownerUid = DEFAULT_OWNER_UID,
  ownerName = DEFAULT_OWNER_NAME,
  nowMs = Date.now(),
  preserveExistingSecrets = false,
} = {}) {
  const stmts = []

  // Remove old un-split seed IDs from Phase 2a
  stmts.push(
    `DELETE FROM build_shell_commands WHERE id LIKE 'cdt_api_%' AND id NOT LIKE 'cdt_sit_%' AND id NOT LIKE 'cdt_uat_%';`,
  )
  stmts.push(
    `DELETE FROM build_api_token_presets WHERE id LIKE 'preset_cdt_%' AND id NOT LIKE 'preset_sit_%' AND id NOT LIKE 'preset_uat_%';`,
  )
  stmts.push(
    `DELETE FROM build_shared_env WHERE env_key IN (${LEGACY_SHARED_ENV_KEYS.map(sqlQuote).join(', ')});`,
  )

  // 1. Shared Env (non-secret URLs updated to live K8s values; secret values updated only when non-empty)
  for (const env of catalog.sharedEnv) {
    if (env.isSecret) {
      if (preserveExistingSecrets) {
        stmts.push(
          `INSERT INTO build_shared_env (env_key, env_value, is_secret, description, updated_by, created_at, updated_at) VALUES (${sqlQuote(env.key)}, ${sqlQuote(env.value)}, 1, ${sqlQuote(env.desc)}, ${sqlQuote(ownerName)}, ${nowMs}, ${nowMs}) ON CONFLICT(env_key) DO NOTHING;`,
        )
      } else {
        stmts.push(
          `INSERT INTO build_shared_env (env_key, env_value, is_secret, description, updated_by, created_at, updated_at) VALUES (${sqlQuote(env.key)}, ${sqlQuote(env.value)}, 1, ${sqlQuote(env.desc)}, ${sqlQuote(ownerName)}, ${nowMs}, ${nowMs}) ON CONFLICT(env_key) DO UPDATE SET env_value = CASE WHEN excluded.env_value != '' THEN excluded.env_value ELSE build_shared_env.env_value END, is_secret = 1, description = excluded.description, updated_at = excluded.updated_at;`,
        )
      }
    } else {
      stmts.push(
        `INSERT INTO build_shared_env (env_key, env_value, is_secret, description, updated_by, created_at, updated_at) VALUES (${sqlQuote(env.key)}, ${sqlQuote(env.value)}, 0, ${sqlQuote(env.desc)}, ${sqlQuote(ownerName)}, ${nowMs}, ${nowMs}) ON CONFLICT(env_key) DO UPDATE SET env_value = excluded.env_value, description = excluded.description, updated_at = excluded.updated_at;`,
      )
    }
  }

  // 2. Token Presets (non-empty secret from K8s gets stored and auto-sealed to v1: by Worker bootstrap)
  for (const preset of catalog.tokenPresets) {
    const cfgJson = JSON.stringify(preset.config)
    const secretExpr = preserveExistingSecrets
      ? `build_api_token_presets.secret_enc`
      : `CASE WHEN excluded.secret_enc != '' THEN excluded.secret_enc ELSE build_api_token_presets.secret_enc END`
    stmts.push(
      `INSERT INTO build_api_token_presets (id, scope, user_id, owner_name, name, sender_app, receiver_app, secret_enc, config_json, created_at, updated_at) VALUES (${sqlQuote(preset.id)}, 'shared', ${sqlQuote(ownerUid)}, ${sqlQuote(ownerName)}, ${sqlQuote(preset.name)}, ${sqlQuote(preset.senderApp)}, ${sqlQuote(preset.receiverApp)}, ${sqlQuote(preset.secret || '')}, ${sqlQuote(cfgJson)}, ${nowMs}, ${nowMs}) ON CONFLICT(id) DO UPDATE SET name=excluded.name, sender_app=excluded.sender_app, receiver_app=excluded.receiver_app, secret_enc=${secretExpr}, config_json=excluded.config_json, updated_at=excluded.updated_at;`,
    )
  }

  // 3. API Commands (preserves is_pinned, history_json, last_status, last_run_at)
  for (const cmd of catalog.commands) {
    const meta = {
      targetMode: 'pod',
      podTarget: cmd.podTarget,
      tokenMode: cmd.tokenPresetId ? 'preset' : 'none',
      ...(cmd.tokenPresetId ? { tokenPresetId: cmd.tokenPresetId } : {}),
    }
    stmts.push(
      `INSERT INTO build_shell_commands (id, scope, user_id, owner_name, name, group_tag, kind, command, cwd_override, is_pinned, history_json, meta_json, created_at, updated_at) VALUES (${sqlQuote(cmd.id)}, 'shared', ${sqlQuote(ownerUid)}, ${sqlQuote(ownerName)}, ${sqlQuote(cmd.name)}, ${sqlQuote(cmd.group)}, 'curl', ${sqlQuote(cmd.command)}, NULL, 0, '[]', ${sqlQuote(JSON.stringify(meta))}, ${nowMs}, ${nowMs}) ON CONFLICT(id) DO UPDATE SET name=excluded.name, group_tag=excluded.group_tag, command=excluded.command, meta_json=excluded.meta_json, updated_at=excluded.updated_at;`,
    )
  }

  return stmts
}

export function buildSeedSql(opts = {}) {
  return `${buildSeedStatements(opts).join('\n')}\n`
}

function queryRemoteJson(sql) {
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const probeFile = path.join(os.tmpdir(), `probe-cdt-pod-apis-${Date.now()}.sql`)
  fs.writeFileSync(probeFile, sql, { encoding: 'utf8' })
  try {
    const raw = execFileSync(
      npxBin,
      ['wrangler', 'd1', 'execute', D1_DB_NAME, '--remote', '--json', `--file=${probeFile}`],
      { cwd: CLOUDFLARE_DIR, encoding: 'utf8', shell: process.platform === 'win32' },
    )
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } finally {
    try { fs.unlinkSync(probeFile) } catch { /* ignore */ }
  }
}

function printSummary(label, catalog, meta) {
  const byEnv = { sit: 0, uat: 0 }
  const byGroup = {}
  for (const c of catalog.commands) {
    byEnv[c.envId] = (byEnv[c.envId] || 0) + 1
    byGroup[c.group] = (byGroup[c.group] || 0) + 1
  }
  const secretCount = catalog.sharedEnv.filter((e) => e.isSecret).length
  const populatedSecrets = catalog.sharedEnv.filter((e) => e.isSecret && e.value).length
  const populatedPresets = catalog.tokenPresets.filter((p) => p.secret).length
  console.log(`[seed-cdt-pod-apis] ${label}`)
  console.log(`  owner:         ${meta.ownerName} (${meta.ownerUid})`)
  console.log(`  configId:      ${meta.configId}`)
  console.log(`  shared_env:    ${catalog.sharedEnv.length} (urls=${catalog.sharedEnv.length - secretCount}, secrets=${populatedSecrets}/${secretCount} populated)`)
  console.log(`  token_presets: ${catalog.tokenPresets.length} (${populatedPresets}/${catalog.tokenPresets.length} with secret populated)`)
  console.log(`  api_commands:  ${catalog.commands.length} (SIT=${byEnv.sit}, UAT=${byEnv.uat})`)
  console.log(`  groups (SIT+UAT): ${JSON.stringify(byGroup)}`)
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const isRemote = args.has('--remote')
  const fromK8s = args.has('--from-k8s')
  const isDryRun = args.has('--dry-run') || !isRemote

  let profiles
  if (fromK8s) {
    console.log('[seed-cdt-pod-apis] Reading live SIT & UAT K8s configs/secrets (in memory only, no secret logs)...')
    profiles = await Promise.all([
      loadLiveEnvProfile('sit', DEFAULT_KUBECONFIGS.sit),
      loadLiveEnvProfile('uat', DEFAULT_KUBECONFIGS.uat),
    ])
  } else {
    profiles = [getDefaultEnvProfile('sit'), getDefaultEnvProfile('uat')]
  }

  let ownerUid = DEFAULT_OWNER_UID
  let ownerName = DEFAULT_OWNER_NAME
  let configId = DEFAULT_CONFIG_ID

  if (!isDryRun) {
    try {
      const res = queryRemoteJson(
        "SELECT uid, display_name FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1; SELECT config_id FROM build_k8s_configs ORDER BY updated_at DESC LIMIT 1;",
      )
      const adminRow = res[0]?.results?.[0]
      if (adminRow?.uid) ownerUid = String(adminRow.uid)
      if (adminRow?.display_name) ownerName = String(adminRow.display_name)
      const k8sRow = res[1]?.results?.[0]
      if (k8sRow?.config_id) configId = String(k8sRow.config_id)
    } catch (err) {
      console.warn(`[seed-cdt-pod-apis] Using fallback owner/configId (${err.message})`)
    }
  }

  const catalog = buildSeedCatalog({ profiles, configId })
  const stmts = buildSeedStatements({
    catalog,
    ownerUid,
    ownerName,
    preserveExistingSecrets: !fromK8s,
  })

  if (isDryRun) {
    printSummary(fromK8s ? 'DRY RUN (live K8s read, no remote D1 write)' : 'DRY RUN (synthetic offline)', catalog, { ownerUid, ownerName, configId })
    console.log(`  statements:    ${stmts.length}`)
    console.log(`  sql_bytes:     ${Buffer.byteLength(stmts.join('\n'), 'utf8')}`)
    return
  }

  printSummary(`Executing remote D1 seed (${fromK8s ? 'from live K8s' : 'URLs only'})...`, catalog, { ownerUid, ownerName, configId })

  const CHUNK_SIZE = 95
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    const chunk = stmts.slice(i, i + CHUNK_SIZE)
    const batchIdx = Math.floor(i / CHUNK_SIZE) + 1
    const totalBatches = Math.ceil(stmts.length / CHUNK_SIZE)
    const tmpFile = path.join(os.tmpdir(), `seed-cdt-pod-apis-${Date.now()}-${batchIdx}.sql`)
    fs.writeFileSync(tmpFile, `${chunk.join('\n')}\n`, { encoding: 'utf8' })
    try {
      console.log(`[seed-cdt-pod-apis] Uploading batch ${batchIdx}/${totalBatches} (${chunk.length} statements)...`)
      execFileSync(
        npxBin,
        ['wrangler', 'd1', 'execute', D1_DB_NAME, '--remote', '--yes', `--file=${tmpFile}`],
        { cwd: CLOUDFLARE_DIR, stdio: 'inherit', shell: process.platform === 'win32' },
      )
    } finally {
      try { fs.unlinkSync(tmpFile) } catch { /* ignore */ }
    }
  }
  console.log('[seed-cdt-pod-apis] DONE — all SIT & UAT integration APIs loaded.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error('[seed-cdt-pod-apis] FAILED:', err.message)
    process.exit(1)
  })
}
