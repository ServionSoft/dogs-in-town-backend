export const SITES = [
  { id: "alexandria", name: "Alexandria", address: "266 Mitchell Road", suburb: "Alexandria", postcode: "2015", isTransportHub: true, openingHours: "Mon–Sat 7:00am–6:30pm", acuityCalendarId: "cal-alexandria", imageUrl: "/catalogue/site-alexandria.webp", capacity: 40 },
  { id: "marrickville", name: "Marrickville", address: "55 Addison Road", suburb: "Marrickville", postcode: "2204", isTransportHub: true, openingHours: "Mon–Sat 7:00am–6:30pm", acuityCalendarId: "cal-marrickville", imageUrl: "/catalogue/site-marrickville.webp", capacity: 32 },
  { id: "paddington", name: "Paddington", address: "308 Oxford Street", suburb: "Paddington", postcode: "2021", isTransportHub: false, openingHours: "Mon–Sat 7:00am–6:30pm", acuityCalendarId: "cal-paddington", imageUrl: "/catalogue/site-paddington.webp", capacity: 24 },
  { id: "edgecliff", name: "Edgecliff", address: "500 Glenmore Road", suburb: "Edgecliff", postcode: "2027", isTransportHub: false, openingHours: "Mon–Sat 7:00am–6:30pm", acuityCalendarId: "cal-edgecliff", imageUrl: "/catalogue/site-edgecliff.webp", capacity: 20 },
  { id: "zetland", name: "Zetland", address: "42-44 Epsom Rd", suburb: "Zetland", postcode: "2017", isTransportHub: true, openingHours: "Mon–Sat 7:00am–6:30pm", acuityCalendarId: "cal-zetland", imageUrl: "/catalogue/site-zetland.webp", capacity: 28 },
]

const ALL_SITE_CATEGORIES = [
  "intro", "playcare", "adventures", "boarding", "full-groom", "tidy-up", "wash-long", "wash-short", "nails-ears-teeth", "pawties",
]

export const SITE_CATEGORIES: Record<string, string[]> = {
  alexandria: ALL_SITE_CATEGORIES,
  marrickville: [...ALL_SITE_CATEGORIES, "puppy-yoga"],
  paddington: ALL_SITE_CATEGORIES,
  edgecliff: ALL_SITE_CATEGORIES,
  zetland: ALL_SITE_CATEGORIES,
}

export const GROOM_BANDS = [
  { id: "xs", label: "Extra small", minKg: 0, maxKg: 4 },
  { id: "s", label: "Small", minKg: 4.1, maxKg: 10 },
  { id: "m", label: "Medium", minKg: 10.1, maxKg: 15 },
  { id: "std", label: "Standard", minKg: 15.1, maxKg: 20 },
  { id: "l", label: "Large", minKg: 20.1, maxKg: 30 },
  { id: "xl", label: "Extra large", minKg: 30.1, maxKg: 40 },
  { id: "giant", label: "Giant", minKg: 40.1, maxKg: null },
]

export const BOARDING_BANDS = [
  { id: "small", label: "Small", minKg: 0, maxKg: 9.9 },
  { id: "medium", label: "Medium", minKg: 10, maxKg: 20 },
  { id: "large", label: "Large", minKg: 20.1, maxKg: 35 },
  { id: "giant", label: "Giant", minKg: 35.1, maxKg: null },
]

