import { env } from "../../config/env.js"
import { AppError } from "../../shared/errors.js"

export async function uploadObject(bucket: string, objectPath: string, buffer: Buffer, mimeType: string) {
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/${bucket}/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: env.supabaseServiceRoleKey,
      Authorization: `Bearer ${env.supabaseServiceRoleKey}`,
      "Content-Type": mimeType,
      "x-upsert": "false",
    },
    body: buffer,
  })
  if (!response.ok) {
    throw new AppError(502, "UPLOAD_FAILED", "The file could not be stored. Please try again.")
  }
}

export async function deleteObject(bucket: string, objectPath: string) {
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/${bucket}/${objectPath}`, {
    method: "DELETE",
    headers: {
      apikey: env.supabaseServiceRoleKey,
      Authorization: `Bearer ${env.supabaseServiceRoleKey}`,
    },
  })
  if (!response.ok && response.status !== 404) {
    throw new AppError(502, "UPLOAD_FAILED", "The file could not be removed from storage.")
  }
}

export async function signedUrl(bucket: string, objectPath: string, expiresIn = 3600) {
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/sign/${bucket}/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: env.supabaseServiceRoleKey,
      Authorization: `Bearer ${env.supabaseServiceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expiresIn }),
  })
  if (!response.ok) throw new AppError(502, "UPLOAD_FAILED", "The file could not be retrieved.")
  const body = (await response.json()) as { signedURL?: string; signedUrl?: string }
  const path = body.signedURL ?? body.signedUrl
  if (!path) throw new AppError(502, "UPLOAD_FAILED", "The file could not be retrieved.")
  return path.startsWith("http") ? path : `${env.supabaseUrl}/storage/v1${path}`
}
