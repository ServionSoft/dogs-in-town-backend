import type { ZodType } from "zod"

import { validation } from "./errors.js"

export function parseInput<S extends ZodType>(schema: S, input: unknown): S["_output"] {
  const result = schema.safeParse(input)
  if (!result.success) {
    validation(result.error.issues[0]?.message ?? "Invalid input.")
  }
  return result.data
}
