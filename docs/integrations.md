# Integrations

Phase 1 records provider status and keeps live side effects pending. It does not invent confirmed Acuity appointments or successful card charges.

| Provider | Phase 1 behaviour |
| --- | --- |
| Acuity | Availability returns no slots and `closedReason` explaining the pending connection. Booking create stores a request. Reschedule stays pending. |
| Stripe | No card data is stored. Checkout, pay links, saved cards and staff card charges return `INTEGRATION_PENDING`. Internal ledger rows can stay `pending`. Staff can record a back-office settlement. |
| Xero | Mapping metadata can be read and saved. No posting occurs. |
| Lightspeed | Status only. |
| Mailchimp | Status only. |
| GA4 / Google Ads / Meta | Not connected. |
| WhatsApp | Frontend floating button only, from `NEXT_PUBLIC_WHATSAPP_NUMBER`. |
| Deputy | Status only. |
| Shopify | External Shop Online link. |
| Supabase Storage | Private buckets. Uploads go through Express. Reads use signed URLs. |

Admin integration screens show `not_connected`. Sync retry returns `INTEGRATION_PENDING`.

Frontend card widgets still contain the original mock hosted-card UI. Reaching those screens does not create a live charge; the API refuses the payment.
