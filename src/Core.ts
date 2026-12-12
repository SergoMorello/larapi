import EventEmitter,{
	Events
} from 'easy-event-emitter';
import type {
	TConfig,
	TCache,
	TCacheBody,
	TData,
	TGroupsData,
	TRequestHeaders
} from './types';
import { resolveReviver } from './resolveReviver';

/** A cached request that triggerByCacheGroup sends again. */
export interface TTriggerable {
	refresh(): void;
}

abstract class Core {
	private cache: TCache;
	/**
	 * Requests of each cache group, by cache index: only the latest request with a given path and data is kept,
	 * so the registry grows with the number of distinct requests, like the cache, not with every call.
	 */
	private triggers: Record<string, Record<string, TTriggerable>>;
		initData: TGroupsData;
	protected readonly events: EventEmitter;
	/** Только для чтения: меняется целиком через setConfig. */
	protected config: Readonly<TConfig>;
	protected headers: TRequestHeaders = {};
		
	constructor(context?: Core) {
		this.events = new EventEmitter();
		this.config = Object.freeze({
			host: 'http://127.0.0.1/',
		});
		this.cache = {};
		this.triggers = {};
		this.initData = {};

		this.setConfig = this.setConfig.bind(this);
		this.getConfig = this.getConfig.bind(this);
		this.setHost = this.setHost.bind(this);
		this.setInitData = this.setInitData.bind(this);
		this.triggerByCacheGroup = this.triggerByCacheGroup.bind(this);
		this.clearCacheGroup = this.clearCacheGroup.bind(this);
		this.updateCacheGroup = this.updateCacheGroup.bind(this);
		this.setGlobalInitData = this.setGlobalInitData.bind(this);
		if (context) {
			Object.assign(this, {
				config: context?.config,
				events: context?.events,
				cache: context?.cache,
				triggers: context?.triggers,
				initData: context?.initData,
				headers: context.headers
			});
		}
	}

	/**
	 * Меняет конфиг: переданные опции сливаются с текущими.
	 * Конфиг не меняется на месте, а заменяется новым замороженным объектом.
	 */
	public setConfig(config: Partial<TConfig>): void {
		this.config = Object.freeze({ ...this.config, ...config });
	}

	/** Текущий конфиг, только для чтения. Менять — через setConfig или сеттеры. */
	public getConfig(): Readonly<TConfig> {
		return this.config;
	}

	protected getCache(key: string): TData | undefined {
		if (this.cache[key]) {
			if ((new Date()).getTime() <= (this.cache[key].time + 3600000000)) {
				return this.cache[key].data;
			}else{
				delete this.cache[key];
			}
		}
	}

	protected isJsonString(str: string) {
		try {
			JSON.parse(str);
		} catch (e) {
			return false;
		}
		return true;
	}

	public dataPrepare(data: unknown) {
		return resolveReviver(this.config).prepare(data);
	}

	public jsonParse(str: string) {
		return resolveReviver(this.config).parse(str);
	}

	public setHost(host: string): void {
		this.setConfig({ host });
	}

	/**
	 * Header names are case-insensitive: `extra` replaces a header of `base` in any spelling.
	 * Returns a new object.
	 */
	public static mergeHeaders(base: TRequestHeaders, extra?: TRequestHeaders): TRequestHeaders {
		const headers = { ...base };
		for (const name in extra) {
			Core.removeHeader(headers, name);
			headers[name] = extra[name];
		}
		return headers;
	}

	private static removeHeader(headers: TRequestHeaders, name: string): void {
		const lower = name.toLowerCase();
		for (const key of Object.keys(headers)) {
			if (key.toLowerCase() === lower) delete headers[key];
		}
	}

	private findHeader(name: string): string | undefined {
		const lower = name.toLowerCase();
		return Object.keys(this.headers).find(key => key.toLowerCase() === lower);
	}

	public setHeader(name: string, value: string) {
		Core.removeHeader(this.headers, name);
		this.headers[name] = value;
		this.events.emit('header-update', {
			name,
			value
		});
	}

	public getHeader(name: string): string | undefined {
		const key = this.findHeader(name);
		return key === undefined ? undefined : this.headers[key];
	}

	public getHeaders() {
		return Object.entries(this.headers).map(([name, value]) => ({name, value}));
	}

	public hasHeader(name: string): boolean {
		return this.findHeader(name) !== undefined;
	}

	public deleteHeader(name: string) {
		Core.removeHeader(this.headers, name);
	}

	protected setCache(key: string, data: TData, group?: string): void {
		this.cache[key] = {
			time: (new Date()).getTime(),
			data: data,
			group: group
		};
	}

