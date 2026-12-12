import type { NativeReviver, ReviverLike, ReviverRules } from 'data-reviver';

export type TCacheBody = {
	data: any;
	group?: string;
	time: number;
};

export type TUser = {
	id: number;
	[index: string]: any;
};

export type TCache = {
	[index: string]: TCacheBody;
};

export type TError = {
	message?: string;
};

export type TData = Record<string, any>;

export type TGroupsData = {
	[index: string]: TData;
};

export type TRequestHeaders = Record<string, string>;

export type TMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'CONNECT' | 'TRACE';

export type TCacheControll = string | {
	group: string;
	fieldKey: string;
};

export type TRequestProgress = {
	percent: number;
	total: number;
	loaded: number;
};

export type TReviverFn = NativeReviver;

/** Краткая запись правил data-reviver: поле по имени или объект по условию. */
export type TConfigDataReviver = ReviverRules;

export type TConfig = {
	host: string;
	/** Функция для JSON.parse или экземпляр Reviver из data-reviver. */
	reviver?: TReviverFn | ReviverLike;
	/** Применять правила объектов dataReviver на любой глубине. */
	reviverDepth?: boolean;
	/**
	 * Переиспользовать собранный reviver, пока не меняются reviver, dataReviver и reviverDepth.
	 * false — собирать заново при каждом разборе. По умолчанию true.
	 */
	reviverCache?: boolean;
	tryRequest?: number;
	tryRequestDelay?: number;
	dataReviver?: TConfigDataReviver;
	headers?: TRequestHeaders;
	clearUndifinedData?: boolean;
	timeout?: number;
	globalDataWithoutDataPrepare?: boolean;
};

export type TResponseData = {
	success: TData;
	error?: TError;
	fail?: TError;
};

export type TInferRequest<D> = D extends (...args: infer A) => any ? (A extends [infer R, ...any[]] ? R : any) : any;
export type TInferResponse<D> = D extends (...args: any[]) => infer R ? R : D;

export type TParams<
	P = string | keyof TResponseData['success'],
	D = TResponseData['success']['?'],
	M extends TMethod = TMethod,
	E extends TError = TError,
	F extends TError = TError> = Partial<TConfig> &
{
	path: P;
	data?: TInferRequest<D>;
	/**
	 * A file to send in chunks. A Blob or File is read one chunk at a time;
	 * an ArrayBuffer is already in memory as a whole.
	*/
	file?: ArrayBuffer | Blob;
	/**
	 * When uploading a file, get the ID from the server.
	 * You can pass `true` — then the variable will be named `file_id`,
	 * or pass a string like `id_file`, `filename`, etc.
	 */
	fileIdByServer?: boolean | string;
	fileSizeChunk?: number;
	fileType?: 'binary' | 'multipart';
	/**
	 * default true
	 */
	requestAsync?: boolean;
	/**
	 * Receive data as a stream.
	 * On success, the response will contain the object `body?.getReader()`.
	 */
	stream?: boolean;
	body?: XMLHttpRequestBodyInit;
	/**
	 * Enable data caching.
	 * You can pass `true`, or a string key to work with the cache later.
	 */
	cache?: string | boolean;
	cacheUpdate?: TCacheControll | TCacheControll[];
	cacheClear?: TCacheControll | TCacheControll[];
	forceRequest?: boolean;
	globalName?: string;
	queueThrottling?: boolean;
	success?: (data: TInferResponse<D>, xhr: XMLHttpRequest) => void;
	error?: (error: E) => void;
	fail?: (fail: F, xhr?: XMLHttpRequest) => void;
	complete?: (complete: any) => void;
	progress?: (progress: TRequestProgress) => void;
	abort?: (error: E) => void;
};

export type TRequestParams = {
	method: TMethod;
	headers?: TRequestHeaders;
	body?: XMLHttpRequestBodyInit;
	withoutResponse?: boolean;
};

export type TListenerEvents = {
	'api-request-success': any;
	'api-request-abort': any;
	'api-request-fail': any;
	'api-request-error': any;
	'api-request-complete': any;
	'api-request-progress': any;
	'login': {
		user: any;
		token: string;
	};
	'logout': any;
	'user-set': any;
	'user-update': any;
	'token-update': string;
	'csrf-token-update': string;
};
