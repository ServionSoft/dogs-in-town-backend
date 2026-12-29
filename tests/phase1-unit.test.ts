import path from "node:path"

import { describe, expect, it } from "vitest"

import { resolveDatabaseSslCaPath } from "../src/database/ssl-ca.js"
import { crossSiteCookieMode } from "../src/modules/auth/cookies.js"
import { toPortalHealth } from "../src/modules/integrations/health-map.js"
import { receiptTitle } from "../src/modules/payments/receipt-title.js"

describe("phase 1 unit mappers", () => {
  it("maps provider health onto portal values", () => {
    expect(toPortalHealth("connected")).toBe("healthy")
    expect(toPortalHealth("error")).toBe("down")
    expect(toPortalHealth("not_connected")).toBe("not_connected")
    expect(toPortalHealth("degraded")).toBe("degraded")
  })

  it("titles receipts from payment type", () => {
    expect(receiptTitle("membership_setup")).toBe("Membership setup")
    expect(receiptTitle("gift_card")).toBe("Gift card")
    expect(receiptTitle("unknown")).toBe("Payment")
  })

  it("finds the Supabase CA certificate from the project root", () => {
    const found = resolveDatabaseSslCaPath("")
    expect(found).toBe(path.resolve(process.cwd(), "certs", "supabase-prod-ca-2021.crt"))
  })

  it("uses cross-site cookie flags for the live Vercel origin", () => {
    expect(crossSiteCookieMode(["http://localhost:3000"])).toBe(false)
    expect(crossSiteCookieMode(["https://dogs-in-town-frontend.vercel.app"])).toBe(true)
  })
})
