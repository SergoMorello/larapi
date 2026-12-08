import API from '../src';
import { FakeXHR } from '../test-utils/FakeXHR';

beforeEach(() => FakeXHR.install());
afterAll(() => FakeXHR.uninstall());

describe('config', () => {
	test('getConfig returns a read-only config', () => {
		const api = new API({ host: 'http://a', timeout: 100 });
		const config = api.getConfig();

		expect(Object.isFrozen(config)).toBe(true);
		expect(() => {
			(config as any).timeout = 5000;
		}).toThrow(TypeError);
		expect(api.getConfig().timeout).toBe(100);
	});

	test('the object passed to the constructor is copied, not kept', () => {
		const options = { host: 'http://a', timeout: 100 };
		const api = new API(options);

		options.timeout = 5000;

		expect(api.getConfig().timeout).toBe(100);
		expect(api.getConfig()).not.toBe(options);
	});

	test('setConfig merges options into the current config', () => {
		const api = new API({ host: 'http://a', timeout: 100, tryRequest: 2 });

		api.setConfig({ timeout: 5000 });

		expect(api.getConfig()).toMatchObject({ host: 'http://a', timeout: 5000, tryRequest: 2 });
	});

	test('setConfig replaces the config object, so the old one stays unchanged', () => {
		const api = new API({ host: 'http://a' });
		const before = api.getConfig();

		api.setConfig({ timeout: 5000 });

		expect(api.getConfig()).not.toBe(before);
		expect(before.timeout).toBeUndefined();
		expect(Object.isFrozen(api.getConfig())).toBe(true);
	});

	test('setConfig with undefined removes an option', () => {
		const api = new API({ host: 'http://a', timeout: 100 });

		api.setConfig({ timeout: undefined });

		expect(api.getConfig().timeout).toBeUndefined();
	});

	test('setHost changes only the host', () => {
		const api = new API({ host: 'http://a', timeout: 100 });

		api.setHost('http://b');

		expect(api.getConfig()).toMatchObject({ host: 'http://b', timeout: 100 });
		expect(api.host).toBe('http://b');
	});

	test('new options apply to the next requests', () => {
		const api = new API({ host: 'http://a' });

		api.setConfig({ host: 'http://b', timeout: 5000 });
		api.get({ path: '/x' });

		expect(FakeXHR.last.url).toBe('http://b/x');
		expect(FakeXHR.last.timeout).toBe(5000);
	});

	test('a request in flight keeps the config it started with', () => {
		const api = new API({ host: 'http://a', timeout: 100 });
		const request = api.get({ path: '/in-flight' });

		api.setConfig({ host: 'http://b' });

		expect(request.url).toBe('http://a/in-flight');
	});

	test('headers from setConfig are added to the current headers', () => {
		const api = new API({ host: 'http://a', headers: { 'X-App': 'web' } });

		api.setConfig({ headers: { 'X-Lang': 'ru' } });
		api.get({ path: '/headers' });

		expect(FakeXHR.last.headers).toMatchObject({
			'Accept': 'application/json',
			'X-App': 'web',
			'X-Lang': 'ru'
		});
	});

	test('the static API has setConfig and getConfig', () => {
		const before = API.getConfig();

		API.setConfig({ timeout: 1234 });

		expect(API.getConfig().timeout).toBe(1234);
		expect(Object.isFrozen(API.getConfig())).toBe(true);

		API.setConfig({ timeout: before.timeout });
	});
});
