import API from '../src';
import { FakeXHR, flush } from '../test-utils/FakeXHR';

const host = 'http://api';

/** Tracks a promise state without awaiting it. */
const track = <T>(promise: Promise<T>) => {
	const state: { status: 'pending' | 'resolved' | 'rejected'; value?: unknown } = { status: 'pending' };
	promise.then(
		value => Object.assign(state, { status: 'resolved', value }),
		value => Object.assign(state, { status: 'rejected', value })
	);
	return state;
};

beforeEach(() => FakeXHR.install());
afterAll(() => FakeXHR.uninstall());

describe('request body', () => {
	test.each(['post', 'put', 'patch'] as const)('%s sends data as JSON', method => {
		new API({ host })[method]({ path: `/body-${method}`, data: { a: 1 } });

		expect(FakeXHR.last.method).toBe(method.toUpperCase());
		expect(FakeXHR.last.body).toBe('{"a":1}');
	});

	test('get sends data in the query string, not the body', () => {
		new API({ host }).get({ path: '/body-get', data: { a: 1 } });

		expect(FakeXHR.last.url).toBe('http://api/body-get?a=1');
		expect(FakeXHR.last.body).toBeUndefined();
	});
});

describe('response status', () => {
	test('2xx resolves and calls success', async () => {
		const success = jest.fn();
		const state = track(new API({ host }).get({ path: '/ok', success }).promise);

		FakeXHR.last.respond(200, { ok: true });
		await flush();

		expect(state).toEqual({ status: 'resolved', value: { ok: true } });
		expect(success).toHaveBeenCalledWith({ ok: true }, FakeXHR.last);
	});

	test.each([400, 404, 422, 500, 502, 503, 504])('%i rejects and calls fail and complete', async status => {
		const fail = jest.fn();
		const complete = jest.fn();
		const state = track(new API({ host }).get({ path: `/status-${status}`, fail, complete }).promise);

		FakeXHR.last.respond(status, { message: 'nope' });
		await flush();

		expect(state).toEqual({ status: 'rejected', value: { message: 'nope' } });
		expect(fail).toHaveBeenCalledWith({ message: 'nope' });
		expect(complete).toHaveBeenCalledWith({ message: 'nope' });
	});

	test('a non-JSON error page rejects with an empty object', async () => {
		const state = track(new API({ host }).get({ path: '/html-502' }).promise);

		FakeXHR.last.respond(502, '<html>Bad Gateway</html>');
		await flush();

		expect(state).toEqual({ status: 'rejected', value: {} });
	});
});

describe('network errors and timeouts', () => {
	test('a network error rejects with an error object and calls error', async () => {
		const error = jest.fn();
		const state = track(new API({ host }).get({ path: '/net', error }).promise);

		FakeXHR.last.networkError();
		await flush();

		expect(state.status).toBe('rejected');
		expect(state.value).toMatchObject({ type: 'error', message: 'request error' });
		expect(error).toHaveBeenCalledTimes(1);
		expect(error.mock.calls[0][0]).toMatchObject({ type: 'error' });
	});

	test('a timeout rejects with a timeout object and calls error', async () => {
		const error = jest.fn();
		const state = track(new API({ host, timeout: 10 }).get({ path: '/timeout', error }).promise);

		FakeXHR.last.timeoutError();
		await flush();

		expect(state.value).toMatchObject({ type: 'timeout', message: 'request timeout' });
		expect(error).toHaveBeenCalledTimes(1);
	});

	test('retries with tryRequest and resolves when a retry succeeds', async () => {
		const error = jest.fn();
		const state = track(new API({ host, tryRequest: 2, tryRequestDelay: 0 }).get({ path: '/retry-ok', error }).promise);
		const xhr = FakeXHR.last;

		xhr.networkError();
		await flush();
		xhr.respond(200, { ok: true });
		await flush();

		expect(state).toEqual({ status: 'resolved', value: { ok: true } });
		expect(error).not.toHaveBeenCalled();
	});

	test('calls error once after the last retry fails', async () => {
		const error = jest.fn();
		const state = track(new API({ host, tryRequest: 2, tryRequestDelay: 0 }).get({ path: '/retry-fail', error }).promise);
		const xhr = FakeXHR.last;

		for (let i = 0; i < 3; i++) {
			xhr.networkError();
			await flush();
		}

		expect(state.value).toMatchObject({ type: 'error' });
		expect(error).toHaveBeenCalledTimes(1);
	});

	test('abort rejects and calls abort, not error', async () => {
		const error = jest.fn();
		const abort = jest.fn();
		const request = new API({ host }).get({ path: '/abort', error, abort });
		const state = track(request.promise);

		request.abort();
		await flush();

		expect(state.value).toMatchObject({ type: 'abort' });
		expect(abort).toHaveBeenCalledTimes(1);
		expect(error).not.toHaveBeenCalled();
	});
});

