// Tests for the 66ai-bot bundled cm.66ai.biz skills (src/host/cm-skills.js).
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { cmSkillsProvider, cmSkillRoot, CM_SKILL_TITLES } from '../src/host/cm-skills.js'

const EXPECTED = Object.keys(CM_SKILL_TITLES)

describe('cm.66ai.biz bundled skill provider', () => {
  test('lists all eleven skills with bundled metadata', async () => {
    const provider = cmSkillsProvider()
    const list = await provider.list()
    assert.deepEqual(list.map(s => s.name), [...EXPECTED].sort())
    for (const skill of list) {
      assert.equal(skill.provider, '66ai-bot-cm-skills')
      assert.equal(skill.source, 'bundled')
      assert.equal(skill.title, CM_SKILL_TITLES[skill.name])
      assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
      assert.equal(skill.resourceBase.kind, 'directory')
      assert.ok(existsSync(skill.locator))
      assert.ok(skill.description.length > 0)
      assert.doesNotMatch(skill.description, /[鐢鍓瀹炴椂鎿嶄綔]/u)
    }
  })

  test('serves skill content without frontmatter and keeps resource files beside it', async () => {
    const provider = cmSkillsProvider()
    const [handsondeck] = (await provider.list()).filter(s => s.name === 'handsondeck')
    const skill = await provider.get(handsondeck)
    assert.match(skill.content, /deck\.py/u)
    assert.doesNotMatch(skill.content, /^---/u)
    assert.ok(existsSync(join(handsondeck.resourceBase.path, 'scripts', 'deck.py')))
  })

  test('supports an explicit root and tolerates a missing one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cm-skills-test-'))
    try {
      mkdirSync(join(dir, 'demo'))
      writeFileSync(join(dir, 'demo', 'SKILL.md'), '---\ndescription: Demo skill\n---\nDo the demo.\n')
      const list = await cmSkillsProvider(dir).list()
      assert.equal(list.length, 1)
      assert.equal(list[0].name, 'demo')
      assert.equal(list[0].description, 'Demo skill')
      assert.equal((await cmSkillsProvider(dir).get(list[0])).content, 'Do the demo.')
      assert.deepEqual(await cmSkillsProvider(join(dir, 'missing')).list(), [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('resolves the root from AIBOT_CM_SKILLS_DIR and AIBOT_RUNTIME_DIR', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cm-skills-root-'))
    try {
      mkdirSync(join(dir, 'cm-skills'))
      assert.equal(cmSkillRoot({ AIBOT_CM_SKILLS_DIR: dir }), dir)
      assert.equal(cmSkillRoot({ AIBOT_RUNTIME_DIR: dir }), join(dir, 'cm-skills'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
