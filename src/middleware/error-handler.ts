import type { NextFunction, Request, Response } from "express"
import { ZodError } from "zod"

import { AppError } from "../shared/errors.js"
import { fail } from "../shared/http.js"
import { logger } from "../shared/logger.js"

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  if (error instanceof AppError) {
    return fail(res, error.status, error.code, error.message)
  }
  if (error instanceof ZodError) {
    return fail(res, 422, "VALIDATION_ERROR", error.issues[0]?.message ?? "Invalid input.")
  }
  logger.error({ err: error, path: req.path, method: req.method }, "Unhandled request error")
  return fail(res, 500, "INTERNAL_ERROR", "Something went wrong. Please try again.")
}
