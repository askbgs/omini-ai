import { HttpException } from '@nestjs/common';
import type { ErrorCode } from '@omniai/shared';

export class AppError extends HttpException {
  constructor(status: number, readonly code: ErrorCode, readonly details?: unknown) {
    super(code, status);
  }
}
