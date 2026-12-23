import { query } from "../../database/pool.js"

export async function withJobLock(jobName: string, ttlMs: number, run: () => Promise<void>) {
  const locked = await query(
    `insert into public.job_locks (job_name, locked_until, last_run_at)
     values ($1, now() + ($2 || ' milliseconds')::interval, now())
     on conflict (job_name) do update
       set locked_until = excluded.locked_until, last_run_at = now()
       where public.job_locks.locked_until < now()
     returning job_name`,
    [jobName, String(ttlMs)]
  )
  if (!locked.rowCount) return false
  try {
    await run()
    return true
  } finally {
    await query("update public.job_locks set locked_until = now() where job_name = $1", [jobName])
  }
}