export const ADD_ONS = [
  { id: "hand-scissoring", name: "Hand scissoring", group: "grooming", priceCents: 1000, isFromPrice: true, paymentTiming: "in_store" },
  { id: "de-matting", name: "De-matting", group: "grooming", priceCents: 1000, isFromPrice: true, paymentTiming: "in_store" },
  { id: "de-shedding", name: "De-shedding", group: "grooming", priceCents: 1000, isFromPrice: true, paymentTiming: "in_store" },
  { id: "extra-time-long-hair", name: "Extra time for long hair", group: "grooming", priceCents: 1000, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "brush-teeth", name: "Brush my teeth", group: "grooming", priceCents: 1800, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "anal-glands", name: "Anal glands", group: "grooming", priceCents: 2200, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "top-knot", name: "Top knot", group: "grooming", priceCents: 700, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "ear-plucking-addon", name: "Ear plucking", group: "grooming", priceCents: 2500, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "nail-filing-addon", name: "Nail filing", group: "grooming", priceCents: 1300, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "medicated-shampoo", name: "Medicated shampoo", group: "grooming", priceCents: 2000, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "oatmeal-shampoo", name: "Oatmeal shampoo", group: "grooming", priceCents: 900, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "poodle-face-feet", name: "Poodle face and feet", group: "grooming", priceCents: 2600, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "poodle-face", name: "Poodle face", group: "grooming", priceCents: 1300, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "poodle-feet", name: "Poodle feet", group: "grooming", priceCents: 2000, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "massage", name: "Head and body massage", group: "grooming", priceCents: 1200, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "bus-return", name: "Doggy Bus pick-up and drop-off", group: "transport", priceCents: 4300, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "bus-dropoff", name: "Doggy Bus drop-off only", group: "transport", priceCents: 2500, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "bus-pickup", name: "Doggy Bus pick-up only", group: "transport", priceCents: 2500, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "name-tag", name: "Name tag ID", group: "extras", priceCents: 1600, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "paw-balm", name: "Paw and nose balm", group: "extras", priceCents: 900, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "intro-addon", name: "Intro assessment", group: "daycare", priceCents: 2700, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "playcare-full-addon", name: "Playcare full day", group: "daycare", priceCents: 7800, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "playcare-half-addon", name: "Playcare half day", group: "daycare", priceCents: 6000, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "report-card", name: "Report card", group: "extras", priceCents: 1500, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "tip-3", name: "Tip $3", group: "tips", priceCents: 300, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "tip-5", name: "Tip $5", group: "tips", priceCents: 500, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "tip-10", name: "Tip $10", group: "tips", priceCents: 1000, isFromPrice: false, paymentTiming: "at_booking" },
  { id: "flea-standard", name: "Flea procedure (XS–Standard)", group: "grooming", priceCents: 2000, isFromPrice: false, paymentTiming: "in_store" },
  { id: "flea-large", name: "Flea procedure (Large)", group: "grooming", priceCents: 3000, isFromPrice: false, paymentTiming: "in_store" },
]

const GROOMING_ADD_ONS = ADD_ONS.filter((addOn) => ["grooming", "extras", "tips", "transport"].includes(addOn.group)).map((addOn) => addOn.id)
const DAYCARE_ADD_ONS = ["brush-teeth", "nail-filing-addon", "name-tag", "paw-balm", "report-card", "tip-3", "tip-5", "tip-10"]
const GROOMING_RULES = [
  "Grooming slots run hourly from 8am to 2pm.",
  "Grooming is not available on Sundays at Alexandria.",
  "Dogs over 10 years, or males over 25 kg that are not desexed, must contact the team before booking.",
  "Flea procedure fee applies if fleas are found: $20 (XS–Standard) or $30 (Large and above).",
  "This is a request. Staff confirm after reviewing size and coat condition.",
]
const GROOM_MINUTES = [120, 120, 150, 150, 180, 210, 240]

function simpleVariants(categoryId: string, seeds: { name: string; price: number; dogCount?: 1 | 2; transport?: boolean; minutes: number }[]) {
  return seeds.map((seed, index) => ({
    id: `${categoryId}-${index + 1}`,
    name: seed.name,
    priceCents: seed.price * 100,
    isFromPrice: false,
    dogCount: seed.dogCount ?? 1,
    includesTransport: seed.transport ?? false,
    weightBandId: null as string | null,
    durationMinutes: seed.minutes,
    acuityAppointmentTypeId: "",
    sortOrder: index + 1,
  }))
}

function bandVariants(categoryId: string, bands: typeof GROOM_BANDS, prices: number[], minutes: number[], fromPrice: boolean) {
  return bands.map((band, index) => ({
    id: `${categoryId}-${band.id}`,
    name: band.label,
    priceCents: prices[index] * 100,
    isFromPrice: fromPrice,
    dogCount: 1 as const,
    includesTransport: false,
    weightBandId: band.id,
    durationMinutes: minutes[index],
    acuityAppointmentTypeId: "",
    sortOrder: index + 1,
  }))
}

