import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { forbidden, notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { todaySydney } from "../../shared/dates.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, assertSiteAccess, effectiveClientId, requireCapability, requireSession } from "../auth/session.js"
import { mapDog } from "../people/mappers.js"

const dogSchema = z.object({
  name: z.string().trim().min(1).max(40),
  breed: z.string().trim().min(1).max(60),
  sex: z.enum(["male", "female"]),
  weightKg: z.union([z.number(), z.string()]).transform((value) => Number(value)).pipe(z.number().min(0.5).max(100)),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  desexed: z.boolean(),
})

const profileSchema = dogSchema.extend({
  medications: z.string().trim().max(500).default(""),
  fleaTreatment: z.string().trim().max(120).default(""),
  vetClinic: z.string().trim().max(80).default(""),
  vetPhone: z.string().trim().max(20).default(""),
  haircutNotes: z.string().trim().max(500).default(""),
  photoUrl: z.string().nullable().optional(),
})

export const dogsRouter = Router()
dogsRouter.use(requireAuth)

dogsRouter.get("/", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const dogs = await query("select * from public.dogs where client_id = $1 and deleted_at is null order by name", [clientId])
    ok(res, await Promise.all(dogs.rows.map(mapDog)))
  } catch (error) {
    next(error)
  }
})

dogsRouter.post("/", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const data = parseInput(profileSchema, {
      medications: "",
      fleaTreatment: "",
      vetClinic: "",
      vetPhone: "",
      haircutNotes: "",
      ...req.body,
    })
    if (data.birthDate > todaySydney()) validation("Date of birth can't be in the future.")
    const created = await query(
      `insert into public.dogs (
         client_id, name, breed, sex, weight_kg, birth_date, desexed, medications, flea_treatment, vet_clinic, vet_phone, haircut_notes
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [clientId, data.name, data.breed, data.sex, data.weightKg, data.birthDate, data.desexed, data.medications, data.fleaTreatment, data.vetClinic, data.vetPhone, data.haircutNotes]
    )
    ok(res, await mapDog(created.rows[0]), 201)
  } catch (error) {
    next(error)
  }
})

dogsRouter.get("/:id", async (req, res, next) => {
  try {
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(requireSession(req), dog.rows[0].client_id)
    ok(res, await mapDog(dog.rows[0]))
  } catch (error) {
    next(error)
  }
})

dogsRouter.patch("/:id", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    if (dog.rows[0].client_id !== effectiveClientId(session)) forbidden()
    const data = parseInput(profileSchema, req.body)
    const updated = await query(
      `update public.dogs set name=$2, breed=$3, sex=$4, weight_kg=$5, birth_date=$6, desexed=$7,
         medications=$8, flea_treatment=$9, vet_clinic=$10, vet_phone=$11, haircut_notes=$12, updated_at=now()
       where id=$1 returning *`,
      [req.params.id, data.name, data.breed, data.sex, data.weightKg, data.birthDate, data.desexed, data.medications, data.fleaTreatment, data.vetClinic, data.vetPhone, data.haircutNotes]
    )
    ok(res, await mapDog(updated.rows[0]))
  } catch (error) {
    next(error)
  }
})

dogsRouter.delete("/:id", async (req, res, next) => {
  try {
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    if (dog.rows[0].client_id !== effectiveClientId(requireSession(req))) forbidden()
    await query("update public.dogs set deleted_at = now(), updated_at = now() where id = $1", [req.params.id])
    ok(res, { archived: true })
  } catch (error) {
    next(error)
  }
})

dogsRouter.get("/:id/staff", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    const client = await query("select * from public.clients where id = $1", [dog.rows[0].client_id])
    assertSiteAccess(session, client.rows[0].home_site_id)
    const mapped = await mapDog(dog.rows[0])
    const history = await query(
      `select b.id, b.start_at, b.groom_notes, c.name as category_name
       from public.bookings b join public.service_categories c on c.id = b.category_id
       where b.dog_id = $1 and c.service_line = 'grooming'
       order by b.start_at desc limit 12`,
      [req.params.id]
    )
    ok(res, {
      id: mapped.id,
      clientId: mapped.clientId,
      clientName: `${client.rows[0].first_name} ${client.rows[0].last_name}`,
      name: mapped.name,
      breed: mapped.breed,
      sex: mapped.sex,
      weightKg: mapped.weightKg,
      birthDate: mapped.birthDate,
      desexed: mapped.desexed,
      medications: mapped.medications,
      fleaTreatment: mapped.fleaTreatment,
      vetClinic: mapped.vet.clinic,
      vetPhone: mapped.vet.phone,
      haircutNotes: mapped.haircutNotes,
      photoUrl: mapped.photoUrl,
      introStatus: mapped.introStatus,
      flags: mapped.flags,
      groomHistory: history.rows.map((row) => ({
        id: row.id,
        startAt: new Date(row.start_at).toISOString(),
        categoryName: row.category_name,
        notes: row.groom_notes,
      })),
    })
  } catch (error) {
    next(error)
  }
})

dogsRouter.post("/:id/intro-status", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const dog = await query("select id, client_id from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(session, dog.rows[0].client_id)
    const data = parseInput(z.object({ introStatus: z.enum(["not_booked", "booked", "passed", "not_suitable"]) }), req.body)
    await query("update public.dogs set intro_status = $2, updated_at = now() where id = $1", [req.params.id, data.introStatus])
    await recordAudit(session, { action: "dog.intro_status", entityType: "dog", entityId: String(req.params.id), summary: `Updated intro status to ${data.introStatus}.` })
    ok(res, { id: req.params.id, introStatus: data.introStatus })
  } catch (error) {
    next(error)
  }
})

dogsRouter.post("/:id/flags", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const dog = await query("select id, client_id from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(session, dog.rows[0].client_id)
    const data = parseInput(z.object({ type: z.enum(["behaviour", "medical"]), label: z.string().trim().min(1).max(80) }), req.body)
    await query(
      "insert into public.dog_flags (dog_id, type, label) values ($1,$2,$3) on conflict do nothing",
      [req.params.id, data.type, data.label]
    )
    await recordAudit(session, { action: "dog.flag_add", entityType: "dog", entityId: String(req.params.id), summary: `Added ${data.type} flag.` })
    const flags = await query("select type, label from public.dog_flags where dog_id = $1", [req.params.id])
    ok(res, { flags: flags.rows })
  } catch (error) {
    next(error)
  }
})

dogsRouter.delete("/:id/flags", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const dog = await query("select id, client_id from public.dogs where id = $1 and deleted_at is null", [req.params.id])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(session, dog.rows[0].client_id)
    const data = parseInput(z.object({ type: z.enum(["behaviour", "medical"]), label: z.string().trim().min(1) }), req.body)
    await query("delete from public.dog_flags where dog_id = $1 and type = $2 and label = $3", [req.params.id, data.type, data.label])
    await recordAudit(session, { action: "dog.flag_remove", entityType: "dog", entityId: String(req.params.id), summary: `Removed ${data.type} flag.` })
    const flags = await query("select type, label from public.dog_flags where dog_id = $1", [req.params.id])
    ok(res, { flags: flags.rows })
  } catch (error) {
    next(error)
  }
})
