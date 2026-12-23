import { query } from "../../database/pool.js"
import { addDays } from "../../shared/dates.js"
import { getRules, listSites } from "../catalogue/catalogue.service.js"
import {
  bucketLabels,
  dateOf,
  daysBetween,
  LINES,
  median,
  SERVICE_LINE_LABELS,
  shortLabel,
  sydneyHour,
  weekdayIndex,
  weekStart,
  type ServiceLine,
} from "./report-window.js"

export type ReportWindow = {
  sites: Awaited<ReturnType<typeof listSites>>
  siteIds: string[]
  serviceLines: ServiceLine[] | undefined
  from: string
  to: string
  compare: boolean
  previousFrom: string
  previousTo: string
}

type BookingRow = Record<string, any>

async function bookingsIn(window: ReportWindow, from: string, to: string, lines: string[] | undefined, attendedOnly: boolean) {
  const rows = await query(
    `select b.*, c.service_line, c.name as category_name, d.name as dog_name, cl.first_name, cl.last_name, cl.email, cl.phone, cl.home_site_id
     from public.bookings b
     join public.service_categories c on c.id = b.category_id
     join public.clients cl on cl.id = b.client_id
     left join public.dogs d on d.id = b.dog_id
     where b.site_id = any($1)
       and (b.start_at at time zone 'Australia/Sydney')::date >= $2::date
       and (b.start_at at time zone 'Australia/Sydney')::date <= $3::date
       and ($4::text[] is null or c.service_line = any($4))`,
    [window.siteIds, from, to, lines ?? window.serviceLines ?? null]
  )
  return rows.rows.filter((row) => {
    if (attendedOnly) return ["confirmed", "checked_in", "ready_for_pickup", "completed"].includes(row.status)
    return row.status !== "cancelled"
  })
}

async function firstVisitDates(siteIds: string[], lines: string[] | undefined) {
  const rows = await query(
    `select b.dog_id, min((b.start_at at time zone 'Australia/Sydney')::date)::text as first_date
     from public.bookings b
     join public.service_categories c on c.id = b.category_id
     where b.dog_id is not null
       and b.status in ('confirmed','checked_in','ready_for_pickup','completed')
       and b.site_id = any($1)
       and ($2::text[] is null or c.service_line = any($2))
     group by b.dog_id`,
    [siteIds, lines ?? null]
  )
  return new Map(rows.rows.map((row) => [row.dog_id as string, String(row.first_date).slice(0, 10)]))
}

function fold(rows: BookingRow[], firstVisits: Map<string, string>, from: string, to: string) {
  const bookings = rows.length
  const dogIds = [...new Set(rows.map((row) => row.dog_id).filter(Boolean))] as string[]
  const newDogs = dogIds.filter((id) => {
    const first = firstVisits.get(id)
    return first ? first >= from && first <= to : false
  }).length
  const revenueCents = rows.reduce((sum, row) => sum + Number(row.price_cents ?? 0), 0)
  const noShows = rows.filter((row) => row.status === "no_show").length
  const cancellations = rows.filter((row) => row.status === "cancelled").length
  return {
    bookings,
    dogs: dogIds.length,
    newDogs,
    returningDogs: Math.max(0, dogIds.length - newDogs),
    revenueCents,
    averageCents: bookings === 0 ? 0 : Math.round(revenueCents / bookings),
    noShows,
    cancellations,
    noShowRate: bookings === 0 ? 0 : noShows / bookings,
  }
}

function seriesCounts(rows: BookingRow[], from: string, to: string) {
  const { keys } = bucketLabels(from, to)
  const daily = daysBetween(from, to) <= 21
  const totals = new Map(keys.map((key) => [key, 0]))
  const noShows = new Map(keys.map((key) => [key, 0]))
  const cancellations = new Map(keys.map((key) => [key, 0]))
  for (const row of rows) {
    const date = dateOf(row.start_at)
    const key = daily ? date : weekStart(date)
    totals.set(key, (totals.get(key) ?? 0) + 1)
    if (row.status === "no_show") noShows.set(key, (noShows.get(key) ?? 0) + 1)
    if (row.status === "cancelled") cancellations.set(key, (cancellations.get(key) ?? 0) + 1)
  }
  return {
    keys,
    bookings: keys.map((key) => totals.get(key) ?? 0),
    noShows: keys.map((key) => noShows.get(key) ?? 0),
    cancellations: keys.map((key) => cancellations.get(key) ?? 0),
  }
}

