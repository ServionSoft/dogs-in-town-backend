import { randomUUID } from "node:crypto"

import { Router } from "express"
import multer from "multer"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { forbidden, notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, assertSiteAccess, effectiveClientId, hasCapability, requireSession } from "../auth/session.js"
import { signedUrl, uploadObject } from "./storage.js"

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

const ALLOWED: Record<string, string[]> = {
  "dog-media": ["image/jpeg", "image/png", "image/webp"],
  "dog-documents": ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  "groom-photos": ["image/jpeg", "image/png", "image/webp"],
  "approval-proofs": ["application/pdf", "image/jpeg", "image/png", "image/webp"],
}

function sniffMime(buffer: Buffer, fallback: string) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg"
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png"
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp"
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "%PDF") return "application/pdf"
  return fallback
}

export const filesRouter = Router()
filesRouter.use(requireAuth)

filesRouter.post("/dogs/:dogId/photo", upload.single("file"), async (req, res, next) => {
  try {
    const session = requireSession(req)
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.dogId])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(session, dog.rows[0].client_id)
    if (!req.file) validation("Choose a photo.")
    const mime = sniffMime(req.file.buffer, req.file.mimetype)
    if (!ALLOWED["dog-media"].includes(mime)) validation("Use a JPG, PNG or WebP photo.")
    const objectPath = `${dog.rows[0].client_id}/${dog.rows[0].id}/${randomUUID()}`
    await uploadObject("dog-media", objectPath, req.file.buffer, mime)
    const file = await query<{ id: string }>(
      `insert into public.file_assets (owner_client_id, uploaded_by, bucket, object_path, file_name, mime_type, size_bytes, kind)
       values ($1,$2,'dog-media',$3,$4,$5,$6,'dog_photo') returning id`,
      [dog.rows[0].client_id, session.userId, objectPath, req.file.originalname, mime, req.file.size]
    )
    await query("update public.dogs set photo_path = $2, updated_at = now() where id = $1", [dog.rows[0].id, objectPath])
    ok(res, { id: file.rows[0].id, url: `/api/v1/files/dog-media/${dog.rows[0].id}` }, 201)
  } catch (error) {
    next(error)
  }
})

filesRouter.post("/dogs/:dogId/documents", upload.single("file"), async (req, res, next) => {
  try {
    const session = requireSession(req)
    const dog = await query("select * from public.dogs where id = $1 and deleted_at is null", [req.params.dogId])
    if (!dog.rowCount) notFound("Dog")
    if (dog.rows[0].client_id !== effectiveClientId(session) && session.role === "client") forbidden()
    await assertClientAccess(session, dog.rows[0].client_id)
    if (!req.file) validation("Choose a file.")
    const kind = String(req.body.kind ?? "other")
    if (!["vaccination", "insurance", "other"].includes(kind)) validation("Choose a document type.")
    const count = await query("select count(*)::int as n from public.dog_documents where dog_id = $1 and deleted_at is null", [dog.rows[0].id])
    if (count.rows[0].n >= 8) validation("You can keep up to 8 documents on a dog.")
    const mime = sniffMime(req.file.buffer, req.file.mimetype)
    if (!ALLOWED["dog-documents"].includes(mime)) validation("Use a PDF, JPG, PNG or WebP file.")
    const objectPath = `${dog.rows[0].client_id}/${dog.rows[0].id}/${randomUUID()}`
    await uploadObject("dog-documents", objectPath, req.file.buffer, mime)
    const file = await query<{ id: string }>(
      `insert into public.file_assets (owner_client_id, uploaded_by, bucket, object_path, file_name, mime_type, size_bytes, kind)
       values ($1,$2,'dog-documents',$3,$4,$5,$6,'dog_document') returning id`,
      [dog.rows[0].client_id, session.userId, objectPath, req.file.originalname, mime, req.file.size]
    )
    const document = await query<{ id: string }>(
      "insert into public.dog_documents (dog_id, file_id, kind) values ($1,$2,$3) returning id",
      [dog.rows[0].id, file.rows[0].id, kind]
    )
    ok(res, {
      id: document.rows[0].id,
      kind,
      fileName: req.file.originalname,
      mimeType: mime,
      sizeBytes: req.file.size,
      previewUrl: `/api/v1/files/${file.rows[0].id}`,
      uploadedAt: new Date().toISOString(),
    }, 201)
  } catch (error) {
    next(error)
  }
})

filesRouter.delete("/dogs/:dogId/documents/:documentId", async (req, res, next) => {
  try {
    const dog = await query("select client_id from public.dogs where id = $1", [req.params.dogId])
    if (!dog.rowCount) notFound("Dog")
    await assertClientAccess(requireSession(req), dog.rows[0].client_id)
    const document = await query<{ file_id: string }>(
      "select file_id from public.dog_documents where id = $1 and dog_id = $2 and deleted_at is null",
      [req.params.documentId, req.params.dogId]
    )
    if (!document.rowCount) notFound("Document")
    await query("update public.dog_documents set deleted_at = now() where id = $1 and dog_id = $2", [req.params.documentId, req.params.dogId])
    await query("update public.file_assets set deleted_at = now() where id = $1", [document.rows[0].file_id])
    await recordAudit(requireSession(req), { action: "file.document_delete", entityType: "dog_document", entityId: String(req.params.documentId), summary: "Soft-deleted a dog document and its file metadata." })
    ok(res, { removed: true })
  } catch (error) {
    next(error)
  }
})

