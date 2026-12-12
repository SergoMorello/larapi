import API, { Reviver, createReviver } from '../src';
import { Reviver as PackageReviver } from 'data-reviver';
import type { ReviverLike } from 'data-reviver';
import { FakeXHR, flush } from '../test-utils/FakeXHR';

const mark = (obj: any) => ({ ...obj, revived: true });
const host = 'http://127.0.0.1';
const json = '{"data":[{"id":1,"route":"/a"}]}';

beforeEach(() => FakeXHR.install());
afterAll(() => FakeXHR.uninstall());

describe('larapi + data-reviver', () => {
	test('re-exports Reviver and createReviver from the package', () => {
		expect(Reviver).toBe(PackageReviver);
		expect(createReviver()).toBeInstanceOf(PackageReviver);
	});

	test('reads dataReviver and reviverDepth from the config', () => {
		const api = new API({ host, dataReviver: { 'id&route': mark } });

		expect(api.dataPrepare({ id: 1, route: '/a' }).revived).toBe(true);
		expect(api.jsonParse(json).data[0].revived).toBeUndefined();

		api.setConfig({ reviverDepth: true });

		expect(api.jsonParse(json).data[0].revived).toBe(true);
	});

	test('picks up a replaced dataReviver', () => {
		const api = new API({ host, dataReviver: { name: (v: string) => v.toUpperCase() } });

		expect(api.jsonParse('{"name":"bob"}')).toEqual({ name: 'BOB' });

		api.setConfig({ dataReviver: { name: (v: string) => `${v}!` } });

		expect(api.jsonParse('{"name":"bob"}')).toEqual({ name: 'bob!' });
	});

	test('a reviver function disables dataReviver, as before', () => {
		const field = jest.fn((v: any) => v);
		const api = new API({
			host,
			reviver: (key, value) => (key === 'a' ? 'native' : value),
			dataReviver: { a: field, 'a&b': mark }
		});

		expect(api.jsonParse('{"a":1,"b":2}')).toEqual({ a: 'native', b: 2 });
		expect(field).not.toHaveBeenCalled();
	});

	test('uses a Reviver instance in config.reviver as is', () => {
		const api = new API({
			host,
			reviver: new Reviver({
				fields: { created_at: (v: string) => `date:${v}` },
				objects: [{ when: 'route', revive: mark }],
				skipNull: true,
				deep: true
			}),
			dataReviver: { created_at: () => 'ignored' }
		});

		expect(api.jsonParse('{"data":[{"route":"/a","created_at":"x"},{"created_at":null}]}')).toEqual({
			data: [
				{ route: '/a', created_at: 'date:x', revived: true },
				{ created_at: null }
			]
		});
	});

	test('passes globalName data through the reviver', async () => {
		const api = new API({ host, reviverDepth: true, dataReviver: { 'id&route': mark } });

		api.setGlobalInitData('reviver-global', { data: [{ id: 1, route: '/a' }] });

		const data = await api.get({ path: '/items', globalName: 'reviver-global' }).promise;

		expect(data.data[0].revived).toBe(true);
	});

	describe('reviverCache', () => {
		test('by default, rules added to the same dataReviver object are not picked up', () => {
			const dataReviver: Record<string, (v: any) => any> = { a: v => v + 1 };
			const api = new API({ host, dataReviver });

			expect(api.jsonParse('{"a":1,"b":1}')).toEqual({ a: 2, b: 1 });

			dataReviver.b = v => v + 10;

			expect(api.jsonParse('{"a":1,"b":1}')).toEqual({ a: 2, b: 1 });
		});

		test('reviverCache: false builds the reviver on every parse', () => {
			const dataReviver: Record<string, (v: any) => any> = { a: v => v + 1 };
			const api = new API({ host, dataReviver, reviverCache: false });

			expect(api.jsonParse('{"a":1,"b":1}')).toEqual({ a: 2, b: 1 });

			dataReviver.b = v => v + 10;

			expect(api.jsonParse('{"a":1,"b":1}')).toEqual({ a: 2, b: 11 });
		});

		test('the cache can be switched off and on at runtime', () => {
			const dataReviver: Record<string, (v: any) => any> = { a: v => v + 1 };
			const api = new API({ host, dataReviver });

			api.jsonParse('{"a":1}');
			dataReviver.a = v => v + 100;

			expect(api.jsonParse('{"a":1}')).toEqual({ a: 2 });

			api.setConfig({ reviverCache: false });
			expect(api.jsonParse('{"a":1}')).toEqual({ a: 101 });

			api.setConfig({ reviverCache: true });
			dataReviver.a = v => v + 1000;
			expect(api.jsonParse('{"a":1}')).toEqual({ a: 1001 });
			dataReviver.a = v => v - 1;
			expect(api.jsonParse('{"a":1}')).toEqual({ a: 1001 });
		});

		test('with the cache on, all requests of one API share one instance', async () => {
			const rule = jest.fn(mark);
			const api = new API({ host, dataReviver: { 'id&route': rule } });

			api.setGlobalInitData('cache-1', { id: 1, route: '/a' });
			api.setGlobalInitData('cache-2', { id: 2, route: '/b' });

			const spy = jest.spyOn(PackageReviver.prototype, 'parse');

			await api.get({ path: '/one', globalName: 'cache-1' }).promise;
			await api.get({ path: '/two', globalName: 'cache-2' }).promise;

			expect(spy).toHaveBeenCalledTimes(2);
			expect(spy.mock.instances[0]).toBe(spy.mock.instances[1]);
			spy.mockRestore();
		});
	});
});