function peakCells(rows: BookingRow[]) {
  const cells = new Map<string, number>()
  for (const row of rows) {
    const key = `${weekdayIndex(dateOf(row.start_at))}-${sydneyHour(row.start_at)}`
    cells.set(key, (cells.get(key) ?? 0) + 1)
  }
  return [...cells.entries()].map(([key, count]) => {
    const [weekday, hour] = key.split("-").map(Number)
    return { weekday, hour, count }
  })
}

async function addOnCounts(rows: BookingRow[]) {
  const ids = rows.map((row) => row.id)
  if (ids.length === 0) return [] as { name: string; count: number }[]
  const addOns = await query<{ name: string; n: number }>(
    "select name, count(*)::int as n from public.booking_add_ons where booking_id = any($1) group by name order by n desc, name limit 8",
    [ids]
  )
  return addOns.rows.map((row) => ({ name: row.name, count: row.n }))
}

export async function overviewReport(window: ReportWindow) {
  const firstVisits = await firstVisitDates(window.siteIds, window.serviceLines)
  const currentRows = await bookingsIn(window, window.from, window.to, window.serviceLines, false)
  const previousRows = window.compare ? await bookingsIn(window, window.previousFrom, window.previousTo, window.serviceLines, false) : []
  const current = fold(currentRows, firstVisits, window.from, window.to)
  const previous = window.compare ? fold(previousRows, firstVisits, window.previousFrom, window.previousTo) : null
  const currentSeries = seriesCounts(currentRows, window.from, window.to)
  const previousSeries = window.compare ? seriesCounts(previousRows, window.previousFrom, window.previousTo) : null
  const currentAddOns = await addOnCounts(currentRows)
  const previousAddOns = window.compare ? await addOnCounts(previousRows) : []
  const previousByName = new Map(previousAddOns.map((row) => [row.name, row.count]))
  return {
    compare: window.compare,
    bucket: bucketLabels(window.from, window.to).daily ? "day" : "week",
    current,
    previous,
    series: currentSeries.keys.map((key, index) => ({
      label: shortLabel(key),
      bookings: currentSeries.bookings[index],
      previousBookings: previousSeries?.bookings[index] ?? null,
    })),
    mix: [
      { label: "New", current: current.newDogs, previous: previous?.newDogs ?? null },
      { label: "Returning", current: current.returningDogs, previous: previous?.returningDogs ?? null },
    ],
    leadTimeDays: median(
      currentRows.map((row) => Math.max(0, daysBetween(dateOf(row.created_at), dateOf(row.start_at))))
    ),
    previousLeadTimeDays: window.compare
      ? median(previousRows.map((row) => Math.max(0, daysBetween(dateOf(row.created_at), dateOf(row.start_at)))))
      : null,
    addOns: currentAddOns.map((row) => ({
      name: row.name,
      count: row.count,
      previousCount: window.compare ? (previousByName.get(row.name) ?? 0) : null,
    })),
    peak: peakCells(currentRows),
    previousPeak: window.compare ? peakCells(previousRows) : [],
  }
}