export const CATEGORIES = [
  { id: "intro", slug: "intro-assessment", name: "First Day Intro Welcome Assessment", shortDescription: "A 4-hour first visit where our team gets to know your dog. Required before Playcare, Adventures or Boarding.", details: ["Think of it as a fun and gentle intro where your doggie gets to explore, meet new friends, and feel safe in our care.", "Up to 4-hour play and observation session.", "If they're happy and settled, they can stay for the rest of the day (just a small daycare fee).", "A First Report Card with notes from our team, plus Insta videos.", "All doggies must wear a name tag."], serviceLine: "intro", flow: "instant", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: true, requiresIntro: false, minWeightKg: null, minNoticeDays: 0, weightBands: [], variants: simpleVariants("intro", [{ name: "1 dog", price: 27, minutes: 240 }, { name: "1 dog with transport", price: 77, transport: true, minutes: 240 }, { name: "2 dogs", price: 53, dogCount: 2, minutes: 240 }, { name: "2 dogs with transport", price: 142, dogCount: 2, transport: true, minutes: 240 }]), addOnIds: ["name-tag"], rules: ["Mandatory before Playcare, Adventures or Boarding.", "Dogs must wear ID."], calendarName: "Intro Assessment", sortOrder: 1, imageUrl: "/catalogue/category-intro.png" },
  { id: "playcare", slug: "playcare", name: "Play Care", shortDescription: "Supervised daycare with play groups, rest time and enrichment. Pick-up by 6:30pm.", details: ["A full day of fun, socialising and enrichment in a safe, supervised environment. Your doggy enjoys playtime, rest breaks and lots of love from our trained team.", "Add grooming, adventures, walkies or retail treats to their day for the ultimate experience.", "Transport is available in selected areas: pick-up from your place between 7am and 9am, drop-off between 2pm and 5pm."], serviceLine: "playcare", flow: "instant", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: false, requiresIntro: true, minWeightKg: null, minNoticeDays: 0, weightBands: [], variants: simpleVariants("playcare", [{ name: "Full day", price: 78, minutes: 600 }, { name: "Full day with transport", price: 103, transport: true, minutes: 600 }, { name: "Half day (up to 5 hours)", price: 60, minutes: 300 }, { name: "2 dogs, full day", price: 143, dogCount: 2, minutes: 600 }, { name: "2 dogs with transport", price: 191, dogCount: 2, transport: true, minutes: 600 }, { name: "2 dogs, half day", price: 108, dogCount: 2, minutes: 300 }]), addOnIds: DAYCARE_ADD_ONS, rules: ["Existing clients only — Intro Assessment must be completed first.", "Pick-up by 6:30pm; a late fee applies after that.", "Dogs must wear ID."], calendarName: "Playcare", sortOrder: 2, imageUrl: "/catalogue/category-playcare.png" },
  { id: "adventures", slug: "doggy-adventures", name: "Doggy Adventures & Play Care", shortDescription: "An off-site adventure plus Play Care for dogs over 16 kg. Edgecliff and Paddington adventure dogs spend the day at Marrickville or Alexandria.", details: ["Go on an energetic adventure and enjoy a fun-filled day. Playing is a sport after all!", "A 30-minute off-leash adventure at a fully enclosed, fenced park, followed by a full-day daycare program.", "Drop off before 9am and pick up no later than 6:30pm (a late fee applies).", "Adventure doggies from Edgecliff and Paddington spend time at our biggest facility (Marrickville or Alexandria, depending on the day) before returning to their location in the afternoon."], serviceLine: "adventures", flow: "instant", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: false, requiresIntro: true, minWeightKg: 16, minNoticeDays: 0, weightBands: [], variants: simpleVariants("adventures", [{ name: "Adventure + full day", price: 103, minutes: 600 }, { name: "2 dogs, adventure + full day", price: 191, dogCount: 2, minutes: 600 }, { name: "Adventure + full day with home transport", price: 128, transport: true, minutes: 600 }, { name: "2 dogs with home transport", price: 235, dogCount: 2, transport: true, minutes: 600 }, { name: "Adventure only with transport", price: 71, transport: true, minutes: 180 }, { name: "2 dogs, adventure only", price: 128, dogCount: 2, minutes: 180 }]), addOnIds: DAYCARE_ADD_ONS, rules: ["Dogs over 16 kg only.", "Intro Assessment must be completed first.", "Adventure dogs from Edgecliff and Paddington spend the day at Marrickville or Alexandria and return in the afternoon."], calendarName: "Adventures", sortOrder: 3, imageUrl: "/catalogue/category-adventures.png" },
  { id: "boarding", slug: "pawstaycation", name: "Pawstaycation Boarding", shortDescription: "Home-style overnight boarding. Each 24 hours includes daycare.", details: ["Cosy, cage-free, home-style boarding with trusted carers in real homes, not kennels. Your pup enjoys comfy beds, personalised care, and daycare during their stay.", "As a family-run business, we send daily updates by text or Instagram.", "Check-in and check-out details are provided on booking. All dogs must complete an Intro Assessment and wear a safe collar with ID."], serviceLine: "boarding", flow: "request", paymentMode: "deposit", depositCents: 6000, depositBasis: "per_dog_per_night", newClientsOnly: false, requiresIntro: true, minWeightKg: null, minNoticeDays: 1, weightBands: BOARDING_BANDS, variants: bandVariants("boarding", BOARDING_BANDS, [135, 142, 168, 184], [1440, 1440, 1440, 1440], false), addOnIds: ["brush-teeth", "nail-filing-addon", "bus-return", "bus-dropoff", "bus-pickup", "report-card", "tip-5", "tip-10"], rules: ["Price is per night (24 hours, daycare included).", "$60 deposit per dog per night is charged now; the balance is paid in store.", "This is a request. Staff confirm after reviewing your booking.", "Deposits are non-refundable under the T&Cs."], calendarName: "Boarding", sortOrder: 4, imageUrl: "/catalogue/category-boarding.png" },
  { id: "full-groom", slug: "full-groom", name: "Full Groom", shortDescription: "Bath, blow-dry, full haircut, nails and ears. Priced by weight; allow 2–4 hours.", details: ["A hydro bath with premium shampoo and conditioner, nails trimmed, ears cleaned, fluffed dry and brushed.", "A trim all over the body and legs, with the head and tail styled by hand with scissors for the perfect finishing touch.", "Appointments typically take 2 to 4 hours. Extra charges may apply for matting or long coats."], serviceLine: "grooming", flow: "request", paymentMode: "deposit", depositCents: 3000, depositBasis: "per_dog", newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 1, weightBands: GROOM_BANDS, variants: bandVariants("full-groom", GROOM_BANDS, [122, 139, 162, 185, 219, 260, 290], GROOM_MINUTES, true), addOnIds: GROOMING_ADD_ONS, rules: GROOMING_RULES, calendarName: "Grooming / Grooming XL", sortOrder: 5, imageUrl: "/catalogue/category-full-groom.png" },
  { id: "tidy-up", slug: "tidy-up", name: "Tidy Up or Puppy Groom", shortDescription: "Bath and tidy of face, feet and hygiene areas. Puppy Groom is the same service for puppies.", details: ["Perfect for keeping your pup fresh between full grooms.", "Includes a hydro bath, fluffed dry, brushing, nail clipping, ear cleaning, and a hygiene trim around the eyes, paws and private areas.", "Extra charges may apply for matting or long coats. Late pick-ups may incur a fee."], serviceLine: "grooming", flow: "request", paymentMode: "deposit", depositCents: 3000, depositBasis: "per_dog", newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 1, weightBands: GROOM_BANDS, variants: bandVariants("tidy-up", GROOM_BANDS, [92, 104, 122, 132, 154, 187, 221], GROOM_MINUTES, true), addOnIds: GROOMING_ADD_ONS, rules: GROOMING_RULES, calendarName: "Tidy Up / Tidy Up XL", sortOrder: 6, imageUrl: "/catalogue/category-tidy-up.png" },
  { id: "wash-long", slug: "wash-and-dry-long-coat", name: "Wash & Dry: Long or Double Coat", shortDescription: "Bath, conditioner and full blow-dry for long or double coats.", details: ["Perfect for long-haired pups who need a regular refresh.", "Includes a hydro bath with premium shampoo and conditioner, fluffed dry, combed and brushed, nails clipped and ears cleaned.", "Appointments usually take 2 to 4 hours depending on coat condition and behaviour. Extra charges may apply for de-matting or difficult coats."], serviceLine: "grooming", flow: "request", paymentMode: "deposit", depositCents: 3000, depositBasis: "per_dog", newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 1, weightBands: GROOM_BANDS, variants: bandVariants("wash-long", GROOM_BANDS, [57, 68, 80, 91, 103, 108, 115], [90, 90, 120, 120, 120, 150, 150], true), addOnIds: GROOMING_ADD_ONS, rules: GROOMING_RULES, calendarName: "Washing / Washing XL", sortOrder: 7, imageUrl: "/catalogue/category-wash-long.png" },
  { id: "wash-short", slug: "wash-and-dry-short-hair", name: "Wash & Dry: Short Hair", shortDescription: "Bath, conditioner and dry for short-haired dogs.", details: ["For short-haired pups who need a quick refresh.", "Includes a hydro bath with premium shampoo and conditioner, rinse, nails clipped, ears cleaned, and a gentle hand blow-dry."], serviceLine: "grooming", flow: "request", paymentMode: "deposit", depositCents: 3000, depositBasis: "per_dog", newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 1, weightBands: GROOM_BANDS, variants: bandVariants("wash-short", GROOM_BANDS, [41, 53, 64, 76, 87, 92, 99], [60, 60, 90, 90, 90, 120, 120], true), addOnIds: GROOMING_ADD_ONS, rules: GROOMING_RULES, calendarName: "Washing / Washing XL", sortOrder: 8, imageUrl: "/catalogue/category-wash-short.png" },
  { id: "nails-ears-teeth", slug: "nails-ears-teeth", name: "Nails, Ears and Teeth", shortDescription: "Quick maintenance services, paid in full when you book.", details: ["Nail clip, ear clean and teeth brush for a fresh, happy pup.", "Teeth brushing uses a dog-safe toothbrush and enzymatic toothpaste to remove surface plaque and freshen breath. It is a maintenance service, not a deep dental clean, and does not replace veterinary dental care."], serviceLine: "grooming", flow: "instant", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 0, weightBands: [], variants: simpleVariants("nails-ears-teeth", [{ name: "Teeth brushing", price: 18, minutes: 15 }, { name: "Nail filing", price: 13, minutes: 15 }, { name: "Nail clipping", price: 30, minutes: 20 }, { name: "Ear cleaning", price: 21, minutes: 15 }, { name: "Ear plucking", price: 25, minutes: 20 }]), addOnIds: ["tip-3", "tip-5", "tip-10"], rules: ["Paid in full at booking."], calendarName: "Nails, Ears and Teeth", sortOrder: 9, imageUrl: "/catalogue/category-nails-ears-teeth.png" },
  { id: "pawties", slug: "pawties", name: "Bday Pawty Celebrations", shortDescription: "Birthday and farewell parties for your dog and their friends. Daycare is charged separately.", details: ["A special day, just for your dog, full of fun, cake and wagging tails.", "Includes a social media invitation, balloons and birthday hats, and professional photos with DogMates.", "10% off grooming appointments on the day of the pawty.", "Dogs attending a birthday or theme pawty pay the full-day Day Care rate. Book at least one week in advance."], serviceLine: "pawties", flow: "request", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: false, requiresIntro: true, minWeightKg: null, minNoticeDays: 7, weightBands: [], variants: simpleVariants("pawties", [{ name: "Little Barkday", price: 122, minutes: 120 }, { name: "Happy B-day", price: 219, minutes: 120 }, { name: "VIP Big B-day", price: 353, minutes: 180 }, { name: "Farewells", price: 122, minutes: 120 }]), addOnIds: ["report-card", "tip-5", "tip-10"], rules: ["Book at least one week ahead.", "Paid in full at booking.", "Daycare for attending dogs is charged separately."], calendarName: "Pawties", sortOrder: 10, imageUrl: "/catalogue/category-pawties.png" },
  { id: "puppy-yoga", slug: "puppy-yoga", name: "Puppy Yoga", shortDescription: "A 1-hour yoga class with puppies, run with our partner Paws & Me.", details: ["Stretch, relax and cuddle puppies all in one session.", "Hosted at Dogs in Town Marrickville in collaboration with Paws & Me: a feel-good class where yoga meets puppy playtime.", "Perfect for all levels, and guaranteed to boost your mood."], serviceLine: "puppy_yoga", flow: "instant", paymentMode: "full", depositCents: null, depositBasis: null, newClientsOnly: false, requiresIntro: false, minWeightKg: null, minNoticeDays: 0, weightBands: [], variants: simpleVariants("puppy-yoga", [{ name: "1-hour class", price: 65, minutes: 60 }]), addOnIds: [], rules: ["Marrickville only.", "Run with our partner Paws & Me."], calendarName: "Marrickville Puppy Yoga", sortOrder: 11, imageUrl: "/catalogue/category-puppy-yoga.jpg" },
]

