export class AppError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = "AppError"
    this.status = status
    this.code = code
  }
}

export function notFound(entity: string): never {
  throw new AppError(404, "NOT_FOUND", `${entity} not found.`)
}

export function forbidden(message = "You do not have permission to do that."): never {
  throw new AppError(403, "FORBIDDEN", message)
}

export function unauthorized(message = "Sign in to continue."): never {
  throw new AppError(401, "UNAUTHENTICATED", message)
}

export function validation(message: string): never {
  throw new AppError(422, "VALIDATION_ERROR", message)
}

export function conflict(code: string, message: string): never {
  throw new AppError(409, code, message)
}

export function pending(message: string): never {
  throw new AppError(409, "INTEGRATION_PENDING", message)
}
