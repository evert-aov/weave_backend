import { JwtService } from '@nestjs/jwt';
import { MoreThan, Repository } from 'typeorm';
import { randomBytes } from 'node:crypto';
import { AuthSessionsService } from './auth-sessions.service';
import { AuthSession } from '../entities/auth-session.entity';
import { ACCESS_AUDIENCE } from '../../../common/security/jwt.config';

describe('refresh sessions', () => {
  const jwt = new JwtService({
    secret: randomBytes(32),
    signOptions: { algorithm: 'HS256' },
  });
  const model = {
    insert: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    existsBy: jest.fn(),
  };
  const service = new AuthSessionsService(
    model as unknown as Repository<AuthSession>,
    jwt,
  );
  beforeEach(() => jest.resetAllMocks());

  it('rotates only the stored digest and preserves the absolute deadline', async () => {
    const first = await service.create('alice');
    const stored = model.insert.mock.calls[0][0];
    expect(stored.refreshHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.refreshHash).not.toBe(first.refreshToken);
    model.update.mockResolvedValue({ affected: 1 });
    const second = await service.rotate(
      service.readRefresh(first.refreshToken),
    );
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.expiresAt).toEqual(first.expiresAt);
    expect(model.update).toHaveBeenCalledWith(
      {
        _id: first.sid,
        userId: 'alice',
        refreshHash: stored.refreshHash,
        expiresAt: MoreThan(expect.any(Date)),
      },
      { refreshHash: expect.stringMatching(/^[a-f0-9]{64}$/) },
    );
  });

  it('revokes the affected family when its signed credential has already been consumed', async () => {
    const first = await service.create('alice');
    model.update.mockResolvedValue({ affected: 0 });
    await expect(
      service.rotate(service.readRefresh(first.refreshToken)),
    ).rejects.toMatchObject({ status: 401 });
    expect(model.delete).toHaveBeenCalledWith({
      _id: first.sid,
      userId: 'alice',
    });
  });

  it('rejects access tokens at the refresh boundary before touching any session', async () => {
    const access = jwt.sign(
      { sid: 'session', sub: 'alice' },
      { audience: ACCESS_AUDIENCE, expiresIn: 900 },
    );
    expect(() => service.readRefresh(access)).toThrow('Unauthorized');
    expect(model.update).not.toHaveBeenCalled();
    expect(model.delete).not.toHaveBeenCalled();
  });
});
