import { Router } from "express"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { ok } from "../../shared/http.js"
import { effectiveClientId, requireSession } from "../auth/session.js"
import { getCategory, listAddOns, listIntakeQuestions } from "../catalogue/catalogue.service.js"
import { walletBalance } from "../people/mappers.js"

export const checkoutRouter = Router()
checkoutRouter.use(requireAuth)

checkoutRouter.post("/add-ons", async (req, res, next) => {
  try {
    const categoryId = String(req.body?.categoryId ?? req.body?.draft?.categoryId ?? "")
    const { category } = await getCategory({ id: categoryId }, true)
    const addOns = (await listAddOns()).filter((addOn) => category.addOnIds.includes(addOn.id))
    ok(
      res,
      addOns.map((addOn) => ({
        addOn,
        selected: Array.isArray(req.body?.addOnIds) ? req.body.addOnIds.includes(addOn.id) : false,
      }))
    )
  } catch (error) {
    next(error)
  }
})

checkoutRouter.post("/details", async (req, res, next) => {
  try {
    const draft = req.body?.draft ?? req.body
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const questions = (await listIntakeQuestions()).filter(
      (question) => question.serviceLine === category.serviceLine && !question.hidden
    )
    const dogs = draft.dogIds?.length
      ? (await query("select * from public.dogs where id = any($1)", [draft.dogIds])).rows
      : []
    const sections = []
    const shared = questions.filter((question) => question.perBooking)
    if (shared.length) {
      sections.push({
        title: "About the booking",
        dogId: null,
        fields: shared.map((question) => ({
          key: `booking:${question.questionKey}`,
          label: question.label,
          kind: question.kind,
          required: question.required,
          options: question.options,
          description: question.description || null,
          defaultValue: draft.formAnswers?.[`booking:${question.questionKey}`] ?? "",
        })),
      })
    }
    for (const dog of dogs) {
      sections.push({
        title: dog.name,
        dogId: dog.id,
        fields: questions
          .filter((question) => !question.perBooking)
          .map((question) => ({
            key: `${dog.id}:${question.questionKey}`,
            label: question.label,
            kind: question.kind,
            required: question.required,
            options: question.options,
            description: question.description || null,
            defaultValue: draft.formAnswers?.[`${dog.id}:${question.questionKey}`] ?? "",
          })),
      })
    }
    ok(res, sections)
  } catch (error) {
    next(error)
  }
})

checkoutRouter.post("/options", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const draft = req.body?.draft ?? req.body
    const { category } = await getCategory({ id: draft.categoryId }, true)
    ok(res, {
      flow: category.flow,
      cardRequiredForBalance: category.paymentMode === "deposit",
      redemptions: [],
      walletBalanceCents: Math.max(0, await walletBalance(clientId)),
      savedCards: [],
    })
  } catch (error) {
    next(error)
  }
})

checkoutRouter.post("/preview", async (req, res, next) => {
  try {
    const draft = req.body?.draft ?? req.body
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const variant = category.variants.find((item) => item.id === draft.variantId) ?? category.variants[0]
    const dates = Math.max(1, draft.slots?.length ?? 1)
    const dogs = Math.max(1, draft.dogIds?.length ?? 1)
    const service = (category.serviceLine === "boarding" ? variant.priceCents * Math.max(1, draft.nights ?? 1) : variant.priceCents) * dates
    const deposit = category.paymentMode === "deposit" && category.depositCents ? category.depositCents * dogs * dates : null
    ok(res, {
      lines: [{ label: variant.name, detail: null, cents: service, timing: deposit ? "in_store" : "now" }],
      discountCents: 0,
      walletAppliedCents: 0,
      fullPriceCents: service,
      dueNowCents: deposit ?? service,
      dueInStoreCents: deposit ? Math.max(0, service - deposit) : 0,
    })
  } catch (error) {
    next(error)
  }
})
