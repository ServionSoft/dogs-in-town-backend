import { env } from "../../config/env.js"
import { AppError, pending } from "../../shared/errors.js"
import { providerJson } from "../../shared/provider-http.js"

export function lightspeedPostingReady() {
  return Boolean(
    env.lightspeedEdition === "retail_r" &&
      env.lightspeedApiBase &&
      env.lightspeedApiKey &&
      env.lightspeedAccountId &&
      env.lightspeedEmployeeId &&
      env.lightspeedRegisterId &&
      env.lightspeedShopId &&
      env.lightspeedItemId &&
      env.lightspeedPaymentTypeId
  )
}

export async function postLightspeedSale(input: { paymentId: string; amountCents: number }) {
  if (!lightspeedPostingReady()) {
    pending("Lightspeed posting stays pending until the Retail R-Series edition, account and sale mapping are confirmed.")
  }
  const base = env.lightspeedApiBase.replace(/\/$/, "")
  const { response, body } = await providerJson<{ Sale?: { saleID?: string } }>(
    `${base}/Account/${env.lightspeedAccountId}/Sale.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.lightspeedApiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        employeeID: env.lightspeedEmployeeId,
        registerID: env.lightspeedRegisterId,
        shopID: env.lightspeedShopId,
        completed: true,
        referenceNumber: input.paymentId,
        SaleLines: {
          SaleLine: [{ itemID: env.lightspeedItemId, unitQuantity: 1, unitPrice: input.amountCents / 100 }],
        },
        SalePayments: {
          SalePayment: { amount: input.amountCents / 100, paymentTypeID: env.lightspeedPaymentTypeId },
        },
      }),
    }
  )
  if (!response.ok) {
    throw new AppError(502, "LIGHTSPEED_ERROR", "Lightspeed could not record that sale.")
  }
  return body
}