filesRouter.post("/memberships/:membershipId/pause-proof", upload.single("file"), async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const membership = await query("select id from public.memberships where id = $1 and client_id = $2", [req.params.membershipId, clientId])
    if (!membership.rowCount) notFound("Membership")
    if (!req.file) validation("Choose a proof file.")
    const mime = sniffMime(req.file.buffer, req.file.mimetype)
    if (!ALLOWED["approval-proofs"].includes(mime)) validation("Use a PDF, JPG, PNG or WebP file.")
    const objectPath = `${clientId}/pause/${req.params.membershipId}/${randomUUID()}`
    await uploadObject("approval-proofs", objectPath, req.file.buffer, mime)
    const file = await query<{ id: string }>(
      `insert into public.file_assets (owner_client_id, uploaded_by, bucket, object_path, file_name, mime_type, size_bytes, kind)
       values ($1,$2,'approval-proofs',$3,$4,$5,$6,'pause_proof') returning id`,
      [clientId, session.userId, objectPath, req.file.originalname, mime, req.file.size]
    )
    ok(res, { id: file.rows[0].id, fileName: req.file.originalname }, 201)
  } catch (error) {
    next(error)
  }
})

filesRouter.post("/grooming/:bookingId/photo", upload.single("file"), async (req, res, next) => {
  try {
    const session = requireSession(req)
    if (session.role === "client") forbidden()
    if (!req.file) validation("Choose a photo.")
    const booking = await query("select * from public.bookings where id = $1", [req.params.bookingId])
    if (!booking.rowCount) notFound("Grooming job")
    assertSiteAccess(session, booking.rows[0].site_id)
    const mime = sniffMime(req.file.buffer, req.file.mimetype)
    if (!ALLOWED["groom-photos"].includes(mime)) validation("Use a JPG, PNG or WebP photo.")
    const objectPath = `${booking.rows[0].site_id}/${booking.rows[0].id}/${randomUUID()}`
    await uploadObject("groom-photos", objectPath, req.file.buffer, mime)
    await query(
      "update public.bookings set haircut_photo_path = $2, haircut_photo_name = $3, updated_at = now() where id = $1",
      [booking.rows[0].id, objectPath, req.file.originalname]
    )
    ok(res, { id: booking.rows[0].id })
  } catch (error) {
    next(error)
  }
})

filesRouter.get("/dog-media/:dogId", async (req, res, next) => {
  try {
    const dog = await query(
      `select d.*, c.home_site_id
       from public.dogs d
       join public.clients c on c.id = d.client_id
       where d.id = $1`,
      [req.params.dogId]
    )
    if (!dog.rowCount || !dog.rows[0].photo_path) notFound("Photo")
    await assertFileAccess(requireSession(req), dog.rows[0].client_id, dog.rows[0].home_site_id)
    const url = await signedUrl("dog-media", dog.rows[0].photo_path)
    res.redirect(url)
  } catch (error) {
    next(error)
  }
})

async function assertFileAccess(
  session: ReturnType<typeof requireSession>,
  clientId: string | null,
  siteId?: string | null
) {
  if (session.role === "admin") return
  if (session.role === "client" || session.impersonatingClientId) {
    if (!clientId) forbidden()
    await assertClientAccess(session, clientId)
    return
  }
  if (siteId) {
    assertSiteAccess(session, siteId)
    return
  }
  if (!clientId) forbidden()
  const allowed =
    (await hasCapability(session, "clients.view")) ||
    (await hasCapability(session, "grooming.view")) ||
    (await hasCapability(session, "bookings.view"))
  if (!allowed) forbidden()
  const client = await query<{ home_site_id: string }>(
    "select home_site_id from public.clients where id = $1 and deleted_at is null",
    [clientId]
  )
  if (!client.rowCount) forbidden()
  assertSiteAccess(session, client.rows[0].home_site_id)
}

filesRouter.get("/groom/:bookingId", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const booking = await query("select * from public.bookings where id = $1", [req.params.bookingId])
    if (!booking.rowCount || !booking.rows[0].haircut_photo_path) notFound("Photo")
    await assertFileAccess(session, booking.rows[0].client_id, booking.rows[0].site_id)
    res.redirect(await signedUrl("groom-photos", booking.rows[0].haircut_photo_path))
  } catch (error) {
    next(error)
  }
})

filesRouter.get("/:fileId", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const file = await query("select * from public.file_assets where id = $1 and deleted_at is null", [req.params.fileId])
    if (!file.rowCount) notFound("File")
    await assertFileAccess(session, file.rows[0].owner_client_id)
    res.redirect(await signedUrl(file.rows[0].bucket, file.rows[0].object_path))
  } catch (error) {
    next(error)
  }
})
