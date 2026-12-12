import md5 from 'md5';
import Core from "./Core";
import Queue from './Queue';
import EventEmitter,{
	EventListener
} from "easy-event-emitter";
import type {
	TMethod,
	TParams,
	TData,
	TRequestParams,
	TListenerEvents,
	TCacheControll,
	TRequestProgress,
	TResponseData,
	TRequestHeaders
} from "./types";

/** tryHttpRequest отклоняется этим значением, когда попытки закончились. */
const NO_RETRY = Symbol('no-retry');

class Http<D extends TResponseData = TResponseData, PATH = any, DATA = any> extends Core {
	private cacheIndex: string;
	private currentCache?: TData;
	private currentEvents: EventEmitter
	private requestParams: TRequestParams;
	private method: TMethod;
	private params: TParams<PATH, DATA>;
	private path: string;
	private queue: Queue<D>;
	private queueName: string;
	private _promise: Promise<DATA>;
	private xhr?: XMLHttpRequest;
	private tryRequestCount = 0;
	private tryRequestTimeout?: ReturnType<typeof setTimeout>;
	private aborted = false;
	/** Cancels a retry that waits for its delay. */
	private cancelRetry?: () => void;
	/** Aborts a stream request. */
	private abortStream?: () => void;
	private streamStatus?: number;
	/** The identical request in flight this one waits for: it holds the response's xhr. */
	private source?: Http<any, any, any>;

	constructor(method: TMethod, params: TParams<PATH, DATA>, context?: Core) {
		super(context);
		this.currentEvents = new EventEmitter();
		this._promise = new Promise<DATA>(() => {});
		this.queue = new Queue<D>(this);
		this.cacheIndex = '';
		this.queueName = '';
		this.method = method;

		this.headers = Core.mergeHeaders(this.headers, params.headers);
		this.params = {
			...this.config,
			headers: this.headers,
			...params,
		};
		this.path = this.params.path as string;
		this.requestParams = {
			method: this.method
		};
		
		this.handleSuccess = this.handleSuccess.bind(this);
		this.handleAbort = this.handleAbort.bind(this);
		this.handleFail = this.handleFail.bind(this);
		this.handleError = this.handleError.bind(this);
		this.handleComplete = this.handleComplete.bind(this);
		this.handleProgress = this.handleProgress.bind(this);
		this.setEmit = this.setEmit.bind(this);
		this.request = this.request.bind(this);
		this.httpRequest = this.httpRequest.bind(this);
		this.tryHttpRequest = this.tryHttpRequest.bind(this);

		this.initRequest();
		this.initCache();
		this.initQueue();
	}

	private initRequest(): void {
		
		if (typeof XMLHttpRequest !== 'undefined') {
			this.xhr = new XMLHttpRequest();
		}
		
		if (this.params.clearUndifinedData)
			this.params.data = this.params.data ? this.cuteUndifinedParams(this.params.data) : this.params.data;

		if ((['GET', 'HEAD'] as TMethod[]).includes(this.method)) {
			if (this.params.data)
				this.path = (this.params.path as string) + '?' + this.encodeUrlParams(this.params.data);

			if (this.method === 'HEAD') {
				this.requestParams.withoutResponse = true;
			}
		}

		if ((['POST', 'PUT', 'PATCH', 'CONNECT'] as TMethod[]).includes(this.method)) {
			this.requestParams.body = this.params.body ?? JSON.stringify(this.params.data);
		}

		if ((['PUT', 'DELETE', 'CONNECT', 'OPTIONS', 'TRACE'] as TMethod[]).includes(this.method)) {
			this.params.cache = false;
		}
	}

	private initCache(): void {
		this.cacheIndex = md5(this.path + JSON.stringify(this.params.data));

		if (this.params.globalName) {
			if (this.initData[this.params.globalName]) {
				const data = this.config.globalDataWithoutDataPrepare ? this.initData[this.params.globalName] : this.dataPrepare(this.initData[this.params.globalName]);
				this.setCache(this.cacheIndex, data, (typeof this.params.cache === 'boolean' ? undefined : this.params.cache));
				this.params.cache = this.params.cache ?? true;
				delete this.initData[this.params.globalName];
			}
		}
		
		if (this.params.cache) {
			if (typeof this.params.cache === 'string') {
				this.setTrigger(this.params.cache, this.cacheIndex, this);
			}
			this._promise = new Promise(async (resolve) => {
				if (this.currentCache = this.getCache(this.cacheIndex)) {
					resolve(this.currentCache as DATA);
					this.handleSuccess(this.currentCache);
					this.handleComplete(this.currentCache);
				}
			});
		}else{
			this.deleteCache(this.cacheIndex);
		}
	}

