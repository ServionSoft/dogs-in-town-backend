import { Router } from "express"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { ok } from "../../shared/http.js"
import { effectiveClientId, requireSession } from "../auth/session.js"
import { getCategory, listAddOns, listIntakeQuestions } from "../catalogue/catalogue.service.js"
import { listRedemptionOptions, priceCheckout } from "../commerce/checkout-pricing.js"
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
        ...addOn,
        unavailableReason: null,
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
    const clientId = effectiveClientId(requireSession(req))
    const dogs = draft.dogIds?.length
      ? (await query("select * from public.dogs where id = any($1) and client_id = $2 and deleted_at is null", [draft.dogIds, clientId])).rows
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
    const cards = await query(
      "select id, brand, last4, exp_month, exp_year from public.payment_methods where client_id = $1 and deleted_at is null order by is_default desc, created_at desc",
      [clientId]
    )
    ok(res, {
      flow: category.flow,
      cardRequiredForBalance: category.paymentMode === "deposit",
      redemptions: await listRedemptionOptions(clientId, category.id),
      walletBalanceCents: Math.max(0, await walletBalance(clientId)),
      savedCards: cards.rows.map((row) => ({
        id: row.id,
        brand: row.brand,
        last4: row.last4,
        expMonth: row.exp_month,
        expYear: row.exp_year,
      })),
    })
  } catch (error) {
    next(error)
  }
})

checkoutRouter.post("/preview", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const draft = req.body?.draft ?? req.body
    const priced = await priceCheckout(clientId, draft, req.body?.choice ?? req.body)
    if (!priced) {
      ok(res, null)
      return
    }
    ok(res, {
      lines: priced.lines,
      discountCents: priced.discountCents,
      walletAppliedCents: priced.walletAppliedCents,
      fullPriceCents: priced.fullPriceCents,
      dueNowCents: priced.dueNowCents,
      dueInStoreCents: priced.dueInStoreCents,
    })
  } catch (error) {
    next(error)
  }
})
