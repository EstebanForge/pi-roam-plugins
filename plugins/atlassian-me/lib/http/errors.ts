export class AtlassianApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly method: string;
  readonly path: string;
  readonly responseText: string;
  constructor(message: string, status: number, statusText: string, method: string, path: string, responseText: string) {
    super(message);
    this.name = "AtlassianApiError";
    this.status = status;
    this.statusText = statusText;
    this.method = method;
    this.path = path;
    this.responseText = responseText;
  }
}
