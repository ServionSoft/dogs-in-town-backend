import { query } from "../../database/pool.js"
import { signedUrl } from "../files/storage.js"

export async function signedOrNull(bucket: string, path: string | null) {
  if (!path) return null
  try {
    return await signedUrl(bucket, path)
  } catch {
    return null
  }
}

export async function mapClient(row: Record<string, unknown>) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    address: {
      line1: row.address_line1,
      suburb: row.address_suburb,
      postcode: row.address_postcode,
      state: "NSW" as const,
    },
    homeSiteId: row.home_site_id,
    emergencyContact: { name: row.emergency_name, phone: row.emergency_phone },
    marketingConsent: row.marketing_consent,
    photoConsent: row.photo_consent,
    acuityClientId: row.acuity_client_id,
    createdAt: new Date(String(row.created_at)).toISOString(),
    notes: row.notes,
    emailVerified: Boolean(row.email_verified_at),
    active: row.active !== false,
  }
}

export async function mapDog(row: Record<string, unknown>) {
  const flags = await query("select type, label from public.dog_flags where dog_id = $1 order by created_at", [row.id])
  const documents = await query(
    `select d.id, d.kind, d.created_at, f.file_name, f.mime_type, f.size_bytes, f.object_path, f.bucket
     from public.dog_documents d
     join public.file_assets f on f.id = d.file_id
     where d.dog_id = $1 and d.deleted_at is null and f.deleted_at is null
     order by d.created_at`,
    [row.id]
  )
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    breed: row.breed,
    sex: row.sex,
    weightKg: Number(row.weight_kg),
    birthDate: String(row.birth_date).slice(0, 10),
    desexed: row.desexed,
    medications: row.medications,
    fleaTreatment: row.flea_treatment,
    vet: { clinic: row.vet_clinic, phone: row.vet_phone },
    haircutNotes: row.haircut_notes,
    photoUrl: await signedOrNull("dog-media", row.photo_path ? String(row.photo_path) : null),
    documents: await Promise.all(
      documents.rows.map(async (document) => ({
        id: document.id,
        kind: document.kind,
        fileName: document.file_name,
        mimeType: document.mime_type,
        sizeBytes: document.size_bytes,
        previewUrl: await signedOrNull(document.bucket, document.object_path),
        uploadedAt: new Date(document.created_at).toISOString(),
      }))
    ),
    introStatus: row.intro_status,
    flags: flags.rows,
  }
}

export async function walletBalance(clientId: string) {
  const row = await query<{ balance: string }>(
    "select coalesce(sum(amount_cents), 0)::text as balance from public.wallet_entries where client_id = $1",
    [clientId]
  )
  return Number(row.rows[0].balance)
}
