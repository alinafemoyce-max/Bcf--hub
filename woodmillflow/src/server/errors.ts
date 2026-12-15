/** Errors with a user-facing message and HTTP status, raised by the service layer. */
export class ServiceError extends Error {
  constructor(
    message: string,
    public status: number,
    public fieldErrors?: Record<string, string>
  ) {
    super(message);
  }
}

export const forbidden = (message: string) => new ServiceError(message, 403);
export const notFound = (what = 'Order') => new ServiceError(`${what} not found.`, 404);
