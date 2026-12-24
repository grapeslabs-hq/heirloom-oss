// Voice memos and photos: whether new ones may be added (FILES_ENABLED) and how long a memo may be. The bytes are on this
// server's disk (server/storage.js). What is already stored stays viewable when adding is off.
export function createFiles({ storage, enabled = true, audioMaxMinutes = 10 }) {
  return { storage, enabled: () => enabled && Boolean(storage), audioMaxMinutes: () => audioMaxMinutes }
}
