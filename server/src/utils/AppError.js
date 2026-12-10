/** An expected failure whose code and message are safe to send to the client. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.details = details;
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}
