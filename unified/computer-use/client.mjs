// Open Computer Use (ocu) bridge for desktop GUI automation.
// Cross-platform: Windows (UI Automation), macOS 14+ (Accessibility), Linux (AT-SPI2).
// Mobile clients cannot control a PC desktop directly and should target a remote/relay host.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const execFileAsync = promisify(execFile);

export const TOOLS = [
  'list_apps', 'get_app_state', 'click', 'perform_secondary_action',
  'scroll', 'drag', 'type_text', 'press_key', 'set_value',
];

function candidates() {
  const list = [];
  if (process.env.OCU_BIN) {
    const bin = process.env.OCU_BIN;
    // Windows npm shims are .cmd files; Node cannot spawn them directly, so run
    // the underlying JS entry with the current Node executable instead.
    if (/\.cmd$/i.test(bin)) {
      const js = resolve(dirname(bin), '..', 'open-computer-use', 'bin', 'ocu');
      if (existsSync(js)) list.push({ cmd: process.execPath, prefix: [js] });
    } else {
      list.push({ cmd: bin, prefix: [] });
    }
  }
  list.push({ cmd: 'ocu', prefix: [] }, { cmd: 'open-computer-use', prefix: [] });
  return list;
}

async function runOcu(args) {
  let lastErr;
  for (const { cmd, prefix } of candidates()) {
    try {
      const { stdout } = await execFileAsync(cmd, [...prefix, ...args], {
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        timeout: 120000,
      });
      return stdout.trim();
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(
    '未找到 ocu CLI。请先安装：npm install -g open-computer-use（或设置 OCU_BIN 指向 ocu.cmd）。' +
    (lastErr ? ' 最后一次错误：' + lastErr.message.slice(0, 200) : '')
  );
}

export async function call(tool, args = {}) {
  if (!TOOLS.includes(tool)) throw new Error('不支持的 ocu 工具：' + tool);
  const out = await runOcu(['call', '--calls', JSON.stringify([{ tool, args }])]);
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed[0] : parsed;
  } catch {
    return { raw: out };
  }
}

export async function batch(calls) {
  const clean = calls.map(c => {
    if (!TOOLS.includes(c.tool)) throw new Error('不支持的 ocu 工具：' + c.tool);
    return { tool: c.tool, args: c.args || {} };
  });
  const out = await runOcu(['call', '--calls', JSON.stringify(clean)]);
  try { return JSON.parse(out); } catch { return { raw: out }; }
}

export const listApps = () => call('list_apps');
export const getAppState = args => call('get_app_state', args);
export const click = args => call('click', args);
export const scroll = args => call('scroll', args);
export const drag = args => call('drag', args);
export const typeText = args => call('type_text', args);
export const pressKey = args => call('press_key', args);
export const setValue = args => call('set_value', args);
