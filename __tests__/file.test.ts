import API from '../src';
import { FakeXHR, flush } from '../test-utils/FakeXHR';

const host = 'http://api';
const MB = 1024 * 1024;

const track = <T>(promise: Promise<T>) => {
	const state: { status: 'pending' | 'resolved' | 'rejected'; value?: unknown } = { status: 'pending' };
	promise.then(
		value => Object.assign(state, { status: 'resolved', value }),
		value => Object.assign(state, { status: 'rejected', value })
	);
	return state;
};

/** Runs until the next chunk is sent: reading a Blob chunk takes a few ticks. */
const nextChunk = async (count: number) => {
	for (let i = 0; i < 20 && FakeXHR.sent.length < count; i++) await flush();
	return FakeXHR.sent[count - 1];
};

beforeEach(() => FakeXHR.install());
afterAll(() => FakeXHR.uninstall());

describe('file upload', () => {
	test('a Blob is read chunk by chunk, never whole, with the server id passed on', async () => {
		const blob = new Blob([new Uint8Array(2 * MB + 3)]);
		const whole = jest.spyOn(blob, 'arrayBuffer');
		const progress = jest.fn();
		const state = track(new API({ host }).post({
			path: '/upload', file: blob, fileSizeChunk: 1, fileType: 'binary', fileIdByServer: true, progress,
		}).promise);

		const first = await nextChunk(1);
		expect(first.headers).toMatchObject({ 'X-Chunk-Index': '0', 'X-Chunk-Total': '3', 'Content-Range': `bytes 0-${MB - 1}/${2 * MB + 3}` });
		expect(first.headers['X-File-ID']).toBeUndefined();
		expect((first.body as Uint8Array).byteLength).toBe(MB);
		first.respond(200, { file_id: 'up-1' });

		const second = await nextChunk(2);
		expect(second.headers['X-File-ID']).toBe('up-1');
		second.respond(200, { file_id: 'up-1' });

		const last = await nextChunk(3);
		expect((last.body as Uint8Array).byteLength).toBe(3);
		(last.upload.onprogress as Function)({ lengthComputable: true, loaded: 3, total: 3 });
		expect(progress).toHaveBeenLastCalledWith({ percent: 100, total: 2 * MB + 3, loaded: 2 * MB + 3 });
		last.respond(201, { id: 'f1' });
		await flush();

		expect(state).toEqual({ status: 'resolved', value: { id: 'f1' } });
		expect(whole).not.toHaveBeenCalled();
	});

	test('an ArrayBuffer still works, as multipart', async () => {
		const state = track(new API({ host }).post({ path: '/upload-buffer', file: new ArrayBuffer(5), data: { title: 'a' } }).promise);

		const chunk = await nextChunk(1);
		const body = chunk.body as FormData;
		expect((body.get('file') as Blob).size).toBe(5);
		expect(body.get('total_chunks')).toBe('1');
		expect(body.get('title')).toBe('a');
		chunk.respond(201, { id: 'f2' });
		await flush();

		expect(state).toEqual({ status: 'resolved', value: { id: 'f2' } });
	});

	test('an empty file is sent as one empty chunk', async () => {
		const state = track(new API({ host }).post({ path: '/upload-empty', file: new Blob([]), fileType: 'binary' }).promise);

		const chunk = await nextChunk(1);
		expect(chunk.headers['X-Chunk-Total']).toBe('1');
		expect((chunk.body as Uint8Array).byteLength).toBe(0);
		chunk.respond(201, { id: 'f3' });
		await flush();

		expect(state.status).toBe('resolved');
	});

	test('abort between chunks rejects and sends nothing more', async () => {
		const abort = jest.fn();
		const request = new API({ host }).post({
			path: '/upload-abort', file: new Blob([new Uint8Array(2 * MB)]), fileSizeChunk: 1, fileType: 'binary', abort,
		});
		const state = track(request.promise);

		const first = await nextChunk(1);
		first.respond(200, { file_id: 'up-2' });
		request.abort();
		for (let i = 0; i < 5; i++) await flush();

		expect(state.value).toMatchObject({ type: 'abort' });
		expect(abort).toHaveBeenCalledTimes(1);
		expect(FakeXHR.sent).toHaveLength(1);
	});

	test('a failed chunk calls fail with its xhr and rejects with the body; status tells the code', async () => {
		const fail = jest.fn();
		const request = new API({ host }).post({ path: '/upload-fail', file: new Blob([new Uint8Array(4)]), fileType: 'binary', fail });
		const state = track(request.promise);

		const chunk = await nextChunk(1);
		chunk.respond(403, { message: 'storage_limit_exceeded' });
		await flush();

		expect(state).toEqual({ status: 'rejected', value: { message: 'storage_limit_exceeded' } });
		expect(fail).toHaveBeenCalledWith({ message: 'storage_limit_exceeded' }, chunk);
		expect(request.status).toBe(403);
	});
});