	/** For triggerByCacheGroup: sends the request again past its cache. */
	public refresh(): void {
		// Still waiting for its answer: that answer is fresh already.
		if (this.queue.get(this.queueName) === this) return;
		this.currentCache = undefined;
		this.request();
	}

	/**
	 * Stops triggerByCacheGroup from sending this request again, e.g. when the component that made it unmounts.
	 * A later request with the same path and data replaces this one anyway.
	 */
	public release(): void {
		if (typeof this.params.cache === 'string') this.deleteTrigger(this.params.cache, this.cacheIndex, this);
	}

	public get host() {
		return this.params.host;
	}

	public get promise() {
		return this._promise;
	}

	public get url() {
		return this.params.host + this.path;
	}

	private initQueue(): void {
		// Одинаковые запросы склеиваются, только если совпадают метод, хост и путь (и данные, без queueThrottling).
		const request = `${this.method} ${this.params.host} ${this.path}`;
		this.queueName = md5(this.params.queueThrottling ? request : request + JSON.stringify(this.params.data));
	}

	private setEmit<EVENT extends keyof TListenerEvents, DATA extends TListenerEvents[EVENT]>(event: EVENT, data: DATA) {
		this.currentEvents.emit(event, data);
		this.events.emit(event, {
			cacheIndex: this.cacheIndex,
			data
		});
	}

	//Заголовки от 200 до 299
	public handleSuccess(data: any) {
		const xhr = this.responseXhr;
		if (typeof this.params.success === 'function' && xhr)
			this.params.success(data, xhr);
		if (this.params.cacheUpdate && this.params.data) {
			this.groupFromArray<TCacheControll>(this.params.cacheUpdate, (cacheUpdate, params) => {
				this.updateCacheGroup(
					typeof cacheUpdate === 'string' ? cacheUpdate : cacheUpdate.group,
					this.params.data ?? {},
					typeof cacheUpdate === 'string' ? undefined : cacheUpdate.fieldKey);
			}, true);
		}
		
		if (this.params.cacheClear && this.params.data) {
			this.groupFromArray<TCacheControll>(this.params.cacheClear, (cacheClear) => {
				this.clearCacheGroup(
					typeof cacheClear === 'string' ? cacheClear : cacheClear.group,
					this.params.data,
					typeof cacheClear === 'string' ? undefined : cacheClear.fieldKey);
			});
		}
		this.setEmit('api-request-success', data);
	}

	public handleAbort(data: any) {
		if (typeof this.params.abort === 'function') {
			this.params.abort(data);
		}
		
		this.setEmit('api-request-abort', data);
	}

	//Ответы с кодом не 2xx (4xx и 5xx)
	public handleFail(data: any) {
		if (typeof this.params.fail === 'function') {
			this.params.fail(data, this.responseXhr);
		}
		
		this.setEmit('api-request-fail', data);
	}

	//Сеть, таймаут, ошибка разбора ответа
	public handleError(data: any) {
		if (typeof this.params.error === 'function') {
			this.params.error(data);
		}
		
		this.setEmit('api-request-error', data);
	}

	public handleComplete(data: any) {
		if (typeof this.params.complete === 'function') {
			this.params.complete(data);
		}	

		this.setEmit('api-request-complete', data);
	}

	public handleProgress(progress: TRequestProgress) {
		if (typeof this.params.progress === 'function') {
			this.params.progress(progress);
		}	

		this.setEmit('api-request-progress', progress);
	}

