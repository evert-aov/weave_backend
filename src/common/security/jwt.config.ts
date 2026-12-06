import { ConfigService } from '@nestjs/config';

export const ACCESS_AUDIENCE = 'weave-api';
export const REFRESH_AUDIENCE = 'weave-refresh';
export const ACCESS_SECONDS = 15 * 60;
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

export function resolveJwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET')?.trim();
  if (!secret || secret.length < 24) {
    throw new Error(
      'Configura JWT_SECRET con al menos 24 caracteres aleatorios',
    );
  }
  return secret;
}
