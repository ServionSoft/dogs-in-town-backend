import { createHash, timingSafeEqual } from "node:crypto"

export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export function safeEqual(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
