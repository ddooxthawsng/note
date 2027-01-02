import {
  FREE_AI_MODELS, type AiProvider
} from '@/shared/utils/ai'
export const PROVIDER_DEFAULT_MODELS: Record<AiProvider, string[]> = {
  cloudflare: [...FREE_AI_MODELS],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'],
  openrouter: [
    'openrouter/free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'google/gemma-3-27b-it:free',
    'qwen/qwen3-coder:free',
  ],
  cerebras: ['llama3.1-8b', 'llama-3.3-70b', 'qwen-3-32b'],
  mistral: ['mistral-small-latest', 'codestral-latest', 'pixtral-12b-2409'],
  nvidia: [
    'deepseek-ai/deepseek-r1',
    'meta/llama-3.3-70b-instruct',
    'qwen/qwen2.5-coder-32b-instruct',
  ],
}
