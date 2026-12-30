// What T3's database says about the coordinator and its builders. It is opened read only.
import { DatabaseSync } from 'node:sqlite';

import { isBuilder, type Report, type Task } from './free-slot-plan.ts';

/** The schedule whose thread is the coordinator. */
const SCHEDULE = 'Julia error loop: daily check';
/** The titles a coordinator's thread has had (.agents/skills/julia-handoff). */
const COORDINATOR = /^Julia(: continue from handoff| supervisor)/i;
const ENDED = `('completed', 'failed', 'interrupted', 'cancelled')`;

type Row = Record<string, string | number | null>;
const text = (value: unknown) => String(value ?? '');
const millis = (value: unknown) => (value ? Date.parse(text(value)) : 0);

export function openT3(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  const all = (sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as Row[];

  const coordinator = (): string => {
    const row = all('SELECT thread_id FROM scheduled_tasks WHERE title = ?', SCHEDULE)[0];
    if (!row?.thread_id) throw new Error(`no schedule "${SCHEDULE}" is bound to a thread`);
    return text(row.thread_id);
  };

  /** The newest delegated task of every thread that was ever delegated to. */
  const newest = () => all(`
    SELECT s.subagent_id, s.child_thread_id, s.thread_id, s.status, s.driver, s.started_at, s.completed_at, s.payload_json,
      p.title AS parent_title, c.title AS child_title
    FROM orchestration_v2_projection_subagents s
    JOIN orchestration_v2_projection_threads p ON p.thread_id = s.thread_id
    LEFT JOIN orchestration_v2_projection_threads c ON c.thread_id = s.child_thread_id
    WHERE s.origin = 'app_owned' AND s.child_thread_id IS NOT NULL AND s.started_at = (
      SELECT MAX(o.started_at) FROM orchestration_v2_projection_subagents o WHERE o.child_thread_id = s.child_thread_id)`);

  const liveRun = (thread: string) => all(`SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id = ? AND status NOT IN ${ENDED} LIMIT 1`, thread).length > 0;

  function command(thread: string): string | null {
    for (const row of all(`SELECT payload_json FROM orchestration_v2_projection_provider_threads WHERE thread_id = ?`, thread)) {
      const [waiting] = (JSON.parse(text(row.payload_json)) as { pendingBackgroundTasks?: { command?: string }[] }).pendingBackgroundTasks ?? [];
      if (waiting) return waiting.command || 'a background task';
    }
    const [running] = all(`SELECT type FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ? AND status = 'running' AND type IN ('command_execution', 'dynamic_tool') LIMIT 1`, thread);
    return running ? text(running.type) : null;
  }

  const lastActivity = (thread: string) => millis(all(`SELECT MAX(at) AS at FROM (
    SELECT MAX(updated_at) AS at FROM orchestration_v2_projection_turn_items WHERE thread_id = ?
    UNION ALL SELECT MAX(requested_at) FROM orchestration_v2_projection_runs WHERE thread_id = ?)`, thread, thread)[0]?.at);

  const task = (row: Row): Task => {
    const thread = text(row.child_thread_id);
    const payload = JSON.parse(text(row.payload_json)) as { prompt?: string; title?: string };
    // A follow-up's task keeps a cut-off title of the prompt; the thread's own title is what was asked for.
    const open = row.status === 'running' || liveRun(thread);
    return {
      id: text(row.subagent_id), thread, parent: text(row.thread_id), driver: text(row.driver),
      title: text(row.child_title || payload.title), prompt: text(payload.prompt), open,
      lastActivity: open ? Math.max(lastActivity(thread), millis(row.started_at)) : millis(row.completed_at),
      command: open ? command(thread) : null,
    };
  };

  return {
    coordinator,
    /** Open tasks, the reports that did not reach `current`, and when a builder last finished. */
    snapshot(current: string): { tasks: Task[]; reports: Report[]; lastFinish: number } {
      const since = millis(all('SELECT created_at FROM orchestration_v2_projection_threads WHERE thread_id = ?', current)[0]?.created_at);
      const rows = newest();
      const tasks: Task[] = [];
      const reports: Report[] = [];
      let lastFinish = 0;
      for (const row of rows) {
        const thread = text(row.child_thread_id);
        const finished = millis(row.completed_at);
        if (row.status === 'running' || (finished >= since && liveRun(thread))) tasks.push(task(row));
        if (row.status === 'running' || !isBuilder({ driver: text(row.driver), title: text(row.child_title) })) continue;
        if (!COORDINATOR.test(text(row.parent_title))) continue;
        lastFinish = Math.max(lastFinish, finished);
        // T3 tells the thread that started a builder. A report finished since this coordinator began,
        // under an older one, reaches it only if the builder sent it on.
        if (row.thread_id !== current && finished >= since && !liveRun(thread)
          && !all('SELECT 1 FROM orchestration_v2_projection_messages WHERE thread_id = ? AND instr(payload_json, ?) > 0 LIMIT 1', current, thread).length) {
          reports.push({ task: text(row.subagent_id), thread, title: text(row.child_title) });
        }
      }
      return { tasks, reports, lastFinish };
    },
    /** The newest task of `thread`, when an older coordinator started it and it is a builder's. */
    orphan(thread: string, current: string): { task: string; title: string } | null {
      const row = newest().find(found => found.child_thread_id === thread);
      if (!row || row.thread_id === current || !COORDINATOR.test(text(row.parent_title))) return null;
      return isBuilder({ driver: text(row.driver), title: text(row.child_title) }) ? { task: text(row.subagent_id), title: text(row.child_title) } : null;
    },
    close: () => db.close(),
  };
}
