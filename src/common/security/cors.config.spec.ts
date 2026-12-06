import {
  buildCorsOptions,
  DEFAULT_DEV_ORIGINS,
  parseAllowedOrigins,
  resolveAllowedOrigins,
  shouldEnableSwagger,
} from './cors.config';

type OriginFn = (
  origin: string | undefined,
  callback: (err: Error | null, origin?: boolean | string) => void,
) => void;

function evaluateOrigin(originFn: OriginFn, origin?: string): Promise<boolean | string | undefined> {
  return new Promise((resolve, reject) => {
    originFn(origin, (err, allowed) => {
      if (err) return reject(err);
      resolve(allowed);
    });
  });
}

describe('Security CORS & Swagger policy (APPSEC-01 / APPSEC-02)', () => {
  it('rejects arbitrary origins in development and only allows explicit loopback origins', async () => {
    const options = buildCorsOptions({ nodeEnv: 'development' });
    const originFn = options.origin as OriginFn;

    expect(await evaluateOrigin(originFn, 'http://localhost:5000')).toBe('http://localhost:5000');
    expect(await evaluateOrigin(originFn, 'http://127.0.0.1:5000/')).toBe('http://127.0.0.1:5000');
    expect(await evaluateOrigin(originFn, 'http://evil.example')).toBe(false);
    expect(await evaluateOrigin(originFn, 'https://attacker.vercel.app')).toBe(false);
    expect(await evaluateOrigin(originFn, undefined)).toBe(false);
  });

  it('ignores wildcard "*" in ALLOWED_ORIGINS and falls back safely', () => {
    const warn = jest.fn();
    expect(parseAllowedOrigins('*, https://app.weave.example/', warn)).toEqual([
      'https://app.weave.example',
    ]);
    expect(warn).toHaveBeenCalledTimes(1);

    expect(resolveAllowedOrigins({ nodeEnv: 'development', allowedOriginsEnv: '*', warn })).toEqual(
      [...DEFAULT_DEV_ORIGINS],
    );
  });

  it('fails closed in production when ALLOWED_ORIGINS is not configured', async () => {
    const warn = jest.fn();
    const options = buildCorsOptions({ nodeEnv: 'production', warn });
    const originFn = options.origin as OriginFn;

    expect(warn).toHaveBeenCalledTimes(1);
    expect(await evaluateOrigin(originFn, 'https://evil.vercel.app')).toBe(false);
    expect(await evaluateOrigin(originFn, 'https://evil.up.railway.app')).toBe(false);
    expect(await evaluateOrigin(originFn, 'http://localhost:5000')).toBe(false);
  });

  it('allows only configured origins in production', async () => {
    const options = buildCorsOptions({
      nodeEnv: 'production',
      allowedOriginsEnv: 'https://weave.example.com, https://staging.weave.example.com/',
    });
    const originFn = options.origin as OriginFn;

    expect(await evaluateOrigin(originFn, 'https://weave.example.com')).toBe(
      'https://weave.example.com',
    );
    expect(await evaluateOrigin(originFn, 'https://staging.weave.example.com')).toBe(
      'https://staging.weave.example.com',
    );
    expect(await evaluateOrigin(originFn, 'http://evil.example')).toBe(false);
  });

  it('disables Swagger in production even if ENABLE_SWAGGER=true and requires opt-in in dev', () => {
    expect(shouldEnableSwagger('production', 'true')).toBe(false);
    expect(shouldEnableSwagger('production', '1')).toBe(false);
    expect(shouldEnableSwagger('development', undefined)).toBe(false);
    expect(shouldEnableSwagger('development', 'false')).toBe(false);
    expect(shouldEnableSwagger('development', 'true')).toBe(true);
    expect(shouldEnableSwagger(undefined, '1')).toBe(true);
  });
});