	private encodeUrlParams(data: TData, prefix = ''): string {
		return Object.entries(data)
			.filter(([_, value]) => value !== undefined && value !== null)
			.map(([key, value]) => {
				// Если есть префикс (мы внутри объекта), формируем ключ как key[subKey]
				const encodedKey = prefix ? `${prefix}[${encodeURIComponent(key)}]` : encodeURIComponent(key);

				// 1. Обработка массивов (как у тебя)
				if (Array.isArray(value)) {
					if (value.length === 0) return `${encodedKey}[]=`;
					return value
						.map((val) => `${encodedKey}[]=${encodeURIComponent(String(val))}`)
						.join('&');
				}

				// 2. Обработка объектов (вместо JSON.stringify делаем рекурсию)
				// Важно: проверяем на null, т.к. typeof null === 'object'
				if (typeof value === 'object' && value !== null) {
					return this.encodeUrlParams(value, encodedKey);
				}

				// 3. Обычные значения
				return `${encodedKey}=${encodeURIComponent(String(value))}`;
			})
			.filter(str => str !== "")
			.join('&');
	}

	private cuteUndifinedParams<T extends TData>(data: T): T {
		if (typeof data !== 'object' || data === null) {
			return data;
		}
		for(const key in data) {
			if (typeof data[key] === 'undefined') {
				delete data[key];
			}
		}
		return data;
	}

	private tryHttpRequest() {
		return new Promise((resolve, reject) => {
			if (this.params.tryRequest && this.params.tryRequest > this.tryRequestCount) {
				if (this.tryRequestTimeout) {
					clearTimeout(this.tryRequestTimeout);
				}
				this.cancelRetry = () => {
					clearTimeout(this.tryRequestTimeout);
					this.cancelRetry = undefined;
					reject({
						type: 'abort',
						message: 'request abort'
					});
					this.handleAbort({
						message: 'request abort'
					});
				};
				this.tryRequestTimeout = setTimeout(() => {
					this.cancelRetry = undefined;
					this.xhr?.abort();
					this.httpRequest()
					.then((value) => {
						resolve(value);
						this.tryRequestCount = 0;
					})
					.catch(reject);
				}, this.params.tryRequestDelay ?? 1000);
				++this.tryRequestCount;
			}else{
				reject(NO_RETRY);
			}
		})
	}

	/**
	 * Headers to send. With a FormData body the browser sets Content-Type itself, with the multipart boundary,
	 * so the configured one (any spelling of it) is left out.
	 */
	private sendHeaders(): TRequestHeaders {
		if (typeof FormData === 'undefined' || !(this.requestParams.body instanceof FormData)) return this.headers;
		const headers: TRequestHeaders = {};
		for (const header in this.headers) {
			if (header.toLowerCase() !== 'content-type') headers[header] = this.headers[header];
		}
		return headers;
	}