describe('server responses', () => {
	class DateTime {
		constructor(public value: string) {}
	}

	const toDate = (value: string) => new DateTime(value);
	const resource = {
		data: [{ id: 1, route: '/a.png', created_at: '2024-01-01' }],
		meta: { total: 1 }
	};

	test('a 2xx response goes through dataReviver before success and the promise', async () => {
		const success = jest.fn();
		const api = new API({
			host,
			reviverDepth: true,
			dataReviver: { created_at: toDate, 'id&route': mark }
		});
		const promise = api.get({ path: '/resource', success }).promise;

		FakeXHR.last.respond(200, resource);
		const data = await promise;

		expect(data.data[0]).toEqual({ id: 1, route: '/a.png', created_at: new DateTime('2024-01-01'), revived: true });
		expect(data.meta).toEqual({ total: 1 });
		expect(success.mock.calls[0][0]).toBe(data);
	});

	test('without reviverDepth object rules do not reach { data: [...] }, field rules do', async () => {
		const api = new API({ host, dataReviver: { created_at: toDate, 'id&route': mark } });
		const promise = api.get({ path: '/resource-shallow' }).promise;

		FakeXHR.last.respond(200, resource);
		const data = await promise;

		expect(data.data[0].revived).toBeUndefined();
		expect(data.data[0].created_at).toBeInstanceOf(DateTime);
	});

	test('a native reviver function applies to responses', async () => {
		const api = new API({ host, reviver: (key, value) => (key === 'price' ? value / 100 : value) });
		const promise = api.get({ path: '/price' }).promise;

		FakeXHR.last.respond(200, { items: [{ price: 250 }] });

		expect(await promise).toEqual({ items: [{ price: 2.5 }] });
	});

	test('an error response body goes through the reviver too', async () => {
		const fail = jest.fn();
		const api = new API({ host, dataReviver: { errors: (errors: Record<string, string[]>) => Object.keys(errors) } });
		const promise = api.post({ path: '/validate', data: { email: '' }, fail }).promise;

		FakeXHR.last.respond(422, { message: 'invalid', errors: { email: ['required'], name: ['required'] } });

		await expect(promise).rejects.toEqual({ message: 'invalid', errors: ['email', 'name'] });
		expect(fail).toHaveBeenCalledWith({ message: 'invalid', errors: ['email', 'name'] }, FakeXHR.last);
	});

	test('a cached response is returned already revived, without running the rules again', async () => {
		const rule = jest.fn(mark);
		const api = new API({ host, dataReviver: { 'id&route': rule } });
		const first = api.get({ path: '/cached', cache: true }).promise;

		FakeXHR.last.respond(200, { id: 1, route: '/a' });
		const firstData = await first;

		const secondData = await api.get({ path: '/cached', cache: true }).promise;

		expect(FakeXHR.sent).toHaveLength(1);
		expect(secondData).toBe(firstData);
		expect(secondData.revived).toBe(true);
		expect(rule).toHaveBeenCalledTimes(1);
	});

	test('a custom ReviverLike is used: parse for responses, prepare for globalName data', async () => {
		const custom: ReviverLike = {
			parse: jest.fn((text: string) => ({ parsed: JSON.parse(text) })) as ReviverLike['parse'],
			prepare: jest.fn((data: unknown) => ({ prepared: data })) as ReviverLike['prepare']
		};
		const api = new API({ host, reviver: custom, dataReviver: { a: () => 'ignored' } });

		const promise = api.get({ path: '/custom' }).promise;
		FakeXHR.last.respond(200, { a: 1 });
		expect(await promise).toEqual({ parsed: { a: 1 } });

		api.setGlobalInitData('custom-global', { a: 2 });
		expect(await api.get({ path: '/custom-global', globalName: 'custom-global' }).promise).toEqual({ prepared: { a: 2 } });

		expect(custom.parse).toHaveBeenCalledTimes(1);
		expect(custom.prepare).toHaveBeenCalledTimes(1);
	});

	test('with reviverCache: false, rules added between requests apply to the next response', async () => {
		const dataReviver: Record<string, (value: any) => any> = {};
		const api = new API({ host, dataReviver, reviverCache: false });

		let promise = api.get({ path: '/late-rule', data: { n: 1 } }).promise;
		FakeXHR.last.respond(200, { price: 1 });
		expect(await promise).toEqual({ price: 1 });

		dataReviver.price = value => value * 100;

		promise = api.get({ path: '/late-rule', data: { n: 2 } }).promise;
		FakeXHR.last.respond(200, { price: 1 });
		expect(await promise).toEqual({ price: 100 });
	});

	test('a response that is not JSON is not passed to the reviver', async () => {
		const parse = jest.spyOn(PackageReviver.prototype, 'parse');
		const api = new API({ host, dataReviver: { a: (v: any) => v } });
		const promise = api.get({ path: '/text' }).promise;

		FakeXHR.last.respond(200, 'plain text');
		await flush();

		expect(await promise).toEqual({});
		expect(parse).not.toHaveBeenCalled();
		parse.mockRestore();
	});
});

