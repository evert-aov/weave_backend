import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersRepository } from '../../modules/auth/repositories/users.repository';
import { AuthSessionsService } from '../../modules/auth/services/auth-sessions.service';
import { ACCESS_AUDIENCE, resolveJwtSecret } from '../security/jwt.config';

/**
 * Estrategia de Passport para validar tokens JWT en peticiones autenticadas.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly sessions: AuthSessionsService,
    configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
      audience: ACCESS_AUDIENCE,
      algorithms: ['HS256'],
    });
  }

  /**
   * Valida la carga útil (payload) del token JWT y recupera el usuario correspondiente.
   */
  async validate(payload: { sub: string; sid: string; exp: number }) {
    if (
      typeof payload.sid !== 'string' ||
      typeof payload.sub !== 'string' ||
      !Number.isSafeInteger(payload.exp) ||
      !(await this.sessions.isActive(payload.sid, payload.sub))
    ) {
      throw new UnauthorizedException();
    }
    const user = await this.usersRepository.findById(payload.sub);
    if (!user) {
      throw new UnauthorizedException('User not found or invalid token');
    }
    return {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }
}