const PACKAGE_SEEDS = [
  { key: "playcare", name: "Playcare full day", dogCount: 1, transport: false, adventure: false, dayType: "full", five: 380, ten: 730 },
  { key: "playcare-2", name: "Playcare full day, 2 dogs", dogCount: 2, transport: false, adventure: false, dayType: "full", five: 670, ten: 1250 },
  { key: "playcare-transport", name: "Playcare + transport", dogCount: 1, transport: true, adventure: false, dayType: "full", five: 490, ten: 920 },
  { key: "playcare-transport-2", name: "Playcare + transport, 2 dogs", dogCount: 2, transport: true, adventure: false, dayType: "full", five: 905, ten: 1710 },
  { key: "half-day", name: "Half-day Playcare", dogCount: 1, transport: false, adventure: false, dayType: "half", five: 288, ten: 560 },
  { key: "half-day-2", name: "Half-day Playcare, 2 dogs", dogCount: 2, transport: false, adventure: false, dayType: "half", five: 500, ten: 990 },
  { key: "adventure", name: "Adventure + Playcare", dogCount: 1, transport: false, adventure: true, dayType: "full", five: 505, ten: 980 },
  { key: "adventure-2", name: "Adventure + Playcare, 2 dogs", dogCount: 2, transport: false, adventure: true, dayType: "full", five: 875, ten: 1710 },
  { key: "adventure-transport", name: "Adventure + Playcare + transport", dogCount: 1, transport: true, adventure: true, dayType: "full", five: 630, ten: 1180 },
  { key: "adventure-transport-2", name: "Adventure + Playcare + transport, 2 dogs", dogCount: 2, transport: true, adventure: true, dayType: "full", five: 1075, ten: 2100 },
  { key: "adventure-only", name: "Adventure only + transport", dogCount: 1, transport: true, adventure: true, dayType: "adventure_only", five: 355, ten: 660 },
  { key: "adventure-only-2", name: "Adventure only + transport, 2 dogs", dogCount: 2, transport: true, adventure: true, dayType: "adventure_only", five: 600, ten: 1080 },
]