export async function noShowsReport(window: ReportWindow) {
  const selected = (window.serviceLines ?? [...LINES]) as ServiceLine[]
  const percent = (part: number, count: number) => (count === 0 ? 0 : Math.round((part / count) * 1000) / 10)
  const currentRows = await bookingsIn(window, window.from, window.to, selected, false)
  const previousRows = window.compare ? await bookingsIn(window, window.previousFrom, window.previousTo, selected, false) : []
  const keys = seriesCounts(currentRows, window.from, window.to).keys
  const pair = (rows: BookingRow[], line: ServiceLine, from: string, to: string) => {
    const subset = rows.filter((row) => row.service_line === line)
    const series = seriesCounts(subset, from, to)
    return {
      rates: series.bookings.map((count, index) => percent(series.noShows[index], count)),
      cancellations: series.bookings.map((count, index) => percent(series.cancellations[index], count)),
    }
  }
  const rate = (rows: BookingRow[], line: string, status: string) => {
    const subset = rows.filter((row) => row.service_line === line)
    return percent(subset.filter((row) => row.status === status).length, subset.length)
  }
  return {
    compare: window.compare,
    lines: selected.map((line) => ({ line, label: SERVICE_LINE_LABELS[line] })),
    series: keys.map((key, index) => {
      const point: Record<string, string | number | null> = { label: shortLabel(key) }
      for (const line of selected) {
        const current = pair(currentRows, line, window.from, window.to)
        const previous = window.compare ? pair(previousRows, line, window.previousFrom, window.previousTo) : null
        point[`noShow_${line}`] = current.rates[index] ?? 0
        point[`cancel_${line}`] = current.cancellations[index] ?? 0
        point[`previousNoShow_${line}`] = previous ? (previous.rates[index] ?? 0) : null
        point[`previousCancel_${line}`] = previous ? (previous.cancellations[index] ?? 0) : null
      }
      return point
    }),
    byLine: selected.map((line) => ({
      line,
      label: SERVICE_LINE_LABELS[line],
      rate: rate(currentRows, line, "no_show"),
      previousRate: window.compare ? rate(previousRows, line, "no_show") : null,
      cancellationRate: rate(currentRows, line, "cancelled"),
      previousCancellationRate: window.compare ? rate(previousRows, line, "cancelled") : null,
    })),
  }
}

export async function depositsReport(window: ReportWindow) {
  const load = (from: string, to: string) =>
    query(
      `select p.*, coalesce(p.site_id, b.site_id) as resolved_site, (p.created_at at time zone 'Australia/Sydney')::date::text as paid_on
       from public.payments p
       left join public.bookings b on b.id = p.booking_id
       where p.status = 'succeeded'
         and (p.created_at at time zone 'Australia/Sydney')::date >= $1::date
         and (p.created_at at time zone 'Australia/Sydney')::date <= $2::date
         and coalesce(p.site_id, b.site_id) = any($3)`,
      [from, to, window.siteIds]
    )
  const payments = await load(window.from, window.to)
  const previous = window.compare ? await load(window.previousFrom, window.previousTo) : { rows: [] as BookingRow[] }
  const bookings = await bookingsIn(window, window.from, window.to, window.serviceLines, false)
  const previousBookings = window.compare ? await bookingsIn(window, window.previousFrom, window.previousTo, window.serviceLines, false) : []
  const { keys } = bucketLabels(window.from, window.to)
  const daily = daysBetween(window.from, window.to) <= 21
  const seriesOf = (rows: BookingRow[], from: string, to: string) => {
    const bucket = bucketLabels(from, to)
    const deposits = new Map(bucket.keys.map((key) => [key, 0]))
    const balances = new Map(bucket.keys.map((key) => [key, 0]))
    for (const row of rows) {
      const date = String(row.paid_on).slice(0, 10)
      const key = daily ? date : weekStart(date)
      if (row.type === "deposit") deposits.set(key, (deposits.get(key) ?? 0) + Number(row.amount_cents))
      if (row.type === "balance") balances.set(key, (balances.get(key) ?? 0) + Number(row.amount_cents))
    }
    return { deposits: bucket.keys.map((key) => deposits.get(key) ?? 0), balances: bucket.keys.map((key) => balances.get(key) ?? 0) }
  }
  const currentSeries = seriesOf(payments.rows, window.from, window.to)
  const previousSeries = window.compare ? seriesOf(previous.rows, window.previousFrom, window.previousTo) : null
  const outstanding = (rows: BookingRow[], siteId: string) =>
    rows.filter((row) => row.site_id === siteId).reduce((sum, row) => sum + Math.max(0, Number(row.price_cents) - Number(row.deposit_cents ?? 0)), 0)
  const bySite = window.sites.filter((site) => window.siteIds.includes(site.id)).map((site) => ({
    siteId: site.id,
    name: site.name,
    depositsCents: payments.rows.filter((row) => row.resolved_site === site.id && row.type === "deposit").reduce((sum, row) => sum + Number(row.amount_cents), 0),
    balancesCents: payments.rows.filter((row) => row.resolved_site === site.id && row.type === "balance").reduce((sum, row) => sum + Number(row.amount_cents), 0),
    outstandingCents: outstanding(bookings, site.id),
    previousDepositsCents: window.compare ? previous.rows.filter((row) => row.resolved_site === site.id && row.type === "deposit").reduce((sum, row) => sum + Number(row.amount_cents), 0) : null,
    previousBalancesCents: window.compare ? previous.rows.filter((row) => row.resolved_site === site.id && row.type === "balance").reduce((sum, row) => sum + Number(row.amount_cents), 0) : null,
    previousOutstandingCents: window.compare ? outstanding(previousBookings, site.id) : null,
  }))
  const total = (pick: (row: (typeof bySite)[number]) => number | null) => bySite.reduce((sum, row) => sum + (pick(row) ?? 0), 0)
  return {
    compare: window.compare,
    series: keys.map((key, index) => ({
      label: shortLabel(key),
      depositsCents: currentSeries.deposits[index] ?? 0,
      balancesCents: currentSeries.balances[index] ?? 0,
      previousDepositsCents: previousSeries?.deposits[index] ?? null,
      previousBalancesCents: previousSeries?.balances[index] ?? null,
    })),
    bySite,
    totals: {
      depositsCents: total((row) => row.depositsCents),
      balancesCents: total((row) => row.balancesCents),
      outstandingCents: total((row) => row.outstandingCents),
      previousDepositsCents: window.compare ? total((row) => row.previousDepositsCents) : null,
      previousBalancesCents: window.compare ? total((row) => row.previousBalancesCents) : null,
      previousOutstandingCents: window.compare ? total((row) => row.previousOutstandingCents) : null,
    },
  }
}

