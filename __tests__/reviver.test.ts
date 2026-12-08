import API from "../src";
import { FakeXHR } from "../test-utils/FakeXHR";

const host = 'http://api';

beforeEach(() => FakeXHR.install());
afterAll(() => FakeXHR.uninstall());

/** Data from setGlobalInitData is served from the cache: no request is sent. */
const getGlobal = async (api: API, globalName: string) => {
	const data = await api.get({ path: `/${globalName}`, globalName }).promise;

	expect(FakeXHR.sent).toHaveLength(0);

	return data;
};

test('reviver function', async () => {
	const api = new API({
		host,
		reviver: (key, value) => {
			if (key === 'completed') {
				return true;
			}
			if (key === 'title' && value === 'Test2') {
				return 'Revived Title';
			}
			return value;
		}
	});

	api.setGlobalInitData('reviver-function', {
		items: [
			{ id: 1, title: 'Test', completed: false },
			{ id: 2, title: 'Test2', completed: true }
		]
	});

	const data = await getGlobal(api, 'reviver-function');

	expect(data).toEqual({
		items: [
			{ id: 1, title: 'Test', completed: true },
			{ id: 2, title: 'Revived Title', completed: true }
		]
	});
});

describe('reviver data', () => {
	const toImage = (obj: any) => ({ ...obj, revived: true });
	const toImages = (obj: any) => Array.isArray(obj) ? obj.map(toImage) : obj;
	const image = (id: number) => ({ id, route: `/images/${id}.png`, ext: 'png' });

	const create = () => new API({
		host,
		dataReviver: {
			image: toImage,
			images: toImages,
			'id&route&ext': toImage
		}
	});

	test('field rules work at any depth', async () => {
		const api = create();

		api.setGlobalInitData('reviver-fields', {
			items: [
				{ id: 1, title: 'Test' },
				{ id: 2, title: 'Test2', images: [image(1), image(2)], image: image(3) }
			]
		});

		const data = await getGlobal(api, 'reviver-fields');

		expect(data.items[0]).toEqual({ id: 1, title: 'Test' });
		expect(data.items[1].image.revived).toBe(true);
		expect(data.items[1].images.every((item: any) => item.revived)).toBe(true);
	});

	test('an object rule applies to the root object', async () => {
		const api = create();

		api.setGlobalInitData('reviver-root', image(1));

		expect(await getGlobal(api, 'reviver-root')).toEqual({ ...image(1), revived: true });
	});

	test('an object rule applies to the items of a root array', async () => {
		const api = create();

		api.setGlobalInitData('reviver-array', [image(2), image(3), { id: 4, title: 'test' }]);

		expect(await getGlobal(api, 'reviver-array')).toEqual([
			{ ...image(2), revived: true },
			{ ...image(3), revived: true },
			{ id: 4, title: 'test' }
		]);
	});

	test('globalDataWithoutDataPrepare returns the data as is', async () => {
		const api = new API({ host, dataReviver: { 'id&route&ext': toImage }, globalDataWithoutDataPrepare: true });
		const source = image(1);

		api.setGlobalInitData('reviver-raw', source);

		expect(await getGlobal(api, 'reviver-raw')).toBe(source);
	});
});
