import { Router } from "express"

import { requireAuth } from "../../middleware/auth.js"
import { ok } from "../../shared/http.js"
import { requireCapability } from "../auth/session.js"
import {
  currentTerms,
  getCategory,
  getRules,
  listAddOns,
  listCategories,
  listGiftCardProducts,
  listIntakeQuestions,
  listLocations,
  listMembershipPlans,
  listPackageCategories,
  listPackageProducts,
  listSites,
  listTransportZones,
} from "./catalogue.service.js"

export const catalogueRouter = Router()

catalogueRouter.get("/sites", async (_req, res, next) => {
  try {
    ok(res, await listSites())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/services", async (req, res, next) => {
  try {
    const includeHidden = req.query.includeHidden === "true"
    if (includeHidden) await requireCapability(req, "catalogue.manage")
    ok(res, await listCategories({ siteId: typeof req.query.siteId === "string" ? req.query.siteId : undefined, includeHidden }))
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/services/slug/:slug", async (req, res, next) => {
  try {
    ok(res, await getCategory({ slug: req.params.slug }, true))
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/services/:id", async (req, res, next) => {
  try {
    ok(res, await getCategory({ id: req.params.id }, false))
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/add-ons", async (_req, res, next) => {
  try {
    ok(res, await listAddOns())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/locations", async (_req, res, next) => {
  try {
    ok(res, await listLocations())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/packages", async (_req, res, next) => {
  try {
    ok(res, await listPackageProducts())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/packages/catalogue", async (_req, res, next) => {
  try {
    const rules = await getRules()
    const categories = await listPackageCategories(false)
    const products = (await listPackageProducts()).filter((product) => {
      const group = categories.find((category) => category.id === product.packageCategoryId)
      return !product.packageCategoryId || (group && !group.archived)
    })
    ok(res, {
      categories,
      products,
      rules: [
        "For returning clients who have completed the Intro Assessment.",
        "Valid Monday to Saturday.",
        "Final sale. Expiry is extended only with a vet certificate.",
        "2-dog passes include 15% off the second dog.",
        "After purchase, book online. We match each booking to your pass until it is used in full.",
        `Valid on long weekends, but a ${rules.longWeekendSurchargePercent}% surcharge applies due to high demand.`,
        "Questions? Email woof@dogsintown.com.au.",
      ],
    })
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/memberships/plans", async (_req, res, next) => {
  try {
    ok(res, await listMembershipPlans())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/memberships/catalogue", async (_req, res, next) => {
  try {
    const rules = await getRules()
    ok(res, {
      plans: await listMembershipPlans(),
      planLabels: {
        playcare: "Playcare",
        playcare_transport: "Playcare + transport",
        playcare_adventure: "Playcare + Adventure",
        playcare_adventure_transport: "Playcare + Adventure + transport",
      },
      rules: [
        "Charged weekly to your card. No lock-in contract.",
        "Setup fee of 2 weeks at full price.",
        "Visits reset weekly on your joining day and do not carry over.",
        `${rules.memberDiscountPercent}% off grooming and retail for members.`,
        "Upgrade or downgrade any time. Pauses need valid proof (for example medical or travel) and are subject to approval.",
        `Valid on long weekends, but a ${rules.longWeekendSurchargePercent}% surcharge applies due to high demand.`,
        "Questions? Email woof@dogsintown.com.au.",
      ],
      memberDiscountPercent: rules.memberDiscountPercent,
    })
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/gift-cards/products", async (_req, res, next) => {
  try {
    ok(res, await listGiftCardProducts())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/transport-zones", async (_req, res, next) => {
  try {
    ok(res, await listTransportZones())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/terms", async (_req, res, next) => {
  try {
    ok(res, await currentTerms())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/intake-questions", async (_req, res, next) => {
  try {
    ok(res, await listIntakeQuestions())
  } catch (error) {
    next(error)
  }
})

catalogueRouter.get("/catalogue-rules", requireAuth, async (_req, res, next) => {
  try {
    ok(res, await getRules())
  } catch (error) {
    next(error)
  }
})
