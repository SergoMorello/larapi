# Laravel API Client

A small HTTP client for Laravel APIs: token authorization, an in-memory cache with groups, deduplication of identical requests, retries, chunked file uploads and data revivers.

## Install

```
npm i larapi
```

## Quick start

Create an instance, or configure the shared default instance and use the static methods.

```js
import API from 'larapi';

const api = new API({
	host: 'https://my-host'
});

api.get({
	path: '/todos',
	success: (todos) => console.log(todos)
});

// or the shared default instance
API.setHost('https://my-host');
API.get({ path: '/todos' });
```

Every request method returns a request object. Use its `promise` or callbacks:

```js
const todos = await api.get({ path: '/todos' }).promise;
```

## Typing

The first type argument describes the API, the second the user.

```ts
type TTodo = {
	id: number;
	userId: number;
	title: string;
	completed: boolean;
};

type TApiTodos = {
	success: {
		'todos': () => TTodo[],
		[path: `todos/${number}`]: (request: Omit<TTodo, 'id'>) => TTodo;
	},
	error: {
		message: string;
	}
};

const api = new API<TApiTodos>({
	host: 'https://my-host/',
});

api.get({
	path: 'todos/1',
	success: (todo) => {
		console.log(todo.id);
	}
});
```

Each path maps to a function type: its argument types `data`, its return type is the response.

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| `host` | — | Base URL; `path` is appended to it as is |
| `headers` | — | Extra headers for every request |
| `timeout` | — | Request timeout, ms |
| `tryRequest` | — | How many times to retry after a network error or a timeout |
| `tryRequestDelay` | `1000` | Delay before a retry, ms |
| `dataReviver` | — | Rules that transform parsed data, see [Data reviver](#data-reviver) |
| `reviverDepth` | `false` | Apply the object rules of `dataReviver` at any depth |
| `reviverCache` | `true` | Reuse the built reviver, see [Reviver cache](#reviver-cache) |
| `reviver` | — | A `JSON.parse` reviver function or a `Reviver` instance |
| `globalDataWithoutDataPrepare` | `false` | Return init data as is, without copying it and running the reviver |
| `clearUndifinedData` | `false` | Delete keys with `undefined` values from `data` before sending; this changes the object you pass |

Every option can also be passed to a single request and overrides the config for it.

Change the config only with `setConfig` or the setters. `setConfig` merges the given options into the current config; `undefined` removes an option. Headers from `headers` are added to the current ones.

```js
api.setConfig({ timeout: 5000, tryRequest: 2 });
api.setHost('https://other-host');

api.getConfig().timeout; // 5000
```

`getConfig()` returns a frozen, read-only object: assigning to it throws a `TypeError`. `setConfig` doesn't change the config in place, it replaces it with a new object. New options apply to the next requests; a request in flight keeps the config it started with.

## Requests

### Methods

`get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `connect`, `trace`, or `http(method, params)`.

How `data` is sent:

- `GET` and `HEAD`: in the query string. Arrays become `key[]=1&key[]=2`, objects become `key[sub]=value`, `null` and `undefined` are skipped.
- `POST`, `PUT`, `PATCH` and `CONNECT`: as a JSON body, unless `body` is given.
- Other methods don't send `data`, but it is still used by `cacheUpdate` and `cacheClear`.

`HEAD` responses are not parsed: they resolve with `{}`.

### Request options

| Option | Description |
| --- | --- |
| `path` | Request path, appended to `host` |
| `data` | Request data, see above |
| `body` | A raw body sent as is instead of `data` (`POST`, `PUT`, `PATCH`, `CONNECT`). With `FormData`, `Content-Type` is left to the browser |
| `headers` | Extra headers for this request |
| `cache` | `true`, or a group name: see [Cache](#cache) |
| `cacheUpdate`, `cacheClear` | Update or clear cache groups after success: see [Cache](#cache) |
| `globalName` | Take the response from init data: see [Init data](#init-data) |
| `forceRequest` | Always send, even if an identical request is in flight or the response is cached |
| `queueThrottling` | Treat requests with the same method, host and path as identical regardless of `data` |
| `file`, `fileSizeChunk`, `fileType`, `fileIdByServer` | Chunked upload: see [File upload](#file-upload) |
| `stream` | Use `fetch` and resolve with the `Response`: see [Streaming](#streaming) |
| `requestAsync` | `false` sends a synchronous XHR, without `timeout`: browsers do not allow one. Default `true` |
| `success`, `fail`, `error`, `abort`, `complete`, `progress` | Callbacks: see below |

### The request object

```js
const request = api.get({ path: '/todos' });

request.promise;          // resolves with the response
request.status;           // HTTP status of the response, 0 before it arrives
request.url;              // full URL, with the query string
request.host;
request.abort();
request.addListener('api-request-success', (data) => {});
request.updateCache(data, fieldKey);
request.clearCache(data, fieldKey);
```

### Callbacks and errors

| Callback | When | Receives |
| --- | --- | --- |
| `success` | Status 2xx | Parsed response and the `XMLHttpRequest` |
| `fail` | Any other status: 4xx and 5xx | Parsed response body, or `{}` if it isn't JSON, and the `XMLHttpRequest` |
| `error` | Network error, timeout after all retries, or an exception thrown by the reviver | `{ type, message, ... }`, see below |
| `abort` | `request.abort()` | `{ message: 'request abort' }` |
| `complete` | After `success` or `fail`, with the same data. Also with `{}` when the connection fails or is aborted, and with the error when the reviver throws | Data |
| `progress` | Upload progress | `{ percent, total, loaded }` |

`promise` resolves with the response on 2xx. Otherwise it rejects with:

| Case | Rejection value |
| --- | --- |
| HTTP error (4xx, 5xx) | The parsed response body, e.g. Laravel's `{ message, errors }`, or `{}` |
| Network error | `{ type: 'error', message: 'request error', event }` |
| Timeout | `{ type: 'timeout', message: 'request timeout' }` |
| Reviver threw | `{ type: 'parse', message: 'response parse error', error }` |
| Aborted | `{ type: 'abort', message: 'request abort' }` |

```js
try {
	await api.post({ path: '/users', data }).promise;
} catch (e) {
	if (e.type === 'timeout') { /* ... */ }
	else if (e.errors) { /* Laravel validation errors */ }
}
```

### Retries and timeout

With `tryRequest`, a request that hits a network error or a timeout is sent again up to `tryRequest` times, `tryRequestDelay` ms apart. HTTP errors are not retried. `error` is called once, after the last attempt fails.

```js
const api = new API({ host, timeout: 10000, tryRequest: 2, tryRequestDelay: 2000 });
```

### Identical requests

While a request is in flight, an identical one (same method, host, path and `data`) is not sent again. It waits for the first one: its callbacks are called and its `promise` settles with the same result.

- `queueThrottling: true` ignores `data`, so only one request per method, host and path is in flight.
- `forceRequest: true` always sends.
- Requests with `file`, `body` or `stream` are never merged: their content is not part of the comparison.

## Cache

`cache: true` keeps the response in memory. The next request with the same path and `data` resolves from the cache, without calling the server.

```js
api.get({ path: '/todos', cache: true });
```

Pass a string to put the response into a named **group**, so you can update, clear or reload it later:

```js
api.get({ path: '/users', cache: 'users' });
```

The cache lives in memory for the API instance until the page is reloaded or it is cleared. `PUT`, `DELETE`, `CONNECT`, `OPTIONS` and `TRACE` are never cached.

> A request without `cache` deletes the cached response for the same path and `data`, together with its whole group. This happens for every method, so a `DELETE /users` without `data` clears the cache of `GET /users`.

### Working with groups

```js
// Update cached objects: fields that exist in both the cached object and data are replaced; new fields are not added.
api.updateCacheGroup('users', { id: 2, name: 'Bob' });        // the object with id 2
api.updateCacheGroup('users', { id: 2, name: 'Bob' }, 'uuid'); // match by another field
api.updateCacheGroup('posts', { user: { id: 2 }, read: true }, 'user.id'); // match by a path
api.updateCacheGroup('users', { online: false }, null);       // every object

// Remove cached objects that match by fieldKey.
api.clearCacheGroup('users', { id: 2 });
// Drop the whole group.
api.clearCacheGroup('users');

// Send the group's requests again: their success callbacks are called with fresh data.
api.triggerByCacheGroup('users');
```

Each method also takes an array of groups. Updating and clearing work on cached arrays and single objects. For a response wrapped in `{ data: [...] }`, the wrapper object is matched, not the items inside it.

`triggerByCacheGroup` keeps one request per path and data: the latest. When a component mounts again and repeats a request, the new request replaces the old one, so the callbacks of an unmounted component are not called and requests do not pile up. A request still waiting for its answer is not sent again. Call `request.release()` to stop a request from being sent again before that, e.g. on unmount.

### Updating the cache after a request

`cacheUpdate` and `cacheClear` apply the request's `data` to cache groups after a successful response:

```js
api.put({
	path: '/users/2',
	data: { id: 2, name: 'Bob' },
	cacheUpdate: 'users'                              // updateCacheGroup('users', data)
});

api.delete({
	path: '/users/2',
	data: { id: 2 },
	cacheClear: ['users', { group: 'admins', fieldKey: 'user_id' }]
});
```

### The cache of a single request

```js
const request = api.get({ path: '/users', cache: 'users' });

request.updateCache({ id: 2, name: 'Bob' }); // updateCacheGroup on this request's group
request.clearCache({ id: 2 });               // clearCacheGroup on this request's group
request.clearCache();                        // drop this response and its group
request.release();                           // triggerByCacheGroup no longer sends it
```

## Init data

Data rendered into the page by the server can be used instead of the first request. A request with `globalName` resolves with that data, puts it into the cache and calls `success`, without calling the server. The data is used once: later requests go to the server, unless they are cached.

```js
api.setGlobalInitData('user-page', { id: 1, name: 'Ann' });
api.setInitData({ 'user-page': { id: 1, name: 'Ann' } }); // replaces all init data

api.get({ path: '/users/1', globalName: 'user-page', cache: 'users' });
```

For the shared default instance, the page can call a global function:

```html
<script>apiSetInitData({ 'user-page': { "id": 1, "name": "Ann" } });</script>
```

Init data goes through the reviver as well. With `globalDataWithoutDataPrepare: true` it is returned as is.

## Authorization

```js
api.setToken('token');          // sent as Authorization: Bearer token
api.setCSRFToken('csrf-token'); // sent as X-CSRF-TOKEN
api.setUser({ id: 1, name: 'Ann' });
api.setLogin(user, 'token');    // setUser + setToken, emits "login"
api.updateUser({ name: 'Bob' }); // merges into the current user
await api.logout();             // clears the user and the token, emits "logout"

api.user;      // or api.getUser()
api.uid;       // or api.getUid(): the user id as a number, 0 without a user
api.getToken();
api.getCSRFToken();
```

The tokens are added to each request when it is created.

## Headers

`Accept: application/json` and `Content-Type: application/json` are sent by default. Header names are case-insensitive: `content-type` in `headers` replaces the default `Content-Type`, and `getHeader`, `hasHeader` and `deleteHeader` find a header in any spelling. A header passed to a request replaces the client's one; an `Authorization` or `X-CSRF-TOKEN` header of the request wins over `setToken` and `setCSRFToken`.

```js
const api = new API({ host, headers: { 'X-App': 'web' } });

api.setHeader('Accept-Language', 'ru');
api.getHeader('Accept-Language');
api.hasHeader('Accept-Language');
api.deleteHeader('Accept-Language');
api.getHeaders(); // [{ name, value }]

api.get({ path: '/todos', headers: { 'X-Trace': '1' } }); // this request only
```

## Events

```js
const listener = api.addListener('login', ({ user, token }) => {});
listener.remove();
```

| Event | Data |
| --- | --- |
| `api-request-success` | `{ cacheIndex, data }` |
| `api-request-fail` | `{ cacheIndex, data }` |
| `api-request-error` | `{ cacheIndex, data }` |
| `api-request-abort` | `{ cacheIndex, data }` |
| `api-request-complete` | `{ cacheIndex, data }` |
| `api-request-progress` | `{ cacheIndex, data }` |
| `login` | `{ user, token }` |
| `logout` | The user who logged out |
| `user-set` | The user |
| `user-update` | The updated user |
| `token-update` | The token |
| `csrf-token-update` | The CSRF token |

`api.addListener` receives the request events of every request of this API. `request.addListener` receives only the events of that request, with `data` alone.

## File upload

Pass a `File`, a `Blob` or an `ArrayBuffer` in `file` to upload it in chunks. The promise resolves with the response to the last chunk, `success` is called once at the end, and `progress` reports the progress of the whole file. A `File` or `Blob` is read one chunk at a time, so a large file is never held in memory whole; prefer it to an `ArrayBuffer`. An empty file is sent as one empty chunk.

```js
api.post({
	path: '/upload',
	file: input.files[0],
	fileSizeChunk: 5,          // MB per chunk; without it, one request
	data: { title: 'Photo' },  // sent with the last chunk
	progress: ({ percent }) => console.log(percent)
});
```

`fileType: 'multipart'` (default) sends each chunk as `FormData` with these fields:

- `file`: the chunk;
- `file_id`;
- `chunk_index`, `total_chunks`;
- the fields of `data`, on the last chunk only.

`fileType: 'binary'` sends the raw chunk as `application/octet-stream` with the headers `Content-Range`, `X-Chunk-Index`, `X-Chunk-Total` and `X-File-ID`.

`abort()` stops the chunk in flight and sends no more. A failed chunk calls `fail` or `error` and rejects the promise; `request.status` tells the HTTP status of the last chunk.

By default the client generates the file id. With `fileIdByServer: true`, the first chunk is sent without an id and the server returns it as `file_id` in the response. A string value renames the field (multipart) or the header (binary).

## Streaming

`stream: true` sends the request with `fetch` and resolves with the `Response`, so you can read the body as it arrives. The reviver and the cache are not used, and HTTP errors are not detected: check `response.ok` or `request.status`. A network error rejects with `{ type: 'error', message: 'request error', error }` and calls `error`; `abort()` cancels the fetch.

```js
const response = await api.post({ path: '/chat', data, stream: true }).promise;
const reader = response.body.getReader();
```

## Data reviver

Responses and init data (`globalName`) can be transformed while parsing with [data-reviver](https://www.npmjs.com/package/data-reviver). A key without `& = ! < >` is a field rule, a key with them is an object rule. See the data-reviver README for the full syntax.

```js
const api = new API({
	host: 'https://my-host',
	dataReviver: {
		created_at: value => new Date(value),  // every "created_at" field, at any depth
		'id&route&ext': obj => new Image(obj)  // every object that has id, route and ext
	},
	reviverDepth: true // apply object rules at any depth, e.g. inside { data: [...] }
});
```

Error responses go through the reviver too, so `fail` receives transformed data.

To use every data-reviver option, pass a ready-made instance:

```js
import API, { Reviver } from 'larapi';

const api = new API({
	host: 'https://my-host',
	reviver: new Reviver({
		fields: { created_at: value => new Date(value) },
		objects: [{ when: 'id&route', revive: obj => new Image(obj) }],
		skipNull: true,
		deep: true
	})
});
```

Any object with `parse(text)` and `prepare(data)` methods works as well.

A plain function in `reviver` works as a standard `JSON.parse` reviver and disables `dataReviver`:

```js
const api = new API({
	host: 'https://my-host',
	reviver: (key, value) => key === 'created_at' ? new Date(value) : value
});
```

If a rule throws, the request rejects with `{ type: 'parse' }` and `error` is called.

### Reviver cache

Rules from `dataReviver` are compiled once and reused by every request of the same config. The cache is on by default. Every `setConfig` call creates a new config, so the reviver is rebuilt after it.

```js
const rules = { created_at: toDate };
const api = new API({ host, dataReviver: rules });

api.setConfig({ dataReviver: { ...rules, updated_at: toDate } }); // picked up
rules.updated_at = toDate; // NOT picked up while the cache is on: the config still holds the same object
```

Set `reviverCache` to `false` to rebuild the reviver on every parse, e.g. if you add rules to the same `dataReviver` object:

```js
const api = new API({
	host: 'https://my-host',
	dataReviver: rules,
	reviverCache: false
});

// or switch it at runtime
api.setConfig({ reviverCache: false }); // off
api.setConfig({ reviverCache: true });  // on again
```

`reviverCache` has no effect when `reviver` is a `Reviver` instance: that instance is always used as is.

## Static methods

The static methods call a shared default instance, created with an empty `host`:

`API.setConfig`, `API.getConfig`, `API.setHost`, `API.http`, `API.get`, `API.post`, `API.put`, `API.patch`, `API.delete`, `API.head`, `API.options`, `API.connect`, `API.trace`, `API.setToken`, `API.getToken`, `API.setCSRFToken`, `API.getCSRFToken`, `API.setLogin`, `API.logout`, `API.setUser`, `API.updateUser`, `API.getUser`, `API.getUid`, `API.user`, `API.uid`, `API.addListener`, `API.setInitData`, `API.triggerByCacheGroup`, `API.clearCacheGroup`, `API.updateCacheGroup`.

`API.deleteCacheGroup` is deprecated: use `API.clearCacheGroup`.
