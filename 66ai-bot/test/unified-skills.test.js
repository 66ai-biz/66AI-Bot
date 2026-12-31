// Tests for the bundled unified 66AI capabilities (src/host/unified-skills.js).
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { unifiedSkillsProvider, unifiedSkillRoot, UNIFIED_SKILL_TITLES } from '../src/host/unified-skills.js'

const EXPECTED = Object.keys(UNIFIED_SKILL_TITLES)

describe('unified 66AI capability provider', () => {
  test('lists chat, seedance and computer-use with runtime resources', async () => {
    const provider = unifiedSkillsProvider()
    const list = await provider.list()
    assert.deepEqual(list.map(s => s.name), [...EXPECTED].sort())
    for (const skill of list) {
      assert.equal(skill.provider, '66ai-bot-unified')
      assert.equal(skill.source, 'bundled')
      assert.equal(skill.title, UNIFIED_SKILL_TITLES[skill.name])
      assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
      assert.equal(skill.resourceBase.kind, 'directory')
      assert.ok(existsSync(skill.locator))
      assert.ok(skill.description.length > 0)
    }
  })

  test('serves skill content without frontmatter and exposes executable clients', async () => {
    const provider = unifiedSkillsProvider()
    const list = await provider.list()
    const seedance = list.find(s => s.name === 'seedance')
    const computerUse = list.find(s => s.name === 'computer-use')
    const chat = list.find(s => s.name === '66ai-chat')
    assert.match((await provider.get(seedance)).content, /submitVideo/)
    assert.ok(existsSync(join(seedance.resourceBase.path, 'client.mjs')))
    assert.match((await provider.get(computerUse)).content, /listApps/)
    assert.ok(existsSync(join(computerUse.resourceBase.path, 'client.mjs')))
    assert.match((await provider.get(chat)).content, /server\.js/)
    assert.ok(existsSync(join(chat.resourceBase.path, 'server.js')))
    assert.ok(existsSync(join(chat.resourceBase.path, 'public', 'index.html')))
  })

  test('supports an explicit root and tolerates a missing one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'unified-skills-test-'))
    try {
      mkdirSync(join(dir, 'demo'))
      writeFileSync(join(dir, 'demo', 'SKILL.md'), '---\ndescription: Demo\n---\nDo it.\n')
      const list = await unifiedSkillsProvider(dir).list()
      assert.equal(list.length, 1)
      assert.equal(list[0].name, 'demo')
      assert.equal(list[0].description, 'Demo')
      assert.equal((await unifiedSkillsProvider(dir).get(list[0])).content, 'Do it.')
      assert.deepEqual(await unifiedSkillsProvider(join(dir, 'missing')).list(), [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('resolves the root from env overrides', () => {
    const dir = mkdtempSync(join(tmpdir(), 'unified-root-'))
    try {
      mkdirSync(join(dir, 'unified'))
      assert.equal(unifiedSkillRoot({ AIBOT_UNIFIED_DIR: dir }), dir)
      assert.equal(unifiedSkillRoot({ AIBOT_RUNTIME_DIR: dir }), join(dir, 'unified'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
