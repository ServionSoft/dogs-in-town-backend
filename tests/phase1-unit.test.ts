import { describe, expect, it } from "vitest"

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
})
