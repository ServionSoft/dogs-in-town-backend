import { createHmac } from "node:crypto"

import { describe, expect, it } from "vitest"

import { verifyAcuitySignature } from "../src/modules/integrations/acuity-signature.js"
import { escapeHtml, missingVariables, renderTemplate } from "../src/modules/mail/render-template.js"
import { ALL_CAPABILITIES, PROTECTED_ADMIN_CAPABILITIES } from "../src/modules/auth/permissions.js"
import { safeEqual } from "../src/shared/hash.js"

describe("core platform security helpers", () => {
  it("accepts a valid Acuity HMAC and rejects a forged signature", () => {
    const previousKey = process.env.ACUITY_API_KEY
    process.env.ACUITY_API_KEY = "test-acuity-key"
    const body = Buffer.from("action=changed&id=13&calendarID=1")
    const signature = createHmac("sha256", "test-acuity-key").update(body).digest("base64")
    expect(verifyAcuitySignature(body, signature)).toBe(true)
    expect(verifyAcuitySignature(body, "forged")).toBe(false)
    expect(verifyAcuitySignature(body, undefined)).toBe(false)
    process.env.ACUITY_API_KEY = previousKey
  })

  it("escapes template HTML and reports missing variables", () => {
    expect(escapeHtml("<script>alert(1)</script>")).toContain("&lt;script&gt;")
    expect(renderTemplate("Hello {{name}}", { name: "<b>Sam</b>" }, true)).toBe("Hello &lt;b&gt;Sam&lt;/b&gt;")
    expect(missingVariables(["code", "name"], { code: "123456" })).toEqual(["name"])
  })

  it("keeps admin protection capabilities on the whitelist", () => {
    for (const capability of PROTECTED_ADMIN_CAPABILITIES) {
      expect(ALL_CAPABILITIES).toContain(capability)
    }
    expect(safeEqual("abc", "abc")).toBe(true)
    expect(safeEqual("abc", "abd")).toBe(false)
  })
})
