// The 66ai-bot built-in cm.66ai.biz skills: the eleven skill packs developed for the
// 66AI platform, shipped as extraResources so their scripts, references and templates
// stay available as plain files beside the app. Registered through the same `skills`
// provider hook as the Office skills, so every Bot can invoke them out of the box.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROVIDER = '66ai-bot-cm-skills'
const RANK_BASE = 700

export const CM_SKILL_TITLES = {
  jianying: '剪映自动剪辑',
  leadflow: '66AI 获客',
  tiktok: 'TikTok 运营',
  translate: '直播同传',
  codevideo: '代码视频',
  replica: '视频复刻工作室',
  photo: 'GIMP 图像工作室',
  fashionvideo: '服装展示视频',
  handsondeck: 'PPT 精修引擎',
  compdf: 'PDF 全能工具箱',
  computeruse: '电脑操作助手 (Computer Use)',
}

// Defensive fallback: if a skill's frontmatter description is missing or corrupted,
// show its readable title in the catalog instead of garbage.
const MOJIBAKE = /[鐢鍓瀹炴椂鎿嶄綔鍔╂墜]/u

/**
 * Directory holding the bundled cm.66ai.biz skill packs.
 * Packaged apps read `resources/cm-skills` (AIBOT_RUNTIME_DIR = resourcesPath);
 * a checkout reads `app/assets/cm-skills`.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function cmSkillRoot(env = process.env) {
  if (env.AIBOT_CM_SKILLS_DIR && existsSync(env.AIBOT_CM_SKILLS_DIR)) return env.AIBOT_CM_SKILLS_DIR
  if (env.AIBOT_RUNTIME_DIR) {
    const packaged = join(env.AIBOT_RUNTIME_DIR, 'cm-skills')
    if (existsSync(packaged)) return packaged
  }
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'app', 'assets', 'cm-skills')
}

function parseSkill(raw, path, title) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const metadata = frontmatter?.[1] ? Object.fromEntries(
    frontmatter[1].split('\n').map(line => /^(\w[\w-]*):\s*(.+)$/u.exec(line.trim())?.slice(1) ?? []).filter(p => p.length === 2)) : {}
  let description = typeof metadata.description === 'string' ? metadata.description.trim().replace(/^["']|["']$/g, '') : ''
  if (!description || MOJIBAKE.test(description)) description = title || path
  return { description, content: raw.slice(frontmatter?.[0].length ?? 0).trim() }
}

function candidates(root = cmSkillRoot()) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
    .flatMap((name, index) => {
      const directory = join(root, name)
      const locator = join(directory, 'SKILL.md')
      if (!existsSync(locator)) return []
      const title = CM_SKILL_TITLES[name] || name
      const { description } = parseSkill(readFileSync(locator, 'utf8'), locator, title)
      return [{
        name, title, description,
        invocation: { modelInvocable: true, userInvocable: true },
        provider: PROVIDER, source: 'bundled', rank: RANK_BASE + index,
        resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
        locator,
      }]
    })
}

export function cmSkillsProvider(root = cmSkillRoot()) {
  const all = candidates(root)
  return {
    name: PROVIDER,
    list: () => Promise.resolve(all),
    async get(candidate) {
      const { description, content } = parseSkill(readFileSync(candidate.locator, 'utf8'), candidate.locator, candidate.title)
      return { ...candidate, description, content }
    },
  }
}

export function install(rt) {
  rt.ctx.inject?.({ skills: null }, ctx => ctx.skills.registerProvider(() => cmSkillsProvider()))
}
