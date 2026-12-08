/** A minimal XMLHttpRequest stand-in for tests: requests are recorded, responses are set by hand. */
export class FakeXHR {
	static instances: FakeXHR[] = [];
	static readonly DONE = 4;

	readonly DONE = 4;
	readyState = 0;
	status = 0;
	responseText = '';
	timeout = 0;
	method = '';
	url = '';
	body: unknown;
	headers: Record<string, string> = {};
	upload: { onprogress?: unknown } = {};
	onreadystatechange?: () => void;
	onerror?: (event: unknown) => void;
	ontimeout?: () => void;
	onabort?: () => void;

	constructor() {
		FakeXHR.instances.push(this);
	}

	/** Requests that were actually sent. */
	static get sent() {
		return FakeXHR.instances.filter(xhr => xhr.method);
	}

	static get last() {
		return FakeXHR.sent[FakeXHR.sent.length - 1];
	}

	static install() {
		FakeXHR.instances = [];
		(globalThis as any).XMLHttpRequest = FakeXHR;
	}

	static uninstall() {
		delete (globalThis as any).XMLHttpRequest;
	}

	open(method: string, url: string) {
		this.method = method;
		this.url = url;
		this.readyState = 1;
	}

	setRequestHeader(name: string, value: string) {
		this.headers[name] = value;
	}

	send(body?: unknown) {
		this.body = body;
	}

	abort() {
		if (this.readyState === 1) {
			this.done(0);
			this.onabort?.();
		}
	}

	respond(status: number, body: unknown = {}) {
		this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
		this.done(status);
	}

	networkError() {
		this.done(0);
		this.onerror?.({ type: 'error' });
	}

	timeoutError() {
		this.done(0);
		this.ontimeout?.();
	}

	private done(status: number) {
		this.status = status;
		this.readyState = 4;
		this.onreadystatechange?.();
	}
}

/** Lets pending promises and zero-delay timers run. */
export const flush = () => new Promise(resolve => setTimeout(resolve, 0));