export async function lapsedReport(window: ReportWindow) {
  const rules = await getRules()
  const rows = await query(
    `select distinct on (b.dog_id, b.category_id) b.dog_id, b.category_id, b.start_at, d.name as dog_name,
            cl.first_name, cl.last_name, cl.email, cl.phone, c.name as service_name, c.service_line
     from public.bookings b
     join public.dogs d on d.id = b.dog_id
     join public.clients cl on cl.id = b.client_id
     join public.service_categories c on c.id = b.category_id
     where b.site_id = any($1) and b.status in ('confirmed','checked_in','ready_for_pickup','completed')
       and (b.start_at at time zone 'Australia/Sydney')::date <= $2::date
       and ($3::text[] is null or c.service_line = any($3))
     order by b.dog_id, b.category_id, b.start_at desc`,
    [window.siteIds, window.to, window.serviceLines ?? null]
  )
  const items = rows.rows.flatMap((row) => {
    const weeksLimit = rules.lapsedWeeksByCategoryId[row.category_id]
    const lastVisit = dateOf(row.start_at)
    const weeksSince = Math.floor(daysBetween(lastVisit, window.to) / 7)
    if (!weeksLimit || weeksSince < weeksLimit) return []
    return [{
      id: `${row.dog_id}:${row.category_id}`,
      dogName: row.dog_name,
      ownerName: `${row.first_name} ${row.last_name}`,
      email: row.email,
      phone: row.phone,
      serviceName: row.service_name,
      lastVisit,
      weeksSince,
    }]
  })
  return { rows: items }
}

