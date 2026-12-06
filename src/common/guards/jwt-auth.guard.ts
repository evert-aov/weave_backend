import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * Guard de autenticación JWT.
 * JwtStrategy valida la audiencia de acceso y comprueba la sesión en PostgreSQL.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