export const PACKAGE_CATEGORIES = [
  { id: "pkgcat-playcare", title: "Playcare", description: "Fun, safe and social days.", imageUrl: "/catalogue/package-playcare.png", sortOrder: 1 },
  { id: "pkgcat-adventures", title: "Adventures", description: "Action-packed outdoor adventures and off-site outings.", imageUrl: "/catalogue/package-adventures.png", sortOrder: 2 },
]

export const PACKAGE_PRODUCTS = PACKAGE_SEEDS.flatMap((seed) => [
  { id: `pkg-${seed.key}-5`, name: `5 visits — ${seed.name}`, familyName: seed.name, visits: 5, validityMonths: 1, priceCents: seed.five * 100, dogCount: seed.dogCount, includesTransport: seed.transport, includesAdventure: seed.adventure, dayType: seed.dayType, categoryIds: seed.adventure ? (seed.dayType === "adventure_only" ? ["adventures"] : ["playcare", "adventures"]) : ["playcare"], packageCategoryId: seed.adventure ? "pkgcat-adventures" : "pkgcat-playcare" },
  { id: `pkg-${seed.key}-10`, name: `10 visits — ${seed.name}`, familyName: seed.name, visits: 10, validityMonths: 3, priceCents: seed.ten * 100, dogCount: seed.dogCount, includesTransport: seed.transport, includesAdventure: seed.adventure, dayType: seed.dayType, categoryIds: seed.adventure ? (seed.dayType === "adventure_only" ? ["adventures"] : ["playcare", "adventures"]) : ["playcare"], packageCategoryId: seed.adventure ? "pkgcat-adventures" : "pkgcat-playcare" },
])