export async function inactivePackagesReport(window: ReportWindow) {
  const rows = await query(
    `select p.*, pr.name as package_name, pr.includes_adventure, pr.day_type, cl.first_name, cl.last_name, cl.home_site_id
     from public.package_passes p
     join public.package_products pr on pr.id = p.product_id
     join public.clients cl on cl.id = p.client_id
     where p.status = 'active' and p.visits_total > p.visits_used and cl.home_site_id = any($1)`,
    [window.siteIds]
  )
  const dogs = await query<{ pass_id: string; dog_id: string; name: string }>(
    `select pd.pass_id, pd.dog_id, d.name from public.package_pass_dogs pd join public.dogs d on d.id = pd.dog_id
     where pd.pass_id = any($1)`,
    [rows.rows.map((row) => row.id)]
  )
  const covered = (row: BookingRow) => {
    if (row.day_type === "adventure_only") return ["adventures"]
    return row.includes_adventure ? ["playcare", "adventures"] : ["playcare"]
  }
  const items = []
  for (const row of rows.rows) {
    const passDogs = dogs.rows.filter((dog) => dog.pass_id === row.id)
    const lines = covered(row)
    if (window.serviceLines && !lines.some((line) => window.serviceLines?.includes(line as ServiceLine))) continue
    const visits = passDogs.length
      ? await query(
          `select b.start_at, c.service_line from public.bookings b
           join public.service_categories c on c.id = b.category_id
           where b.dog_id = any($1) and b.status in ('confirmed','checked_in','ready_for_pickup','completed')`,
          [passDogs.map((dog) => dog.dog_id)]
        )
      : { rows: [] as BookingRow[] }
    const dates = visits.rows
      .filter((visit) => lines.includes(visit.service_line))
      .map((visit) => dateOf(visit.start_at))
      .sort()
    if (dates.some((date) => date >= window.from && date <= window.to)) continue
    const lastVisit = dates.filter((date) => date <= window.to).at(-1) ?? null
    const sinceDate = lastVisit ?? dateOf(row.purchased_at)
    items.push({
      id: row.id,
      packageName: row.package_name,
      dogNames: passDogs.map((dog) => dog.name).join(", "),
      ownerName: `${row.first_name} ${row.last_name}`,
      lastVisit,
      weeksSince: Math.floor(daysBetween(sinceDate, window.to) / 7),
      sessionsRemaining: row.visits_total - row.visits_used,
      expiresAt: dateOf(row.expires_at),
    })
  }
  items.sort((a, b) => b.weeksSince - a.weeksSince)
  return { rows: items }
}

const MEMBERSHIP_STATUS: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  pause_requested: "Pause requested",
  payment_failed: "Failed payment",
  cancelled: "Cancelled",
}

export async function membershipsReport(window: ReportWindow) {
  if (window.serviceLines && !window.serviceLines.includes("playcare")) {
    return {
      compare: window.compare,
      byStatus: Object.keys(MEMBERSHIP_STATUS).map((status) => ({
        status,
        label: MEMBERSHIP_STATUS[status],
        joined: 0,
        previousJoined: window.compare ? 0 : null,
      })),
      rows: [],
    }
  }
  const rows = await query(
    `select m.*, p.name as plan_name, cl.first_name, cl.last_name, cl.home_site_id
     from public.memberships m
     join public.membership_plans p on p.id = m.plan_id
     join public.clients cl on cl.id = m.client_id
     where cl.home_site_id = any($1)`,
    [window.siteIds]
  )
  const dogs = await query<{ membership_id: string; name: string }>(
    `select md.membership_id, d.name from public.membership_dogs md join public.dogs d on d.id = md.dog_id
     where md.membership_id = any($1)`,
    [rows.rows.map((row) => row.id)]
  )
  const statuses = Object.keys(MEMBERSHIP_STATUS)
  return {
    compare: window.compare,
    byStatus: statuses.map((status) => ({
      status,
      label: MEMBERSHIP_STATUS[status],
      joined: rows.rows.filter((row) => row.status === status && dateOf(row.joined_at) >= window.from && dateOf(row.joined_at) <= window.to).length,
      previousJoined: window.compare
        ? rows.rows.filter((row) => row.status === status && dateOf(row.joined_at) >= window.previousFrom && dateOf(row.joined_at) <= window.previousTo).length
        : null,
    })),
    rows: rows.rows.flatMap((row) => {
      if (dateOf(row.joined_at) > window.to) return []
      return [{
        id: row.id,
        clientName: `${row.first_name} ${row.last_name}`,
        dogNames: dogs.rows.filter((dog) => dog.membership_id === row.id).map((dog) => dog.name).join(", "),
        planName: row.plan_name,
        status: MEMBERSHIP_STATUS[row.status] ?? row.status,
        nextChargeAt: row.next_charge_at ? dateOf(row.next_charge_at) : null,
        joinedAt: dateOf(row.joined_at),
      }]
    }),
  }
}

