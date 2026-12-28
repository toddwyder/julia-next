// Which project each T3 provider log belongs to. T3 names a log after its thread's id with every
// other character turned into `-`, and a long one is cut short and ends in a hash of the whole id.
// Its database says which project a thread is in.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const TABLES = ['projection_threads', 'orchestration_v2_projection_threads'];

const fileForm = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase();
const hashOf = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);

/**
 * The folder of the project a log's thread is in, or nothing when the thread cannot be told, as for
 * T3's own logs. Throws when the database cannot be read, which must remove nothing.
 */
export function logOwners(database: string): (log: string) => string | undefined {
  const db = new DatabaseSync(database, { readOnly: true });
  const byName = new Map<string, string>();
  const byHash = new Map<string, string>();
  try {
    const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row.name)));
    const tables = TABLES.filter(table => present.has(table));
    if (!tables.length) throw new Error('it has no table of threads');
    for (const table of tables) {
      const rows = db.prepare(`SELECT thread_id, workspace_root FROM ${table} JOIN projection_projects USING (project_id)`).all();
      for (const row of rows) {
        const [id, root] = [String(row.thread_id), String(row.workspace_root)];
        byName.set(fileForm(id), root);
        byHash.set(hashOf(id), root);
      }
    }
  } finally {
    db.close();
  }
  return log => {
    const name = /^events\.(.+?)\.log(\.\d+)?$/.exec(log)?.[1].replace(/^thread-/, '');
    if (!name) return undefined;
    const hashed = /-([0-9a-f]{16})$/.exec(name)?.[1];
    return (hashed && byHash.get(hashed)) || byName.get(name.toLowerCase()) || byName.get(`thread-${name}`.toLowerCase());
  };
}
