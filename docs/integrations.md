# Integrations

Provider adapters call official APIs only when credentials are present. Missing credentials keep the provider `not_connected`. The API does not invent confirmed Acuity appointments or successful card charges.

| Provider | Current behaviour |
| --- | --- |
| Acuity | Availability, appointment create, cancel, reschedule and signed webhooks call the Acuity API when `ACUITY_USER_ID` and `ACUITY_API_KEY` are set. Webhooks require the official `X-Acuity-Signature` HMAC-SHA256 of the raw body, keyed with the API key. Without credentials, availability returns no slots, staff confirm returns `INTEGRATION_PENDING`, and webhook requests stay pending. |
| Stripe | Checkout Sessions, Setup Sessions, saved-method charges, refunds and signed webhooks run when `STRIPE_SECRET_KEY` is set. Webhooks also require `STRIPE_WEBHOOK_SECRET`. Without keys, checkout, pay links, saved cards and staff card charges return `INTEGRATION_PENDING`. Staff can still record a back-office settlement. |
| Mail | OTP, verification, reset, invite, booking, payment, refund, purchase and gift-card emails send through Resend or SMTP when configured. Delivery is marked accepted only after the provider accepts the message. Without mail, auth codes fail closed and other notifications stay `not_configured`. |
| Xero | Health check and invoice post run when a tenant token and mapping exist. Failures are stored in `sync_exceptions`. |
| Lightspeed | Health check against the configured base URL. Sale posting uses the official Retail R-Series `Sale.json` endpoint only when the edition and sale mapping are set. |
| Mailchimp | Health check plus member upsert on customer registration when list credentials exist. |
| GA4 / Google Ads / Meta | Frontend pixels load only when public measurement IDs are set. Server events send after a settled payment when secrets exist. |
| WhatsApp | Portal click-to-chat uses `NEXT_PUBLIC_WHATSAPP_NUMBER`. Cloud API sends require `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. |
| Deputy | Optional health check. |
| Shopify | External Shop Online link. |
| Supabase Storage | Private buckets. Uploads go through Express. Reads use signed URLs. |

Admin integration screens call live health checks. Sync retry stays pending until the provider health check is `connected`.