function weekKeys(from: string, to: string) {
  const keys: string[] = []
  for (let date = weekStart(from); date <= to; date = addDays(date, 7)) {
    if (addDays(date, 7) <= to) keys.push(date)
  }
  return keys
}

function rateAt(grouped: Map<string, Map<ServiceLine, Set<string>>>, week: string, line?: ServiceLine) {
  const current = grouped.get(week)
  const next = grouped.get(addDays(week, 7))
  if (!current) return null
  let base = 0
  let kept = 0
  for (const [key, dogs] of current) {
    if (line && key !== line) continue
    base += dogs.size
    const later = next?.get(key)
    if (!later) continue
    for (const dogId of dogs) if (later.has(dogId)) kept += 1
  }
  if (base === 0) return null
  return Math.round((kept / base) * 1000) / 10
}

function average(values: (number | null)[]) {
  const present = values.filter((value): value is number => value !== null)
  if (present.length === 0) return 0
  return Math.round((present.reduce((sum, value) => sum + value, 0) / present.length) * 10) / 10
}

async function dogWeeks(window: ReportWindow, from: string, to: string) {
  const visits = await bookingsIn(window, from, addDays(to, 7), window.serviceLines, true)
  const grouped = new Map<string, Map<ServiceLine, Set<string>>>()
  for (const booking of visits) {
    if (!booking.dog_id) continue
    const line = booking.service_line as ServiceLine
    const week = weekStart(dateOf(booking.start_at))
    const lines = grouped.get(week) ?? new Map<ServiceLine, Set<string>>()
    const dogs = lines.get(line) ?? new Set<string>()
    dogs.add(booking.dog_id)
    lines.set(line, dogs)
    grouped.set(week, lines)
  }
  return grouped
}

export async function retentionReport(window: ReportWindow) {
  const currentDogs = await dogWeeks(window, window.from, window.to)
  const previousDogs = window.compare ? await dogWeeks(window, window.previousFrom, window.previousTo) : null
  const keys = weekKeys(window.from, window.to)
  const previousKeys = window.compare ? weekKeys(window.previousFrom, window.previousTo) : []
  const visits = (await bookingsIn(window, window.from, window.to, window.serviceLines, true)).filter((row) => row.dog_id)
  const previousVisits = window.compare
    ? (await bookingsIn(window, window.previousFrom, window.previousTo, window.serviceLines, true)).filter((row) => row.dog_id)
    : []
  const frequency = (rows: BookingRow[]) => {
    const dogs = new Set(rows.map((row) => row.dog_id))
    return dogs.size === 0 ? 0 : Math.round((rows.length / dogs.size) * 10) / 10
  }
  const lines = LINES.filter((line) => {
    if (window.serviceLines && !window.serviceLines.includes(line)) return false
    return keys.some((key) => currentDogs.get(key)?.has(line))
  })
  const counted = new Map<string, { name: string; owner: string; bookings: number; lines: Map<ServiceLine, number> }>()
  for (const booking of visits) {
    const line = booking.service_line as ServiceLine
    const row = counted.get(booking.dog_id) ?? {
      name: booking.dog_name ?? "Dog",
      owner: `${booking.first_name} ${booking.last_name}`,
      bookings: 0,
      lines: new Map<ServiceLine, number>(),
    }
    row.bookings += 1
    row.lines.set(line, (row.lines.get(line) ?? 0) + 1)
    counted.set(booking.dog_id, row)
  }
  return {
    compare: window.compare,
    frequency: frequency(visits),
    previousFrequency: window.compare ? frequency(previousVisits) : null,
    series: keys.map((key, index) => {
      const point: Record<string, string | number | null> = {
        label: shortLabel(key),
        rate: rateAt(currentDogs, key) ?? 0,
        previousRate: previousKeys[index] && previousDogs ? rateAt(previousDogs, previousKeys[index]) : null,
      }
      for (const line of lines) {
        point[line] = rateAt(currentDogs, key, line) ?? 0
        point[`previous_${line}`] = previousKeys[index] && previousDogs ? (rateAt(previousDogs, previousKeys[index], line) ?? 0) : null
      }
      return point
    }),
    byLine: lines.map((line) => ({
      line,
      label: SERVICE_LINE_LABELS[line],
      rate: average(keys.map((key) => rateAt(currentDogs, key, line))),
      previousRate: window.compare ? average(previousKeys.map((key) => rateAt(previousDogs!, key, line))) : null,
    })),
    dogs: [...counted.entries()]
      .sort((a, b) => b[1].bookings - a[1].bookings)
      .slice(0, 10)
      .map(([id, row]) => ({
        id,
        dogName: row.name,
        ownerName: row.owner,
        bookings: row.bookings,
        service: SERVICE_LINE_LABELS[[...row.lines.entries()].sort((a, b) => b[1] - a[1])[0][0]],
      })),
  }
}