const MEMBERSHIP_PRICES: Record<string, number[]> = {
  playcare: [68, 132, 192, 248, 299, 347],
  playcare_transport: [89, 174, 243, 332, 404, 470],
  playcare_adventure: [89, 174, 255, 332, 404, 470],
  playcare_adventure_transport: [110, 210, 299, 390, 477, 560],
}
const MEMBERSHIP_LABELS: Record<string, string> = {
  playcare: "Playcare",
  playcare_transport: "Playcare + transport",
  playcare_adventure: "Playcare + Adventure",
  playcare_adventure_transport: "Playcare + Adventure + transport",
}

export const MEMBERSHIP_PLANS = Object.entries(MEMBERSHIP_PRICES).flatMap(([planType, prices]) =>
  prices.map((price, index) => ({
    id: `mem-${planType}-${index + 1}`,
    planType,
    name: `${MEMBERSHIP_LABELS[planType]} — ${index + 1} visit${index === 0 ? "" : "s"} a week`,
    visitsPerWeek: index + 1,
    weeklyPriceCents: price * 100,
    setupFeeCents: price * 2 * 100,
  }))
)

export const GIFT_CARD_PRODUCTS = [
  { id: "gift-50", amountCents: 5000 },
  { id: "gift-100", amountCents: 10000 },
  { id: "gift-150", amountCents: 15000 },
]

