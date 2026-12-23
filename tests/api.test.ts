import request from "supertest"
import { afterAll, describe, expect, it } from "vitest"

import { createApp } from "../src/app.js"
import { pool } from "../src/database/pool.js"
import { createAuthUser } from "../src/modules/auth/supabase-auth.js"
import { takeCapturedMail } from "../src/modules/mail/mailer.js"

async function latestCode(email: string) {
  const match = [...takeCapturedMail()].reverse().find((item) => item.to === email && /\b\d{6}\b/.test(item.text))
  const code = match?.text.match(/\b(\d{6})\b/)?.[1]
  expect(code).toBeTruthy()
  return code as string
}

async function verifyClient(email: string, token: string) {
  const code = await latestCode(email)
  const verified = await request(app).post("/api/v1/auth/verify-email").set("Authorization", `Bearer ${token}`).send({ code })
  expect(verified.status).toBe(200)
}

const app = createApp()
const stamp = Date.now()
const clientA = {
  firstName: "Phase",
  lastName: "OneA",
  email: `phase1.a.${stamp}@example.com`,
  phone: "0412345678",
  homeSiteId: "paddington",
  password: "PhaseOneTest1",
  confirmPassword: "PhaseOneTest1",
}
const clientB = {
  ...clientA,
  lastName: "OneB",
  email: `phase1.b.${stamp}@example.com`,
}

afterAll(async () => {
  // The shared pool stays open so later test files can keep using the database.
})

describe("health and catalogue", () => {
  it("reports a live database", async () => {
    const response = await request(app).get("/health")
    expect(response.status).toBe(200)
    expect(response.body.success).toBe(true)
    expect(response.body.data.database).toBe("up")
  })

  it("returns the five sites and service catalogue", async () => {
    const sites = await request(app).get("/api/v1/sites")
    const services = await request(app).get("/api/v1/services")
    expect(sites.status).toBe(200)
    expect(sites.body.data).toHaveLength(5)
    expect(services.body.data.length).toBeGreaterThan(0)
  })
})

describe("customer auth and isolation", () => {
  it("registers, creates a dog, and blocks another customer", async () => {
    const registered = await request(app).post("/api/v1/auth/register").send(clientA)
    expect(registered.status).toBe(201)
    expect(registered.body.data.session.emailVerified).toBe(false)
    const tokenA = registered.body.data.accessToken as string
    const blocked = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ draft: { categoryId: "intro", variantId: "x", dogIds: [], attendees: 1, siteId: "paddington", slots: [], nights: 0, addOnIds: [], formAnswers: {}, consents: { terms: true } } })
    expect(blocked.status).toBe(403)
    expect(blocked.body.error.code).toBe("EMAIL_NOT_VERIFIED")
    await verifyClient(clientA.email, tokenA)

    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        name: "Maple",
        breed: "Kelpie",
        sex: "female",
        weightKg: 18,
        birthDate: "2021-04-12",
        desexed: true,
      })
    expect(dog.status).toBe(201)

    const other = await request(app).post("/api/v1/auth/register").send(clientB)
    expect(other.status).toBe(201)
    const tokenB = other.body.data.accessToken as string
    await verifyClient(clientB.email, tokenB)

    const isolated = await request(app).get(`/api/v1/dogs/${dog.body.data.id}`).set("Authorization", `Bearer ${tokenB}`)
    expect(isolated.status).toBe(403)
  })

  it("rejects unauthenticated dog access", async () => {
    const response = await request(app).get("/api/v1/dogs")
    expect(response.status).toBe(401)
  })
})

