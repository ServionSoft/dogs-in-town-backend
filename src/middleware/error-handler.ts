import type { NextFunction, Request, Response } from "express"
import { ZodError } from "zod"

import { AppError } from "../shared/errors.js"
import { fail } from "../shared/http.js"
import { logger } from "../shared/logger.js"

type PgError = { code?: string }

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  if (error instanceof AppError) {
    return fail(res, error.status, error.code, error.message)
  }
  if (error instanceof ZodError) {
    return fail(res, 422, "VALIDATION_ERROR", error.issues[0]?.message ?? "Invalid input.")
  }
  if (error instanceof SyntaxError) {
    return fail(res, 400, "INVALID_JSON", "The request body is not valid JSON.")
  }
  if (typeof error === "object" && error && "type" in error && (error as { type?: string }).type === "entity.too.large") {
    return fail(res, 413, "PAYLOAD_TOO_LARGE", "The request is too large.")
  }
  if (typeof error === "object" && error && (error as PgError).code === "23505") {
    return fail(res, 409, "CONFLICT", "That record already exists.")
  }
  logger.error({ err: error, path: req.path, method: req.method }, "Unhandled request error")
  return fail(res, 500, "INTERNAL_ERROR", "Something went wrong. Please try again.")
}