export const TRANSPORT_ZONES = [
  { id: "zone-alexandria", hubSiteId: "alexandria", name: "Alexandria run", pickupWindow: "7:00–9:30am", dropoffWindow: "2:00–5:00pm", suburbs: ["Alexandria", "Erskineville", "Redfern", "Newtown", "St Peters"] },
  { id: "zone-marrickville", hubSiteId: "marrickville", name: "Marrickville run", pickupWindow: "7:00–9:30am", dropoffWindow: "2:00–5:00pm", suburbs: ["Marrickville", "Dulwich Hill", "Stanmore", "Petersham", "Enmore"] },
  { id: "zone-zetland", hubSiteId: "zetland", name: "Zetland run", pickupWindow: "7:00–9:30am", dropoffWindow: "2:00–5:00pm", suburbs: ["Zetland", "Waterloo", "Rosebery", "Beaconsfield", "Kensington"] },
]

const RUPERT = ["No", "Arriving with Rupert Pet Rides", "Departing with Rupert Pet Rides", "Both ways"]
export const INTAKE_QUESTIONS = [
  { id: "intro:notes", serviceLine: "intro", questionKey: "notes", label: "Anything we should know?", kind: "textarea", required: false, options: [], description: "Behaviour, anxieties or play style.", perBooking: false, sortOrder: 1 },
  { id: "playcare:medications", serviceLine: "playcare", questionKey: "medications", label: "Medications today", kind: "text", required: false, options: [], description: "", perBooking: false, sortOrder: 1 },
  { id: "adventures:medications", serviceLine: "adventures", questionKey: "medications", label: "Medications today", kind: "text", required: false, options: [], description: "", perBooking: false, sortOrder: 1 },
  { id: "grooming:haircut", serviceLine: "grooming", questionKey: "haircut", label: "Haircut style", kind: "textarea", required: true, options: [], description: "", perBooking: false, sortOrder: 1 },
  { id: "grooming:last-cut-here", serviceLine: "grooming", questionKey: "last-cut-here", label: "Was the last cut done here?", kind: "select", required: true, options: ["Yes", "No"], description: "", perBooking: false, sortOrder: 2 },
  { id: "grooming:rupert", serviceLine: "grooming", questionKey: "rupert", label: "Rupert Pet Rides", kind: "select", required: true, options: RUPERT, description: "", perBooking: false, sortOrder: 3 },
  { id: "grooming:photo", serviceLine: "grooming", questionKey: "photo", label: "Reference photo", kind: "photo", required: false, options: [], description: "Optional. A photo of the cut you'd like helps the groomer.", perBooking: false, sortOrder: 4 },
  { id: "boarding:feeding", serviceLine: "boarding", questionKey: "feeding", label: "Feeding instructions", kind: "textarea", required: true, options: [], description: "", perBooking: false, sortOrder: 1 },
  { id: "boarding:medications", serviceLine: "boarding", questionKey: "medications", label: "Medications", kind: "textarea", required: true, options: [], description: 'Write "None" if there are none.', perBooking: false, sortOrder: 2 },
  { id: "boarding:vet", serviceLine: "boarding", questionKey: "vet", label: "Vet clinic and phone", kind: "text", required: true, options: [], description: "", perBooking: false, sortOrder: 3 },
  { id: "boarding:rupert", serviceLine: "boarding", questionKey: "rupert", label: "Rupert Pet Rides", kind: "select", required: true, options: RUPERT, description: "", perBooking: false, sortOrder: 4 },
  { id: "pawties:guests", serviceLine: "pawties", questionKey: "guests", label: "Number of guest dogs", kind: "text", required: true, options: [], description: "", perBooking: true, sortOrder: 1 },
  { id: "pawties:theme", serviceLine: "pawties", questionKey: "theme", label: "Theme", kind: "text", required: false, options: [], description: "", perBooking: true, sortOrder: 2 },
]

