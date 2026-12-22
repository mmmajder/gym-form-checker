import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '@asc/contracts';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function requestIdOf(request: FastifyRequest): string {
  const header = request.headers['x-request-id'];
  const existing = Array.isArray(header) ? header[0] : header;
  if (existing && /^[A-Za-z0-9._-]{1,80}$/.test(existing)) return existing;
  return request.id;
}

export function errorEnvelope(
  code: string,
  message: string,
  retryable: boolean,
  requestId: string,
): ApiError {
  return { code, message, retryable, requestId };
}

export function sendError(reply: FastifyReply, requestId: string, error: HttpError): FastifyReply {
  return reply
    .code(error.statusCode)
    .header('x-request-id', requestId)
    .send(errorEnvelope(error.code, error.message, error.retryable, requestId));
}
