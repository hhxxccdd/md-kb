import { afterEach, expect, it, vi } from 'vitest';
import { useDocumentSearch } from '../../src/features/documents/composables/useDocumentSearch';
import { searchDocuments } from '../../src/features/documents/api/documents';
import { deferred, scoped } from './helpers';

vi.mock('../../src/features/documents/api/documents', () => ({ searchDocuments: vi.fn() }));
afterEach(() => vi.useRealTimers());

it.each(['resolve', 'reject'] as const)('requestId drops old %s without clearing the newer loading state', async (outcome) => {
  vi.useFakeTimers();
  const old = deferred<any>();
  const current = deferred<any>();
  vi.mocked(searchDocuments).mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const search = scoped(useDocumentSearch);
  const oldCallback = vi.fn();
  const newCallback = vi.fn();
  search.querySearch('old', oldCallback);
  await vi.advanceTimersByTimeAsync(300);
  search.querySearch('new', newCallback);
  await vi.advanceTimersByTimeAsync(300);
  if (outcome === 'resolve') old.resolve({ data: [{ id: 1, title: '旧文档' }] });
  else old.reject(new Error('旧请求失败'));
  await vi.advanceTimersByTimeAsync(0);
  expect(oldCallback).not.toHaveBeenCalled();
  expect(search.searchError.value).toBeNull();
  expect(search.isSearching.value).toBe(true);
  current.resolve({ data: [{ id: 2, title: '新文档' }] });
  await vi.advanceTimersByTimeAsync(0);
  expect(newCallback).toHaveBeenCalledExactlyOnceWith([{ value: '新文档', doc: { id: 2, title: '新文档' } }]);
  expect(search.isSearching.value).toBe(false);
});

it('debounces input and invalidates pending results when the query becomes empty', async () => {
  vi.useFakeTimers();
  const gate = deferred<any>();
  vi.mocked(searchDocuments).mockReturnValue(gate.promise);
  const search = scoped(useDocumentSearch);
  const callback = vi.fn();
  search.querySearch('a', callback);
  search.querySearch('ab', callback);
  await vi.advanceTimersByTimeAsync(300);
  expect(searchDocuments).toHaveBeenCalledExactlyOnceWith('ab');
  search.querySearch(' ', callback);
  expect(callback).toHaveBeenCalledExactlyOnceWith([]);
  gate.resolve({ data: [{ title: '迟到结果' }] });
  await vi.advanceTimersByTimeAsync(0);
  expect(callback).toHaveBeenCalledTimes(1);
  expect(search.isSearching.value).toBe(false);
});
