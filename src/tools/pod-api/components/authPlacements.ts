import type {
  ApiTokenRequestConfig
} from '@/tools/build/buildApiClient'
export const PLACEMENT_TEMPLATES: Record<
  'iam-basic' | 'form' | 'json' | 'headers',
  { label: string; shortDesc: string; patch: Partial<ApiTokenRequestConfig> }
> = {
  'iam-basic': {
    label: 'IAM Viettel (Basic)',
    shortDesc: '-u AppGửi:Secret + audience=AppNhận',
    patch: {
      placement: 'iam-basic',
      method: 'POST',
      headers: [
        { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
        { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
        { key: 'Accept', value: 'application/json' },
      ],
      bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
      tokenJsonPath: 'access_token',
    },
  },
  form: {
    label: 'OAuth2 Form',
    shortDesc: 'client_id & client_secret trong body',
    patch: {
      placement: 'form',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      bodyTemplate:
        'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials',
    },
  },
  json: {
    label: 'JSON Body',
    shortDesc: 'Gửi JSON senderApp / receiverApp / secret',
    patch: {
      placement: 'json',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      bodyTemplate: '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}',
    },
  },
  headers: {
    label: 'Custom Headers',
    shortDesc: 'X-Sender-App / X-Receiver-App / X-App-Secret',
    patch: {
      placement: 'headers',
      method: 'POST',
      headers: [
        { key: 'X-Sender-App', value: '{{APP_SEND}}' },
        { key: 'X-Receiver-App', value: '{{APP_RECV}}' },
        { key: 'X-App-Secret', value: '{{APP_SECRET}}' },
      ],
      bodyTemplate: '',
    },
  },
}