describe("booking and phase 2 pending states", () => {
  it("returns pending availability and stores a requested booking without claiming payment", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    expect(login.status).toBe(200)
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const dogId = dogs.body.data[0].id as string
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string }[] }) => item.variants.length > 0)
    const availability = await request(app)
      .post("/api/v1/bookings/availability")
      .set("Authorization", `Bearer ${token}`)
      .send({
        categoryId: category.id,
        variantId: category.variants[0].id,
        siteId: "paddington",
        dogCount: 1,
        dates: ["2027-01-12"],
      })
    expect(availability.status).toBe(200)
    expect(availability.body.data[0].slots).toEqual([])
    expect(availability.body.data[0].closedReason).toMatch(/Acuity/)

    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [dogId],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-01-12", time: "09:00", startAt: "2027-01-11T22:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    expect(created.body.data.outcome).toBe("pending_integration")

    const packages = await request(app).get("/api/v1/packages")
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/package")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: packages.body.data[0].id })
    expect(purchase.status).toBe(409)
    expect(purchase.body.error.code).toBe("INTEGRATION_PENDING")
  })

  it("calculates booking quotes on the server", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string; priceCents: number }[] }) => item.variants.length > 0)
    const quote = await request(app)
      .post("/api/v1/bookings/quote")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [],
          attendees: 0,
          siteId: "paddington",
          slots: [],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: {},
        },
      })
    expect(quote.status).toBe(200)
    expect(quote.body.data.fullPriceCents).toBeGreaterThan(0)
    expect(quote.body.data.isEstimate).toBe(true)
    expect(Array.isArray(quote.body.data.lines)).toBe(true)
  })

  it("prices a two-dog package once and stores booking totals that match the quote", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const secondDog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Pepper",
        breed: "Kelpie",
        sex: "male",
        weightKg: 16,
        birthDate: "2020-08-01",
        desexed: true,
      })
    expect(secondDog.status).toBe(201)
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const dogIds = dogs.body.data.map((dog: { id: string }) => dog.id).slice(0, 2)
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { id: string }) => item.id === "intro")
    const variant = category.variants.find((item: { dogCount: number }) => item.dogCount === 2)
    expect(variant).toBeTruthy()
    const draft = {
      categoryId: category.id,
      variantId: variant.id,
      dogIds,
      attendees: 1,
      siteId: "paddington",
      slots: [{ date: "2027-03-09", time: "09:00", startAt: "2027-03-08T22:00:00.000Z" }],
      nights: 0,
      addOnIds: [],
      formAnswers: {},
      consents: { terms: true },
    }
    const quote = await request(app).post("/api/v1/bookings/quote").set("Authorization", `Bearer ${token}`).send({ draft })
    expect(quote.status).toBe(200)
    expect(quote.body.data.fullPriceCents).toBe(variant.priceCents)
    const created = await request(app).post("/api/v1/bookings").set("Authorization", `Bearer ${token}`).send({ draft })
    expect(created.status).toBe(201)
    const group = await request(app).get(`/api/v1/bookings/groups/${created.body.data.groupId}`).set("Authorization", `Bearer ${token}`)
    expect(group.status).toBe(200)
    const stored = group.body.data.bookings.reduce((sum: number, item: { totalCents: number }) => sum + item.totalCents, 0)
    expect(stored).toBe(quote.body.data.fullPriceCents)
    const pending = group.body.data.bookings.reduce((sum: number, item: { outstandingCents: number }) => sum + item.outstandingCents, 0)
    expect(pending).toBe(quote.body.data.dueNowCents)
  })
})

describe("staff isolation and reports", () => {
  it("blocks customers from staff and report endpoints", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const staff = await request(app).get("/api/v1/staff/today?date=2026-12-21").set("Authorization", `Bearer ${token}`)
    const reports = await request(app).get("/api/v1/reports/filters").set("Authorization", `Bearer ${token}`)
    expect(staff.status).toBe(403)
    expect(reports.status).toBe(403)
  })

  it("keeps paddington staff off alexandria records", async () => {
    const email = `phase1.desk.${stamp}@example.com`
    const password = "PhaseOneStaff1"
    const authUserId = await createAuthUser(email, password)
    const staff = await pool.query<{ id: string }>(
      "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,'Desk Test',$2,'front_desk',true) returning id",
      [authUserId, email]
    )
    await pool.query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,'paddington')", [staff.rows[0].id])
    const login = await request(app).post("/api/v1/auth/login").send({ email, password })
    expect(login.status).toBe(200)
    const token = login.body.data.accessToken as string
    const alexandria = await pool.query<{ id: string }>("select id from public.bookings where site_id = 'alexandria' limit 1")
    if (alexandria.rowCount) {
      const blocked = await request(app).get(`/api/v1/staff/bookings/${alexandria.rows[0].id}`).set("Authorization", `Bearer ${token}`)
      expect(blocked.status).toBe(403)
    }
    const today = await request(app).get("/api/v1/staff/today?date=2026-12-21").set("Authorization", `Bearer ${token}`)
    expect(today.status).toBe(200)
    expect(today.body.data.siteName).toBeTruthy()
  })

  it("returns report filters for an admin and overview from persisted bookings", async () => {
    const email = `phase1.admin.${stamp}@example.com`
    const password = "PhaseOneAdmin1"
    const authUserId = await createAuthUser(email, password)
    await pool.query(
      "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,'Admin Test',$2,'admin',true)",
      [authUserId, email]
    )
    const login = await request(app).post("/api/v1/auth/login").send({ email, password })
    const token = login.body.data.accessToken as string
    expect(login.body.data.session.siteIds).toHaveLength(5)
    expect(login.body.data.session.activeSiteId).toBeTruthy()
    const filters = await request(app).get("/api/v1/reports/filters").set("Authorization", `Bearer ${token}`)
    expect(filters.status).toBe(200)
    expect(filters.body.data.sites).toHaveLength(5)
    const overview = await request(app)
      .post("/api/v1/reports/overview")
      .set("Authorization", `Bearer ${token}`)
      .send({ from: "2026-12-01", to: "2026-12-21", compare: true })
    expect(overview.status).toBe(200)
    expect(overview.body.data.current).toHaveProperty("bookings")
    expect(Array.isArray(overview.body.data.series)).toBe(true)
  })
})

