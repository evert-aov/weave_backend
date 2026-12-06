import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';

/** JSON POSTs require a CORS preflight from another origin. HTML forms cannot send them. */
@Injectable()
export class SessionRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.is('application/json'))
      throw new UnsupportedMediaTypeException('Se requiere application/json');
    return true;
  }
}
