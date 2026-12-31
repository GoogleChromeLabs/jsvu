// Copyright 2026 Google Inc.
//
// Licensed under the Apache License, Version 2.0 (the “License”);
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
// <https://apache.org/licenses/LICENSE-2.0>.
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an “AS IS” BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { engine as graaljs } from '../engines/graaljs/index.mjs';
import { engine as hermes } from '../engines/hermes/index.mjs';
import { engine as javascriptcore } from '../engines/javascriptcore/index.mjs';
import { engine as quickjs } from '../engines/quickjs/index.mjs';
import { engine as spidermonkey } from '../engines/spidermonkey/index.mjs';
import { engine as v8 } from '../engines/v8/index.mjs';
import { engine as v8Debug } from '../engines/v8-debug/index.mjs';
import { engine as xs } from '../engines/xs/index.mjs';

// Map each supported engine ID to a static loader to prevent path traversal
// when loading engine modules.
const engineDefinitions = [
	{
		name: 'GraalJS',
		value: 'graaljs',
		checked: true,
		load: () => graaljs,
	},
	{
		name: 'Hermes',
		value: 'hermes',
		checked: true,
		load: () => hermes,
	},
	{
		name: 'JavaScriptCore',
		value: 'javascriptcore',
		checked: true,
		load: () => javascriptcore,
	},
	{
		name: 'QuickJS',
		value: 'quickjs',
		checked: true,
		load: () => quickjs,
	},
	{
		name: 'SpiderMonkey',
		value: 'spidermonkey',
		checked: true,
		load: () => spidermonkey,
	},
	{
		name: 'V8',
		value: 'v8',
		checked: true,
		load: () => v8,
	},
	{
		name: 'V8 debug',
		value: 'v8-debug',
		checked: false,
		load: () => v8Debug,
	},
	{
		name: 'XS',
		value: 'xs',
		checked: true,
		load: () => xs,
	},
];

const engineChoices = engineDefinitions.map(({ name, value, checked }) => ({
	name,
	value,
	checked,
}));

const engineLoaders = new Map(
	engineDefinitions.map(({ value, load }) => [value, load])
);

const validEngineIds = new Set(engineLoaders.keys());

const isValidEngineId = (engine) => {
	return typeof engine === 'string' && validEngineIds.has(engine);
};

const assertValidEngineId = (engine) => {
	if (!isValidEngineId(engine)) {
		throw new Error(
			`Unknown JavaScript engine: ${JSON.stringify(engine)}. ` +
			`Valid engines are: ${[...validEngineIds].join(', ')}.`
		);
	}
};

const loadEngine = (engine) => {
	assertValidEngineId(engine);
	return engineLoaders.get(engine)();
};

export {
	engineChoices,
	validEngineIds,
	isValidEngineId,
	assertValidEngineId,
	loadEngine,
};
