import { BrowserWindow } from 'electron'
import axios from 'axios'

/**
 * Display names changed from Settings, shared between every device of the shop.
 *
 * Every device re-uploads its whole `users` table on each sync, so a device that still
 * had the old name used to overwrite a new one in the cloud. Names are therefore kept
 * together with the time they were changed (cloud `settings` table, key `user_name:<id>`)
 * and the latest change wins everywhere, until somebody changes the name again.
 */
const LOCAL_NAME = 'user_name_override:'
const LOCAL_TIME = 'user_name_changed_at:'
const CLOUD_KEY = 'user_name:'
// Names saved by versions that did not record a time: any later change beats them.
const UNKNOWN_TIME = '2000-01-01T00:00:00.000Z'

export interface CloudAccess {
  url: string
  headers: Record<string, string>
  shopId: string
}

function toIso(value: unknown): string {
  const ms = Date.parse(String(value || ''))
  return Number.isNaN(ms) ? UNKNOWN_TIME : new Date(ms).toISOString()
}

function readLocalNames(db: any): Map<string, { name: string; at: string }> {
  const names = new Map<string, { name: string; at: string }>()
  const rows = db.query(`SELECT key, value, updated_at FROM settings WHERE key LIKE '${LOCAL_NAME}%';`) || []
  for (const row of rows) {
    const userId = String(row.key).slice(LOCAL_NAME.length)
    if (!userId || !row.value) continue
    const time = db.queryOne(`SELECT value FROM settings WHERE key = ?;`, [LOCAL_TIME + userId])
    names.set(userId, { name: row.value, at: toIso(time?.value || row.updated_at) })
  }
  return names
}

function writeLocalName(db: any, userId: string, name: string, at: string): void {
  db.batch((exec: (sql: string, params?: any[]) => void) => {
    exec(`UPDATE users SET name = ? WHERE id = ?;`, [name, userId])
    exec(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?);`, [LOCAL_NAME + userId, name])
    exec(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?);`, [LOCAL_TIME + userId, at])
  })
}

/** Save a name changed on this device. It stays until the name is changed again. */
export function saveUserName(db: any, userId: string, name: string): void {
  // Always later than the change it replaces, even if this computer's clock is behind.
  const previous = readLocalNames(db).get(userId)
  const at = Math.max(Date.now(), previous ? Date.parse(previous.at) + 1 : 0)
  writeLocalName(db, userId, name, new Date(at).toISOString())
}

/** Exchange names with the cloud. Returns false when the cloud could not be used. */
export async function syncUserNames(db: any, cloud: CloudAccess): Promise<boolean> {
  try {
    const res = await axios.get(
      `${cloud.url}/rest/v1/settings?select=key,value&shop_id=eq.${cloud.shopId}&key=like.${CLOUD_KEY}*`,
      { headers: cloud.headers, timeout: 8000 }
    )
    const cloudTimes = new Map<string, string>()
    const local = readLocalNames(db)

    for (const row of Array.isArray(res.data) ? res.data : []) {
      const userId = String(row.key).slice(CLOUD_KEY.length)
      let saved: any = null
      try {
        saved = JSON.parse(row.value)
      } catch (_) {}
      if (!userId || !saved?.name) continue
      const at = toIso(saved.at)
      cloudTimes.set(userId, at)
      const mine = local.get(userId)
      if (mine && mine.at >= at && (mine.at > at || mine.name === saved.name)) continue
      writeLocalName(db, userId, saved.name, at)
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('user:name-changed', { userId, name: saved.name })
      }
    }

    const toPush = [...local]
      .filter(([userId, mine]) => !cloudTimes.has(userId) || mine.at > cloudTimes.get(userId)!)
      .map(([userId, mine]) => ({ shop_id: cloud.shopId, key: CLOUD_KEY + userId, value: JSON.stringify(mine) }))
    if (toPush.length > 0) {
      await axios.post(`${cloud.url}/rest/v1/settings?on_conflict=shop_id,key`, toPush, {
        headers: { ...cloud.headers, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        timeout: 8000
      })
    }
    return true
  } catch (err: any) {
    console.warn('[UserNames] Name sync will be retried:', err?.response?.data?.message || err?.message || err)
    return false
  }
}
