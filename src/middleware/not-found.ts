import type { Request, Response } from "express"

import { fail } from "../shared/http.js"

export function notFoundHandler(_req: Request, res: Response) {
  return fail(res, 404, "NOT_FOUND", "That endpoint does not exist.")
}
