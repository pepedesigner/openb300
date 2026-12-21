export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function notFound(code = 'NOT_FOUND', message = '资源不存在') {
  return new HttpError(404, code, message);
}

export function badRequest(code = 'BAD_REQUEST', message = '请求参数有误') {
  return new HttpError(400, code, message);
}
