import { AppError } from "./errors.js"
import { logger } from "./logger.js"

const TIMEOUT_MS = 12_000

export async function providerFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {}
) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? TIMEOUT_MS)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    return response
  } catch (error) {
    logger.warn({ url: url.split("?")[0], err: error instanceof Error ? error.message : "request failed" }, "Provider request failed")
    throw new AppError(502, "PROVIDER_UNAVAILABLE", "The connected provider did not respond in time.")
  } finally {
    clearTimeout(timer)
  }
}

export async function providerJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const response = await providerFetch(url, init)
  const body = (await response.json().catch(() => ({}))) as T
  return { response, body }
}
