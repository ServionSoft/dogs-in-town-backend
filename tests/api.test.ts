import request from "supertest"
import { afterAll, describe, expect, it } from "vitest"

import { createApp } from "../src/app.js"
import { pool } from "../src/database/pool.js"
import { createAuthUser } from "../src/modules/auth/supabase-auth.js"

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
  await pool.end()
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
    const tokenA = registered.body.data.accessToken as string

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
        dates: ["2026-12-22"],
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
          slots: [{ date: "2026-12-22", time: "09:00", startAt: "2026-12-21T22:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    expect(created.body.data.outcome).toBe("pending_integration")

    const purchase = await request(app).post("/api/v1/commerce/purchases/package").set("Authorization", `Bearer ${token}`)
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
