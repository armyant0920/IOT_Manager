import type { Issue } from '@iot/core';

/** 會直接回給使用者的錯誤。message 用白話中文。 */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly issues?: Issue[],
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new ApiError(404, 'not_found', `找不到${what}。`);
