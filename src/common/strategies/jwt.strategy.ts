import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersRepository } from '../../modules/auth/repositories/users.repository';

function resolveJwtSecret(configService: ConfigService): string {
  const secret = (configService.get<string>('JWT_SECRET') ?? process.env.JWT_SECRET)?.trim();
  if (secret && secret.length >= 24) return secret;
  if ((configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'production') {
    throw new Error('JWT_SECRET debe estar configurado con al menos 24 caracteres en producción');
  }
  return secret || 'weave_dev_only_jwt_secret_key_2026';
}

/**
 * Estrategia de Passport para validar tokens JWT en peticiones autenticadas.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly usersRepository: UsersRepository,
    configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
    });
  }

  /**
   * Valida la carga útil (payload) del token JWT y recupera el usuario correspondiente.
   */
  async validate(payload: { sub: string; email: string }) {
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
