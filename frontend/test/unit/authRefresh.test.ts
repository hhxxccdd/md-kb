import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, expect, it, vi } from 'vitest';
import request from '../../src/shared/api/request';
import router from '../../src/app/router';
import { ApiCode } from '../../src/shared/types/api';
import { deferred, memoryStorage } from './helpers';

vi.mock('../../src/app/router', () => ({ default: { push: vi.fn() } }));
beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('ElMessage', { error: vi.fn() });
  localStorage.setItem('accessToken', 'expired');
  localStorage.setItem('refreshToken', 'refresh-old');
});

function response(config: InternalAxiosRequestConfig, data: unknown, status = 200) {
  return { config, data, status, statusText: String(status), headers: new AxiosHeaders() };
}
function expired(config: InternalAxiosRequestConfig) {
  return new AxiosError('expired', 'ERR_BAD_REQUEST', config, undefined,
    response(config, { code: ApiCode.AccessTokenExpired }, 401));
}

it('concurrent 401s share one refresh, rotate tokens and replay every request once', async () => {
  const gate = deferred<void>();
  let refreshCount = 0;
  const replayed: string[] = [];
  request.defaults.adapter = async (config) => {
    if (config.url === '/user/refreshToken') {
      refreshCount++;
      expect(JSON.parse(config.data).refreshToken).toBe('refresh-old');
      await gate.promise;
      return response(config, { data: { accessToken: 'fresh', refreshToken: 'refresh-new' } });
    }
    if (!config._retry) throw expired(config);
    expect(config.headers.Authorization).toBe('Bearer fresh');
    replayed.push(config.url!);
    return response(config, { data: config.url });
  };
  const pending = Promise.all(['/a', '/b', '/c'].map((url) => request.get(url)));
  await vi.waitFor(() => expect(refreshCount).toBe(1));
  gate.resolve();
  await pending;
  expect(refreshCount).toBe(1);
  expect(replayed.sort()).toEqual(['/a', '/b', '/c']);
  expect(localStorage.getItem('accessToken')).toBe('fresh');
  expect(localStorage.getItem('refreshToken')).toBe('refresh-new');
});

it('failed refresh rejects all waiters, clears auth, and allows a later refresh', async () => {
  const gate = deferred<void>();
  let refreshCount = 0;
  request.defaults.adapter = async (config) => {
    if (config.url === '/user/refreshToken') {
      refreshCount++;
      await gate.promise;
      throw new AxiosError('refresh invalid', 'ERR_BAD_REQUEST', config, undefined,
        response(config, { code: ApiCode.RefreshTokenInvalid }, 401));
    }
    throw expired(config);
  };
  const pending = Promise.allSettled([request.get('/a'), request.get('/b')]);
  await vi.waitFor(() => expect(refreshCount).toBe(1));
  gate.resolve();
  expect((await pending).map((item) => item.status)).toEqual(['rejected', 'rejected']);
  expect(localStorage.getItem('refreshToken')).toBeNull();
  expect(router.push).toHaveBeenCalledWith('/login');
  localStorage.setItem('refreshToken', 'another-login');
  await expect(request.get('/next')).rejects.toThrow();
  expect(refreshCount).toBe(2);
});

it('does not refresh indefinitely when the replay also returns 401', async () => {
  let refreshCount = 0;
  request.defaults.adapter = async (config) => {
    if (config.url === '/user/refreshToken') {
      refreshCount++;
      return response(config, { data: { accessToken: 'fresh', refreshToken: 'refresh-new' } });
    }
    throw expired(config);
  };
  await expect(request.get('/denied')).rejects.toThrow();
  expect(refreshCount).toBe(1);
});
