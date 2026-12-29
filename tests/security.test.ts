import request from "supertest"
import { describe, expect, it } from "vitest"

import { app, authPost, testOrigin } from "./http.js"

describe("security acceptance without mutating business records", () => {
  it("rejects unauthenticated admin settings access", async () => {
    const response = await request(app).get("/api/v1/admin/settings")
    expect(response.status).toBe(401)
  })

  it("rejects cookie mutations with a missing origin", async () => {
    const response = await request(app).post("/api/v1/auth/login").send({ email: "nobody@example.com", password: "wrong-password" })
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe("CSRF_REJECTED")
  })

  it("rejects cookie mutations with an invalid origin", async () => {
    const csrf = await request(app).get("/api/v1/auth/csrf")
    const cookies = csrf.headers["set-cookie"]
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "https://evil.example")
      .set("Cookie", Array.isArray(cookies) ? cookies.map((item) => String(item).split(";")[0]).join("; ") : String(cookies ?? "").split(";")[0])
      .set("X-CSRF-Token", csrf.body.data.csrfToken)
      .send({ email: "nobody@example.com", password: "wrong-password" })
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe("CSRF_REJECTED")
  })

  it("rejects cookie mutations with an invalid CSRF token", async () => {
    const csrf = await request(app).get("/api/v1/auth/csrf")
    const cookies = csrf.headers["set-cookie"]
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", testOrigin())
      .set("Cookie", Array.isArray(cookies) ? cookies.map((item) => String(item).split(";")[0]).join("; ") : String(cookies ?? "").split(";")[0])
      .set("X-CSRF-Token", "deadbeef")
      .send({ email: "nobody@example.com", password: "wrong-password" })
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe("CSRF_REJECTED")
  })

  it("accepts a same-origin CSRF login attempt and returns a generic credential error", async () => {
    const response = await authPost("/api/v1/auth/login").send({ email: "nobody@example.com", password: "wrong-password" })
    expect([401, 429]).toContain(response.status)
    expect(response.body.data?.accessToken).toBeUndefined()
    expect(response.body.data?.refreshToken).toBeUndefined()
  })

  it("rejects an unsigned Acuity webhook", async () => {
    const response = await request(app)
      .post("/webhooks/acuity")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .send("action=changed&id=13")
    expect(response.status).toBe(401)
    expect(response.body.error.code).toBe("INVALID_WEBHOOK")
  })

  it("sets a readable CSRF cookie for local same-site requests", async () => {
    const csrf = await request(app).get("/api/v1/auth/csrf")
    const cookies = csrf.headers["set-cookie"]
    const header = Array.isArray(cookies) ? cookies.join(";") : String(cookies ?? "")
    expect(csrf.status).toBe(200)
    expect(header).toMatch(/dit\.csrf=/)
    expect(header).toMatch(/SameSite=Lax/i)
  })

  it("returns public settings without secrets", async () => {
    const response = await request(app).get("/api/v1/settings")
    expect(response.status).toBe(200)
    expect(response.body.data.businessName).toBeTruthy()
    expect(JSON.stringify(response.body)).not.toMatch(/SMTP_PASSWORD|RESEND_API_KEY|service.role/i)
  })
})