describe("checkout discounts and payment safety", () => {
  it("applies wallet credit on checkout preview without charging a card", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const session = await request(app).get("/api/v1/auth/session").set("Authorization", `Bearer ${token}`)
    const clientId = session.body.data.userId as string
    await pool.query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [clientId])
    await pool.query(
      "insert into public.wallet_entries (client_id, type, amount_cents, reason) values ($1,'credit_issued',5000,'Test credit')",
      [clientId]
    )
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string }[] }) => item.variants.length > 0)
    const preview = await request(app)
      .post("/api/v1/checkout/preview")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [],
          slots: [],
          nights: 0,
          addOnIds: [],
        },
        choice: { redemption: null, couponCode: null, useWallet: true },
      })
    expect(preview.status).toBe(200)
    expect(preview.body.data.walletAppliedCents).toBeGreaterThan(0)
    expect(preview.body.data.dueNowCents).toBeLessThan(preview.body.data.fullPriceCents)
  })

  it("rejects an invalid booking coupon", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string }[] }) => item.variants.length > 0)
    const preview = await request(app)
      .post("/api/v1/checkout/preview")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: { categoryId: category.id, variantId: category.variants[0].id, dogIds: [], slots: [], nights: 0, addOnIds: [] },
        choice: { redemption: null, couponCode: "NOT-A-REAL-COUPON", useWallet: false },
      })
    expect(preview.status).toBe(422)
    expect(preview.body.error.code).toBe("COUPON_INVALID")
  })

  it("rejects an unsigned Stripe webhook", async () => {
    const response = await request(app).post("/webhooks/stripe").set("Content-Type", "application/json").send({ id: "evt_test" })
    expect(response.status).toBe(400)
  })

  it("sets an httpOnly session cookie on login", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    expect(login.status).toBe(200)
    const cookies = login.headers["set-cookie"]
    expect(String(cookies)).toMatch(/dit\.access=/)
    expect(String(cookies)).toMatch(/HttpOnly/i)
    const dogs = await request(app).get("/api/v1/dogs").set("Cookie", cookies)
    expect(dogs.status).toBe(200)
  })

  it("rejects a duplicate booking for the same dog and time", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string }[] }) => item.variants.length > 0)
    const draft = {
      categoryId: category.id,
      variantId: category.variants[0].id,
      dogIds: [dogs.body.data[0].id],
      attendees: 1,
      siteId: "paddington",
      slots: [{ date: "2027-01-13", time: "09:00", startAt: "2027-01-12T22:00:00.000Z" }],
      nights: 0,
      addOnIds: [],
      formAnswers: {},
      consents: { terms: true },
    }
    const first = await request(app).post("/api/v1/bookings").set("Authorization", `Bearer ${token}`).send({ draft })
    expect(first.status).toBe(201)
    const second = await request(app).post("/api/v1/bookings").set("Authorization", `Bearer ${token}`).send({ draft })
    expect(second.status).toBe(409)
    expect(second.body.error.code).toBe("DUPLICATE_BOOKING")
  })

  it("keeps saved-card setup pending without Stripe", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const setup = await request(app).post("/api/v1/commerce/payment-methods/setup").set("Authorization", `Bearer ${token}`).send({})
    expect(setup.status).toBe(409)
    expect(setup.body.error.code).toBe("INTEGRATION_PENDING")
  })
})

