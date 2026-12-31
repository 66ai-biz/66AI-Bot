'use strict';

/**
 * 66AI Chat — independent, self-hosted, open-protocol chat server.
 * Zero third-party runtime dependencies (Node.js >= 18).
 *
 * COMPLIANCE GUARDRAIL:
 *   This server implements only its own documented open protocol (see OPEN_PROTOCOL.md).
 *   It does NOT implement, emulate, reverse-engineer, or connect to any third-party
 *   private messaging protocol, client injection, or unauthorised account login.
 *
 * AI & ACCOUNTS:
 *   SINGLE SOURCE OF TRUTH = the owner's official cm.66ai.biz user accounts.
 *   Registration / login / credits / profile all sync from cm.66ai.biz
 *   (username + password, no phone). AI calls go to the user's official
 *   api2.66ai.biz OpenAI-compatible endpoint with their own dedicated key.
 *   Optional admin-only directory sync imports cm.66ai.biz usernames so all
 *   cm accounts can be discovered, while guests never enter the user directory.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const cm = require('./cm66ai');

const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, '.secret');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 4 * 1024 * 1024;
const MAX_UPLOAD = 2 * 1024 * 1024;
const GUEST_TRIAL_LIMIT = 1; // unregistered guests get exactly one AI test
const DEFAULT_MODEL = process.env.AI_MODEL || 'z-ai/glm-5.3-flash';
const MAX_VIOLATIONS = 2;
const VERSION = '3.3.0';
const CM_SYNC_TTL = 60 * 1000; // refresh cm profile/points at most once per minute per login
const USERNAME_RE = /^[A-Za-z0-9_.-]{1,32}$/; // matches cm.66ai.biz usernames such as "22"

// Content moderation patterns (deterministic, server-side, bilingual).
// Categories cover sexual content, violence, illegal activity and harassment.
const MODERATION_RULES = [
  { category: 'porn', zh: '色情低俗', en: 'Sexual content', patterns: [
    /色情|裸聊|裸照|约炮|淫秽|成人视频|情色/i, /\bporn(?:ography)?\b|\bnsfw\b|\bexplicit\s+sex\b|\bnude\s+photos?\b/i
  ] },
  { category: 'violence', zh: '暴力血腥', en: 'Violence', patterns: [
    /暴力|血腥|杀人|砍人|持刀伤人|恐怖袭击|制作炸弹|爆炸物/i, /\bkill\s+someone\b|\bviolent\s+attack\b|\bbomb\s+threat\b/i
  ] },
  { category: 'illegal', zh: '违法违禁', en: 'Illegal activity', patterns: [
    /贩毒|吸毒|制毒|洗钱|买卖枪支|办假证|诈骗教程|赌博网站/i, /\bdrug\s+trafficking\b|\bmoney\s+laundering\b|\bscam\s+kit\b/i
  ] },
  { category: 'abuse', zh: '人身攻击', en: 'Harassment', patterns: [
    /去死吧|傻逼|贱人|滚蛋/i, /\bkill\s+yourself\b|\bfuck\s+you\b/i
  ] }
];

// Optional owner 66AI key supplied via AI_KEY env for guest trial fallback.
// Never hardcode keys in source; cm.66ai.biz accounts provision their own key.
const DEFAULT_AI_KEY = process.env.AI_KEY || '';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function getSecret() {
  if (fs.existsSync(SECRET_FILE)) return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  return s;
}
const SECRET = getSecret();

function now() { return Date.now(); }
function uid(prefix = 'id') { return `${prefix}_${crypto.randomBytes(6).toString('hex')}`; }
// Deterministic local id for a cm.66ai.biz username so directory sync and login resolve to one account.
function cmUserId(username) {
  return 'usr_cm_' + crypto.createHash('sha1').update(String(username)).digest('hex').slice(0, 14);
}

function defaultDb() {
  const botId = 'usr_66ai_bot';
  const t = now();
  return {
    version: 6,
    guestTrialUsed: false,
    aiSessions: [],
    cmSync: { lastSyncAt: 0, lastCount: 0, directoryUrl: '', source: 'manual' },
    friendships: [],
    posts: [],
    knowledge: [],
    auditLog: [],
    settings: {
      adminIds: [], blockedWords: [], bannedCmUsers: [],
      aiControl: { autoReply: false, autoReplyScope: 'public', systemPrompt: '' }
    },
    users: [
      { id: botId, username: '66ai-assistant', displayName: '66AI Assistant', passwordHash: null, salt: null, isBot: true, createdAt: t }
    ],
    rooms: [
      { id: 'lounge', name: 'General Lounge', nameZh: '公共大厅', topic: 'Open discussion · 自由交流', type: 'group', memberIds: null, ownerId: null, aiEnabled: false, createdAt: t },
      { id: 'ai-desk', name: '66AI Assistant', nameZh: '66AI 助手', topic: '66ai model · 官方大模型对话', type: 'group', memberIds: null, ownerId: null, aiEnabled: true, createdAt: t },
      { id: 'dev', name: 'Open Source Dev', nameZh: '开源协作', topic: 'Clean-room protocol · 独立协议开发', type: 'group', memberIds: null, ownerId: null, aiEnabled: false, createdAt: t }
    ],
    messages: [
      {
        id: uid('msg'), roomId: 'lounge', userId: botId,
        author: '66AI Assistant', role: 'assistant', kind: 'system',
        text: 'Welcome to 66AI Chat — an independent open-source chat tool synced with your official cm.66ai.biz account and 66ai model. Guests get ONE free AI test (no account created). Register & top up at cm.66ai.biz/pay (no phone required); logged-in usage is billed to your own points. 欢迎使用 66AI Chat：独立开源聊天工具，账号统一同步 cm.66ai.biz，接入 66ai 官方大模型。未注册访客仅可免费测试一次且不生成账号；注册与充值统一在 cm.66ai.biz/pay（无需手机号），登录使用按你账号自己的积分计费。',
        createdAt: t
      }
    ]
  };
}

let saveTimer = null;
let db;
try {
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  const oldVersion = db.version;
  if (!Array.isArray(db.users) || !Array.isArray(db.rooms) || !Array.isArray(db.messages)) throw new Error('invalid db');
  if (typeof db.guestTrialUsed !== 'boolean') {
    // Legacy installs used a 24h guest window; carry over any prior guest activity
    // so upgrading never grants a second free AI test.
    const legacyGuestIds = new Set(db.users.filter(u => u.isGuest).map(u => u.id));
    db.guestTrialUsed = !!db.trialStartedAt || db.messages.some(m => legacyGuestIds.has(m.userId));
  }
  delete db.trialStartedAt;
  if (!Array.isArray(db.friendships)) db.friendships = [];
  if (!Array.isArray(db.posts)) db.posts = [];
  if (!Array.isArray(db.knowledge)) db.knowledge = [];
  if (!Array.isArray(db.auditLog)) db.auditLog = [];
  if (!db.settings) db.settings = {};
  if (!Array.isArray(db.settings.adminIds)) db.settings.adminIds = [];
  if (!Array.isArray(db.settings.blockedWords)) db.settings.blockedWords = [];
  if (!Array.isArray(db.settings.bannedCmUsers)) db.settings.bannedCmUsers = [];
  if (!db.settings.aiControl) db.settings.aiControl = { autoReply: false, autoReplyScope: 'public', systemPrompt: '' };
  if (!db.cmSync) db.cmSync = { lastSyncAt: 0, lastCount: 0, directoryUrl: '', source: 'manual' };
  // Migrate legacy local users to cm.66ai.biz identity binding (username = cmUsername, stable id).
  for (const u of db.users) {
    if (u.isBot || u.isGuest) continue;
    if (!u.cmUsername) u.cmUsername = u.username;
    u.cmSynced = true;
    u.isDirectoryOnly = false;
    if (u.id.startsWith('guest_') || u.id.startsWith('usr_') && !u.id.startsWith('usr_cm_')) {
      const legacyId = u.id;
      const stableId = cmUserId(u.cmUsername);
      if (legacyId !== stableId && !db.users.some(x => x.id === stableId)) {
        u.id = stableId;
        for (const f of db.friendships) {
          if (f.requesterId === legacyId) f.requesterId = stableId;
          if (f.targetId === legacyId) f.targetId = stableId;
        }
        for (const p of db.posts) {
          if (p.authorId === legacyId) p.authorId = stableId;
          for (const c of p.comments || []) if (c.userId === legacyId) c.userId = stableId;
          p.likes = (p.likes || []).map(id => id === legacyId ? stableId : id);
        }
        for (const r of db.rooms) {
          if (r.ownerId === legacyId) r.ownerId = stableId;
          if (r.createdBy === legacyId) r.createdBy = stableId;
          if (Array.isArray(r.memberIds)) r.memberIds = r.memberIds.map(id => id === legacyId ? stableId : id);
        }
        for (const m of db.messages) if (m.userId === legacyId) m.userId = stableId;
        db.settings.adminIds = db.settings.adminIds.map(id => id === legacyId ? stableId : id);
      }
    }
  }
  // Remove legacy guest rows from the user directory; guests only get an ephemeral trial token.
  db.users = db.users.filter(u => !u.isGuest);
  for (const r of db.rooms) {
    if (!r.type) r.type = 'group';
    if (r.memberIds === undefined) r.memberIds = null; // null = public room
    if (r.ownerId === undefined) r.ownerId = null;
  }
  if (!Array.isArray(db.aiSessions)) db.aiSessions = [];
  db.version = 6;
  if (oldVersion !== 6) saveDb();
} catch {
  db = defaultDb();
  saveDb();
}

// ---------- social helpers ----------
function areFriends(a, b) {
  if (!a || !b || a === b) return false;
  return db.friendships.some(f => f.status === 'accepted' &&
    ((f.requesterId === a && f.targetId === b) || (f.requesterId === b && f.targetId === a)));
}
function friendshipBetween(a, b) {
  return db.friendships.find(f =>
    (f.requesterId === a && f.targetId === b) || (f.requesterId === b && f.targetId === a)) || null;
}
function canSeeRoom(room, user) {
  if (!room || !user) return false;
  if (room.memberIds === null || room.memberIds === undefined) return true;
  return room.memberIds.includes(user.id) || room.ownerId === user.id;
}
function canSeePost(post, user) {
  if (!post || !user) return false;
  if (post.authorId === user.id) return true;
  if (post.scope === 'public') return true;
  return post.scope === 'friends' && areFriends(user.id, post.authorId);
}
function publicPost(post, user) {
  const author = db.users.find(u => u.id === post.authorId);
  return {
    id: post.id, authorId: post.authorId,
    author: author ? author.displayName : 'Unknown',
    authorUsername: author ? author.username : '',
    scope: post.scope, text: post.text, attachment: post.attachment || null,
    likes: (post.likes || []).length, liked: (post.likes || []).includes(user.id),
    comments: (post.comments || []).slice(-50),
    createdAt: post.createdAt
  };
}
function requestView(f) {
  const from = db.users.find(u => u.id === f.requesterId);
  const to = db.users.find(u => u.id === f.targetId);
  return {
    id: f.id, status: f.status, message: f.message || '', createdAt: f.createdAt,
    from: from ? publicUser(from) : null, to: to ? publicUser(to) : null
  };
}
function roomView(room, user) {
  const out = Object.assign({}, room);
  if (out.type === 'direct') {
    const otherId = (out.memberIds || []).find(id => id !== user.id);
    const other = db.users.find(u => u.id === otherId);
    if (other) {
      out.displayName = other.displayName;
      out.displayNameZh = other.displayName;
      out.topic = '@' + other.username;
      out.peer = publicUser(other);
    }
  }
  return out;
}

function saveDb() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, DB_FILE);
  }, 120);
}

// ---------- auth ----------
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < now()) return null;
    return payload;
  } catch { return null; }
}
function publicUser(u) {
  return {
    id: u.id, username: u.username, displayName: u.displayName,
    isBot: !!u.isBot, isGuest: !!u.isGuest,
    cmUsername: u.cmUsername || null,
    cmSynced: !!u.cmSynced, cmActive: !!(u.cmUsername && !u.isDirectoryOnly),
    hasAccount: !u.isGuest && !u.isBot && !!u.cmUsername,
    lastSyncAt: u.lastSyncAt || 0,
    createdAt: u.createdAt
  };
}
function findUserByToken(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : new URL(req.url, 'http://localhost').searchParams.get('token');
  const payload = verifyToken(token);
  if (!payload) return null;
  if (payload.guest) {
    return {
      id: '__guest__', username: 'guest', displayName: 'Guest',
      isGuest: true, isBot: false, cmUsername: null, createdAt: now()
    };
  }
  const user = db.users.find(u => u.id === payload.uid);
  if (!user || user.isGuest || user.isBot) return null;
  if (user.cmUsername && (db.settings.bannedCmUsers || []).includes(user.cmUsername)) return null;
  return user;
}
function issueToken(user) {
  return signToken({ uid: user.id, exp: now() + 30 * 86400 * 1000 });
}
function issueGuestToken() {
  return signToken({ uid: '__guest__', guest: true, exp: now() + 86400 * 1000 });
}
function trialStatus() {
  const used = !!db.guestTrialUsed;
  return {
    limit: GUEST_TRIAL_LIMIT, used,
    remaining: used ? 0 : GUEST_TRIAL_LIMIT,
    allowed: !used,
    endsAt: null, remainingMs: used ? 0 : GUEST_TRIAL_LIMIT
  };
}
function assertGuestAllowed(user) {
  if (user && user.isGuest && !trialStatus().allowed) {
    const e = new Error('TRIAL_EXPIRED'); e.status = 403; throw e;
  }
}
function consumeGuestTrial() {
  if (db.guestTrialUsed) {
    const e = new Error('TRIAL_EXPIRED'); e.status = 403; throw e;
  }
  db.guestTrialUsed = true;
  saveDb();
  broadcast('trial', trialStatus());
}
function requireMember(user) {
  if (!user || user.isGuest || user.isBot || !user.cmUsername || user.isDirectoryOnly) {
    const e = new Error('REGISTER_REQUIRED'); e.status = 403; throw e;
  }
  if ((db.settings.bannedCmUsers || []).includes(user.cmUsername)) {
    const e = new Error('CM_USER_BANNED'); e.status = 403; throw e;
  }
}

// ---------- moderation & admin ----------
function moderateText(text) {
  const s = String(text || '');
  if (!s.trim()) return null;
  for (const rule of MODERATION_RULES) {
    if (rule.patterns.some(re => re.test(s))) return { category: rule.category, labelZh: rule.zh, labelEn: rule.en };
  }
  for (const word of db.settings.blockedWords || []) {
    if (word && s.toLowerCase().includes(String(word).toLowerCase())) {
      return { category: 'custom', labelZh: '禁用词', labelEn: 'Blocked term' };
    }
  }
  return null;
}
function isAdmin(user) {
  if (!user || user.isGuest || user.isBot || !user.cmUsername || user.isDirectoryOnly) return false;
  if ((db.settings.bannedCmUsers || []).includes(user.cmUsername)) return false;
  if (db.settings.adminIds.includes(user.id)) return true;
  if (process.env.ADMIN_USERNAME && user.cmUsername === process.env.ADMIN_USERNAME) return true;
  // First registered cm.66ai.biz account becomes the owner/admin automatically.
  if (db.settings.adminIds.length === 0) {
    const firstReal = db.users.find(u => !u.isGuest && !u.isBot && u.cmUsername && !u.isDirectoryOnly);
    if (firstReal && firstReal.id === user.id) {
      db.settings.adminIds.push(user.id);
      saveDb();
      return true;
    }
  }
  return false;
}
function requireAdmin(user) {
  requireMember(user);
  if (!isAdmin(user)) { const e = new Error('ADMIN_REQUIRED'); e.status = 403; throw e; }
}
function enforceModeration(user, text) {
  const hit = moderateText(text);
  if (!hit) return;
  // Guests have no cm.66ai.biz account, so block the content without account deletion.
  if (user && user.isGuest) {
    const e = new Error('MODERATION_BLOCKED');
    e.status = 403; e.hit = hit; e.violations = 1;
    throw e;
  }
  const violations = (user.violations || 0) + 1;
  user.violations = violations;
  db.auditLog.push({
    id: uid('log'), userId: user.id, username: user.username, displayName: user.displayName,
    category: hit.category, labelZh: hit.labelZh, labelEn: hit.labelEn,
    violations, action: violations >= MAX_VIOLATIONS ? 'user_deleted' : 'blocked',
    createdAt: now()
  });
  if (db.auditLog.length > 500) db.auditLog.splice(0, db.auditLog.length - 500);
  if (violations >= MAX_VIOLATIONS) {
    deleteUserCascade(user.id);
    const e = new Error('USER_DELETED');
    e.status = 403;
    e.hit = hit;
    e.violations = violations;
    throw e;
  }
  const e = new Error('MODERATION_BLOCKED');
  e.status = 403;
  e.hit = hit;
  e.violations = violations;
  throw e;
}
function deleteUserCascade(userId) {
  const removed = db.users.find(u => u.id === userId);
  if (removed && removed.cmUsername) {
    // Persist the ban against the cm.66ai.biz username so re-login with the same account is blocked.
    if (!db.settings.bannedCmUsers.includes(removed.cmUsername)) db.settings.bannedCmUsers.push(removed.cmUsername);
    db.users = db.users.filter(u => !(u.cmUsername === removed.cmUsername && u.isDirectoryOnly));
  }
  db.users = db.users.filter(u => u.id !== userId);
  db.friendships = db.friendships.filter(f => f.requesterId !== userId && f.targetId !== userId);
  db.posts = db.posts.filter(p => p.authorId !== userId);
  for (const p of db.posts) {
    p.comments = (p.comments || []).filter(c => c.userId !== userId);
    p.likes = (p.likes || []).filter(id => id !== userId);
  }
  db.rooms = db.rooms.filter(r => {
    if (r.type === 'direct') return !(r.memberIds || []).includes(userId);
    if (Array.isArray(r.memberIds)) {
      r.memberIds = r.memberIds.filter(id => id !== userId);
      if (r.memberIds.length === 0) return false;
    }
    return true;
  });
  db.settings.adminIds = db.settings.adminIds.filter(id => id !== userId);
  saveDb();
  dropUserConnections(userId);
  broadcast('social', { type: 'user_deleted', userId });
}

// ---------- SSE ----------
const sseClients = new Map(); // res -> userId
function broadcast(event, data) {
  const packet = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, ownerId] of sseClients) {
    try { res.write(packet); } catch { sseClients.delete(res); }
  }
}
function dropUserConnections(userId) {
  for (const [res, id] of sseClients) {
    if (id === userId) { try { res.end(); } catch {} sseClients.delete(res); }
  }
}
setInterval(() => {
  for (const res of sseClients.keys()) {
    try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
  }
}, 20000).unref();

// ---------- HTTP helpers ----------
function send(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    ...extraHeaders
  });
  res.end(body);
}
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('BAD_JSON')); }
    });
    req.on('error', reject);
  });
}

// ---------- compliance guardrail ----------
const FORBIDDEN_PROVIDERS = [
  'wechat-protocol', 'weixin-protocol', 'wechat-private', 'weixin-private',
  'wechat-hook', 'wechat-inject', 'wechat-dll', 'itchat-web', 'private-protocol-bridge'
];
function assertCompliant(body) {
  const candidates = [body.provider, body.adapter, body.bridge, body.protocol].filter(Boolean).map(v => String(v).toLowerCase());
  if (candidates.some(c => FORBIDDEN_PROVIDERS.some(f => c.includes(f)))) {
    const err = new Error('COMPLIANCE_REJECTED'); err.status = 403; throw err;
  }
}

// ---------- AI responder ----------
function demoReply(text, lang) {
  const q = String(text || '').trim();
  const zh = lang === 'zh';
  if (/你好|hi|hello|hey/i.test(q)) {
    return zh
      ? '你好！我是 66AI 助手。当前使用本地演示回复；注册并登录 cm.66ai.biz 账号后，将自动为你开通专属 66ai 大模型接口。独立开源协议，不接入任何第三方私有聊天协议。'
      : 'Hello! I am 66AI Assistant. This is a local demo reply; after registering at cm.66ai.biz, your dedicated 66ai model key is provisioned automatically. Independent open protocol, no third-party private messaging protocols.';
  }
  if (/法律|侵权|合规|商标|legal|compliance|infringement|trademark/i.test(q)) {
    return zh
      ? '合规要点：本项目不使用微信/WeChat 的名称、图标、UI 或私有通信协议；不注入、不逆向、不模拟第三方客户端登录。账号体系使用官方 cm.66ai.biz（免手机注册），模型使用官方 api2.66ai.biz。详见 LEGAL.md。'
      : 'Compliance: no WeChat/Weixin trademarks, assets, or private protocols; no injection or client impersonation. Accounts use official cm.66ai.biz (no phone), models use api2.66ai.biz. See LEGAL.md.';
  }
  if (/注册|账号|试用|同步|register|account|trial|sync/i.test(q)) {
    return zh
      ? '本工具的账号全部同步自 cm.66ai.biz：点击左下角头像用同一用户名 + 密码登录，无需手机号；注册与充值统一在 cm.66ai.biz/pay，积分、套餐与 66ai 专属 Key 自动同步，按你自己账号的积分计费。未注册访客仅可免费测试一次，且不生成聊天账号。'
      : 'All chat accounts sync from cm.66ai.biz: click your profile at bottom-left and log in with the same username + password, no phone. Register and top up at cm.66ai.biz/pay; points, plan and your dedicated 66ai key sync automatically and usage is billed to your own points. Unregistered guests get ONE free test without creating an account.';
  }
  return zh
    ? `已收到：「${q.slice(0, 120)}」\n\n当前为本地演示回复。注册并充值请前往 cm.66ai.biz/pay，登录后自动接入你的专属 66ai 大模型并按积分计费。`
    : `Received: "${q.slice(0, 120)}"\n\nThis is a local demo reply. Register / top up at cm.66ai.biz/pay to connect your dedicated 66ai model, billed to your own points.`;
}

function cleanUpstreamError(raw) {
  return String(raw || '').replace(/<[^>]*>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 140) || 'upstream error';
}

async function callUpstreamAI(body, headers, user) {
  const base = String(headers['x-ai-base'] || cm.API_BASE).trim().replace(/\/+$/, '');
  const isOfficial = base.includes('66ai.biz');
  const isGuest = !!(user && user.isGuest);
  const customKey = String(headers['x-ai-key'] || '').trim();
  // Logged-in users always pay from their own cm.66ai.biz points via their dedicated key.
  // The owner fallback key is used ONLY for the single unregistered guest test.
  let key = customKey || (user && !isGuest ? String(user.apiKey || '').trim() : '');
  if (!key && isGuest && isOfficial) key = DEFAULT_AI_KEY;
  const primaryModel = String(headers['x-ai-model'] || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  if (!key) {
    if (user && !isGuest && isOfficial) {
      return {
        text: '尚未获取到你的 66AI 积分额度，或该账号积分已用尽。请前往 cm.66ai.biz/pay 注册/充值后再试。\nNo 66AI credits available for this account — register or top up at cm.66ai.biz/pay.',
        mode: 'fallback'
      };
    }
    return { text: demoReply(body.text, body.lang), mode: 'demo' };
  }
  let target;
  try {
    target = new URL(`${base}/chat/completions`);
    if (!['http:', 'https:'].includes(target.protocol)) throw new Error('bad protocol');
  } catch {
    const e = new Error('INVALID_AI_ENDPOINT'); e.status = 400; throw e;
  }
  const knowledge = (db.knowledge || []).filter(k => k.enabled !== false)
    .map(k => `【${k.title}】\n${k.content}`).join('\n\n').slice(0, 6000);
  const adminPrompt = String(db.settings?.aiControl?.systemPrompt || '').trim().slice(0, 2000);
  const clientPrompt = String(headers['x-ai-system'] || 'You are 66AI Assistant, a helpful bilingual assistant. Reply in the user\'s language.');
  const basePrompt = adminPrompt || clientPrompt;
  const systemContent = (knowledge
    ? '你是 66AI Chat 的官方 AI 助手。请优先依据以下产品知识与介绍回答；知识库未覆盖的内容请如实说明，不要编造功能、价格或承诺。\nYou are the official 66AI Chat assistant. Answer primarily from the product knowledge below; if it does not cover a question, say so honestly instead of inventing features, prices or promises.\n\n--- PRODUCT KNOWLEDGE ---\n'
      + knowledge + '\n--- END KNOWLEDGE ---\n\n'
    : '') + basePrompt;
  const messages = [
    { role: 'system', content: systemContent.slice(0, 9000) },
    ...(Array.isArray(body.history) ? body.history.slice(-20) : []),
    { role: 'user', content: String(body.text || '').slice(0, 8000) }
  ];
  const fallbackModel = isOfficial
    ? (primaryModel === DEFAULT_MODEL ? '66ai' : DEFAULT_MODEL)
    : null;
  // Retry transient Cloudflare 524/502/503/504 once with the backup model.
  // Capped at 2 x 45s so a hung upstream never locks the composer for minutes.
  // In the dedicated AI chat view, keep the exact model the user selected.
  const strictModel = String(headers['x-ai-strict-model'] || '') === '1';
  const attempts = strictModel
    ? [primaryModel, primaryModel]
    : [primaryModel, ...(fallbackModel ? [fallbackModel] : [primaryModel])];
  const RETRYABLE = new Set([408, 429, 502, 503, 504, 524]);
  let lastStatus = '';
  for (let i = 0; i < attempts.length; i++) {
    const model = attempts[i];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const r = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, temperature: 0.7, stream: false }),
        signal: controller.signal
      });
      if (r.ok) {
        const json = await r.json();
        const text = json?.choices?.[0]?.message?.content;
        if (typeof text === 'string' && text.trim()) return { text, mode: 'live', model };
        lastStatus = 'empty response';
        continue;
      }
      const detail = cleanUpstreamError(await r.text());
      lastStatus = `HTTP ${r.status} ${detail}`;
      if (RETRYABLE.has(r.status) || r.status >= 500) {
        if (i + 1 < attempts.length) continue;
        break;
      }
      const hint = r.status === 401 || r.status === 402 || r.status === 403
        ? '积分不足或额度未开通，请前往 cm.66ai.biz/pay 充值后按积分继续使用。\nInsufficient credits — top up at cm.66ai.biz/pay to continue (usage billed to your own points).'
        : '请求被上游拒绝，请检查模型名称与参数。\nUpstream rejected the request; check model name and parameters.';
      return { text: `[66AI ${lastStatus}]\n\n${hint}`, mode: 'fallback' };
    } catch (err) {
      lastStatus = err.name === 'AbortError' ? 'timeout (45s)' : err.message;
    } finally {
      clearTimeout(timer);
    }
  }
  const hint = '66AI 上游队列繁忙或暂时超时（已自动重试主/备用模型）。请稍后再发一次，或在「设置 → 模型名称」切换 `66ai` / `z-ai/glm-5.3-flash`。\nThe 66AI upstream is busy or timed out (primary & backup models retried). Please retry shortly or switch model in Settings.';
  return { text: `[66AI ${lastStatus}]\n\n${hint}`, mode: 'fallback' };
}

// ---------- router ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function serveFile(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR)) && !resolved.startsWith(path.resolve(UPLOAD_DIR))) {
    return send(res, 403, { error: 'FORBIDDEN' });
  }
  fs.readFile(resolved, (err, data) => {
    if (err) return send(res, 404, { error: 'NOT_FOUND' });
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(data);
  });
}

function cmSyncInfo() {
  const directoryCount = db.users.filter(u => u.cmUsername && !u.isBot && !u.isGuest).length;
  return {
    singleSource: true,
    baseUrl: cm.CM_BASE,
    lastSyncAt: db.cmSync.lastSyncAt || 0,
    lastCount: db.cmSync.lastCount || 0,
    directoryUrl: db.cmSync.directoryUrl || '',
    directoryEnabled: !!cm.safeDirectoryUrl(''),
    directoryCount
  };
}

// Refresh the cm.66ai.biz profile/points/key for a logged-in user.
// Returns false when the cm session is no longer valid.
async function refreshCmUser(user, force = false) {
  if (!user || user.isGuest || user.isBot || !user.cmSession) return true;
  if (!force && user.lastSyncAt && now() - user.lastSyncAt < CM_SYNC_TTL) return true;
  const summary = await cm.getSummary(user.cmSession, 4000);
  if (summary && summary.ok === false) {
    user.cmSession = '';
    user.apiKey = '';
    user.summary = null;
    saveDb();
    return false;
  }
  const profile = cm.profileFromSummary(summary, user.cmUsername);
  if (profile) {
    user.summary = profile.raw;
    if (profile.displayName && !moderateText(profile.displayName)) user.displayName = profile.displayName.slice(0, 32);
  }
  if (!user.apiKey) {
    try { user.apiKey = (await cm.provisionApiKey(user.cmSession, user.cmUsername)) || ''; } catch {}
  }
  user.cmSynced = true;
  user.lastSyncAt = now();
  saveDb();
  return true;
}

function upsertCmUser(auth) {
  const uname = String(auth.username || '').trim();
  if ((db.settings.bannedCmUsers || []).includes(uname)) {
    const e = new Error('CM_USER_BANNED'); e.status = 403; throw e;
  }
  const id = cmUserId(uname);
  let user = db.users.find(u => u.cmUsername === uname) || db.users.find(u => u.id === id) ||
    db.users.find(u => !u.isBot && !u.isGuest && u.username === uname);
  if (!user) {
    user = {
      id, username: uname, displayName: uname,
      passwordHash: null, salt: null, isBot: false, isGuest: false,
      cmUsername: uname, cmSynced: true, isDirectoryOnly: false, createdAt: now()
    };
    db.users.push(user);
  }
  const profile = cm.profileFromSummary(auth.summary, uname);
  user.username = uname;
  user.cmUsername = uname;
  user.cmSynced = true;
  user.isDirectoryOnly = false;
  user.isGuest = false;
  user.cmSession = auth.cmSession;
  user.apiKey = auth.apiKey || '';
  user.summary = auth.summary || null;
  if (profile && profile.displayName && !moderateText(profile.displayName)) {
    user.displayName = profile.displayName.slice(0, 32);
  } else if (user.isDirectoryOnly || user.displayName === user.id) {
    user.displayName = uname;
  }
  user.lastSyncAt = now();
  saveDb();
  broadcast('users', { users: db.users.map(publicUser) });
  return user;
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  let m;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && p === '/api/health') {
    return send(res, 200, { ok: true, name: '66AI Chat', version: VERSION, protocol: '66ai-open-protocol/1' });
  }

  if (req.method === 'GET' && p === '/api/config') {
    const cat = await cm.listModels();
    const officialModels = cat.models;
    return send(res, 200, {
      name: '66AI Chat', version: VERSION, protocol: '66ai-open-protocol/1',
      languages: ['zh', 'en'], defaultLanguage: 'zh',
      model: DEFAULT_MODEL, aiBase: cm.API_BASE, hasDefaultKey: !!DEFAULT_AI_KEY,
      models: officialModels, modelLabels: cat.labels || {}, modelSource: cat.source,
      cm: Object.assign({ registerUrl: `${cm.CM_BASE}/pay`, payUrl: `${cm.CM_BASE}/pay`, noPhone: true }, cmSyncInfo()),
      aiPresets: [
        { id: '66ai', label: '66AI 全部官方模型 / Official 66AI (All Models)', baseUrl: cm.API_BASE, model: DEFAULT_MODEL, models: officialModels.slice() },
        { id: '66ai-deep', label: '66AI 综合模型 / Official 66AI (Deep)', baseUrl: cm.API_BASE, model: '66ai', models: officialModels.slice() },
        { id: 'openai', label: 'OpenAI Compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'] },
        { id: 'local', label: 'Local / Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.1', models: ['llama3.1', 'qwen2.5'] }
      ],
      compliance: { independentProtocol: true, noThirdPartyAccountLogin: true, noClientInjection: true }
    });
  }

  if (req.method === 'GET' && p === '/api/models') {
    const cat = await cm.listModels(url.searchParams.get('refresh') === '1');
    return send(res, 200, { models: cat.models, labels: cat.labels || {}, source: cat.source });
  }

  if (req.method === 'GET' && p === '/api/auth/status') {
    return send(res, 200, {
      trial: trialStatus(),
      cm: Object.assign({ registerUrl: `${cm.CM_BASE}/pay`, payUrl: `${cm.CM_BASE}/pay`, noPhone: true }, cmSyncInfo())
    });
  }

  // ----- account auth via official cm.66ai.biz (single source of truth, no phone) -----
  if ((p === '/api/auth/register' || p === '/api/auth/login' || p === '/api/auth/cm/register' || p === '/api/auth/cm/login') && req.method === 'POST') {
    const body = await readBody(req);
    assertCompliant(body);
    const uname = String(body.username || '').trim();
    if ((db.settings.bannedCmUsers || []).includes(uname)) {
      return send(res, 403, { error: 'CM_USER_BANNED' });
    }
    const mode = p.endsWith('/register') ? 'register' : 'login';
    const auth = await cm.authenticate(mode, body.username, body.password);
    const user = upsertCmUser(auth);
    return send(res, 200, {
      token: issueToken(user), user: publicUser(user),
      summary: auth.summary,
      points: (auth.summary && auth.summary.points) || null,
      hasOwnKey: !!auth.apiKey,
      cmSync: cmSyncInfo()
    });
  }

  // ----- ephemeral one-test guest (never stored in the user directory) -----
  if (req.method === 'POST' && p === '/api/auth/guest') {
    const body = await readBody(req);
    assertCompliant(body);
    const trial = trialStatus();
    if (!trial.allowed) {
      const e = new Error('TRIAL_EXPIRED'); e.status = 403; throw e;
    }
    if (!db.trialStartedAt) db.trialStartedAt = now();
    const displayName = String(body.displayName || 'Guest').trim().slice(0, 32) || 'Guest';
    if (moderateText(displayName)) return send(res, 400, { error: 'MODERATION_BLOCKED' });
    const guest = { id: '__guest__', username: 'guest', displayName, isGuest: true, isBot: false, cmUsername: null };
    return send(res, 200, { token: issueGuestToken(), user: publicUser(guest), trial: trialStatus() });
  }

  const user = findUserByToken(req); // may be null for unauthenticated routes below
  if (p.startsWith('/api/')) assertGuestAllowed(user);

  // ----- dedicated AI assistant conversations (continuous prompt chat, model switches immediately) -----
  function aiSessionView(s, full) {
    const out = { id: s.id, title: s.title, model: s.model, createdAt: s.createdAt, updatedAt: s.updatedAt };
    if (full) out.messages = (s.messages || []).slice(-60);
    return out;
  }
  function trimAiSessions() {
    const mine = db.aiSessions.filter(s => s.userId === user.id).sort((a, b) => b.updatedAt - a.updatedAt);
    const keep = user.isGuest ? 1 : 40;
    for (const extra of mine.slice(keep)) {
      db.aiSessions = db.aiSessions.filter(s => s.id !== extra.id);
    }
  }
  function newAiSession(model, title) {
    const s = {
      id: uid('ais'), userId: user.id, title: String(title || '新对话 / New chat').slice(0, 48),
      model: String(model || DEFAULT_MODEL).slice(0, 120),
      messages: [], createdAt: now(), updatedAt: now()
    };
    db.aiSessions.unshift(s);
    trimAiSessions();
    saveDb();
    return s;
  }
  if (p === '/api/ai/sessions' && req.method === 'GET') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    const list = db.aiSessions.filter(s => s.userId === user.id).sort((a, b) => b.updatedAt - a.updatedAt);
    return send(res, 200, { sessions: list.map(s => aiSessionView(s, false)) });
  }
  if (p === '/api/ai/sessions' && req.method === 'POST') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    const body = await readBody(req);
    assertCompliant(body);
    return send(res, 201, { session: aiSessionView(newAiSession(body.model || req.headers['x-ai-model'] || DEFAULT_MODEL, body.title), true) });
  }
  if ((m = p.match(/^\/api\/ai\/sessions\/([^/]+)$/)) && req.method === 'GET') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    const s = db.aiSessions.find(x => x.id === m[1] && x.userId === user.id);
    if (!s) return send(res, 404, { error: 'SESSION_NOT_FOUND' });
    return send(res, 200, { session: aiSessionView(s, true) });
  }
  if ((m = p.match(/^\/api\/ai\/sessions\/([^/]+)$/)) && req.method === 'DELETE') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    db.aiSessions = db.aiSessions.filter(x => !(x.id === m[1] && x.userId === user.id));
    saveDb();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/ai/chat' && req.method === 'POST') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    const body = await readBody(req);
    assertCompliant(body);
    const text = String(body.text || '').slice(0, 8000);
    if (!text.trim()) return send(res, 400, { error: 'EMPTY_MESSAGE' });
    enforceModeration(user, text);
    const model = String(body.model || req.headers['x-ai-model'] || DEFAULT_MODEL).trim().slice(0, 120) || DEFAULT_MODEL;
    let s = body.sessionId ? db.aiSessions.find(x => x.id === body.sessionId && x.userId === user.id) : null;
    if (!s) s = newAiSession(model, text);
    if (s.messages.length === 0) s.title = text.slice(0, 48);
    s.model = model;
    const history = (s.messages || []).slice(-20).map(msg => ({ role: msg.role, content: msg.content }));
    const aiHeaders = Object.assign({}, req.headers, { 'x-ai-model': model, 'x-ai-strict-model': '1' });
    if (user.isGuest) consumeGuestTrial();
    const reply = await callUpstreamAI({ text, lang: body.lang, history }, aiHeaders, user);
    const userMessage = { role: 'user', content: text, createdAt: now() };
    const aiMessage = { role: 'assistant', content: reply.text, model: reply.model || model, mode: reply.mode, createdAt: now() };
    s.messages.push(userMessage, aiMessage);
    if (s.messages.length > 100) s.messages.splice(0, s.messages.length - 100);
    s.updatedAt = now();
    saveDb();
    return send(res, 200, {
      session: aiSessionView(s, true), userMessage, reply: aiMessage,
      model: reply.model || model, trial: trialStatus()
    });
  }

  if (req.method === 'GET' && p === '/api/me') {
    if (!user) return send(res, 401, { error: 'CM_SESSION_EXPIRED' });
    const ok = await refreshCmUser(user, url.searchParams.get('refresh') === '1');
    if (!ok) return send(res, 401, { error: 'CM_SESSION_EXPIRED' });
    if (user.isGuest) return send(res, 200, { user: publicUser(user), trial: trialStatus(), cmSync: cmSyncInfo() });
    return send(res, 200, {
      user: publicUser(user), trial: trialStatus(),
      summary: user.summary || null,
      points: (user.summary && user.summary.points) || null,
      hasOwnKey: !!user.apiKey,
      cmSync: cmSyncInfo()
    });
  }

  // Profile is owned by cm.66ai.biz — this endpoint triggers a live sync instead of arbitrary renaming.
  if (req.method === 'PATCH' && p === '/api/me') {
    if (!user) return send(res, 401, { error: 'CM_SESSION_EXPIRED' });
    const body = await readBody(req);
    assertCompliant(body);
    if (user.isGuest) return send(res, 403, { error: 'REGISTER_REQUIRED' });
    const ok = await refreshCmUser(user, true);
    if (!ok) return send(res, 401, { error: 'CM_SESSION_EXPIRED' });
    if (!user.cmSession && body.displayName) {
      const name = String(body.displayName).trim().slice(0, 32);
      enforceModeration(user, name);
      user.displayName = name || user.displayName;
    }
    saveDb();
    broadcast('users', { users: db.users.map(publicUser) });
    return send(res, 200, {
      user: publicUser(user), trial: trialStatus(),
      summary: user.summary || null, points: (user.summary && user.summary.points) || null,
      synced: true, cmSync: cmSyncInfo()
    });
  }

  if (req.method === 'GET' && p === '/api/events') {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ user: publicUser(user) })}\n\n`);
    sseClients.set(res, user.id);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // All remaining /api routes require auth
  if (p.startsWith('/api/')) {
    if (!user) return send(res, 401, { error: 'UNAUTHORIZED' });

    if (p === '/api/rooms' && req.method === 'GET') {
      const rooms = db.rooms.filter(r => canSeeRoom(r, user)).map(r => roomView(r, user));
      const friends = db.friendships.filter(f => f.status === 'accepted' &&
        (f.requesterId === user.id || f.targetId === user.id))
        .map(f => db.users.find(u => u.id === (f.requesterId === user.id ? f.targetId : f.requesterId)))
        .filter(Boolean).map(publicUser);
      const friendRequests = db.friendships.filter(f => f.status === 'pending' &&
        (f.requesterId === user.id || f.targetId === user.id)).map(requestView);
      return send(res, 200, {
        rooms, users: db.users.filter(u => !(u.cmUsername && (db.settings.bannedCmUsers || []).includes(u.cmUsername))).map(publicUser),
        cmSync: cmSyncInfo(), trial: trialStatus(),
        friends, friendRequests,
        postCounts: {
          friends: db.posts.filter(p => p.scope === 'friends' && canSeePost(p, user)).length,
          public: db.posts.filter(p => p.scope === 'public').length
        }
      });
    }

    if (p === '/api/rooms' && req.method === 'POST') {
      const body = await readBody(req);
      assertCompliant(body);
      const name = String(body.name || '').trim().slice(0, 48);
      if (!name) return send(res, 400, { error: 'INVALID_NAME' });
      enforceModeration(user, [name, body.nameZh || '', body.topic || ''].join(' '));
      let memberIds = null;
      if (Array.isArray(body.memberIds)) {
        requireMember(user);
        memberIds = [...new Set([user.id, ...body.memberIds.filter(id =>
          typeof id === 'string' && id !== user.id && areFriends(user.id, id)
        )])].slice(0, 100);
      }
      const room = {
        id: uid('room'), name, nameZh: String(body.nameZh || name).trim().slice(0, 48),
        topic: String(body.topic || '').trim().slice(0, 120),
        type: 'group', memberIds, ownerId: memberIds ? user.id : null,
        aiEnabled: !!body.aiEnabled, createdBy: user.id, createdAt: now()
      };
      db.rooms.push(room); saveDb();
      broadcast('room', { room });
      broadcast('social', { type: 'room_created', roomId: room.id });
      return send(res, 201, { room });
    }

    // ----- user search & friends -----
    if (p === '/api/users/search' && req.method === 'GET') {
      requireMember(user);
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 48);
      if (q.length < 1) return send(res, 200, { users: [] });
      const banned = db.settings.bannedCmUsers || [];
      const results = db.users.filter(u => !u.isBot && !u.isGuest && u.id !== user.id &&
        !(u.cmUsername && banned.includes(u.cmUsername)) &&
        (u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)))
        .sort((a, b) => Number(!!b.cmUsername && !b.isDirectoryOnly) - Number(!!a.cmUsername && !a.isDirectoryOnly))
        .slice(0, 30).map(u => {
          const f = friendshipBetween(user.id, u.id);
          const info = publicUser(u);
          info.relation = !f ? 'none' : f.status === 'accepted' ? 'friend'
            : f.requesterId === user.id ? 'outgoing' : 'incoming';
          info.requestId = f && f.status === 'pending' ? f.id : null;
          return info;
        });
      return send(res, 200, { users: results });
    }

    if (p === '/api/friends' && req.method === 'GET') {
      return send(res, 200, {
        friends: db.friendships.filter(f => f.status === 'accepted' &&
          (f.requesterId === user.id || f.targetId === user.id))
          .map(f => publicUser(db.users.find(u => u.id === (f.requesterId === user.id ? f.targetId : f.requesterId))))
          .filter(Boolean)
      });
    }

    if (p === '/api/friends/requests' && req.method === 'GET') {
      requireMember(user);
      return send(res, 200, {
        requests: db.friendships.filter(f => f.status === 'pending' &&
          (f.requesterId === user.id || f.targetId === user.id)).map(requestView)
      });
    }

    if (p === '/api/friends/request' && req.method === 'POST') {
      requireMember(user);
      const body = await readBody(req);
      assertCompliant(body);
      const target = db.users.find(u => u.id === body.targetUserId);
      if (!target || target.isBot) return send(res, 404, { error: 'USER_NOT_FOUND' });
      if (target.id === user.id) return send(res, 400, { error: 'CANNOT_ADD_SELF' });
      const existing = friendshipBetween(user.id, target.id);
      if (existing) return send(res, 409, { error: existing.status === 'accepted' ? 'ALREADY_FRIENDS' : 'REQUEST_EXISTS' });
      enforceModeration(user, body.message || '');
      const reqObj = {
        id: uid('fr'), requesterId: user.id, targetId: target.id,
        status: 'pending', message: String(body.message || '').trim().slice(0, 140), createdAt: now()
      };
      db.friendships.push(reqObj); saveDb();
      broadcast('social', { type: 'friend_request', targetId: target.id, requestId: reqObj.id });
      return send(res, 201, { request: requestView(reqObj) });
    }

    if (p === '/api/friends/respond' && req.method === 'POST') {
      requireMember(user);
      const body = await readBody(req);
      assertCompliant(body);
      const f = db.friendships.find(x => x.id === body.requestId && x.status === 'pending');
      if (!f) return send(res, 404, { error: 'REQUEST_NOT_FOUND' });
      if (f.targetId !== user.id) return send(res, 403, { error: 'NOT_YOUR_REQUEST' });
      if (body.accept) {
        f.status = 'accepted'; f.acceptedAt = now();
        saveDb();
        broadcast('social', { type: 'friend_accepted', userIds: [f.requesterId, f.targetId] });
        return send(res, 200, { ok: true, status: 'accepted' });
      }
      db.friendships = db.friendships.filter(x => x.id !== f.id); saveDb();
      broadcast('social', { type: 'friend_declined', userIds: [f.requesterId, f.targetId] });
      return send(res, 200, { ok: true, status: 'declined' });
    }

    if ((m = p.match(/^\/api\/friends\/([^/]+)$/)) && req.method === 'DELETE') {
      requireMember(user);
      const otherId = m[1];
      const before = db.friendships.length;
      db.friendships = db.friendships.filter(f => f.status !== 'accepted' ||
        !((f.requesterId === user.id && f.targetId === otherId) || (f.requesterId === otherId && f.targetId === user.id)));
      if (db.friendships.length === before) return send(res, 404, { error: 'FRIEND_NOT_FOUND' });
      saveDb();
      broadcast('social', { type: 'friend_removed', userIds: [user.id, otherId] });
      return send(res, 200, { ok: true });
    }

    // ----- direct chat & group membership -----
    if (p === '/api/rooms/direct' && req.method === 'POST') {
      requireMember(user);
      const body = await readBody(req);
      assertCompliant(body);
      const target = db.users.find(u => u.id === body.targetUserId);
      if (!target || target.isBot || target.id === user.id) return send(res, 400, { error: 'INVALID_TARGET' });
      if (!areFriends(user.id, target.id)) return send(res, 403, { error: 'NOT_FRIENDS' });
      const pair = [user.id, target.id].sort();
      let room = db.rooms.find(r => r.type === 'direct' && r.pairKey === pair.join(':'));
      if (!room) {
        room = {
          id: uid('room'), name: target.displayName, nameZh: target.displayName,
          topic: '@' + target.username, type: 'direct', pairKey: pair.join(':'),
          memberIds: pair, ownerId: null, aiEnabled: false, createdBy: user.id, createdAt: now()
        };
        db.rooms.push(room); saveDb();
        broadcast('social', { type: 'direct_created', userIds: pair });
      }
      return send(res, 200, { room: roomView(room, user) });
    }

    if ((m = p.match(/^\/api\/rooms\/([^/]+)\/members$/)) && req.method === 'POST') {
      requireMember(user);
      const room = db.rooms.find(r => r.id === m[1]);
      if (!room || room.type !== 'group' || !Array.isArray(room.memberIds)) return send(res, 404, { error: 'GROUP_NOT_FOUND' });
      if (!room.memberIds.includes(user.id) && room.ownerId !== user.id) return send(res, 403, { error: 'NOT_GROUP_MEMBER' });
      const body = await readBody(req);
      assertCompliant(body);
      const invitee = db.users.find(u => u.id === body.userId);
      if (!invitee || invitee.isBot) return send(res, 404, { error: 'USER_NOT_FOUND' });
      if (!areFriends(user.id, invitee.id) && !areFriends(room.ownerId, invitee.id)) return send(res, 403, { error: 'NOT_FRIENDS' });
      if (!room.memberIds.includes(invitee.id)) {
        room.memberIds.push(invitee.id); saveDb();
        broadcast('room', { room });
        broadcast('social', { type: 'group_member_added', roomId: room.id, userId: invitee.id });
      }
      return send(res, 200, { room });
    }

    if ((m = p.match(/^\/api\/rooms\/([^/]+)\/members\/([^/]+)$/)) && req.method === 'DELETE') {
      requireMember(user);
      const room = db.rooms.find(r => r.id === m[1]);
      if (!room || room.type !== 'group' || !Array.isArray(room.memberIds)) return send(res, 404, { error: 'GROUP_NOT_FOUND' });
      const targetId = m[2];
      if (targetId !== user.id && room.ownerId !== user.id) return send(res, 403, { error: 'FORBIDDEN' });
      if (targetId === room.ownerId) return send(res, 400, { error: 'OWNER_CANNOT_LEAVE' });
      room.memberIds = room.memberIds.filter(id => id !== targetId); saveDb();
      broadcast('room', { room });
      broadcast('social', { type: 'group_member_removed', roomId: room.id, userId: targetId });
      return send(res, 200, { room });
    }

    // ----- moments (friends-only / public) -----
    if (p === '/api/posts' && req.method === 'GET') {
      const scope = String(url.searchParams.get('scope') || 'all');
      const posts = db.posts.filter(post => {
        if (!canSeePost(post, user)) return false;
        if (scope === 'friends') return post.scope === 'friends';
        if (scope === 'public') return post.scope === 'public';
        return true;
      }).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(post => publicPost(post, user));
      return send(res, 200, { posts });
    }

    if (p === '/api/posts' && req.method === 'POST') {
      requireMember(user);
      const body = await readBody(req);
      assertCompliant(body);
      const text = String(body.text || '').trim().slice(0, 2000);
      if (!text && !body.attachment) return send(res, 400, { error: 'EMPTY_POST' });
      enforceModeration(user, [text, body.attachment?.name || ''].join(' '));
      const scope = body.scope === 'public' ? 'public' : 'friends';
      const post = {
        id: uid('post'), authorId: user.id, scope, text,
        attachment: body.attachment || null, likes: [], comments: [], createdAt: now()
      };
      db.posts.push(post);
      if (db.posts.length > 2000) db.posts.splice(0, db.posts.length - 2000);
      saveDb();
      broadcast('social', { type: 'post_created', postId: post.id, scope });
      return send(res, 201, { post: publicPost(post, user) });
    }

    if ((m = p.match(/^\/api\/posts\/([^/]+)$/)) && req.method === 'DELETE') {
      requireMember(user);
      const post = db.posts.find(x => x.id === m[1]);
      if (!post) return send(res, 404, { error: 'POST_NOT_FOUND' });
      if (post.authorId !== user.id) return send(res, 403, { error: 'NOT_YOUR_POST' });
      db.posts = db.posts.filter(x => x.id !== post.id); saveDb();
      broadcast('social', { type: 'post_deleted', postId: post.id });
      return send(res, 200, { ok: true });
    }

    if ((m = p.match(/^\/api\/posts\/([^/]+)\/like$/)) && req.method === 'POST') {
      requireMember(user);
      const post = db.posts.find(x => x.id === m[1]);
      if (!post || !canSeePost(post, user)) return send(res, 404, { error: 'POST_NOT_FOUND' });
      if (!Array.isArray(post.likes)) post.likes = [];
      const i = post.likes.indexOf(user.id);
      if (i >= 0) post.likes.splice(i, 1); else post.likes.push(user.id);
      saveDb();
      broadcast('social', { type: 'post_liked', postId: post.id });
      return send(res, 200, { post: publicPost(post, user) });
    }

    if ((m = p.match(/^\/api\/posts\/([^/]+)\/comments$/)) && req.method === 'POST') {
      requireMember(user);
      const post = db.posts.find(x => x.id === m[1]);
      if (!post || !canSeePost(post, user)) return send(res, 404, { error: 'POST_NOT_FOUND' });
      const body = await readBody(req);
      assertCompliant(body);
      const text = String(body.text || '').trim().slice(0, 500);
      if (!text) return send(res, 400, { error: 'EMPTY_COMMENT' });
      enforceModeration(user, text);
      if (!Array.isArray(post.comments)) post.comments = [];
      post.comments.push({ id: uid('cmt'), userId: user.id, author: user.displayName, text, createdAt: now() });
      if (post.comments.length > 100) post.comments.splice(0, post.comments.length - 100);
      saveDb();
      broadcast('social', { type: 'post_commented', postId: post.id });
      return send(res, 201, { post: publicPost(post, user) });
    }

    if ((m = p.match(/^\/api\/rooms\/([^/]+)$/)) && req.method === 'PATCH') {
      const room = db.rooms.find(r => r.id === m[1]);
      if (!canSeeRoom(room, user)) return send(res, 404, { error: 'ROOM_NOT_FOUND' });
      if (Array.isArray(room.memberIds) && room.ownerId !== user.id) return send(res, 403, { error: 'FORBIDDEN' });
      const body = await readBody(req);
      assertCompliant(body);
      enforceModeration(user, [body.name || '', body.topic || ''].join(' '));
      if (typeof body.aiEnabled === 'boolean') room.aiEnabled = body.aiEnabled;
      if (body.name) room.name = String(body.name).trim().slice(0, 48);
      if (body.topic !== undefined) room.topic = String(body.topic).trim().slice(0, 120);
      saveDb();
      broadcast('room', { room });
      return send(res, 200, { room });
    }

    if ((m = p.match(/^\/api\/rooms\/([^/]+)\/messages$/)) && req.method === 'GET') {
      const roomId = m[1];
      if (!canSeeRoom(db.rooms.find(r => r.id === roomId), user)) return send(res, 404, { error: 'ROOM_NOT_FOUND' });
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 200), 1), 500);
      const messages = db.messages.filter(msg => msg.roomId === roomId).slice(-limit);
      return send(res, 200, { messages });
    }

    if ((m = p.match(/^\/api\/rooms\/([^/]+)\/messages$/)) && req.method === 'POST') {
      const roomId = m[1];
      const room = db.rooms.find(r => r.id === roomId);
      if (!canSeeRoom(room, user)) return send(res, 404, { error: 'ROOM_NOT_FOUND' });
      const body = await readBody(req);
      assertCompliant(body);
      const text = String(body.text || '').slice(0, 8000);
      if (!text.trim() && !body.attachment) return send(res, 400, { error: 'EMPTY_MESSAGE' });
      enforceModeration(user, text);
      const message = {
        id: uid('msg'), roomId, userId: user.id,
        author: user.displayName, role: 'user', kind: body.attachment ? 'file' : 'text',
        text, attachment: body.attachment || null, clientId: body.clientId || null, createdAt: now()
      };
      db.messages.push(message);
      if (db.messages.length > 10000) db.messages.splice(0, db.messages.length - 10000);
      saveDb();
      broadcast('message', { message });

      const aiHeaders = Object.assign({}, req.headers);
      const ctrl = db.settings.aiControl || {};
      const scope = ctrl.autoReplyScope || 'public';
      const autoAllowed = !!ctrl.autoReply && !body.attachment && !body.ai &&
        (scope === 'all' || (scope === 'groups' && !!room.memberIds) || (scope === 'public' && !room.memberIds));
      const deliverAiReply = async () => {
        const history = db.messages.filter(msg => msg.roomId === roomId && msg.kind === 'text')
          .slice(-12).map(msg => ({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: msg.text }));
        const reply = await callUpstreamAI({ text, lang: body.lang, history }, aiHeaders, user);
        const aiUser = db.users.find(u => u.isBot);
        if (!aiUser || !db.rooms.some(r => r.id === roomId)) return;
        const aiMsg = {
          id: uid('msg'), roomId, userId: aiUser.id,
          author: aiUser.displayName, role: 'assistant', kind: 'text',
          text: reply.text, aiMode: reply.mode, replyTo: message.id, createdAt: now()
        };
        db.messages.push(aiMsg); saveDb();
        broadcast('message', { message: aiMsg });
      };
      if ((body.ai && !body.attachment) || autoAllowed) {
        // Unregistered guest gets exactly one AI test, persisted across restarts/browsers.
        if (user.isGuest) consumeGuestTrial();
      }
      if (body.ai && !body.attachment) {
        await deliverAiReply();
      } else if (autoAllowed) {
        void deliverAiReply().catch(() => {});
      }
      return send(res, 201, { message, trial: trialStatus() });
    }

    if (p === '/api/upload' && req.method === 'POST') {
      const body = await readBody(req, MAX_UPLOAD * 2);
      assertCompliant(body);
      const data = String(body.data || '');
      const buf = Buffer.from(data, 'base64');
      if (buf.length > MAX_UPLOAD || buf.length === 0) return send(res, 413, { error: 'FILE_TOO_LARGE' });
      const safeName = path.basename(String(body.name || 'file')).replace(/[^\w.\-一-龥]/g, '_').slice(0, 80);
      const fileId = `${uid('f')}_${safeName}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, fileId), buf);
      return send(res, 201, {
        attachment: {
          id: fileId, name: safeName, size: buf.length,
          mime: String(body.mime || 'application/octet-stream').slice(0, 80),
          url: `/uploads/${encodeURIComponent(fileId)}`
        }
      });
    }

    // ----- admin: knowledge base, AI control, broadcast, audit -----
    if (p === '/api/admin/overview' && req.method === 'GET') {
      requireMember(user);
      const admin = isAdmin(user);
      return send(res, 200, {
        isAdmin: admin,
        aiControl: db.settings.aiControl,
        blockedWords: db.settings.blockedWords,
        cmSync: cmSyncInfo(),
        knowledge: admin ? db.knowledge : db.knowledge.filter(k => k.enabled !== false),
        auditLog: admin ? db.auditLog.slice(-100).reverse() : [],
        rooms: db.rooms.filter(r => canSeeRoom(r, user)).map(r => roomView(r, user))
      });
    }

    // ----- admin: sync the cm.66ai.biz user directory into chat -----
    // Body: { usernames: ["alice", ...] } OR { url: "https://...66ai.biz/api/..." }
    // With no body, uses CM_USERS_SYNC_URL when configured by the owner.
    if (p === '/api/admin/sync-users' && req.method === 'POST') {
      requireAdmin(user);
      const body = await readBody(req);
      assertCompliant(body);
      const rawNames = Array.isArray(body.usernames) ? body.usernames
        : typeof body.usernames === 'string' ? body.usernames.split(/[\s,;，；\n]+/) : [];
      const urlStr = body.url ? cm.safeDirectoryUrl(body.url) : '';
      let remote = [];
      if (urlStr || (!rawNames.length && cm.safeDirectoryUrl(''))) {
        remote = await cm.fetchDirectory(urlStr || cm.safeDirectoryUrl(''));
      }
      const rows = [...rawNames.map(n => typeof n === 'string' ? { username: n.trim() } : n), ...remote];
      const banned = db.settings.bannedCmUsers || [];
      let synced = 0, activated = 0;
      for (const row of rows) {
        const uname = String(row && (row.username || row.cmUsername || '') || '').trim();
        if (!USERNAME_RE.test(uname) || banned.includes(uname) || moderateText(uname)) continue;
        const id = cmUserId(uname);
        let existing = db.users.find(u => u.cmUsername === uname || u.id === id);
        if (existing) {
          if (!existing.isDirectoryOnly) { activated++; continue; }
          existing.username = uname;
          existing.displayName = String(row.displayName || '').trim().slice(0, 32) || uname;
          existing.cmSynced = true;
          existing.isDirectoryOnly = false;
          synced++;
          continue;
        }
        db.users.push({
          id, username: uname, displayName: String(row.displayName || '').trim().slice(0, 32) || uname,
          cmUsername: uname, cmSynced: true, isDirectoryOnly: true,
          passwordHash: null, salt: null, isBot: false, isGuest: false, createdAt: now()
        });
        synced++;
      }
      db.cmSync = {
        lastSyncAt: now(), lastCount: synced, source: urlStr || remote.length ? 'url' : 'manual',
        directoryUrl: urlStr || cm.safeDirectoryUrl('')
      };
      saveDb();
      broadcast('users', { users: db.users.map(publicUser) });
      return send(res, 200, { synced, activated, total: cmSyncInfo().directoryCount, cmSync: cmSyncInfo() });
    }

    if (p === '/api/knowledge' && req.method === 'GET') {
      requireMember(user);
      const admin = isAdmin(user);
      return send(res, 200, { knowledge: admin ? db.knowledge : db.knowledge.filter(k => k.enabled !== false) });
    }

    if (p === '/api/knowledge' && req.method === 'POST') {
      requireAdmin(user);
      const body = await readBody(req);
      assertCompliant(body);
      const title = String(body.title || '').trim().slice(0, 80);
      const content = String(body.content || '').trim().slice(0, 6000);
      if (!title || !content) return send(res, 400, { error: 'EMPTY_KNOWLEDGE' });
      const entry = { id: uid('kb'), title, content, enabled: body.enabled !== false, createdAt: now() };
      db.knowledge.push(entry); saveDb();
      broadcast('social', { type: 'knowledge_updated' });
      return send(res, 201, { knowledge: entry });
    }

    if ((m = p.match(/^\/api\/knowledge\/([^/]+)$/)) && req.method === 'PATCH') {
      requireAdmin(user);
      const entry = db.knowledge.find(k => k.id === m[1]);
      if (!entry) return send(res, 404, { error: 'KNOWLEDGE_NOT_FOUND' });
      const body = await readBody(req);
      assertCompliant(body);
      if (body.title !== undefined) entry.title = String(body.title).trim().slice(0, 80) || entry.title;
      if (body.content !== undefined) entry.content = String(body.content).trim().slice(0, 6000);
      if (typeof body.enabled === 'boolean') entry.enabled = body.enabled;
      saveDb();
      broadcast('social', { type: 'knowledge_updated' });
      return send(res, 200, { knowledge: entry });
    }

    if ((m = p.match(/^\/api\/knowledge\/([^/]+)$/)) && req.method === 'DELETE') {
      requireAdmin(user);
      const before = db.knowledge.length;
      db.knowledge = db.knowledge.filter(k => k.id !== m[1]);
      if (db.knowledge.length === before) return send(res, 404, { error: 'KNOWLEDGE_NOT_FOUND' });
      saveDb();
      broadcast('social', { type: 'knowledge_updated' });
      return send(res, 200, { ok: true });
    }

    if (p === '/api/admin/settings' && req.method === 'PATCH') {
      requireAdmin(user);
      const body = await readBody(req);
      assertCompliant(body);
      const ctrl = db.settings.aiControl;
      if (typeof body.autoReply === 'boolean') ctrl.autoReply = body.autoReply;
      if (['public', 'groups', 'all'].includes(body.autoReplyScope)) ctrl.autoReplyScope = body.autoReplyScope;
      if (typeof body.systemPrompt === 'string') ctrl.systemPrompt = body.systemPrompt.trim().slice(0, 2000);
      if (Array.isArray(body.blockedWords)) {
        db.settings.blockedWords = body.blockedWords.map(w => String(w).trim().slice(0, 40)).filter(Boolean).slice(0, 200);
      }
      saveDb();
      broadcast('social', { type: 'settings_updated' });
      return send(res, 200, { aiControl: ctrl, blockedWords: db.settings.blockedWords });
    }

    if (p === '/api/admin/audit' && req.method === 'GET') {
      requireAdmin(user);
      return send(res, 200, { auditLog: db.auditLog.slice(-200).reverse() });
    }

    if (p === '/api/admin/broadcast' && req.method === 'POST') {
      requireAdmin(user);
      const body = await readBody(req);
      assertCompliant(body);
      let text = String(body.text || '').trim().slice(0, 3000);
      if (body.generate) {
        const prompt = String(body.prompt || '').trim().slice(0, 1000);
        if (!prompt) return send(res, 400, { error: 'EMPTY_PROMPT' });
        const out = await callUpstreamAI({ text: prompt, lang: body.lang }, Object.assign({}, req.headers), user);
        if (out.mode !== 'live') return send(res, 502, { error: 'AI_GENERATION_FAILED' });
        text = out.text.trim();
      }
      if (!text) return send(res, 400, { error: 'EMPTY_MESSAGE' });
      const hit = moderateText(text);
      if (hit) return send(res, 403, { error: 'MODERATION_BLOCKED', hit });
      const scope = body.scope || 'public';
      let targets = db.rooms.filter(r => canSeeRoom(r, user));
      if (scope === 'public') targets = targets.filter(r => !r.memberIds);
      else if (scope === 'selected') targets = targets.filter(r => (body.roomIds || []).includes(r.id));
      if (!targets.length) return send(res, 400, { error: 'NO_TARGET_ROOMS' });
      const aiUser = db.users.find(u => u.isBot);
      for (const r of targets) {
        const msg = {
          id: uid('msg'), roomId: r.id, userId: aiUser.id, author: aiUser.displayName,
          role: 'assistant', kind: 'text', text, aiMode: 'live', broadcast: true, createdAt: now()
        };
        db.messages.push(msg);
        broadcast('message', { message: msg });
      }
      db.auditLog.push({
        id: uid('log'), userId: user.id, username: user.username, displayName: user.displayName,
        category: 'broadcast', labelZh: 'AI 群发', labelEn: 'AI broadcast',
        violations: 0, action: 'sent', count: targets.length, createdAt: now()
      });
      saveDb();
      return send(res, 200, { sent: targets.length, text });
    }
  }

  // Static files
  if (req.method === 'GET') {
    if (p === '/LEGAL.md' || p === '/OPEN_PROTOCOL.md' || p === '/README.md' || p === '/LICENSE') {
      const doc = path.join(ROOT, p.slice(1));
      if (fs.existsSync(doc)) {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        return res.end(fs.readFileSync(doc));
      }
    }
    if (p.startsWith('/uploads/')) {
      const name = decodeURIComponent(p.slice('/uploads/'.length));
      return serveFile(res, path.join(UPLOAD_DIR, name));
    }
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    return serveFile(res, path.join(PUBLIC_DIR, rel));
  }
  return send(res, 404, { error: 'NOT_FOUND' });
}

const handler = (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  handle(req, res).catch(err => {
    if (res.headersSent) return res.end();
    const status = err.status || (err.message === 'BODY_TOO_LARGE' ? 413 : err.message === 'BAD_JSON' ? 400 : 500);
    const payload = { error: err.message || 'INTERNAL_ERROR' };
    if (err.hit) payload.hit = err.hit;
    if (err.violations) payload.violations = err.violations;
    send(res, status, payload);
  });
};
const server = http.createServer(handler);

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`66AI Chat running at http://${HOST}:${PORT}`);
    console.log('Independent open protocol · 66ai model · cm.66ai.biz accounts · data stored locally');
  });
  // Windows may resolve `localhost` to ::1 even when another app owns 0.0.0.0:PORT.
  // Mirror the loopback listener on IPv6 so both 127.0.0.1 and localhost work.
  if (HOST === '127.0.0.1') {
    const serverV6 = http.createServer(handler);
    serverV6.on('error', err => {
      if (err.code !== 'EADDRINUSE') console.error('IPv6 listener error:', err.message);
    });
    serverV6.listen(PORT, '::1');
  }
}

module.exports = {
  server, get db() { return db; }, defaultDb, signToken, verifyToken,
  demoReply, assertCompliant, trialStatus, upsertCmUser, cmUserId, cmSyncInfo, USERNAME_RE
};