	protected groupFromArray<T = string>(groups: T | T[], callback: (group: T, params?: string[]) => void, withoutSplit: boolean = false): void {
		const currentCallback = (group: T) => {
			if (typeof group === 'string' && !withoutSplit) {
				const params = group.split('.');
				const current = params.shift() as T;
				callback(current, params);
			}else{
				callback(group);
			}
		};

		if (Array.isArray(groups)) {
			groups.map(currentCallback);
		}else if (typeof groups === 'string') {
			currentCallback(groups);
		}
	}

	public triggerByCacheGroup(groups: string | string[]): void {
		this.groupFromArray(groups, (group) => {
			Object.values(this.triggers[group] ?? {}).forEach(request => request.refresh());
		});
	}

	/** Registers the request to be sent again by triggerByCacheGroup, replacing an older one with the same index. */
	protected setTrigger(group: string, index: string, request: TTriggerable): void {
		(this.triggers[group] ??= {})[index] = request;
	}

	/** Removes the request from triggerByCacheGroup, if it is still the registered one. */
	protected deleteTrigger(group: string, index: string, request: TTriggerable): void {
		const triggers = this.triggers[group];
		if (triggers?.[index] !== request) return;
		delete triggers[index];
		if (!Object.keys(triggers).length) delete this.triggers[group];
	}

	public clearCacheGroup(groups: string | string[], data?: TData, fieldKey: string | null = 'id'): void {
		this.groupFromArray(groups, (group) => {
			if (data) {

				const clear = (cacheData: any) => {
					if ((fieldKey && cacheData?.[fieldKey] === data?.[fieldKey]) || fieldKey === null) {
						for(const key in cacheData) {
							if (key in data) {
								return false
							}
						}
					}
					return true;
				};
	
	
				for(const key in this.cache) {
					if (this.cache[key].group === group) {
						if (Array.isArray(this.cache[key].data)) {
							this.cache[key].data = Object.values(this.cache[key].data).filter(clear);
						}else{
							if (!clear(this.cache[key].data))
								delete this.cache[key];
						}
					}
				}
			}else{
				for(const key in this.cache) {
					if (this.cache[key].group === group) {
						delete this.cache[key];
					}
				}
			}
		});
	}

	private setDataTree(obj: any, path: string, val: any) { 
		const keys = path.split('.');
		const lastKey = keys.pop();
		const lastObj = keys.reduce((obj, key) => 
			obj[key] = obj[key] || {}, 
			obj);
		if (typeof lastKey === 'string') {
			lastObj[lastKey] = val;
		}
		return obj;
	};

	private getByPath(obj: any, path: string): any {
		return path.split('.').reduce((value, key) => (value === null || value === undefined) ? undefined : value[key], obj);
	}

	/**
	 * Обновляет поля закешированных объектов группы значениями из data.
	 * fieldKey — поле, по которому ищется объект (можно путь: 'user.id'); null — обновить все объекты группы.
	 */
	public updateCacheGroup(groups: string | string[], data: TData, fieldKey: string | null = 'id'): void {
		const update = (cacheData: any) => {
			if (!cacheData || typeof cacheData !== 'object') {
				return cacheData;
			}

			if (fieldKey !== null && this.getByPath(cacheData, fieldKey) !== this.getByPath(data, fieldKey)) {
				return cacheData;
			}

			for(const key in cacheData) {
				if (key in data) {
					cacheData[key] = data[key];
				}
			}
			return cacheData;
		};
		
		this.groupFromArray(groups, (group, params) => {
			for(const key in this.cache) {
				if (this.cache[key].group === group) {
					if (Array.isArray(this.cache[key].data)) {
						this.cache[key].data = Object.values(this.cache[key].data).map(update);
					}else{
						this.cache[key].data = update(this.cache[key].data);
					}
				}
			}
		});
	}

	public appendCacheGroup(group: string, data: TData): void {
		

		// for(const key in this.cache) {
		// 	if (this.cache[key].group === group) {
		// 		console.log(this.setDataTree(this.cache[key].data, 'data.test', 'tttttt'));
		// 	}
		// }
		//console.log(this.cache);
	}

	protected getCacheByIndex(index: string): TCacheBody {
		return this.cache[index];
	}

	protected deleteCache(key: string): void {
		if (!this.cache[key])
			return;

		const group = this.cache[key].group;
		if (group) {
			this.clearCacheGroup(group);
		}
		delete this.cache[key];
	}

	public setGlobalInitData(name: string, data: TData): void {
		this.initData[name] = data;
	}

	public setInitData(data: TGroupsData): void {
		this.initData = data;
	}
}

export default Core;