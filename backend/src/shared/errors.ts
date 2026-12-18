// One shape for every error the API sends: { error: { code, message } }
export class AppError extends Error {
  constructor(
    public status: number, // HTTP status, e.g. 404, 422
    public code: string, // short code the apps can check, e.g. BELOW_MIN
    message: string, // text a person can read
  ) {
    super(message);
  }
}
