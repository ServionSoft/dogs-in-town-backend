import { query } from "../../database/pool.js"

export async function withJobLock(
  jobName: string,
  ttlMs: number,
  run: () => Promise<void>,
  trigger: "scheduler" | "manual" = "scheduler"
) {
  const locked = await query(
    `insert into public.job_locks (job_name, locked_until, last_run_at)
     values ($1, now() + ($2 || ' milliseconds')::interval, now())
     on conflict (job_name) do update
       set locked_until = excluded.locked_until, last_run_at = now()
       where public.job_locks.locked_until < now()
     returning job_name`,
    [jobName, String(ttlMs)]
  )
  if (!locked.rowCount) {
    await query(
      `insert into public.job_runs (job_name, status, trigger, finished_at, duration_ms, error_summary)
       values ($1,'skipped',$2, now(), 0, 'Job is already running.')`,
      [jobName, trigger]
    )
    return false
  }
  const started = Date.now()
  const history = await query<{ id: string }>(
    `insert into public.job_runs (job_name, status, trigger) values ($1,'running',$2) returning id`,
    [jobName, trigger]
  )
  try {
    await run()
    const duration = Date.now() - started
    await query(
      `update public.job_runs set status = 'succeeded', finished_at = now(), duration_ms = $2 where id = $1`,
      [history.rows[0].id, duration]
    )
    await query(
      `update public.job_locks
       set locked_until = now(), last_success_at = now(), last_duration_ms = $2, last_error = null
       where job_name = $1`,
      [jobName, duration]
    )
    return true
  } catch (error) {
    const duration = Date.now() - started
    const message = error instanceof Error ? error.message : "Job failed"
    await query(
      `update public.job_runs set status = 'failed', finished_at = now(), duration_ms = $2, error_summary = $3 where id = $1`,
      [history.rows[0].id, duration, message]
    )
    await query(
      `update public.job_locks
       set locked_until = now(), last_failure_at = now(), last_duration_ms = $2, last_error = $3
       where job_name = $1`,
      [jobName, duration, message]
    )
    throw error
  }
}