	private fileRequest() {
		return new Promise(async (resolve, reject) => {
			const file = this.params.file;
			if (!file) return;

			// A Blob (or File) is read one chunk at a time, so a large file is never held in memory whole.
			const isBlob = typeof (file as Blob).arrayBuffer === 'function';
			const size = isBlob ? (file as Blob).size : (file as ArrayBuffer).byteLength;
			const chunkSize = this.params.fileSizeChunk ? this.params.fileSizeChunk * 1024 * 1024 : size;
			// An empty file is still sent, as one empty chunk.
			const totalChunks = Math.max(1, Math.ceil(size / (chunkSize || 1)));
			let fileId: string | undefined = this.params.fileIdByServer ? undefined : `file-${new Date().getTime()}`;

			const aborted = () => {
				if (!this.aborted) return false;
				reject({
					type: 'abort',
					message: 'request abort'
				});
				this.handleAbort({
					message: 'request abort'
				});
				return true;
			};
			
			for (let i = 0; i < totalChunks; i++) {
				try {
					if (aborted()) return;

					const start = i * chunkSize;
					const end = Math.min(start + chunkSize, size);
					const chunk = file.slice(start, end);
					
					let headers: TRequestHeaders = this.headers;

					let body = undefined;
					
					if (this.params.fileType === 'binary') {
						const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(isBlob ? await (chunk as Blob).arrayBuffer() : chunk as ArrayBuffer);
						// Reading the chunk is asynchronous: the request may have been aborted meanwhile.
						if (aborted()) return;

						headers = Core.mergeHeaders(headers, {
							'Content-Type': 'application/octet-stream',
							'Content-Range': `bytes ${start}-${end - 1}/${size}`,
							'X-Chunk-Index': String(i),
							'X-Chunk-Total': String(totalChunks),
							...(fileId && (!this.params.fileIdByServer || i > 0) && {
								[typeof this.params.fileIdByServer === 'string' ? this.params.fileIdByServer : 'X-File-ID']: fileId
							}),
						});
						body = u8;
					}else{
						const formData = new FormData();
						formData.append("file", isBlob ? chunk as Blob : new Blob([chunk as ArrayBuffer]));
						if (fileId && (!this.params.fileIdByServer || (this.params.fileIdByServer && i > 0))) {
							formData.append(typeof this.params.fileIdByServer === 'string' ? this.params.fileIdByServer : "file_id", fileId);
						}
						formData.append("chunk_index", String(i));
						formData.append("total_chunks", String(totalChunks));
						
						if (this.params.data && (totalChunks - 1) === i) {
							for (const key in this.params.data) {
								formData.append(key, this.params.data[key]);
							}
						}
						// A FormData body is sent without Content-Type: see sendHeaders.
						body = formData;
					}
					
					// fail, error and abort are the caller's own callbacks: the chunk calls them itself.
					const http = new Http(this.method, {
						...this.params,
						file: undefined,
						headers,
						data: undefined,
						fileSizeChunk: undefined,
						body,
						success: (totalChunks - 1 > i) ? undefined : (data) => {
							resolve(data);
							this.handleSuccess(data);
						},
						complete: (totalChunks - 1 > i) ? undefined : (e) => {
							this.handleComplete(e);
						},
						progress: (progres) => {
							const loaded = start + progres.loaded;
							this.handleProgress({
								percent: size ? (loaded / size * 100) : 100,
								total: size,
								loaded
							});
						}
					}, this);
					
					this.xhr = http.xhr;
				
					const result = await http.request(true).promise;
					if (result?.file_id) {
						fileId = result?.file_id;
					}
				}catch(e){
					reject(e);
					break;
				}
			}
		})
	}

	private httpRequest() {
		return new Promise((resolve, reject) => {
			if (typeof this.xhr === 'undefined') return;
			try {
				this.xhr.open(this.method, this.url, this.params.requestAsync ?? true);
				
				// A synchronous request cannot have a timeout: the browser would throw.
				if (this.params.timeout && (this.params.requestAsync ?? true)) {
					this.xhr.timeout = this.params.timeout;
				}
				
				const headers = this.sendHeaders();
				for(const header in headers) {
					this.xhr.setRequestHeader(header, headers[header]);
				}
				
				if (this.xhr.upload) {
					this.xhr.upload.onprogress = ({lengthComputable, loaded, total}) => {
						if (lengthComputable) {
							this.handleProgress({
								percent: (loaded / total * 100),
								total,
								loaded
							});
						}
					}
				}
				
				this.xhr.onabort = () => {
					reject({
						type: 'abort',
						message: 'request abort'
					});
					this.handleAbort({
						message: 'request abort'
					});
				};
				
				// Повтор, если остались попытки; иначе ошибка уходит в reject и колбэк error.
				const retryOrFail = (error: { type: string; message: string; event?: unknown }) => {
					this.tryHttpRequest()
						.then(resolve)
						.catch((e) => {
							if (e !== NO_RETRY) {
								// Повторный запрос сам вызвал свои колбэки.
								reject(e);
								return;
							}
							this.tryRequestCount = 0;
							reject(error);
							this.handleError(error);
						});
				};

				this.xhr.ontimeout = () => {
					retryOrFail({
						type: 'timeout',
						message: 'request timeout'
					});
				};
				
				this.xhr.onerror = (event) => {
					retryOrFail({
						type: 'error',
						message: 'request error',
						event
					});
				};
				
				this.xhr.onreadystatechange = () => {
					const xhr = this.xhr;
					if (!xhr || xhr.readyState !== XMLHttpRequest.DONE) return;

					try {
						// status 0: сеть, таймаут или abort — их обрабатывают onerror, ontimeout и onabort.
						if (xhr.status === 0) {
							this.handleComplete({});
							return;
						}

						let result: any;
						try {
							result = (!this.requestParams.withoutResponse && this.isJsonString(xhr.responseText)) ? this.jsonParse(xhr.responseText) : {};
						}catch(e) {
							const error = {
								type: 'parse',
								message: 'response parse error',
								error: e
							};
							reject(error);
							this.handleError(error);
							this.handleComplete(error);
							return;
						}

						if (xhr.status >= 200 && xhr.status <= 299) {
							if (this.params.cache) {
								this.setCache(this.cacheIndex, result, (typeof this.params.cache === 'boolean' ? undefined : this.params.cache));
							}
							resolve(result);
							this.handleSuccess(result);
						}else{
							reject(result);
							this.handleFail(result);
						}
						this.handleComplete(result);
					} finally {
						// Даже если колбэк бросил исключение, следующие такие же запросы не должны ждать этот.
						this.queue.clear(this.queueName);
					}
				}
				this.xhr.send(this.requestParams.body);
			}catch(e) {
				reject(e);
			}
		});
	}
	
