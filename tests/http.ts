import request from "supertest"

import { createApp } from "../src/app.js"

export const app = createApp()

export function testOrigin() {
  return (process.env.CORS_ORIGIN ?? "http://localhost:3000").split(",")[0].trim()
}

function cookieHeader(setCookie: unknown) {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [String(setCookie)] : []
  return list.map((item) => String(item).split(";")[0]).join("; ")
}

export async function csrfHeaders() {
  const csrf = await request(app).get("/api/v1/auth/csrf")
  return {
    origin: testOrigin(),
    token: csrf.body.data.csrfToken as string,
    cookie: cookieHeader(csrf.headers["set-cookie"]),
  }
}

export function authPost(path: string) {
  return {
    send: async (body?: unknown) => {
      const csrf = await csrfHeaders()
      return request(app)
        .post(path)
        .set("Origin", csrf.origin)
        .set("Cookie", csrf.cookie)
        .set("X-CSRF-Token", csrf.token)
        .send(body ?? {})
    },
  }
}

export function accessTokenFrom(response: { headers: Record<string, unknown> }) {
  const cookies = response.headers["set-cookie"]
  const list = Array.isArray(cookies) ? cookies : cookies ? [String(cookies)] : []
  const access = list.find((item) => item.startsWith("dit.access="))
  if (!access) throw new Error("Access cookie was not set.")
  return decodeURIComponent(access.split(";")[0].slice("dit.access=".length))
}