describe("request safety", () => {
  it("rejects malformed JSON with 400", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{email:broken")
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe("INVALID_JSON")
  })

  it("rejects a booking inside the service notice window", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { minNoticeDays: number; variants: { id: string }[] }) => item.minNoticeDays > 0 && item.variants.length > 0)
    expect(category).toBeTruthy()
    const start = new Date(Date.now() + 2 * 60 * 60 * 1000)
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(start)
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [dogs.body.data[0].id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date, time: "09:00", startAt: start.toISOString() }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(422)
  })

  it("rejects playcare until the dog has passed intro", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { id: string }) => item.id === "playcare")
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [dogs.body.data[0].id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-02-02", time: "09:00", startAt: "2027-02-01T22:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(422)
    expect(created.body.error.code).toBe("DOG_NOT_ELIGIBLE")
  })

  it("cancels a requested booking outside the 24-hour window", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const mine = await request(app).get("/api/v1/bookings/mine?view=requests").set("Authorization", `Bearer ${token}`)
    const booking = mine.body.data.items.find((item: { status: string; startAt: string }) => item.status === "requested" && new Date(item.startAt).getTime() - Date.now() > 24 * 60 * 60 * 1000)
    expect(booking).toBeTruthy()
    const cancelled = await request(app).post(`/api/v1/bookings/${booking.id}/cancel`).set("Authorization", `Bearer ${token}`)
    expect(cancelled.status).toBe(200)
  })

  it("redeems a gift card once and credits the wallet", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const code = `GC-${stamp}`
    await pool.query(
      `insert into public.gift_cards (code, amount_cents, balance_cents, purchaser_name, purchaser_email, recipient_name, recipient_email)
       values ($1, 2500, 2500, 'Buyer', 'buyer@example.com', 'Maple', $2)`,
      [code, clientA.email]
    )
    const redeemed = await request(app).post("/api/v1/commerce/gift-cards/redeem").set("Authorization", `Bearer ${token}`).send({ code })
    expect(redeemed.status).toBe(200)
    expect(redeemed.body.data.balanceCents).toBeGreaterThanOrEqual(2500)
    const again = await request(app).post("/api/v1/commerce/gift-cards/redeem").set("Authorization", `Bearer ${token}`).send({ code })
    expect(again.status).toBe(422)
    expect(again.body.error.code).toBe("GIFT_CARD_EMPTY")
  })

  it("rejects a non-image dog photo", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const uploaded = await request(app)
      .post(`/api/v1/files/dogs/${dogs.body.data[0].id}/photo`)
      .set("Authorization", `Bearer ${token}`)
      .attach("file", Buffer.from("not-an-image"), "notes.txt")
    expect(uploaded.status).toBe(422)
  })

  it("returns unpaid bookings on the staff today board", async () => {
    const email = `phase1.desk.today.${stamp}@example.com`
    const password = "PhaseOneStaff1"
    const authUserId = await createAuthUser(email, password)
    const staff = await pool.query<{ id: string }>(
      "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,'Desk Today',$2,'front_desk',true) returning id",
      [authUserId, email]
    )
    await pool.query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,'paddington')", [staff.rows[0].id])
    const login = await request(app).post("/api/v1/auth/login").send({ email, password })
    const token = login.body.data.accessToken as string
    const today = await request(app).get("/api/v1/staff/today?date=2027-01-12").set("Authorization", `Bearer ${token}`)
    expect(today.status).toBe(200)
    expect(Array.isArray(today.body.data.unpaid)).toBe(true)
    expect(today.body.data.capacity.total).toBeGreaterThan(0)
  })

  it("lets an admin update site capacity", async () => {
    const email = `phase1.admin.capacity.${stamp}@example.com`
    const password = "PhaseOneAdmin1"
    const authUserId = await createAuthUser(email, password)
    await pool.query(
      "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,'Admin Capacity',$2,'admin',true)",
      [authUserId, email]
    )
    const login = await request(app).post("/api/v1/auth/login").send({ email, password })
    const token = login.body.data.accessToken as string
    const sites = await request(app).get("/api/v1/sites")
    const paddington = sites.body.data.find((site: { id: string }) => site.id === "paddington")
    const original = paddington.dayCapacity as number
    const updated = await request(app)
      .patch("/api/v1/admin/sites/paddington")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: paddington.name,
        address: paddington.address,
        suburb: paddington.suburb,
        postcode: paddington.postcode,
        openingHours: paddington.openingHours,
        categoryIds: paddington.categoryIds,
        isTransportHub: paddington.isTransportHub,
        acuityCalendarId: paddington.acuityCalendarId,
        dayCapacity: original,
      })
    expect(updated.status).toBe(200)
    const after = await request(app).get("/api/v1/sites")
    expect(after.body.data.find((site: { id: string }) => site.id === "paddington").dayCapacity).toBe(original)
  })

  it("rejects an invalid access token", async () => {
    const response = await request(app).get("/api/v1/dogs").set("Authorization", "Bearer not-a-token")
    expect(response.status).toBe(401)
  })

  it("rejects a past booking slot", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const dogs = await request(app).get("/api/v1/dogs").set("Authorization", `Bearer ${token}`)
    const services = await request(app).get("/api/v1/services")
    const category = services.body.data.find((item: { variants: { id: string }[] }) => item.variants.length > 0)
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        draft: {
          categoryId: category.id,
          variantId: category.variants[0].id,
          dogIds: [dogs.body.data[0].id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2020-01-01", time: "09:00", startAt: "2020-01-01T00:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(422)
  })
})

