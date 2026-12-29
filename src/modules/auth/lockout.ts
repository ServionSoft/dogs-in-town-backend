import { query, withTransaction } from "../../database/pool.js"
import { AppError } from "../../shared/errors.js"
import { loadSettings } from "../platform/settings.js"

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function assertLoginAllowed(email: string, ip: string | null) {
  const settings = await loadSettings()
  const lock = await query<{ locked_until: Date; failed_count: number }>(
    "select locked_until, failed_count from public.account_lockouts where email = $1",
    [email]
  )
  if (lock.rowCount && new Date(lock.rows[0].locked_until).getTime() > Date.now()) {
    throw new AppError(429, "ACCOUNT_LOCKED", "Too many sign-in attempts. Try again later.")
  }
  if (lock.rowCount && lock.rows[0].failed_count > 0 && new Date(lock.rows[0].locked_until).getTime() <= Date.now()) {
    await query(
      `update public.account_lockouts
       set failed_count = 0, updated_at = now()
       where email = $1 and locked_until <= now()`,
      [email]
    )
  }
  if (ip) {
    const ipFails = await query<{ n: number }>(
      `select count(*)::int as n from public.login_attempts
       where ip_address = $1 and success = false and created_at > now() - interval '15 minutes'`,
      [ip]
    )
    if (ipFails.rows[0].n >= settings.loginIpMaxAttempts) {
      throw new AppError(429, "ACCOUNT_LOCKED", "Too many sign-in attempts. Try again later.")
    }
  }
}

export async function recordLoginSuccess(email: string, ip: string | null) {
  await query(
    `insert into public.login_attempts (email, ip_address, success) values ($1,$2,true)`,
    [email, ip]
  )
  await query(
    `update public.account_lockouts
     set failed_count = 0, locked_until = now(), unlocked_at = now(), updated_at = now()
     where email = $1`,
    [email]
  )
}

export async function recordLoginFailure(email: string, ip: string | null, reason: string) {
  const settings = await loadSettings()
  await query(
    `insert into public.login_attempts (email, ip_address, success, failure_reason) values ($1,$2,false,$3)`,
    [email, ip, reason]
  )
  const failed = await withTransaction(async (client) => {
    const current = await client.query<{ failed_count: number }>(
      "select failed_count from public.account_lockouts where email = $1 for update",
      [email]
    )
    const nextCount = (current.rows[0]?.failed_count ?? 0) + 1
    const lockedUntil =
      nextCount >= settings.loginMaxAttempts
        ? new Date(Date.now() + settings.loginLockoutMinutes * 60_000)
        : new Date()
    await client.query(
      `insert into public.account_lockouts (email, locked_until, failed_count, last_failed_at, updated_at)
       values ($1,$2,$3, now(), now())
       on conflict (email) do update
         set failed_count = excluded.failed_count,
             locked_until = excluded.locked_until,
             last_failed_at = now(),
             updated_at = now()`,
      [email, lockedUntil.toISOString(), nextCount]
    )
    return nextCount
  })
  await sleep(Math.min(failed * 200, 2000))
  if (failed >= settings.loginMaxAttempts) {
    throw new AppError(429, "ACCOUNT_LOCKED", "Too many sign-in attempts. Try again later.")
  }
}
