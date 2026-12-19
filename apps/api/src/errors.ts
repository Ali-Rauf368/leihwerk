export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export const notFound = (what: string) => new AppError(404, `${what} not found`);
