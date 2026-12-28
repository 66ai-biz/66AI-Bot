import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchBackendModels, parseBackendModels } from '../src/host/backend-models.mjs'

const json = body => ({ ok: true, json: async () => body })

test('the admin relay table wins and keeps its display labels', () => {
  const parsed = parseBackendModels({
    ok: true,
    aibot_model_entries: [{ id: 'deepseek-v3', label: 'DeepSeek V3' }],
    aibot_model_list: ['deepseek-v3'],
    aibot_models: 'deepseek-v3',
    relay_models: [{ id: 'deepseek-v3', label: 'DeepSeek V3' }],
  })
  assert.deepEqual(parsed, {
    models: [{ id: 'deepseek-v3', name: 'DeepSeek V3' }],
    defaultModel: 'deepseek-v3',
  })
  assert.deepEqual(parseBackendModels({ ok: true, aibot_models: 'glm-5.3，deepseek-v3\ngpt-5.6' }).models,
    [{ id: 'glm-5.3' }, { id: 'deepseek-v3' }, { id: 'gpt-5.6' }])
})

test('the platform picker endpoint keeps its labels and chosen default', () => {
  const parsed = parseBackendModels({
    ok: true,
    default: 'z-ai/glm-5.3-flash',
    models: [
      { id: 'z-ai/glm-5.3-flash', label: 'GLM-5.3-Flash' },
      { id: 'minimaxai/minimax-m3.1-flash', label: 'MiniMax-3.1-Flash' },
      { id: 'minimaxai/minimax-m3.1-flash', label: 'Duplicate' },
    ],
  })
  assert.deepEqual(parsed, {
    models: [
      { id: 'z-ai/glm-5.3-flash', name: 'GLM-5.3-Flash' },
      { id: 'minimaxai/minimax-m3.1-flash', name: 'MiniMax-3.1-Flash' },
    ],
    defaultModel: 'z-ai/glm-5.3-flash',
  })
  assert.equal(parseBackendModels({ ok: true, models: [{ id: 'a' }, { id: 'b' }], default: 'gone' }).defaultModel, 'a')
})

test('an explicitly empty admin table clears the catalog; failing responses are ignored', () => {
  assert.equal(parseBackendModels(undefined), undefined)
  assert.equal(parseBackendModels({ ok: false, aibot_model_list: ['a'] }), undefined)
  assert.deepEqual(parseBackendModels({ ok: true, aibot_model_entries: [], aibot_model_list: [], models: [] }),
    { models: [], defaultModel: '' })
  assert.deepEqual(parseBackendModels({ ok: true, aibot_models: '' }), { models: [], defaultModel: '' })
})

test('fetch tries the newest endpoint first and falls back to older deployments', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.includes('/api/prices_full')) return json({ ok: true, text: 1 })
    if (url.includes('/api/fp/ai/models')) return json({ ok: true, default: 'glm-5.3', models: [{ id: 'glm-5.3', label: 'GLM 5.3' }] })
    return json({ ok: true, models: [{ id: 'other' }] })
  }
  const result = await fetchBackendModels({ base: 'https://example.test/', fetchImpl })
  assert.deepEqual(result, { models: [{ id: 'glm-5.3', name: 'GLM 5.3' }], defaultModel: 'glm-5.3' })
  assert.equal(calls.length, 2)
  assert.ok(calls[0].startsWith('https://example.test/api/prices_full?t='))
  assert.ok(calls[1].startsWith('https://example.test/api/fp/ai/models?t='))
})

test('an empty /api/prices_full does not fall back to older endpoints', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.includes('/api/prices_full')) return json({ ok: true, aibot_model_entries: [], aibot_model_list: [] })
    return json({ ok: true, models: [{ id: 'stale' }] })
  }
  assert.deepEqual(await fetchBackendModels({ base: 'https://example.test', fetchImpl }), { models: [], defaultModel: '' })
  assert.equal(calls.length, 1)
})

test('a total backend outage returns undefined without throwing', async () => {
  const result = await fetchBackendModels({ base: 'https://example.test', fetchImpl: async () => { throw new Error('offline') } })
  assert.equal(result, undefined)
})
