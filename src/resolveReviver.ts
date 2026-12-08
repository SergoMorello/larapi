import { Reviver, isReviverLike } from 'data-reviver';
import type { ReviverLike } from 'data-reviver';
import type { TConfig } from './types';

type TCacheEntry = {
	reviver: TConfig['reviver'];
	dataReviver: TConfig['dataReviver'];
	deep: boolean;
	instance: ReviverLike;
};

const cache = new WeakMap<TConfig, TCacheEntry>();

const createReviver = (config: TConfig): ReviverLike =>
	typeof config.reviver === 'function'
		? new Reviver({ native: config.reviver })
		: new Reviver({ rules: config.dataReviver, deep: !!config.reviverDepth });

/**
 * Возвращает reviver для конфига:
 * - `config.reviver` — экземпляр Reviver (или любой ReviverLike): используется как есть;
 * - `config.reviver` — функция: стандартный reviver JSON.parse, dataReviver игнорируется;
 * - иначе собирается из `dataReviver` и `reviverDepth`.
 * Экземпляр переиспользуется, пока эти поля конфига не меняются.
 * `reviverCache: false` отключает переиспользование: reviver собирается при каждом вызове.
 */
export const resolveReviver = (config: TConfig): ReviverLike => {
	if (isReviverLike(config.reviver)) {
		return config.reviver;
	}

	if (config.reviverCache === false) {
		cache.delete(config);
		return createReviver(config);
	}

	const deep = !!config.reviverDepth;
	const cached = cache.get(config);

	if (
		cached &&
		cached.reviver === config.reviver &&
		cached.dataReviver === config.dataReviver &&
		cached.deep === deep
	) {
		return cached.instance;
	}

	const instance = createReviver(config);

	cache.set(config, {
		reviver: config.reviver,
		dataReviver: config.dataReviver,
		deep,
		instance
	});

	return instance;
};
