import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { beforeEach, expect, it, vi } from 'vitest';
import prisma from '../../src/utils/prisma';
import { JWT_CONFIG } from '../../src/modules/user/config';
import { refreshAccessToken } from '../../src/modules/user/service';

vi.mock('../../src/utils/prisma', () => ({ default: { user: { findUnique: vi.fn(), update: vi.fn() } } }));
vi.mock('../../src/modules/user/config', async () => {
  const { randomBytes } = await import('node:crypto');
  return { JWT_CONFIG: { secret: randomBytes(32).toString('hex'), accessExp: 7200, refreshExp: 604800 } };
});

beforeEach(() => vi.mocked(prisma.user.findUnique).mockReset());

it('deduplicates concurrent refreshes for the same user using real JWT verification', async () => {
  const token = jwt.sign({ userId: 42, type: 'refresh', jti: randomUUID() }, JWT_CONFIG.secret);
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 42, refreshToken: token } as any);
  let release!: () => void;
  vi.mocked(prisma.user.update).mockImplementation(() => new Promise((resolve) => {
    release = () => resolve({} as any);
  }) as any);
  const pending = Promise.all([refreshAccessToken(token), refreshAccessToken(token), refreshAccessToken(token)]);
  await vi.waitFor(() => expect(prisma.user.update).toHaveBeenCalledTimes(1));
  release();
  const tokens = await pending;
  expect(tokens[0]).toEqual(tokens[1]);
  expect(tokens[1]).toEqual(tokens[2]);
  expect(jwt.verify(tokens[0]!.accessToken, JWT_CONFIG.secret)).toMatchObject({ userId: 42, type: 'access' });
});

it('clears the deduplication entry after a failed database write so retry can succeed', async () => {
  const token = jwt.sign({ userId: 43, type: 'refresh' }, JWT_CONFIG.secret);
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 43, refreshToken: token } as any);
  vi.mocked(prisma.user.update).mockRejectedValueOnce(new Error('database unavailable')).mockResolvedValueOnce({} as any);
  await expect(refreshAccessToken(token)).rejects.toThrow('database unavailable');
  await expect(refreshAccessToken(token)).resolves.toHaveProperty('accessToken');
  expect(prisma.user.update).toHaveBeenCalledTimes(2);
});

it.each(['access', 'stale', 'expired', 'invalid'])('rejects %s tokens before writing', async (kind) => {
  const token = kind === 'invalid' ? 'invalid' : jwt.sign({ userId: 44, type: kind === 'access' ? 'access' : 'refresh' },
    JWT_CONFIG.secret, { expiresIn: kind === 'expired' ? -1 : 60 });
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 44, refreshToken: 'different-token' } as any);
  await expect(refreshAccessToken(token)).rejects.toMatchObject({ statusCode: 401 });
  expect(prisma.user.update).not.toHaveBeenCalled();
});
