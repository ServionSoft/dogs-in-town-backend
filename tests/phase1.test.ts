import request from "supertest"
import { afterAll, describe, expect, it } from "vitest"

import { createApp } from "../src/app.js"
import { pool } from "../src/database/pool.js"
import { createAuthUser } from "../src/modules/auth/supabase-auth.js"
import { takeCapturedMail } from "../src/modules/mail/mailer.js"

const app = createApp()
const stamp = Date.now()

async function latestCode(email: string) {
  const match = [...takeCapturedMail()].reverse().find((item) => item.to === email && /\b\d{6}\b/.test(item.text))
  const code = match?.text.match(/\b(\d{6})\b/)?.[1]
  expect(code).toBeTruthy()
  return code as string
}

async function registerClient() {
  const email = `phase1.fix.${stamp}.${Math.random().toString(16).slice(2)}@example.com`
  const password = "PhaseOneTest1"
  const registered = await request(app).post("/api/v1/auth/register").send({
    firstName: "Phase",
    lastName: "Fix",
    email,
    phone: "0412345678",
    homeSiteId: "paddington",
    password,
    confirmPassword: password,
  })
  expect(registered.status).toBe(201)
  const token = registered.body.data.accessToken as string
  const code = await latestCode(email)
  const verified = await request(app).post("/api/v1/auth/verify-email").set("Authorization", `Bearer ${token}`).send({ code })
  expect(verified.status).toBe(200)
  return { email, password, token, clientId: registered.body.data.session.userId as string }
}

async function staffToken(role: "admin" | "manager" | "front_desk", siteId = "paddington") {
  const email = `phase1.${role}.${stamp}.${Math.random().toString(16).slice(2)}@example.com`
  const password = "PhaseOneStaff1"
  const authUserId = await createAuthUser(email, password)
  const staff = await pool.query<{ id: string }>(
    "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,$2,$3,$4,true) returning id",
    [authUserId, `${role} ${stamp}`, email, role]
  )
  await pool.query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,$2)", [staff.rows[0].id, siteId])
  const login = await request(app).post("/api/v1/auth/login").send({ email, password })
  expect(login.status).toBe(200)
  return { token: login.body.data.accessToken as string, capabilities: login.body.data.session.capabilities as string[], staffId: staff.rows[0].id }
}

afterAll(async () => {
  const leftover = await pool.query<{ id: string }>("select id from public.sites where name like 'Test Site%'")
  for (const site of leftover.rows) {
    await pool.query("delete from public.site_categories where site_id = $1", [site.id])
    await pool.query("delete from public.site_capacity where site_id = $1", [site.id])
    await pool.query("delete from public.staff_site_assignments where site_id = $1", [site.id])
    await pool.query("delete from public.sites where id = $1", [site.id])
  }
})

describe("phase 1 booking and catalogue mappers", () => {
  it("accepts ignoreBookingIds and does not invent Acuity slots", async () => {
    const client = await registerClient()
    const availability = await request(app)
      .post("/api/v1/bookings/availability")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        categoryId: "playcare",
        variantId: "playcare-1",
        siteId: "paddington",
        dogCount: 1,
        dates: ["2027-02-02"],
        ignoreBookingIds: ["00000000-0000-0000-0000-000000000001"],
      })
    expect(availability.status).toBe(200)
    expect(availability.body.data[0].slots).toEqual([])
    expect(availability.body.data[0].closedReason).toMatch(/Acuity/)
  })

  it("returns transport windows from persisted zone rows", async () => {
    const zones = await request(app).get("/api/v1/transport-zones")
    expect(zones.status).toBe(200)
    expect(zones.body.data[0].pickupWindow).toBeTruthy()
    expect(zones.body.data[0].dropoffWindow).toBeTruthy()
  })

  it("lists flea add-ons from the catalogue", async () => {
    const addOns = await request(app).get("/api/v1/add-ons")
    expect(addOns.status).toBe(200)
    const flea = addOns.body.data.find((item: { id: string }) => item.id === "flea-standard")
    expect(flea.priceCents).toBe(2000)
  })

  it("does not attach daycare extras to grooming services", async () => {
    const service = await request(app).get("/api/v1/services/full-groom")
    expect(service.status).toBe(200)
    expect(service.body.data.category.addOnIds).toContain("flea-standard")
    expect(service.body.data.category.addOnIds).not.toContain("playcare-full-addon")
    const nails = await request(app).get("/api/v1/services/nails-ears-teeth")
    expect(nails.body.data.category.addOnIds).not.toContain("flea-standard")
  })
})

