import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { Repository, MoreThan, LessThanOrEqual } from 'typeorm';
import { AuthSession } from '../entities/auth-session.entity';
import {
  REFRESH_AUDIENCE,
  SESSION_SECONDS,
} from '../../../common/security/jwt.config';

interface RefreshClaims {
  sid: string;
  sub: string;
  exp: number;
}

export interface IssuedSession {
  sid: string;
  refreshToken: string;
  expiresAt: Date;
}

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthSessionsService {
  constructor(
    @InjectRepository(AuthSession)
    private readonly sessions: Repository<AuthSession>,
    private readonly jwt: JwtService,
  ) {}

  async create(userId: string): Promise<IssuedSession> {
    const claims = {
      sid: randomUUID(),
      sub: userId,
      exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    };
    const next = this.issue(claims);
    await this.sessions.delete({ expiresAt: LessThanOrEqual(new Date()) });
    await this.sessions.insert({
      _id: claims.sid,
      userId,
      refreshHash: digest(next.refreshToken),
      expiresAt: next.expiresAt,
    });
    return next;
  }

  readRefresh(token?: string) {
    const claims = this.verify(token);
    if (!claims || !token) throw new UnauthorizedException();

    return { ...claims, refreshHash: digest(token) };
  }

  async rotate(
    claims: RefreshClaims & { refreshHash: string },
  ): Promise<IssuedSession> {
    const next = this.issue(claims);
    const family = { _id: claims.sid, userId: claims.sub };
    const update = await this.sessions.update(
      {
        ...family,
        refreshHash: claims.refreshHash,
        expiresAt: MoreThan(new Date()),
      },
      { refreshHash: digest(next.refreshToken) },
    );
    if (update.affected !== 1) {
      // A previously issued, signed token no longer matches the current generation.
      await this.sessions.delete(family);
      throw new UnauthorizedException();
    }
    return next;
  }

  async revoke(token?: string): Promise<void> {
    const claims = this.verify(token);
    if (claims)
      await this.sessions.delete({ _id: claims.sid, userId: claims.sub });
  }

  async isActive(sid: string, userId: string): Promise<boolean> {
    return !!(await this.sessions.existsBy({
      _id: sid,
      userId,
      expiresAt: MoreThan(new Date()),
    }));
  }

  async countActive(): Promise<number> {
    return this.sessions.countBy({
      expiresAt: MoreThan(new Date()),
    });
  }

  private issue({ sid, sub, exp }: RefreshClaims): IssuedSession {
    const refreshToken = this.jwt.sign(
      { sid, sub, exp },
      { audience: REFRESH_AUDIENCE, jwtid: randomUUID() },
    );
    return { sid, refreshToken, expiresAt: new Date(exp * 1000) };
  }

  private verify(token?: string): RefreshClaims | null {
    if (!token) return null;
    try {
      const claims = this.jwt.verify<RefreshClaims>(token, {
        algorithms: ['HS256'],
        audience: REFRESH_AUDIENCE,
      });
      return typeof claims.sid === 'string' &&
        typeof claims.sub === 'string' &&
        Number.isSafeInteger(claims.exp)
        ? claims
        : null;
    } catch {
      return null;
    }
  }
}
