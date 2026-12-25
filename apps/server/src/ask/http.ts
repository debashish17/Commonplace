/** An error a route turns into an HTTP status and a short message for the person. */
export class AskError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
