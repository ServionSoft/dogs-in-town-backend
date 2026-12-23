import { describe, expect, it } from "vitest"

import { surchargeCents } from "../src/modules/commerce/price-adjustments.js"

describe("long-weekend surcharge", () => {
  it("adds the configured percent when the stay hits a listed date", () => {
    expect(
      surchargeCents(10000, "2027-01-25", 1, {
        longWeekendDates: ["2027-01-25"],
        longWeekendSurchargePercent: 25,
      })
    ).toBe(2500)
  })

  it("returns zero when no stay date matches", () => {
    expect(
      surchargeCents(10000, "2027-01-20", 1, {
        longWeekendDates: ["2027-01-25"],
        longWeekendSurchargePercent: 25,
      })
    ).toBe(0)
  })
})
