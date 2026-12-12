import API from "../src";

type Test = {
	id: number;
	name: string;
}

test('set header', () => {
	API.get<Test>({
		path: '/',
		data: {
			
		},
		success(data, xhr) {
			data
		},
	}).promise.then((e) => {
		e
	});

	const api = new API({
		host: '',
		headers: {
			'test3': '321'
		}
	});
	api.setHeader('test2', '123');
	const getRequest = api.get({
		path: ''
	});
	const postRequest = api.post({
		path: '',
		headers: {
			'test4': '456'
		}
	});

	expect(postRequest.getHeader('Accept')).toBe('application/json');
	expect(postRequest.getHeader('Content-Type')).toBe('application/json');
	getRequest.setHeader('test', 'value');
	expect(getRequest.getHeader('test')).toBe('value');
	expect(postRequest.getHeader('test')).toBeUndefined();
	expect(getRequest.getHeader('test2')).toBe('123');
	
	getRequest.deleteHeader('test2');
	expect(getRequest.getHeader('test2')).toBeUndefined();
	expect(api.hasHeader('test2')).toBeTruthy();

	api.deleteHeader('test2');
	expect(api.hasHeader('test2')).toBeFalsy();
	expect(api.getHeader('test2')).toBeUndefined();

	expect(api.hasHeader('test3')).toBeTruthy();
	expect(getRequest.getHeader('test3')).toBe('321');

	expect(postRequest.hasHeader('test4')).toBeTruthy();
	postRequest.deleteHeader('test4');
	expect(postRequest.hasHeader('test4')).toBeFalsy();

	expect(api.getHeaders().length).toBe(3)
});
describe('header names are case-insensitive', () => {
	const { FakeXHR } = require('../test-utils/FakeXHR');
	beforeEach(() => FakeXHR.install());
	afterAll(() => FakeXHR.uninstall());

	test('a configured header replaces the default in any spelling', () => {
		const api = new API({ host: 'http://api', headers: { 'content-type': 'text/plain' } });
		api.post({ path: '/case', data: {} });

		expect(FakeXHR.last.headers).toEqual({ Accept: 'application/json', 'content-type': 'text/plain' });
		expect(api.getHeader('Content-Type')).toBe('text/plain');
		expect(api.hasHeader('CONTENT-TYPE')).toBe(true);

		api.deleteHeader('Content-Type');
		expect(api.hasHeader('content-type')).toBe(false);
	});

	test('setHeader and a request header replace other spellings', () => {
		const api = new API({ host: 'http://api' });
		api.setHeader('accept', 'text/html');
		api.get({ path: '/case-2', headers: { ACCEPT: 'text/csv' } });

		expect(FakeXHR.last.headers).toEqual({ 'Content-Type': 'application/json', ACCEPT: 'text/csv' });
		expect(api.getHeaders()).toEqual([{ name: 'Content-Type', value: 'application/json' }, { name: 'accept', value: 'text/html' }]);
	});

	test('an Authorization header of the request wins over the token', () => {
		const api = new API({ host: 'http://api' });
		api.setToken('global');
		api.get({ path: '/auth-own', headers: { authorization: 'Bearer own' } });
		expect(FakeXHR.last.headers.authorization).toBe('Bearer own');
		expect(FakeXHR.last.headers.Authorization).toBeUndefined();

		api.get({ path: '/auth-token' });
		expect(FakeXHR.last.headers.Authorization).toBe('Bearer global');
	});
});
