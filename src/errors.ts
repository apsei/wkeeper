import type { Request, Response, NextFunction, RequestHandler } from 'express'

export class AppError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AppError'
    this.status = status
  }
}

export const badRequest = (message: string) => new AppError(400, message)
export const notFound = (message: string) => new AppError(404, message)

/** Express 4 does not forward rejected promises; wrap every async handler with this. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}
