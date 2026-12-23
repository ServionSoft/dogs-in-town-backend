import type { Response } from "express"

export function ok<T>(res: Response, data: T, status = 200, message?: string) {
  return res.status(status).json(message ? { success: true, data, message } : { success: true, data })
}

export function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ success: false, error: { code, message } })
}