async function introCohort(window: ReportWindow, from: string, to: string) {
  if (window.serviceLines && !window.serviceLines.includes("intro")) {
    return { intro: 0, second: 0, retained: 0 }
  }
  const intros = (await bookingsIn(window, from, to, ["intro"], true)).filter((row) => row.dog_id)
  const first = new Map<string, string>()
  for (const booking of intros) {
    const dogId = booking.dog_id as string
    const existing = first.get(dogId)
    if (!existing || String(booking.start_at) < existing) first.set(dogId, String(booking.start_at))
  }
  let second = 0
  let retained = 0
  for (const [dogId, introAt] of first) {
    const later = await query(
      `select b.start_at from public.bookings b
       join public.service_categories c on c.id = b.category_id
       where b.dog_id = $1 and b.start_at > $2
         and b.status not in ('cancelled','no_show','requested')
         and c.service_line <> 'intro'
       order by b.start_at`,
      [dogId, introAt]
    )
    if (later.rowCount === 0) continue
    second += 1
    if ((later.rowCount ?? 0) >= 2) retained += 1
  }
  return { intro: first.size, second, retained }
}

export async function introReport(window: ReportWindow) {
  const current = await introCohort(window, window.from, window.to)
  const previous = window.compare ? await introCohort(window, window.previousFrom, window.previousTo) : null
  return {
    compare: window.compare,
    steps: [
      { label: "Intro", count: current.intro, previousCount: previous?.intro ?? null },
      { label: "Second visit", count: current.second, previousCount: previous?.second ?? null },
      { label: "Retained", count: current.retained, previousCount: previous?.retained ?? null },
    ],
  }
}

export async function dailyMetrics(window: ReportWindow) {
  const rows = await bookingsIn(window, window.from, window.to, window.serviceLines, false)
  const grouped = new Map<string, { bookings: number; revenueCents: number; dogs: Set<string>; noShows: number; cancellations: number }>()
  for (const row of rows) {
    const key = `${row.site_id}:${dateOf(row.start_at)}:${row.service_line}`
    const current = grouped.get(key) ?? { bookings: 0, revenueCents: 0, dogs: new Set<string>(), noShows: 0, cancellations: 0 }
    current.bookings += 1
    current.revenueCents += Number(row.price_cents ?? 0)
    if (row.dog_id) current.dogs.add(row.dog_id)
    if (row.status === "no_show") current.noShows += 1
    if (row.status === "cancelled") current.cancellations += 1
    grouped.set(key, current)
  }
  return [...grouped.entries()].map(([key, value]) => {
    const [siteId, date, serviceLine] = key.split(":")
    return {
      siteId,
      date,
      serviceLine,
      bookings: value.bookings,
      revenueCents: value.revenueCents,
      dogs: value.dogs.size,
      newDogs: 0,
      depositsCents: 0,
      balancesCollectedCents: 0,
      noShows: value.noShows,
      cancellations: value.cancellations,
    }
  })
}
