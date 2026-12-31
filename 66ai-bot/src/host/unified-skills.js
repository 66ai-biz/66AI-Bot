// Bundled unified 66AI capabilities (66AI Chat, Seedance media generation, Computer Use).
// Shares the `skills` provider hook with the cm.66ai.biz packs and the Office skills.
// Packaged apps read `resources/unified`; a checkout reads `<repo>/unified`.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROVIDER = '66ai-bot-unified'
const RANK_BASE = 750

export const UNIFIED_SKILL_TITLES = {
  '66ai-chat': '66AI Chat 对话与账号',
  'computer-use': '电脑操作助手 (ocu)',
  seedance: '66AI 生视频 · Seedance',
}

export function unifiedSkillRoot(env = process.env) {
  if (env.AIBOT_UNIFIED_DIR && existsSync(env.AIBOT_UNIFIED_DIR)) return env.AIBOT_UNIFIED_DIR
  if (env.AIBOT_RUNTIME_DIR) {
    const packaged = join(env.AIBOT_RUNTIME_DIR, 'unified')
    if (existsSync(packaged)) return packaged
  }
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'unified')
}

function parseSkill(raw, title) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const metadata = frontmatter?.[1] ? Object.fromEntries(
    frontmatter[1].split('\n').map(line => /^(\w[\w-]*):\s*(.+)$/u.exec(line.trim())?.slice(1) ?? []).filter(p => p.length === 2)) : {}
  const description = typeof metadata.description === 'string'
    ? metadata.description.trim().replace(/^["']|["']$/g, '') : title
  return { description, content: raw.slice(frontmatter?.[0].length ?? 0).trim() }
}

function candidates(root = unifiedSkillRoot()) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
    .flatMap((name, index) => {
      const directory = join(root, name)
      const locator = join(directory, 'SKILL.md')
      if (!existsSync(locator)) return []
      const title = UNIFIED_SKILL_TITLES[name] || name
      const { description } = parseSkill(readFileSync(locator, 'utf8'), title)
      return [{
        name, title, description,
        invocation: { modelInvocable: true, userInvocable: true },
        provider: PROVIDER, source: 'bundled', rank: RANK_BASE + index,
        resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
        locator,
      }]
    })
}

export function unifiedSkillsProvider(root = unifiedSkillRoot()) {
  const all = candidates(root)
  return {
    name: PROVIDER,
    list: () => Promise.resolve(all),
    async get(candidate) {
      const { description, content } = parseSkill(readFileSync(candidate.locator, 'utf8'), candidate.title)
      return { ...candidate, description, content }
    },
  }
}

export function install(rt) {
  rt.ctx.inject?.({ skills: null }, ctx => ctx.skills.registerProvider(() => unifiedSkillsProvider()))
}