describe('request queue', () => {
	test('an identical request in flight is not sent again, and its promise gets the result', async () => {
		const api = new API({ host });
		const success = jest.fn();
		const first = track(api.get({ path: '/dedupe' }).promise);
		const second = track(api.get({ path: '/dedupe', success }).promise);

		expect(FakeXHR.sent).toHaveLength(1);

		FakeXHR.last.respond(200, { ok: 1 });
		await flush();

		expect(first).toEqual({ status: 'resolved', value: { ok: 1 } });
		expect(second).toEqual({ status: 'resolved', value: { ok: 1 } });
		expect(success).toHaveBeenCalledWith({ ok: 1 }, expect.anything());
	});

	test('a deduplicated request gets the rejection too', async () => {
		const api = new API({ host });
		const fail = jest.fn();
		api.get({ path: '/dedupe-fail' }).promise.catch(() => {});
		const second = track(api.get({ path: '/dedupe-fail', fail }).promise);

		FakeXHR.last.respond(500, { message: 'x' });
		await flush();

		expect(second).toEqual({ status: 'rejected', value: { message: 'x' } });
		expect(fail).toHaveBeenCalledWith({ message: 'x' });
	});

	test('different methods on the same path are both sent', () => {
		const api = new API({ host });
		api.get({ path: '/items' });
		api.delete({ path: '/items' });

		expect(FakeXHR.sent.map(xhr => xhr.method)).toEqual(['GET', 'DELETE']);
	});

	test('different hosts on the same path are both sent', () => {
		new API({ host: 'http://a' }).get({ path: '/same' });
		new API({ host: 'http://b' }).get({ path: '/same' });

		expect(FakeXHR.sent.map(xhr => xhr.url)).toEqual(['http://a/same', 'http://b/same']);
	});

	test('different data is sent separately, unless queueThrottling', () => {
		const api = new API({ host });
		api.post({ path: '/throttle', data: { a: 1 } });
		api.post({ path: '/throttle', data: { a: 2 } });
		expect(FakeXHR.sent).toHaveLength(2);

		api.post({ path: '/throttle2', data: { a: 1 }, queueThrottling: true });
		api.post({ path: '/throttle2', data: { a: 2 }, queueThrottling: true });
		expect(FakeXHR.sent).toHaveLength(3);
	});

	test('the queue is released after the response, so the next request is sent', async () => {
		const api = new API({ host });
		api.get({ path: '/release' });
		FakeXHR.last.respond(200, {});
		await flush();

		api.get({ path: '/release' });

		expect(FakeXHR.sent).toHaveLength(2);
	});

	test('the queue is released after a network error', async () => {
		const api = new API({ host });
		api.get({ path: '/release-error' }).promise.catch(() => {});
		FakeXHR.last.networkError();
		await flush();

		api.get({ path: '/release-error' });

		expect(FakeXHR.sent).toHaveLength(2);
	});
});

describe('reviver errors', () => {
	const throwing = () => {
		throw new Error('bad rule');
	};

	test('a throwing rule rejects the request and calls error', async () => {
		const error = jest.fn();
		const complete = jest.fn();
		const api = new API({ host, dataReviver: { bad: throwing } });
		const state = track(api.get({ path: '/reviver-throw', error, complete }).promise);

		expect(() => FakeXHR.last.respond(200, { bad: 1 })).not.toThrow();
		await flush();

		expect(state.status).toBe('rejected');
		expect(state.value).toMatchObject({ type: 'parse', message: 'response parse error' });
		expect((state.value as any).error.message).toBe('bad rule');
		expect(error).toHaveBeenCalledTimes(1);
		expect(complete).toHaveBeenCalledTimes(1);
	});

	test('the next identical request is sent after a throwing rule', async () => {
		const api = new API({ host, dataReviver: { bad: throwing } });
		api.get({ path: '/reviver-next' }).promise.catch(() => {});
		FakeXHR.last.respond(200, { bad: 1 });
		await flush();

		api.get({ path: '/reviver-next' });

		expect(FakeXHR.sent).toHaveLength(2);
	});

	test('the queue is released even when a success callback throws', async () => {
		const api = new API({ host });
		api.get({
			path: '/callback-throw',
			success: () => {
				throw new Error('callback');
			}
		});

		expect(() => FakeXHR.last.respond(200, {})).toThrow('callback');

		api.get({ path: '/callback-throw' });

		expect(FakeXHR.sent).toHaveLength(2);
	});
});

describe('updateCacheGroup', () => {
	const seed = (api: API, data: unknown) => (api as any).setCache('key', data, 'group');
	const cached = (api: API) => (api as any).getCache('key');

	test('updates the item with the same id', () => {
		const api = new API({ host });
		seed(api, [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);

		api.updateCacheGroup('group', { id: 2, name: 'B' });

		expect(cached(api)).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'B' }]);
	});

	test('fieldKey null updates every item', () => {
		const api = new API({ host });
		seed(api, [{ id: 1, read: false }, { id: 2, read: false }]);

		expect(() => api.updateCacheGroup('group', { read: true }, null)).not.toThrow();
		expect(cached(api)).toEqual([{ id: 1, read: true }, { id: 2, read: true }]);
	});

	test('fieldKey can be a path', () => {
		const api = new API({ host });
		seed(api, [{ user: { id: 1 }, name: 'a' }, { user: { id: 2 }, name: 'b' }]);

		api.updateCacheGroup('group', { user: { id: 2 }, name: 'B' }, 'user.id');

		expect(cached(api)).toEqual([{ user: { id: 1 }, name: 'a' }, { user: { id: 2 }, name: 'B' }]);
	});

	test('a single cached object is updated too', () => {
		const api = new API({ host });
		seed(api, { id: 1, name: 'a' });

		api.updateCacheGroup('group', { id: 1, name: 'A' });

		expect(cached(api)).toEqual({ id: 1, name: 'A' });
	});

	test('primitive and null items are left as they are', () => {
		const api = new API({ host });
		seed(api, [null, 5, { id: 1, name: 'a' }]);

		api.updateCacheGroup('group', { id: 1, name: 'A' });

		expect(cached(api)).toEqual([null, 5, { id: 1, name: 'A' }]);
	});
});

describe('static API', () => {
	afterEach(() => API.logout());

	test('API.user and API.uid follow the current user', () => {
		expect(API.user).toEqual({});
		expect(API.uid).toBe(0);

		API.setUser({ id: 5, name: 'Ann' });

		expect(API.user).toEqual({ id: 5, name: 'Ann' });
		expect(API.uid).toBe(5);

		API.setUser({ id: 7, name: 'Bob' });

		expect(API.uid).toBe(7);
	});
});