export const TERMS = [
  {
    version: "tc-2026-11",
    publishedAt: "2026-11-01T00:00:00.000Z",
    current: true,
    paragraphs: [
      "Acceptance: I have read and agree to the Terms and Conditions of The Dog's Group PTY Ltd, including the inherent risks of dog care, grooming, playcare, training, transport and other services.",
      "Owner responsibility: I am the legal owner or authorised guardian and accept full responsibility for my dog's health, safety and behaviour during care.",
      "Card authorisation: I authorise The Dog's Group PTY Ltd to securely store and charge my card for services in accordance with the Terms.",
      "Emergency medical care: I authorise veterinary care in an emergency and accept all associated costs. We will make every effort to contact you promptly.",
      "Behaviour: my dog has no history of aggression unless I have disclosed it. Service may be refused if safety is a concern.",
      "Cancellation and no-shows: I acknowledge the cancellation and no-show policy and any applicable charges outlined in the Terms.",
      "Photos and videos: my dog's images may be used for marketing unless I opt out in writing.",
      "Surcharges: a 1.5% surcharge applies to Shopify credit card payments. In-store EFTPOS surcharges vary by card type and are calculated automatically, in line with the Competition and Consumer Act 2010 and Reserve Bank guidelines.",
      "Long weekends: packages and memberships are valid on long weekends, but a 25% surcharge applies due to high demand.",
      "Final acknowledgment: by confirming, I am authorised to book, all information is correct, and I accept the responsibilities and terms above. This confirmation is a binding agreement.",
    ],
  },
]

export const INTEGRATIONS = [
  { provider: "acuity", name: "Acuity Scheduling", purpose: "Authoritative booking calendar and availability", required: true },
  { provider: "stripe", name: "Stripe", purpose: "Online card payments and saved payment methods", required: true },
  { provider: "xero", name: "Xero", purpose: "Accounting sync", required: false },
  { provider: "lightspeed", name: "Lightspeed", purpose: "In-store POS payments", required: false },
  { provider: "shopify", name: "Shopify", purpose: "External online shop link only", required: false },
  { provider: "mailchimp", name: "Mailchimp", purpose: "Marketing audience sync", required: false },
  { provider: "analytics", name: "GA4 and ads", purpose: "Analytics and advertising measurement", required: false },
  { provider: "deputy", name: "Deputy", purpose: "Staff rostering", required: false },
]
