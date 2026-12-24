// Storage: one SQLite file (node:sqlite, built in) under DATA_DIR: the accounts and their sign-in sessions, the storytellers
// (projects), the questions, the stories, the links, the family and the books. The files of an answer live on disk
// (server/storage.js); only their object id is kept here.
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'

/** A new record id: 12 random bytes, URL safe. */
export const newId = () => randomBytes(12).toString('base64url')

const hashId = (sid) => createHash('sha256').update(String(sid)).digest('base64url')

// The schema, one entry per version. A database remembers its version in PRAGMA user_version; a start applies, in order,
// every migration it has not seen. Never edit an entry that has shipped: add a new one.
//
// `tokens` are the links of an email (only their SHA-256 is stored), `user_tokens` the ones of an account (confirm the
// address, a new password). `sends` counts the emails a person had sent to other people (the invitations), for a day.
// A story keeps the storyteller's own words in text_original; an organizer's light edit goes to text_edited.
const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password TEXT NOT NULL,
     language TEXT,
     tz TEXT,
     theme TEXT,
     verified_at INTEGER,
     organizer INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE user_tokens (
     hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX user_tokens_user ON user_tokens (user_id, kind);
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     data TEXT NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX sessions_expires ON sessions (expires_at);
   CREATE TABLE sends (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     at INTEGER NOT NULL
   );
   CREATE INDEX sends_user ON sends (user_id, at);
   CREATE TABLE projects (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     storyteller_name TEXT NOT NULL,
     relationship TEXT NOT NULL DEFAULT '',
     storyteller_email TEXT NOT NULL,
     language TEXT NOT NULL,
     timezone TEXT NOT NULL,
     cadence TEXT NOT NULL,
     cadence_day INTEGER NOT NULL DEFAULT 0,
     cadence_hour INTEGER NOT NULL DEFAULT 10,
     theme_pack TEXT NOT NULL,
     avoid_topics TEXT NOT NULL DEFAULT '[]',
     intro_note TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL,
     paused_by TEXT,
     large_text INTEGER NOT NULL DEFAULT 0,
     nudge INTEGER NOT NULL DEFAULT 0,
     notify TEXT NOT NULL DEFAULT 'instant',
     created_at INTEGER NOT NULL,
     confirmed_at INTEGER,
     next_prompt_at INTEGER,
     welcome_sent_at INTEGER,
     welcome_count INTEGER NOT NULL DEFAULT 0,
     digest_sent_at INTEGER,
     adaptive INTEGER NOT NULL DEFAULT 1,
     steering TEXT NOT NULL DEFAULT '',
     storage_full_at INTEGER,
     family_epoch INTEGER,
     qr_epoch INTEGER NOT NULL DEFAULT 1,
     memoriam_at INTEGER,
     suggestions_on INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX projects_owner ON projects (owner_id);
   CREATE INDEX projects_due ON projects (status, next_prompt_at);
   CREATE TABLE prompts (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     source TEXT NOT NULL,
     question_id TEXT,
     question TEXT NOT NULL,
     period_key TEXT NOT NULL,
     scheduled_at INTEGER,
     sent_at INTEGER,
     answered_at INTEGER,
     skipped_at INTEGER,
     remind_at INTEGER,
     nudged_at INTEGER,
     attempts INTEGER NOT NULL DEFAULT 0,
     topic_tag TEXT,
     note TEXT,
     UNIQUE (project_id, period_key)
   );
   CREATE TABLE stories (
     id TEXT PRIMARY KEY,
     prompt_id TEXT REFERENCES prompts(id) ON DELETE SET NULL,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     text_original TEXT NOT NULL,
     text_edited TEXT,
     chapter TEXT,
     decade TEXT,
     place TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     translation TEXT,
     translation_lang TEXT
   );
   CREATE INDEX stories_project ON stories (project_id, created_at);
   CREATE TABLE tokens (
     hash TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     prompt_id TEXT,
     created_at INTEGER NOT NULL,
     expires_at INTEGER,
     revoked_at INTEGER
   );
   CREATE INDEX tokens_project ON tokens (project_id, kind);
   CREATE TABLE drafts (
     prompt_id TEXT PRIMARY KEY REFERENCES prompts(id) ON DELETE CASCADE,
     text TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE media (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     prompt_id TEXT NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     object_id TEXT NOT NULL UNIQUE,
     content_type TEXT NOT NULL,
     size INTEGER NOT NULL,
     seconds INTEGER,
     status TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX media_prompt ON media (prompt_id, status);
   CREATE INDEX media_project ON media (project_id);
   CREATE TABLE storage_deletes (
     object_id TEXT PRIMARY KEY,
     first_at INTEGER NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE members (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     email TEXT NOT NULL,
     user_id TEXT,
     signup_user TEXT,
     invited_at INTEGER NOT NULL,
     accepted_at INTEGER,
     UNIQUE (project_id, email)
   );
   CREATE INDEX members_user ON members (user_id);
   CREATE TABLE notes (
     id TEXT PRIMARY KEY,
     story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     text TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL
   );
   CREATE INDEX notes_story ON notes (story_id, created_at);
   CREATE UNIQUE INDEX notes_one_love ON notes (story_id, member_id) WHERE kind = 'love';
   CREATE TABLE suggestions (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
     text TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'pending',
     created_at INTEGER NOT NULL
   );
   CREATE INDEX suggestions_project ON suggestions (project_id, status);
   CREATE TABLE books (
     project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
     title TEXT NOT NULL DEFAULT '',
     subtitle TEXT NOT NULL DEFAULT '',
     theme TEXT NOT NULL DEFAULT 'linen',
     cover_media TEXT,
     dedication TEXT NOT NULL DEFAULT '',
     chapter_order TEXT NOT NULL DEFAULT '[]',
     size TEXT NOT NULL DEFAULT 'a4',
     layout TEXT NOT NULL DEFAULT 'classic',
     photos INTEGER NOT NULL DEFAULT 1,
     qr INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL
   );`,
]

const PROJECT_FIELDS = ['storyteller_name','relationship','storyteller_email','language','timezone','cadence','cadence_day','cadence_hour','theme_pack','avoid_topics','intro_note','status','paused_by','large_text','nudge','notify','confirmed_at','next_prompt_at','welcome_sent_at','welcome_count','digest_sent_at','adaptive','steering','storage_full_at','family_epoch','qr_epoch','memoriam_at','suggestions_on']

export const SCHEMA_VERSION = MIGRATIONS.length

/** `file`: a path, or ':memory:' (tests). `now`: the clock (ms). */
export function openDb(file, { now = Date.now } = {}) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (version > MIGRATIONS.length) throw new Error(`the database is from a newer Heirloom (schema ${version}, this one knows ${MIGRATIONS.length})`)
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  const tx = (fn) => (...args) => {
    db.exec('BEGIN')
    try { const r = fn(...args); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  const q = {
    sessionPut: db.prepare('INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)'),
    sessionGet: db.prepare('SELECT data, expires_at FROM sessions WHERE id = ?'),
    sessionDel: db.prepare('DELETE FROM sessions WHERE id = ?'),
    sessionSet: db.prepare('UPDATE sessions SET data = ? WHERE id = ?'),
    sessionPurge: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    userNew: db.prepare('INSERT INTO users (id, email, name, password, language, tz, verified_at, organizer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    userGet: db.prepare('SELECT * FROM users WHERE id = ?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userAll: db.prepare('SELECT * FROM users ORDER BY created_at, id'),
    userCount: db.prepare('SELECT COUNT(*) AS n FROM users'),
    userVerify: db.prepare('UPDATE users SET verified_at = COALESCE(verified_at, ?) WHERE id = ?'),
    userDel: db.prepare('DELETE FROM users WHERE id = ?'),
    tokenUserNew: db.prepare('INSERT INTO user_tokens (hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)'),
    tokenUserGet: db.prepare('SELECT u.* FROM user_tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ? AND t.kind = ? AND t.expires_at >= ?'),
    tokenUserDel: db.prepare('DELETE FROM user_tokens WHERE hash = ?'),
    tokenUserKind: db.prepare('DELETE FROM user_tokens WHERE user_id = ? AND kind = ?'),
    tokenUserAll: db.prepare('DELETE FROM user_tokens WHERE user_id = ?'),
    tokenUserPurge: db.prepare('DELETE FROM user_tokens WHERE expires_at < ?'),
    sendNew: db.prepare('INSERT INTO sends (user_id, at) SELECT id, ? FROM users WHERE id = ?'),
    sendCount: db.prepare('SELECT COUNT(*) AS n FROM sends WHERE user_id = ? AND at > ?'),
    sendPurge: db.prepare('DELETE FROM sends WHERE at <= ?'),
    sendUndo: db.prepare('DELETE FROM sends WHERE rowid = (SELECT rowid FROM sends WHERE user_id = ? ORDER BY at DESC, rowid DESC LIMIT 1)'),
    // accounts whose address nobody confirmed, and that hold nothing
    userStale: db.prepare('DELETE FROM users WHERE verified_at IS NULL AND created_at < ? AND id NOT IN (SELECT owner_id FROM projects) AND id NOT IN (SELECT user_id FROM members WHERE user_id IS NOT NULL)'),
    projectNew: db.prepare("INSERT INTO projects (id, owner_id, storyteller_name, relationship, storyteller_email, language, timezone, cadence, cadence_day, cadence_hour, theme_pack, avoid_topics, intro_note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
    projectGet: db.prepare('SELECT * FROM projects WHERE id = ?'),
    projectsOf: db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM stories s WHERE s.project_id = p.id) AS story_count,
      (SELECT COALESCE(s.text_edited, s.text_original) FROM stories s WHERE s.project_id = p.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS last_story,
      (SELECT COUNT(*) FROM media m WHERE m.project_id = p.id AND m.status = 'ready' AND m.kind = 'audio') AS voice_count,
      (SELECT COUNT(*) FROM media m WHERE m.project_id = p.id AND m.status = 'ready' AND m.kind = 'photo') AS photo_count
      FROM projects p WHERE p.owner_id = ? ORDER BY p.created_at DESC, p.id`),
    storyCards: db.prepare(`SELECT s.*, pr.question AS question,
      (SELECT COUNT(*) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'audio') AS voices,
      (SELECT COALESCE(SUM(m.seconds), 0) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'audio') AS seconds,
      (SELECT COUNT(*) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'photo') AS photos
      FROM stories s LEFT JOIN prompts pr ON pr.id = s.prompt_id WHERE s.project_id = ? ORDER BY s.created_at, s.id`),
    projectCount: db.prepare('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ?'),
    projectDel: db.prepare('DELETE FROM projects WHERE id = ? AND owner_id = ?'),
    projectsDue: db.prepare("SELECT * FROM projects WHERE status = 'active' AND next_prompt_at IS NOT NULL AND next_prompt_at <= ? ORDER BY next_prompt_at LIMIT 200"),
    projectsActive: db.prepare("SELECT * FROM projects WHERE status = 'active'"),
    projectsWeekly: db.prepare("SELECT * FROM projects WHERE notify = 'weekly'"),
    promptNew: db.prepare('INSERT OR IGNORE INTO prompts (id, project_id, source, question_id, question, period_key, scheduled_at, sent_at, topic_tag, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    promptDel: db.prepare('DELETE FROM prompts WHERE id = ? AND sent_at IS NULL'),
    promptGet: db.prepare('SELECT * FROM prompts WHERE id = ?'),
    promptByPeriod: db.prepare('SELECT * FROM prompts WHERE project_id = ? AND period_key = ?'),
    promptQueued: db.prepare('SELECT * FROM prompts WHERE project_id = ? AND sent_at IS NULL ORDER BY scheduled_at LIMIT 1'),
    promptsOf: db.prepare('SELECT * FROM prompts WHERE project_id = ? ORDER BY COALESCE(scheduled_at, 0), id'),
    promptIds: db.prepare('SELECT question_id FROM prompts WHERE project_id = ? AND question_id IS NOT NULL ORDER BY COALESCE(scheduled_at, 0), id'),
    promptSentCount: db.prepare('SELECT COUNT(*) AS n FROM prompts WHERE project_id = ? AND sent_at IS NOT NULL'),
    promptNudge: db.prepare('SELECT * FROM prompts WHERE project_id = ? AND sent_at IS NOT NULL AND sent_at <= ? AND answered_at IS NULL AND skipped_at IS NULL AND nudged_at IS NULL'),
    promptRemind: db.prepare('SELECT * FROM prompts WHERE project_id = ? AND remind_at IS NOT NULL AND remind_at <= ? AND answered_at IS NULL AND skipped_at IS NULL'),
    storyNew: db.prepare('INSERT INTO stories (id, prompt_id, project_id, text_original, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    storyGet: db.prepare('SELECT * FROM stories WHERE id = ?'),
    storyOfPrompt: db.prepare('SELECT * FROM stories WHERE prompt_id = ?'),
    storiesOf: db.prepare('SELECT * FROM stories WHERE project_id = ? ORDER BY created_at, id'),
    storyCount: db.prepare('SELECT COUNT(*) AS n FROM stories WHERE project_id = ?'),
    storiesSince: db.prepare('SELECT COUNT(*) AS n FROM stories WHERE project_id = ? AND created_at > ?'),
    answersSince: db.prepare(`SELECT s.id, s.created_at, pr.question AS question, s.text_original <> '' AS has_text,
      (SELECT COUNT(*) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'audio') AS voices,
      (SELECT COALESCE(SUM(m.seconds), 0) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'audio') AS seconds,
      (SELECT COUNT(*) FROM media m WHERE m.prompt_id = s.prompt_id AND m.status = 'ready' AND m.kind = 'photo') AS photos
      FROM stories s LEFT JOIN prompts pr ON pr.id = s.prompt_id WHERE s.project_id = ? AND s.created_at > ? ORDER BY s.created_at DESC, s.id DESC LIMIT ?`),
    storyDel: db.prepare('DELETE FROM stories WHERE id = ? AND project_id = ?'),
    tokenNew: db.prepare('INSERT INTO tokens (hash, project_id, kind, prompt_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'),
    tokenGet: db.prepare('SELECT * FROM tokens WHERE hash = ?'),
    tokenRevokeKind: db.prepare('UPDATE tokens SET revoked_at = ? WHERE project_id = ? AND kind = ? AND revoked_at IS NULL'),
    tokenRevokePrompt: db.prepare('UPDATE tokens SET revoked_at = ? WHERE project_id = ? AND kind = ? AND prompt_id = ? AND revoked_at IS NULL'),
    tokenCount: db.prepare('SELECT COUNT(*) AS n FROM tokens WHERE project_id = ? AND kind = ? AND revoked_at IS NULL'),
    draftSet: db.prepare('INSERT INTO drafts (prompt_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT (prompt_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at'),
    draftGet: db.prepare('SELECT text, updated_at FROM drafts WHERE prompt_id = ?'),
    draftDel: db.prepare('DELETE FROM drafts WHERE prompt_id = ?'),
    mediaNew: db.prepare('INSERT INTO media (id, project_id, prompt_id, kind, object_id, content_type, size, seconds, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    mediaGet: db.prepare('SELECT * FROM media WHERE id = ?'),
    mediaByObject: db.prepare('SELECT * FROM media WHERE object_id = ?'),
    mediaOfPrompt: db.prepare("SELECT * FROM media WHERE prompt_id = ? AND status = 'ready' ORDER BY created_at, id"),
    mediaCount: db.prepare("SELECT COUNT(*) AS n FROM media WHERE prompt_id = ? AND kind = ? AND status IN ('ready', 'reserved')"),
    mediaReady: db.prepare("UPDATE media SET status = 'ready' WHERE id = ? AND status = 'reserved'"),
    mediaDel: db.prepare('DELETE FROM media WHERE id = ?'),
    mediaOfPromptAll: db.prepare('SELECT * FROM media WHERE prompt_id = ?'),
    mediaOfProject: db.prepare('SELECT * FROM media WHERE project_id = ?'),
    mediaStale: db.prepare("SELECT * FROM media WHERE status = 'reserved' AND created_at < ?"),
    mediaOfOwner: db.prepare('SELECT m.object_id FROM media m JOIN projects p ON p.id = m.project_id WHERE p.owner_id = ?'),
    mediaBytes: db.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM media WHERE project_id = ? AND status = 'ready'"),
    deleteAdd: db.prepare('INSERT OR IGNORE INTO storage_deletes (object_id, first_at) VALUES (?, ?)'),
    deleteAll: db.prepare('SELECT object_id, first_at, attempts FROM storage_deletes ORDER BY first_at LIMIT 100'),
    deleteDone: db.prepare('DELETE FROM storage_deletes WHERE object_id = ?'),
    deleteTried: db.prepare('UPDATE storage_deletes SET attempts = attempts + 1 WHERE object_id = ?'),
    metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
    metaNew: db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)'),
    memberNew: db.prepare('INSERT INTO members (id, project_id, name, email, user_id, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    memberGet: db.prepare('SELECT * FROM members WHERE id = ?'),
    memberByEmail: db.prepare('SELECT * FROM members WHERE project_id = ? AND email = ?'),
    membersOf: db.prepare('SELECT * FROM members WHERE project_id = ? ORDER BY invited_at, id'),
    memberOfUser: db.prepare('SELECT * FROM members WHERE project_id = ? AND user_id = ?'),
    memberDel: db.prepare('DELETE FROM members WHERE id = ? AND project_id = ?'),
    memberCount: db.prepare('SELECT COUNT(*) AS n FROM members WHERE project_id = ?'),
    membersOfUserDel: db.prepare('DELETE FROM members WHERE user_id = ?'),
    projectsShared: db.prepare('SELECT p.*, (SELECT COUNT(*) FROM stories s WHERE s.project_id = p.id) AS story_count FROM members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = ? ORDER BY m.accepted_at DESC, p.id'),
    noteNew: db.prepare('INSERT OR IGNORE INTO notes (id, story_id, project_id, member_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    noteGet: db.prepare('SELECT * FROM notes WHERE id = ?'),
    notesOfStory: db.prepare('SELECT n.*, m.name AS member_name FROM notes n JOIN members m ON m.id = n.member_id WHERE n.story_id = ? ORDER BY n.created_at, n.id'),
    notesOfProject: db.prepare('SELECT n.*, m.name AS member_name FROM notes n JOIN members m ON m.id = n.member_id WHERE n.project_id = ? ORDER BY n.created_at, n.id'),
    noteDel: db.prepare('DELETE FROM notes WHERE id = ? AND project_id = ?'),
    loveDel: db.prepare("DELETE FROM notes WHERE story_id = ? AND member_id = ? AND kind = 'love'"),
    noteCountBy: db.prepare("SELECT COUNT(*) AS n FROM notes WHERE story_id = ? AND member_id = ? AND kind = 'note'"),
    suggestionNew: db.prepare('INSERT INTO suggestions (id, project_id, member_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    suggestionGet: db.prepare('SELECT * FROM suggestions WHERE id = ?'),
    suggestionsOf: db.prepare('SELECT s.*, m.name AS member_name FROM suggestions s JOIN members m ON m.id = s.member_id WHERE s.project_id = ? AND s.status = ? ORDER BY s.created_at, s.id'),
    suggestionsPendingBy: db.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE project_id = ? AND member_id = ? AND status = 'pending'"),
    suggestionsPending: db.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE project_id = ? AND status = 'pending'"),
    suggestionSet: db.prepare('UPDATE suggestions SET status = ? WHERE id = ? AND project_id = ?'),
    bookGet: db.prepare('SELECT * FROM books WHERE project_id = ?'),
    bookPut: db.prepare('INSERT INTO books (project_id, title, subtitle, theme, cover_media, dedication, chapter_order, size, layout, photos, qr, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (project_id) DO UPDATE SET title = excluded.title, subtitle = excluded.subtitle, theme = excluded.theme, cover_media = excluded.cover_media, dedication = excluded.dedication, chapter_order = excluded.chapter_order, size = excluded.size, layout = excluded.layout, photos = excluded.photos, qr = excluded.qr, updated_at = excluded.updated_at'),
    projectsOfDel: db.prepare('DELETE FROM projects WHERE owner_id = ?'),
    sessionsOf: db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.sub') = ? AND id <> ?"),
    ownerBytes: db.prepare("SELECT COALESCE(SUM(m.size), 0) AS n FROM media m JOIN projects p ON p.id = m.project_id WHERE p.owner_id = ? AND m.status = 'ready'"),
    anyMedia: db.prepare('SELECT 1 FROM media LIMIT 1'),
  }
  return {
    schemaVersion: () => db.prepare('PRAGMA user_version').get().user_version,

    // ---- sessions: the browser holds a random id; only its hash is stored.
    createSession(data, ttlMs) {
      const sid = randomBytes(32).toString('base64url')
      q.sessionPut.run(hashId(sid), JSON.stringify(data), now() + ttlMs)
      return sid
    },
    getSession(sid) {
      if (!sid) return null
      const row = q.sessionGet.get(hashId(sid))
      if (!row) return null
      if (row.expires_at < now()) { q.sessionDel.run(hashId(sid)); return null }
      return JSON.parse(row.data)
    },
    deleteSession: (sid) => { if (sid) q.sessionDel.run(hashId(sid)) },
    purgeSessions: () => { q.sessionPurge.run(now()); q.tokenUserPurge.run(now()); q.sendPurge.run(now() - 86400e3); q.userStale.run(now() - 7 * 86400e3) },
    /** Ends every session of a person, but for the one of `keep`. */
    endSessions: (id, keep = '') => Number(q.sessionsOf.run(String(id), keep ? hashId(keep) : '').changes),

    // ---- accounts (server/auth.js)
    countUsers: () => q.userCount.get().n,
    user: (id) => q.userGet.get(String(id)) || null,
    userByEmail: (email) => q.userByEmail.get(String(email)) || null,
    users: () => q.userAll.all(),
    createUser({ id = newId(), email, name, password = '', language = null, tz = null, verified = false, organizer = true }) {
      q.userNew.run(String(id), email, name, password, language, tz, verified ? now() : null, organizer ? 1 : 0, now())
      return String(id)
    },
    updateUser(id, fields) {
      const keys = Object.keys(fields).filter((k) => ['email', 'name', 'password', 'language', 'tz', 'theme', 'organizer'].includes(k))
      if (!keys.length) return false
      return Number(db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), String(id)).changes) > 0
    },
    verifyUser: (id) => Number(q.userVerify.run(now(), String(id)).changes) > 0,
    /** A new link of an account (the earlier one of its kind stops working): returns what goes in the link. */
    createToken(id, kind, ttlMs) {
      const raw = randomBytes(32).toString('base64url')
      q.tokenUserKind.run(String(id), kind)
      q.tokenUserNew.run(hashId(raw), String(id), kind, now() + ttlMs)
      return raw
    },
    /** The account a live link of this kind opens, or null. */
    tokenUser: (raw, kind) => (raw ? q.tokenUserGet.get(hashId(raw), kind, now()) || null : null),
    useToken: (raw) => q.tokenUserDel.run(hashId(raw)),
    dropTokens: (id) => q.tokenUserAll.run(String(id)),
    /** Everything of a person: their storytellers with every story and file, their place in other families, their account. */
    deletePerson: tx((user) => {
      const id = String(user)
      for (const o of q.mediaOfOwner.all(id)) q.deleteAdd.run(o.object_id, now())
      q.membersOfUserDel.run(id) // as a family member of other people's projects: their notes and suggestions go with them
      const projects = Number(q.projectsOfDel.run(id).changes)
      const sessions = Number(q.sessionsOf.run(id, '').changes)
      const users = Number(q.userDel.run(id).changes)
      return { users, sessions, projects }
    }),
    /** The bytes of the files a person's storytellers hold (server/storage.js counts them against STORAGE_LIMIT_MB). */
    storedBytes: (owner) => q.ownerBytes.get(String(owner)).n,
    anyFiles: () => Boolean(q.anyMedia.get()),
    /** The name, address and language of an organizer, for the emails that reach them when they are not signed in. */
    contactOf: (id) => q.userGet.get(String(id)) || null,
    /** How many emails this person had sent to other people in the last day, and one more of them. */
    sendsToday: (id) => q.sendCount.get(String(id), now() - 86400e3).n,
    noteSend: (id) => { q.sendNew.run(now(), String(id)) },
    unnoteSend: (id) => { q.sendUndo.run(String(id)) },

    // ---- projects
    projectCreate(p) { q.projectNew.run(p.id, p.owner_id, p.storyteller_name, p.relationship || '', p.storyteller_email, p.language, p.timezone, p.cadence, p.cadence_day, p.cadence_hour, p.theme_pack, p.avoid_topics || '[]', p.intro_note || '', p.status, now()); return p.id },
    projectGet: (id) => q.projectGet.get(String(id)) || null,
    /** The person's projects, newest first, each with its number of stories. */
    projectsOf: (owner) => q.projectsOf.all(String(owner)),
    /** The stories of a project with their question and how many voice memos and photos each has, oldest first. */
    storyCards: (projectId) => q.storyCards.all(String(projectId)),
    projectCountOf: (owner) => q.projectCount.get(String(owner)).n,
    /** Changes only the listed columns (see PROJECT_FIELDS); returns whether a row changed. */
    projectUpdate(id, fields) {
      const keys = Object.keys(fields).filter((k) => PROJECT_FIELDS.includes(k))
      if (!keys.length) return false
      const sql = `UPDATE projects SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`
      return Number(db.prepare(sql).run(...keys.map((k) => fields[k]), String(id)).changes) > 0
    },
    projectDelete: tx((id, owner) => {
      const p = q.projectGet.get(String(id))
      if (!p || p.owner_id !== String(owner)) return false
      for (const m of q.mediaOfProject.all(p.id)) q.deleteAdd.run(m.object_id, now()) // server/media.js flush deletes them
      return Number(q.projectDel.run(String(id), String(owner)).changes) > 0
    }),
    /** Active projects whose next question is due (the scheduler). */
    projectsDue: (at) => q.projectsDue.all(at),
    /** Projects with a reminder or a nudge to send, and organizers' weekly digests (the scheduler). */
    projectsActive: () => q.projectsActive.all(),
    projectsWeekly: () => q.projectsWeekly.all(),

    // ---- prompts (the questions)
    promptCreate(p) {
      const r = q.promptNew.run(p.id, p.project_id, p.source, p.question_id || null, p.question, p.period_key, p.scheduled_at ?? null, p.sent_at ?? null, p.topic_tag || null, p.note || null)
      return Number(r.changes) === 1
    },
    promptGet: (id) => q.promptGet.get(String(id)) || null,
    promptByPeriod: (project, period) => q.promptByPeriod.get(String(project), String(period)) || null,
    /** The question that is ready for the next send, if any: not sent yet. */
    promptQueued: (project) => q.promptQueued.get(String(project)) || null,
    promptsOf: (project) => q.promptsOf.all(String(project)),
    /** question ids already used for a project (sent or queued), oldest first. */
    questionIdsUsed: (project) => q.promptIds.all(String(project)).map((r) => r.question_id),
    promptUpdate(id, fields) {
      const ok = ['source', 'question_id', 'question', 'period_key', 'scheduled_at', 'sent_at', 'answered_at', 'skipped_at', 'remind_at', 'nudged_at', 'attempts', 'topic_tag', 'note']
      const keys = Object.keys(fields).filter((k) => ok.includes(k))
      if (!keys.length) return false
      return Number(db.prepare(`UPDATE prompts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), String(id)).changes) > 0
    },
    promptDelete: (id) => Number(q.promptDel.run(String(id)).changes) > 0,
    promptsSentCount: (project) => q.promptSentCount.get(String(project)).n,
    /** Sent, not answered, not skipped, with a reminder due or older than `before` and not yet nudged. */
    promptsToNudge: (project, before) => q.promptNudge.all(String(project), before),
    promptsReminding: (project, at) => q.promptRemind.all(String(project), at),

    // ---- stories
    storyCreate(s) { q.storyNew.run(s.id, s.prompt_id || null, s.project_id, s.text_original, now(), now()); return s.id },
    storyGet: (id) => q.storyGet.get(String(id)) || null,
    storyOfPrompt: (promptId) => q.storyOfPrompt.get(String(promptId)) || null,
    storiesOf: (project) => q.storiesOf.all(String(project)),
    storyCount: (project) => q.storyCount.get(String(project)).n,
    storiesSince: (project, at) => q.storiesSince.get(String(project), at).n,
    /** Those stories for the weekly summary, newest first, at most `limit`: the question and what each answer holds, never its words. */
    answersSince: (project, at, limit) => q.answersSince.all(String(project), at, limit),
    storyUpdate(id, fields) {
      const ok = ['text_original', 'text_edited', 'chapter', 'decade', 'place', 'translation', 'translation_lang']
      const keys = Object.keys(fields).filter((k) => ok.includes(k))
      if (!keys.length) return false
      return Number(db.prepare(`UPDATE stories SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => fields[k]), now(), String(id)).changes) > 0
    },
    /** Deletes the story and the files of its answer (their objects go to the delete queue). */
    storyDelete: tx((id, project) => {
      const story = q.storyGet.get(String(id))
      if (story && story.project_id === String(project) && story.prompt_id) for (const m of q.mediaOfPromptAll.all(story.prompt_id)) { q.deleteAdd.run(m.object_id, now()); q.mediaDel.run(m.id) }
      return Number(q.storyDel.run(String(id), String(project)).changes) > 0
    }),

    // ---- capability links: only the SHA-256 of a link is stored (server/tokens.js)
    tokenCreate({ hash, project_id, kind, prompt_id = null, expires_at = null }) { q.tokenNew.run(hash, project_id, kind, prompt_id, now(), expires_at) },
    /** The live token (not revoked, not expired) for a hash, or null. */
    tokenFind(hash) {
      const t = q.tokenGet.get(String(hash))
      return t && !t.revoked_at && (!t.expires_at || t.expires_at > now()) ? t : null
    },
    /** Revokes every live token of the project of these kinds (and, if given, of this prompt only). */
    tokenRevoke(project, kinds, promptId = null) {
      let n = 0
      for (const kind of kinds) n += Number((promptId ? q.tokenRevokePrompt : q.tokenRevokeKind).run(...(promptId ? [now(), String(project), kind, String(promptId)] : [now(), String(project), kind])).changes)
      return n
    },
    tokenCount: (project, kind) => q.tokenCount.get(String(project), kind).n,

    // ---- voice memos and photos: only the id of a stored object is kept (server/media.js)
    mediaCreate(m) { q.mediaNew.run(m.id, m.project_id, m.prompt_id, m.kind, m.object_id, m.content_type, m.size, m.seconds ?? null, m.status || 'reserved', now()); return m.id },
    mediaGet: (id) => q.mediaGet.get(String(id)) || null,
    mediaByObject: (objectID) => q.mediaByObject.get(String(objectID)) || null,
    /** The files of an answer that are stored (a reservation not yet completed is not one). */
    mediaOfPrompt: (promptId) => q.mediaOfPrompt.all(String(promptId)),
    /** How many of a kind an answer holds or has reserved. */
    mediaCount: (promptId, kind) => q.mediaCount.get(String(promptId), kind).n,
    mediaReady: (id) => Number(q.mediaReady.run(String(id)).changes) > 0,
    mediaDelete: (id) => q.mediaDel.run(String(id)),
    mediaOfProject: (project) => q.mediaOfProject.all(String(project)),
    mediaStale: (before) => q.mediaStale.all(before),
    mediaBytes: (project) => q.mediaBytes.get(String(project)).n,
    /** Stored files to delete, kept until they are gone (the outbox). */
    storageDeleteAdd: (objectID) => Number(q.deleteAdd.run(String(objectID), now()).changes) === 1,
    storageDeletes: () => q.deleteAll.all().map((r) => ({ objectID: r.object_id, firstAt: r.first_at, attempts: r.attempts })),
    storageDeleteDone: (objectID) => q.deleteDone.run(String(objectID)),
    storageDeleteTried: (objectID) => q.deleteTried.run(String(objectID)),
    /** Every object of a person's projects (for Reset & Delete: they are queued for deletion before the rows go). */
    objectsOfOwner: (owner) => q.mediaOfOwner.all(String(owner)).map((r) => r.object_id),
    // ---- the key that signs the family read link and the audio QR codes (server/signed.js)
    metaGet: (key) => q.metaGet.get(String(key))?.value ?? null,
    /** Stores a value only if there is none yet; returns the value that stands. */
    metaSetIfMissing(key, value) { q.metaNew.run(String(key), String(value)); return q.metaGet.get(String(key)).value },

    // ---- Family Circle: invited family members, their notes and suggested questions (server/family.js)
    memberCreate(m) { q.memberNew.run(m.id, m.project_id, m.name, m.email, m.user_id || null, m.invited_at ?? now(), m.accepted_at ?? null); return m.id },
    memberGet: (id) => q.memberGet.get(String(id)) || null,
    memberByEmail: (project, email) => q.memberByEmail.get(String(project), String(email)) || null,
    membersOf: (project) => q.membersOf.all(String(project)),
    memberOfUser: (project, user) => q.memberOfUser.get(String(project), String(user)) || null,
    memberCount: (project) => q.memberCount.get(String(project)).n,
    memberUpdate(id, fields) {
      const keys = Object.keys(fields).filter((k) => ['name', 'user_id', 'signup_user', 'accepted_at', 'invited_at'].includes(k))
      if (!keys.length) return false
      return Number(db.prepare(`UPDATE members SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), String(id)).changes) > 0
    },
    memberDelete: (id, project) => Number(q.memberDel.run(String(id), String(project)).changes) > 0,
    /** The projects shared with a signed-in person (as an invited family member), each with its number of stories. */
    projectsSharedWith: (user) => q.projectsShared.all(String(user)),
    noteCreate(n) { return Number(q.noteNew.run(n.id, n.story_id, n.project_id, n.member_id, n.kind, n.text || '', now()).changes) === 1 },
    noteGet: (id) => q.noteGet.get(String(id)) || null,
    notesOfStory: (story) => q.notesOfStory.all(String(story)),
    notesOfProject: (project) => q.notesOfProject.all(String(project)),
    noteDelete: (id, project) => Number(q.noteDel.run(String(id), String(project)).changes) > 0,
    loveRemove: (story, member) => Number(q.loveDel.run(String(story), String(member)).changes) > 0,
    noteCountBy: (story, member) => q.noteCountBy.get(String(story), String(member)).n,
    suggestionCreate(x) { q.suggestionNew.run(x.id, x.project_id, x.member_id, x.text, 'pending', now()); return x.id },
    suggestionGet: (id) => q.suggestionGet.get(String(id)) || null,
    suggestionsOf: (project, status = 'pending') => q.suggestionsOf.all(String(project), status),
    suggestionsPendingBy: (project, member) => q.suggestionsPendingBy.get(String(project), String(member)).n,
    suggestionsPending: (project) => q.suggestionsPending.get(String(project)).n,
    suggestionSet: (id, project, status) => Number(q.suggestionSet.run(status, String(id), String(project)).changes) > 0,

    // ---- Book Studio: one saved book for each project (server/book.js)
    bookGet: (project) => q.bookGet.get(String(project)) || null,
    bookSave(project, b) { q.bookPut.run(String(project), b.title, b.subtitle, b.theme, b.cover_media || null, b.dedication, b.chapter_order, b.size, b.layout, b.photos ? 1 : 0, b.qr ? 1 : 0, now()) },

    // ---- drafts (an answer being typed)
    draftSet: (promptId, text) => q.draftSet.run(String(promptId), text, now()),
    draftGet: (promptId) => q.draftGet.get(String(promptId)) || null,
    draftDel: (promptId) => q.draftDel.run(String(promptId)),

    close: () => db.close(),
  }
}