	private streamRequest() {
		return new Promise((resolve, reject) => {
			const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
			this.abortStream = () => controller?.abort();
			fetch(this.url, {
				method: this.method,
				headers: this.sendHeaders(),
				body: this.requestParams.body,
				signal: controller?.signal,
			}).then((response) => {
				this.streamStatus = response.status;
				this.handleSuccess(response);
				resolve(response);
			}).catch((e) => {
				if (this.aborted) {
					reject({
						type: 'abort',
						message: 'request abort'
					});
					this.handleAbort({
						message: 'request abort'
					});
					return;
				}
				const error = {
					type: 'error',
					message: 'request error',
					error: e
				};
				reject(error);
				this.handleError(error);
			});
		});
	}

	public request(force?: boolean): this {
		
		if (!force && !this.params.forceRequest) {
			if (this.currentCache) return this;

			// Такой же запрос уже выполняется: ждём его результат.
			// Файл, сырое тело и поток в ключ очереди не входят: такие запросы не склеиваются.
			const pending = this.params.file || this.params.body !== undefined || this.params.stream
				? undefined
				: this.queue.push(this.queueName);
			if (pending) {
				this.source = pending;
				this._promise = pending.promise as Promise<DATA>;
				return this;
			}
		}
		this._promise = new Promise(async (resolve, reject) => {
			try {
				let result;
				if (this.params.stream) {
					result = await this.streamRequest() as DATA;
				}else if (this.params.file) {
					result = await this.fileRequest() as DATA;
				}else{
					result = await this.httpRequest() as DATA;
				}
				resolve(result);
			}catch(e) {
				reject(e);
			}
		});
		
		return this
	}

	public abort() {
		this.aborted = true;
		if (this.cancelRetry) this.cancelRetry();
		else if (this.abortStream) this.abortStream();
		else this.xhr?.abort();
	}

	/**
	 * HTTP status of the last response this request received: 0 before an answer, after a network error,
	 * a timeout or an abort, and for a request answered from the cache or by an identical request in flight.
	 */
	public get status(): number {
		if (this.source) return this.source.status;
		return this.streamStatus ?? this.xhr?.status ?? 0;
	}

	/** The xhr that got the response: this request's own, or the one of the request it waited for. */
	private get responseXhr(): XMLHttpRequest | undefined {
		return this.source ? this.source.responseXhr : this.xhr;
	}

	public addListener<EVENT extends keyof TListenerEvents, DATA extends TListenerEvents[EVENT]>(event: EVENT, callback: (data: DATA) => void): EventListener {
		return this.currentEvents.addListener(event, callback);
	}

	public updateCache(data: TData, fieldKey: string | null = 'id'): void {
		const cache = this.getCacheByIndex(this.cacheIndex);
		if (cache && cache.group) {
			this.updateCacheGroup(cache.group, data, fieldKey);
		}
	}

	public clearCache(data?: TData, fieldKey: string | null = 'id'): void {
		if (data) {
			const cache = this.getCacheByIndex(this.cacheIndex);
			if (cache && cache.group) {
				this.clearCacheGroup(cache.group, data, fieldKey);
			}
		}else{
			this.deleteCache(this.cacheIndex);
		}
	}
}

export default Http;