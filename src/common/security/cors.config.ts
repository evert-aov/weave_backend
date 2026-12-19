import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

export const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5000',
  'http://127.0.0.1:5000',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
] as const;

export interface CorsPolicyConfig {
  nodeEnv?: string;
  allowedOriginsEnv?: string;
  warn?: (message: string) => void;
}

/**
 * Normaliza y valida la lista de orígenes configurada en ALLOWED_ORIGINS.
 * Rechaza wildcards ('*') porque reflejar orígenes arbitrarios con credentials: true
 * rompe el modelo de seguridad Same-Origin Policy (APPSEC-01).
 */
export function parseAllowedOrigins(
  rawOrigins?: string,
  warn: (message: string) => void = console.warn,
): string[] {
  if (!rawOrigins) return [];

  const origins: string[] = [];
  for (const entry of rawOrigins.split(',')) {
    const normalized = entry.trim().replace(/\/+$/, '');
    if (!normalized) continue;

    if (normalized === '*') {
      warn(
        '[Security] Se ignoró "*" en ALLOWED_ORIGINS: no se permite wildcard cuando credentials=true.',
      );
      continue;
    }

    try {
      const parsed = new URL(normalized);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'tauri:') {
        warn(`[Security] Se ignoró origen CORS con esquema no soportado: ${normalized}`);
        continue;
      }
      origins.push(parsed.origin === 'null' ? normalized : parsed.origin);
    } catch {
      warn(`[Security] Se ignoró origen CORS malformado: ${normalized}`);
    }
  }

  return [...new Set(origins)];
}

/**
 * Resuelve la allowlist efectiva de CORS según el entorno.
 * - En desarrollo: usa ALLOWED_ORIGINS si existe; de lo contrario restringe explícitamente a loopback del frontend.
 * - En producción: fail-closed si ALLOWED_ORIGINS no está definido (nunca acepta subdominios wildcard de terceros).
 */
export function resolveAllowedOrigins(config: CorsPolicyConfig): string[] {
  const isProd = config.nodeEnv === 'production';
  const warn = config.warn ?? console.warn;
  const configured = parseAllowedOrigins(config.allowedOriginsEnv, warn);

  if (configured.length > 0) {
    return configured;
  }

  if (isProd) {
    warn(
      '[Security] ALLOWED_ORIGINS no está definido en producción; política CORS en modo fail-closed. Define ALLOWED_ORIGINS con los orígenes exactos del frontend.',
    );
    return [];
  }

  return [...DEFAULT_DEV_ORIGINS];
}

/**
 * Construye las opciones CORS endurecidas para NestJS.
 */
export function buildCorsOptions(config: CorsPolicyConfig): CorsOptions {
  const allowedOrigins = resolveAllowedOrigins(config);

  return {
    origin: (origin, callback) => {
      // Sin cabecera Origin (peticiones same-origin, curl o health checks):
      // continúa sin emitir cabeceras CORS innecesarias.
      if (!origin) {
        return callback(null, false);
      }

      const normalized = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, normalized);
      }

      return callback(null, false);
    },
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 600,
    optionsSuccessStatus: 204,
  };
}

/**
 * Determina si Swagger/OpenAPI debe exponerse.
 * Nunca se habilita en producción y en entornos no productivos requiere opt-in explícito (APPSEC-02).
 */
export function shouldEnableSwagger(
  nodeEnv?: string,
  enableSwaggerEnv?: string,
): boolean {
  if (nodeEnv === 'production') {
    return false;
  }
  const flag = (enableSwaggerEnv ?? '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}