describe("phase 1 commerce", () => {
  it("lets a guest start gift-card checkout without a 401", async () => {
    const products = await request(app).get("/api/v1/gift-cards/products")
    const productId = products.body.data[0].id as string
    const purchase = await request(app).post("/api/v1/commerce/purchases/gift-card").send({
      productId,
      recipientName: "Guest Friend",
      recipientEmail: "friend@example.com",
      purchaserName: "Guest Buyer",
      purchaserEmail: "buyer@example.com",
      message: "Enjoy",
    })
    expect(purchase.status).not.toBe(401)
    expect(["INTEGRATION_PENDING", "requires_checkout"]).toContain(
      purchase.status === 409 ? purchase.body.error.code : purchase.body.data.outcome
    )
    const manager = await staffToken("manager")
    const staffGuest = await request(app)
      .post("/api/v1/commerce/purchases/gift-card")
      .set("Authorization", `Bearer ${manager.token}`)
      .send({
        productId,
        recipientName: "Guest Friend",
        recipientEmail: "friend@example.com",
        purchaserName: "Staff Buyer",
        purchaserEmail: "staff.buyer@example.com",
      })
    expect(staffGuest.status).not.toBe(401)
    expect(staffGuest.status).not.toBe(403)
    expect(staffGuest.body.error.code).toBe("INTEGRATION_PENDING")
  })

  it("rejects a membership purchase without a start date", async () => {
    const client = await registerClient()
    const plans = await request(app).get("/api/v1/memberships/plans")
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/membership")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ planId: plans.body.data[0].id })
    expect(purchase.status).toBe(422)
  })

  it("fulfils a zero-value package coupon without Stripe", async () => {
    const client = await registerClient()
    const products = await request(app).get("/api/v1/packages")
    const product = products.body.data.find((item: { dogCount: number }) => item.dogCount === 1) ?? products.body.data[0]
    const couponId = `pcoupon-zero-${stamp}`
    await pool.query(
      `insert into public.package_coupons (id, code, discount_type, percent_off, use_type, active)
       values ($1,$2,'percent',100,'unlimited',true)`,
      [couponId, `ZERO${stamp}`]
    )
    await pool.query("insert into public.package_coupon_products (coupon_id, product_id) values ($1,$2)", [couponId, product.id])
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/package")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ productId: product.id, couponCode: `ZERO${stamp}`, dogIds: [dog.body.data.id] })
    expect(purchase.status).toBe(201)
    expect(purchase.body.data.outcome).toBe("completed")
    const receipt = await request(app)
      .get(`/api/v1/commerce/purchases/${purchase.body.data.purchaseId}`)
      .set("Authorization", `Bearer ${client.token}`)
    expect(receipt.body.data.status).toBe("completed")
    const passes = await request(app).get(`/api/v1/commerce/packages/${client.clientId}`).set("Authorization", `Bearer ${client.token}`)
    expect(passes.body.data[0].redemptions).toEqual([])
  })

  it("requires an uploaded pause proof", async () => {
    const client = await registerClient()
    const membershipId = "00000000-0000-0000-0000-000000000099"
    const paused = await request(app)
      .post(`/api/v1/commerce/memberships/${membershipId}/pause`)
      .set("Authorization", `Bearer ${client.token}`)
      .send({ from: "2027-01-01", to: "2027-01-14", reason: "Travel for work", proofFileName: "letter.pdf" })
    expect([404, 422]).toContain(paused.status)
  })

  it("persists pause proof on the membership and approval", async () => {
    const client = await registerClient()
    const plans = await request(app).get("/api/v1/memberships/plans")
    const membership = await pool.query<{ id: string }>(
      `insert into public.memberships (client_id, plan_id, code, reset_weekday, status)
       values ($1,$2,$3,1,'active') returning id`,
      [client.clientId, plans.body.data[0].id, `MEM${stamp}${Math.random().toString(16).slice(2, 8)}`]
    )
    const proof = await pool.query<{ id: string }>(
      `insert into public.file_assets (owner_client_id, uploaded_by, bucket, object_path, file_name, mime_type, size_bytes, kind)
       values ($1,$2,'approval-proofs',$3,'vet-letter.pdf','application/pdf',1200,'pause_proof') returning id`,
      [client.clientId, client.clientId, `phase1/${stamp}/${membership.rows[0].id}.pdf`]
    )
    const missing = await request(app)
      .post(`/api/v1/commerce/memberships/${membership.rows[0].id}/pause`)
      .set("Authorization", `Bearer ${client.token}`)
      .send({ from: "2027-01-01", to: "2027-01-14", reason: "Travel for work" })
    expect(missing.status).toBe(422)
    const paused = await request(app)
      .post(`/api/v1/commerce/memberships/${membership.rows[0].id}/pause`)
      .set("Authorization", `Bearer ${client.token}`)
      .send({ from: "2027-01-01", to: "2027-01-14", reason: "Travel for work", proofFileId: proof.rows[0].id })
    expect(paused.status).toBe(200)
    const stored = await pool.query<{ pause_proof_file_id: string; status: string }>(
      "select pause_proof_file_id, status from public.memberships where id = $1",
      [membership.rows[0].id]
    )
    expect(stored.rows[0].pause_proof_file_id).toBe(proof.rows[0].id)
    expect(stored.rows[0].status).toBe("pause_requested")
    const approval = await pool.query<{ proof_file_id: string }>(
      "select proof_file_id from public.approvals where reference_id = $1 and type = 'membership_pause'",
      [membership.rows[0].id]
    )
    expect(approval.rows[0].proof_file_id).toBe(proof.rows[0].id)
  })

  it("returns real package redemption history", async () => {
    const client = await registerClient()
    const products = await request(app).get("/api/v1/packages")
    const product = products.body.data.find((item: { dogCount: number }) => item.dogCount === 1) ?? products.body.data[0]
    const couponId = `pcoupon-redeem-${stamp}`
    await pool.query(
      `insert into public.package_coupons (id, code, discount_type, percent_off, use_type, active)
       values ($1,$2,'percent',100,'unlimited',true)`,
      [couponId, `REDEEM${stamp}`]
    )
    await pool.query("insert into public.package_coupon_products (coupon_id, product_id) values ($1,$2)", [couponId, product.id])
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/package")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ productId: product.id, couponCode: `REDEEM${stamp}`, dogIds: [dog.body.data.id] })
    expect(purchase.status).toBe(201)
    const passes = await request(app).get(`/api/v1/commerce/packages/${client.clientId}`).set("Authorization", `Bearer ${client.token}`)
    const booking = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-05-05", time: "09:00", startAt: "2027-05-04T23:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(booking.status).toBe(201)
    const created = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    await pool.query("update public.bookings set pass_redemption_id = $2 where id = $1", [created.rows[0].id, passes.body.data[0].id])
    const history = await request(app).get(`/api/v1/commerce/packages/${client.clientId}`).set("Authorization", `Bearer ${client.token}`)
    expect(history.body.data[0].redemptions).toEqual(
      expect.arrayContaining([expect.objectContaining({ bookingId: created.rows[0].id, dogName: "Maple" })])
    )
  })

  it("paginates receipts and titles them from payment type", async () => {
    const client = await registerClient()
    for (let index = 0; index < 21; index += 1) {
      await pool.query(
        `insert into public.payments (client_id, type, status, channel, amount_cents, provider)
         values ($1,'gift_card','succeeded','online',1000,'internal')`,
        [client.clientId]
      )
    }
    const page = await request(app).get("/api/v1/commerce/receipts?page=2").set("Authorization", `Bearer ${client.token}`)
    expect(page.status).toBe(200)
    expect(page.body.data.page).toBe(2)
    expect(page.body.data.pageSize).toBe(20)
    expect(page.body.data.total).toBe(21)
    expect(page.body.data.items).toHaveLength(1)
    expect(page.body.data.items[0].title).toBe("Gift card")
  })
})

