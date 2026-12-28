// The backend's preset model list is the single source of truth for the 66ai route.
// cm.66ai.biz serves the admin's "中转模型管理" table (relay_models, with labels) at
// /api/prices_full with no-store and CORS *. An empty table clears the client catalog.
// Older deployments answer /api/fp/ai/models or /api/relay_models. These reads are
// public and carry no credentials.

export const BACKEND_BASE = (process.env.CM_BASE_URL ?? 'https://cm.66ai.biz').replace(/\/+$/u, '')
const TIMEOUT_MS = 8000
const MAX_MODELS = 500

function asList(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return value.split(/[,，\n\r]+/).map(part => part.trim()).filter(Boolean)
  return []
}

function entriesOf(value) {
  const out = []
  for (const item of asList(value)) {
    const id = typeof item === 'string' ? item.trim() : typeof item?.id === 'string' ? item.id.trim() : ''
    if (id === '') continue
    const label = typeof item === 'object' && typeof item.label === 'string' ? item.label.trim() : ''
    out.push({ id, ...(label !== '' && label !== id ? { name: label } : {}) })
  }
  return out
}

function unique(entries) {
  const seen = new Set()
  return entries.filter(entry => !seen.has(entry.id) && seen.add(entry.id)).slice(0, MAX_MODELS)
}

/** Parse one backend response into `{ models, defaultModel }`; `[]` means the admin set no models. */
export function parseBackendModels(data) {
  if (!data || data.ok === false) return undefined
  // The admin's "中转模型管理" table is the single source of truth. `aibot_model_entries`
  // carries `{id, label}`, while `aibot_model_list` / `aibot_models` are the id-only
  // forms. An explicitly empty list is authoritative: the client clears its catalog.
  if (Array.isArray(data.aibot_model_entries) || data.aibot_model_list !== undefined || data.aibot_models !== undefined) {
    const aibot = unique(entriesOf(data.aibot_model_entries ?? data.aibot_model_list ?? data.aibot_models))
    return { models: aibot, defaultModel: aibot[0]?.id ?? '' }
  }
  // Older deployments: the platform's model picker endpoint carries labels and a default.
  const fp = unique(entriesOf(data.models))
  if (fp.length > 0) {
    const wanted = typeof data.default === 'string' ? data.default.trim() : ''
    return { models: fp, defaultModel: fp.some(entry => entry.id === wanted) ? wanted : fp[0].id }
  }
  return undefined
}

async function getJson(url, fetchImpl, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { signal: controller.signal, cache: 'no-store' })
    if (!response?.ok) return undefined
    return await response.json()
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Fetch the backend's preset models, trying the newer endpoints first. */
export async function fetchBackendModels({ base = BACKEND_BASE, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const root = String(base ?? '').replace(/\/+$/u, '')
  if (root === '') return undefined
  for (const path of ['/api/prices_full', '/api/fp/ai/models', '/api/relay_models']) {
    const parsed = await getJson(`${root}${path}?t=${Date.now()}`, fetchImpl, timeoutMs)
    const result = parseBackendModels(parsed)
    if (result) return result
  }
  return undefined
}
