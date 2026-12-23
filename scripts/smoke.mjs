const base = "http://127.0.0.1:4000"

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
  })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}

const health = await call("/health")
const sites = await call("/api/v1/sites")
const services = await call("/api/v1/services")
const email = `phase1.${Date.now()}@example.com`
const password = "Phase1Test!23"
const register = await call("/api/v1/auth/register", {
  method: "POST",
  body: JSON.stringify({
    firstName: "Phase",
    lastName: "One",
    email,
    phone: "0412345678",
    homeSiteId: "alexandria",
    password,
    confirmPassword: password,
  }),
})
const token = register.body?.data?.accessToken
const dogsEmpty = await call("/api/v1/dogs", { headers: { Authorization: `Bearer ${token}` } })
const dog = await call("/api/v1/dogs", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}` },
  body: JSON.stringify({
    name: "Milo",
    breed: "Kelpie",
    sex: "male",
    weightKg: 18,
    birthDate: "2020-01-01",
    desexed: true,
    medications: "",
    fleaTreatment: "",
    vetClinic: "",
    vetPhone: "",
    haircutNotes: "",
  }),
})
const other = await call("/api/v1/auth/register", {
  method: "POST",
  body: JSON.stringify({
    firstName: "Other",
    lastName: "Client",
    email: `other.${Date.now()}@example.com`,
    phone: "0412345679",
    homeSiteId: "paddington",
    password,
    confirmPassword: password,
  }),
})
const stolen = await call(`/api/v1/dogs/${dog.body?.data?.id}`, {
  headers: { Authorization: `Bearer ${other.body?.data?.accessToken}` },
})
const availability = await call("/api/v1/bookings/availability", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}` },
  body: JSON.stringify({
    categoryId: "intro",
    variantId: "intro-1",
    siteId: "alexandria",
    dogCount: 1,
    dates: ["2026-12-22"],
  }),
})

console.log(
  JSON.stringify({
    health: health.status,
    sites: sites.body?.data?.length,
    services: services.body?.data?.length,
    register: register.status,
    dogsEmpty: dogsEmpty.body?.data?.length,
    dogCreated: dog.status,
    isolation: stolen.status,
    availabilityReason: availability.body?.data?.[0]?.closedReason ?? null,
    registerError: register.body?.error ?? null,
    dogError: dog.body?.error ?? null,
  })
)