describe("phase 1 staff, admin and reports", () => {
  it("returns staff capabilities from role_capabilities", async () => {
    const admin = await staffToken("admin")
    expect(admin.capabilities).toContain("catalogue.manage")
    const session = await request(app).get("/api/v1/auth/session").set("Authorization", `Bearer ${admin.token}`)
    expect(session.body.data.capabilities).toContain("catalogue.manage")
  })

  it("maps integration health and keeps Xero GET read-only", async () => {
    const admin = await staffToken("admin")
    const before = await pool.query("select count(*)::int as n from public.xero_mappings")
    const health = await request(app).get("/api/v1/admin/integrations").set("Authorization", `Bearer ${admin.token}`)
    expect(health.status).toBe(200)
    expect(["healthy", "degraded", "down", "not_connected"]).toContain(health.body.data[0].health)
    const mappings = await request(app).get("/api/v1/admin/xero-mappings").set("Authorization", `Bearer ${admin.token}`)
    expect(mappings.status).toBe(200)
    const after = await pool.query("select count(*)::int as n from public.xero_mappings")
    expect(after.rows[0].n).toBe(before.rows[0].n)
  })

  it("resolves a sync exception without calling a provider", async () => {
    const admin = await staffToken("admin")
    const created = await pool.query<{ id: string }>(
      `insert into public.sync_exceptions (provider, external_event_id, event_type, status, payload, error_summary)
       values ('xero',$1,'invoice','failed','{}'::jsonb,'Phase 1 test') returning id`,
      [`phase1-${stamp}`]
    )
    const resolved = await request(app)
      .post(`/api/v1/admin/sync-events/${created.rows[0].id}/resolve`)
      .set("Authorization", `Bearer ${admin.token}`)
    expect(resolved.status).toBe(200)
    expect(resolved.body.data.status).toBe("resolved")
  })

  it("updates every coupon field and writes an audit row", async () => {
    const admin = await staffToken("admin")
    const products = await request(app).get("/api/v1/packages")
    const created = await request(app)
      .post("/api/v1/admin/coupons")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        code: `EDIT${stamp}`,
        discountType: "percent",
        discountValue: "10",
        useType: "unlimited",
        maxUses: null,
        expiresOn: "2027-12-31",
        packageIds: [products.body.data[0].id],
        active: true,
      })
    expect(created.status).toBe(201)
    const listedAfterCreate = await request(app).get("/api/v1/admin/coupons").set("Authorization", `Bearer ${admin.token}`)
    const createdRow = listedAfterCreate.body.data.find((item: { id: string }) => item.id === created.body.data.id)
    expect(createdRow.expiresOn).toBe("2027-12-31")
    const patched = await request(app)
      .patch(`/api/v1/admin/coupons/${created.body.data.id}`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        code: `EDIT${stamp}`,
        discountType: "percent",
        discountValue: "25",
        useType: "unlimited",
        maxUses: null,
        expiresOn: "",
        packageIds: [products.body.data[0].id],
        active: true,
      })
    expect(patched.status).toBe(200)
    const listed = await request(app).get("/api/v1/admin/coupons").set("Authorization", `Bearer ${admin.token}`)
    const row = listed.body.data.find((item: { id: string }) => item.id === created.body.data.id)
    expect(row.percentOff).toBe(25)
    expect(row.expiresOn).toBeNull()
  })

  it("creates a catalogue site and restores without dropping bookings", { timeout: 120_000 }, async () => {
    const admin = await staffToken("admin")
    const created = await request(app)
      .post("/api/v1/admin/sites")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        name: `Test Site ${stamp}`,
        address: "1 Test Street",
        suburb: "Sydney",
        postcode: "2000",
        openingHours: "Mon-Fri 9-5",
        categoryIds: ["playcare"],
        isTransportHub: false,
        acuityCalendarId: "",
        dayCapacity: 8,
      })
    expect(created.status).toBe(201)
    const restored = await request(app).post("/api/v1/admin/catalogue/restore").set("Authorization", `Bearer ${admin.token}`)
    expect(restored.status).toBe(200)
    await pool.query("delete from public.site_categories where site_id = $1", [created.body.data.id])
    await pool.query("delete from public.site_capacity where site_id = $1", [created.body.data.id])
    await pool.query("delete from public.sites where id = $1", [created.body.data.id])
    const audit = await pool.query("select 1 from public.audit_logs where action = 'catalogue.create' and entity_id = $1", [created.body.data.id])
    expect(audit.rowCount).toBeGreaterThan(0)
  })

  it("persists manager all-sites report scope", async () => {
    const manager = await staffToken("manager")
    const scoped = await request(app).post("/api/v1/reports/scope").set("Authorization", `Bearer ${manager.token}`).send({ allSites: true })
    expect(scoped.status).toBe(200)
    const filters = await request(app).get("/api/v1/reports/filters").set("Authorization", `Bearer ${manager.token}`)
    expect(filters.body.data.managerScope).toBe("all")
    expect(filters.body.data.sites.length).toBeGreaterThan(1)
  })

  it("records a lapsed notification without claiming email delivery", async () => {
    const client = await registerClient()
    const manager = await staffToken("manager")
    const notice = await request(app)
      .post("/api/v1/reports/lapsed/notify")
      .set("Authorization", `Bearer ${manager.token}`)
      .send({ email: client.email, name: "Phase", service: "Play Care" })
    expect(notice.status).toBe(200)
    expect(notice.body.data.queued).toBe(true)
    expect(notice.body.data.emailStatus).toBeTruthy()
  })

  it("keeps staff booking lists on the active site", async () => {
    const desk = await staffToken("front_desk", "paddington")
    const other = await request(app)
      .get("/api/v1/bookings?siteId=alexandria")
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(other.status).toBe(403)
    const own = await request(app)
      .get("/api/v1/bookings?siteId=paddington")
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(own.status).toBe(200)
    const day = await request(app)
      .get("/api/v1/bookings?siteId=paddington&from=2027-04-07&to=2027-04-07")
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(day.status).toBe(200)
    expect(
      day.body.data.items.every(
        (item: { startAt: string }) =>
          new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(
            new Date(item.startAt)
          ) === "2027-04-07"
      )
    ).toBe(true)
  })

  it("does not confirm a request while Acuity is disconnected", async () => {
    const client = await registerClient()
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-03-10", time: "09:00", startAt: "2027-03-09T22:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    const booking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    const desk = await staffToken("front_desk")
    const confirm = await request(app).post(`/api/v1/staff/bookings/${booking.rows[0].id}/confirm`).set("Authorization", `Bearer ${desk.token}`)
    expect(confirm.status).toBe(409)
    expect(confirm.body.error.code).toBe("INTEGRATION_PENDING")
  })

  it("maps booking money and card flags from persisted payments and cards", async () => {
    const client = await registerClient()
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-04-07", time: "09:00", startAt: "2027-04-06T23:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    const booking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    await pool.query("update public.bookings set status = 'confirmed' where id = $1", [booking.rows[0].id])
    const dashboard = await request(app).get("/api/v1/customers/me/dashboard").set("Authorization", `Bearer ${client.token}`)
    expect(dashboard.status).toBe(200)
    expect(dashboard.body.data.nextBooking.hasCardOnFile).toBe(false)
    expect(dashboard.body.data.nextBooking.paidCents).toBe(0)
    expect(dashboard.body.data.nextBooking.outstandingCents).toBeGreaterThan(0)
    const mine = await request(app).get(`/api/v1/bookings/${booking.rows[0].id}`).set("Authorization", `Bearer ${client.token}`)
    expect(mine.body.data.summary.hasCardOnFile).toBe(false)
    const desk = await staffToken("front_desk")
    const staffFile = await request(app).get(`/api/v1/customers/${client.clientId}/staff`).set("Authorization", `Bearer ${desk.token}`)
    expect(staffFile.status).toBe(200)
    expect(Array.isArray(staffFile.body.data.passes)).toBe(true)
    expect(Array.isArray(staffFile.body.data.memberships)).toBe(true)
    expect(Array.isArray(staffFile.body.data.cards)).toBe(true)
    const search = await request(app)
      .get(`/api/v1/customers?query=${encodeURIComponent(client.email)}&pageSize=50`)
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(search.status).toBe(200)
    expect(search.body.data.items.some((item: { id: string; hasCardOnFile: boolean }) => item.id === client.clientId && item.hasCardOnFile === false)).toBe(true)
    const detail = await request(app).get(`/api/v1/staff/bookings/${booking.rows[0].id}`).set("Authorization", `Bearer ${desk.token}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data.card).toBeNull()
    expect(detail.body.data.lines.length).toBeGreaterThan(0)
    const requested = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-04-14", time: "09:00", startAt: "2027-04-13T23:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(requested.status).toBe(201)
    const pendingBooking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 and status = 'requested' order by created_at desc limit 1", [client.clientId])
    const declined = await request(app).post(`/api/v1/staff/bookings/${pendingBooking.rows[0].id}/decline`).set("Authorization", `Bearer ${desk.token}`)
    expect(declined.status).toBe(200)
    expect(declined.body.data.depositKept).toBe(false)
    expect(declined.body.data.emailStatus).toBeTruthy()
  })

  it("requires a manager approval before an over-limit charge", async () => {
    const client = await registerClient()
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-04-08", time: "09:00", startAt: "2027-04-07T23:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    const booking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    await pool.query("update public.bookings set status = 'confirmed' where id = $1", [booking.rows[0].id])
    const previous = await pool.query<{ charge_limit_cents: number | null }>("select charge_limit_cents from public.catalogue_rules where id = 1")
    await pool.query("update public.catalogue_rules set charge_limit_cents = 1 where id = 1")
    try {
      const desk = await staffToken("front_desk")
      const blocked = await request(app).post(`/api/v1/pay/staff/bookings/${booking.rows[0].id}/charge`).set("Authorization", `Bearer ${desk.token}`)
      expect(blocked.status).toBe(409)
      expect(blocked.body.error.code).toBe("APPROVAL_REQUIRED")
      const manager = await staffToken("manager")
      const pending = await pool.query<{ id: string }>(
        "select id from public.approvals where type = 'charge_over_limit' and reference_id = $1 and status = 'pending'",
        [booking.rows[0].id]
      )
      expect(pending.rowCount).toBeGreaterThan(0)
      const decided = await request(app)
        .post(`/api/v1/admin/approvals/${pending.rows[0].id}/decide`)
        .set("Authorization", `Bearer ${manager.token}`)
        .send({ approve: true })
      expect(decided.status).toBe(200)
      const charged = await request(app).post(`/api/v1/pay/staff/bookings/${booking.rows[0].id}/charge`).set("Authorization", `Bearer ${desk.token}`)
      expect(charged.status).toBe(409)
      expect(charged.body.error.code).toBe("INTEGRATION_PENDING")
    } finally {
      await pool.query("update public.catalogue_rules set charge_limit_cents = $1 where id = 1", [previous.rows[0].charge_limit_cents])
    }
  })

  it("extends a package only after a manager sets a new expiry", async () => {
    const client = await registerClient()
    const products = await request(app).get("/api/v1/packages")
    const product = products.body.data.find((item: { dogCount: number }) => item.dogCount === 1) ?? products.body.data[0]
    const couponId = `pcoupon-ext-${stamp}`
    await pool.query(
      `insert into public.package_coupons (id, code, discount_type, percent_off, use_type, active)
       values ($1,$2,'percent',100,'unlimited',true)`,
      [couponId, `EXT${stamp}`]
    )
    await pool.query("insert into public.package_coupon_products (coupon_id, product_id) values ($1,$2)", [couponId, product.id])
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/package")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ productId: product.id, couponCode: `EXT${stamp}`, dogIds: [dog.body.data.id] })
    expect(purchase.status).toBe(201)
    const passes = await request(app).get(`/api/v1/commerce/packages/${client.clientId}`).set("Authorization", `Bearer ${client.token}`)
    const requested = await request(app)
      .post(`/api/v1/commerce/packages/${passes.body.data[0].id}/extend`)
      .set("Authorization", `Bearer ${client.token}`)
      .send({ reason: "Need more time after illness" })
    expect(requested.status).toBe(201)
    const manager = await staffToken("manager")
    const missingDate = await request(app)
      .post(`/api/v1/admin/approvals/${requested.body.data.id}/decide`)
      .set("Authorization", `Bearer ${manager.token}`)
      .send({ approve: true })
    expect(missingDate.status).toBe(422)
    const approved = await request(app)
      .post(`/api/v1/admin/approvals/${requested.body.data.id}/decide`)
      .set("Authorization", `Bearer ${manager.token}`)
      .send({ approve: true, expiresOn: "2028-01-15" })
    expect(approved.status).toBe(200)
    const expiry = await pool.query<{ expires_on: string }>("select expires_at::date::text as expires_on from public.package_passes where id = $1", [passes.body.data[0].id])
    expect(expiry.rows[0].expires_on).toBe("2028-01-15")
  })

  it("keeps a membership purchase pending until Stripe is connected", async () => {
    const client = await registerClient()
    const plans = await request(app).get("/api/v1/memberships/plans")
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const purchase = await request(app)
      .post("/api/v1/commerce/purchases/membership")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ planId: plans.body.data[0].id, dogId: dog.body.data.id, startDate: "2027-01-12" })
    expect(purchase.status).toBe(409)
    expect(purchase.body.error.code).toBe("INTEGRATION_PENDING")
    const pending = await pool.query<{ status: string; amount_cents: number }>(
      "select status, amount_cents from public.purchases where client_id = $1 and kind = 'membership' order by created_at desc limit 1",
      [client.clientId]
    )
    expect(pending.rows[0].status).toBe("pending")
    expect(pending.rows[0].amount_cents).toBe(plans.body.data[0].setupFeeCents)
  })

  it("records a payment link and does not claim email delivery", async () => {
    const client = await registerClient()
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "intro",
          variantId: "intro-1",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-04-09", time: "09:00", startAt: "2027-04-08T23:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    const booking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    const desk = await staffToken("front_desk")
    const link = await request(app).post(`/api/v1/pay/staff/bookings/${booking.rows[0].id}/link`).set("Authorization", `Bearer ${desk.token}`)
    expect(link.status).toBe(200)
    expect(link.body.data.path).toMatch(/^\/pay\//)
    expect(link.body.data.emailStatus).toBeTruthy()
    expect(link.body.data.notified).toBe(link.body.data.emailStatus === "accepted")
  })

  it("reads saved cards and grooming weight labels from persisted data", async () => {
    const client = await registerClient()
    const dog = await request(app)
      .post("/api/v1/dogs")
      .set("Authorization", `Bearer ${client.token}`)
      .send({ name: "Maple", breed: "Kelpie", sex: "female", weightKg: 18, birthDate: "2021-04-12", desexed: true })
    await pool.query("update public.dogs set intro_status = 'passed' where id = $1", [dog.body.data.id])
    await pool.query(
      `insert into public.payment_methods (client_id, provider_method_id, brand, last4, exp_month, exp_year, is_default, consent_version, consent_at)
       values ($1,$2,'visa','4242',12,2030,true,'2026-01',now())`,
      [client.clientId, `pm_phase1_${stamp}`]
    )
    const created = await request(app)
      .post("/api/v1/bookings")
      .set("Authorization", `Bearer ${client.token}`)
      .send({
        draft: {
          categoryId: "full-groom",
          variantId: "full-groom-std",
          dogIds: [dog.body.data.id],
          attendees: 1,
          siteId: "paddington",
          slots: [{ date: "2027-05-12", time: "10:00", startAt: "2027-05-12T00:00:00.000Z" }],
          nights: 0,
          addOnIds: [],
          formAnswers: {},
          consents: { terms: true },
        },
      })
    expect(created.status).toBe(201)
    const booking = await pool.query<{ id: string }>("select id from public.bookings where client_id = $1 order by created_at desc limit 1", [client.clientId])
    await pool.query("update public.bookings set status = 'confirmed' where id = $1", [booking.rows[0].id])
    const dashboard = await request(app).get("/api/v1/customers/me/dashboard").set("Authorization", `Bearer ${client.token}`)
    expect(dashboard.body.data.nextBooking.hasCardOnFile).toBe(true)
    const desk = await staffToken("front_desk")
    const search = await request(app)
      .get(`/api/v1/customers?query=${encodeURIComponent(client.email)}&pageSize=50`)
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(search.body.data.items.some((item: { id: string; hasCardOnFile: boolean }) => item.id === client.clientId && item.hasCardOnFile === true)).toBe(true)
    const staffFile = await request(app).get(`/api/v1/customers/${client.clientId}/staff`).set("Authorization", `Bearer ${desk.token}`)
    expect(staffFile.body.data.cards[0].last4).toBe("4242")
    const detail = await request(app).get(`/api/v1/staff/bookings/${booking.rows[0].id}`).set("Authorization", `Bearer ${desk.token}`)
    expect(detail.body.data.card.last4).toBe("4242")
    expect(detail.body.data.dog.weightBand).toBe("Standard")
    const grooming = await request(app)
      .get("/api/v1/staff/grooming?date=2027-05-12")
      .set("Authorization", `Bearer ${desk.token}`)
      .set("X-Active-Site-Id", "paddington")
    expect(grooming.status).toBe(200)
    const row = grooming.body.data.groups.flatMap((group: { rows: Array<{ id: string; weightLabel: string | null }> }) => group.rows).find((item: { id: string }) => item.id === booking.rows[0].id)
    expect(row.weightLabel).toBe("Standard")
    const requests = await request(app).get("/api/v1/staff/requests").set("Authorization", `Bearer ${desk.token}`).set("X-Active-Site-Id", "paddington")
    expect(requests.body.data.every((item: { siteId: string }) => item.siteId === "paddington")).toBe(true)
  })

  it("audits catalogue add-on updates", async () => {
    const admin = await staffToken("admin")
    const addOns = await request(app).get("/api/v1/add-ons")
    const flea = addOns.body.data.find((item: { id: string }) => item.id === "flea-standard")
    const links = await pool.query<{ category_id: string }>("select category_id from public.category_add_ons where add_on_id = 'flea-standard'")
    const patched = await request(app)
      .patch("/api/v1/admin/add-ons/flea-standard")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        name: flea.name,
        price: flea.priceCents,
        isFromPrice: flea.isFromPrice,
        paymentTiming: flea.paymentTiming,
        categoryIds: links.rows.map((row) => row.category_id),
      })
    expect(patched.status).toBe(200)
    const audit = await pool.query("select 1 from public.audit_logs where action = 'catalogue.update' and entity_id = 'flea-standard' order by created_at desc limit 1")
    expect(audit.rowCount).toBeGreaterThan(0)
  })
})