describe("notifications and account recovery", () => {
  it("lists welcome notifications, marks them read, and stores preferences", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const inbox = await request(app).get("/api/v1/notifications").set("Authorization", `Bearer ${token}`)
    expect(inbox.status).toBe(200)
    expect(inbox.body.data.total).toBeGreaterThan(0)
    expect(inbox.body.data.unreadCount).toBeGreaterThan(0)
    const first = inbox.body.data.items[0]
    const read = await request(app).post(`/api/v1/notifications/${first.id}/read`).set("Authorization", `Bearer ${token}`)
    expect(read.status).toBe(200)
    const prefs = await request(app)
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${token}`)
      .send({
        emailEnabled: true,
        inAppEnabled: true,
        bookingUpdates: false,
        paymentUpdates: true,
        accountUpdates: true,
        operationalUpdates: true,
      })
    expect(prefs.status).toBe(200)
    expect(prefs.body.data.bookingUpdates).toBe(false)
    const deliveries = await request(app).get("/api/v1/notifications/deliveries").set("Authorization", `Bearer ${token}`)
    expect(deliveries.status).toBe(200)
    expect(deliveries.body.data.some((row: { status: string }) => row.status === "accepted")).toBe(true)
  })

  it("does not create a second welcome notification for the same registration", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientA.email, password: clientA.password })
    const token = login.body.data.accessToken as string
    const inbox = await request(app).get("/api/v1/notifications").set("Authorization", `Bearer ${token}`)
    const welcomes = inbox.body.data.items.filter((item: { type: string }) => item.type === "account.welcome")
    expect(welcomes).toHaveLength(1)
  })

  it("deactivates, blocks login, and recovers a customer account", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: clientB.email, password: clientB.password })
    const token = login.body.data.accessToken as string
    const deactivated = await request(app).post("/api/v1/customers/me/deactivate").set("Authorization", `Bearer ${token}`)
    expect(deactivated.status).toBe(200)
    const blocked = await request(app).post("/api/v1/auth/login").send({ email: clientB.email, password: clientB.password })
    expect(blocked.status).toBe(403)
    expect(blocked.body.error.code).toBe("ACCOUNT_DISABLED")
    const requested = await request(app).post("/api/v1/auth/recover/request").send({ email: clientB.email })
    expect(requested.status).toBe(200)
    const code = await latestCode(clientB.email)
    const recovered = await request(app).post("/api/v1/auth/recover").send({ email: clientB.email, code })
    expect(recovered.status).toBe(200)
    const again = await request(app).post("/api/v1/auth/login").send({ email: clientB.email, password: clientB.password })
    expect(again.status).toBe(200)
  })

  it("lets staff read their notification inbox", async () => {
    const email = `phase1.desk.notify.${stamp}@example.com`
    const password = "PhaseOneStaff1"
    const authUserId = await createAuthUser(email, password)
    const staff = await pool.query<{ id: string }>(
      "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,'Desk Notify',$2,'front_desk',true) returning id",
      [authUserId, email]
    )
    await pool.query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,'paddington')", [staff.rows[0].id])
    const login = await request(app).post("/api/v1/auth/login").send({ email, password })
    expect(login.status).toBe(200)
    const inbox = await request(app).get("/api/v1/notifications").set("Authorization", `Bearer ${login.body.data.accessToken}`)
    expect(inbox.status).toBe(200)
    expect(Array.isArray(inbox.body.data.items)).toBe(true)
  })
})

