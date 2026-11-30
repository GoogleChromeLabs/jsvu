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

'use strict';

// Map each supported engine ID to a static loader to prevent path traversal
// when loading engine modules.
const engineDefinitions = [
	{
		name: 'GraalJS',
		value: 'graaljs',
		checked: true,
		load: () => require('../engines/graaljs/index.js'),
	},
	{
		name: 'Hermes',
		value: 'hermes',
		checked: true,
		load: () => require('../engines/hermes/index.js'),
	},
	{
		name: 'JavaScriptCore',
		value: 'javascriptcore',
		checked: true,
		load: () => require('../engines/javascriptcore/index.js'),
	},
	{
		name: 'QuickJS',
		value: 'quickjs',
		checked: true,
		load: () => require('../engines/quickjs/index.js'),
	},
	{
		name: 'SpiderMonkey',
		value: 'spidermonkey',
		checked: true,
		load: () => require('../engines/spidermonkey/index.js'),
	},
	{
		name: 'V8',
		value: 'v8',
		checked: true,
		load: () => require('../engines/v8/index.js'),
	},
	{
		name: 'V8 debug',
		value: 'v8-debug',
		checked: false,
		load: () => require('../engines/v8-debug/index.js'),
	},
	{
		name: 'XS',
		value: 'xs',
		checked: true,
		load: () => require('../engines/xs/index.js'),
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

module.exports = {
	engineChoices,
	validEngineIds,
	isValidEngineId,
	assertValidEngineId,
	loadEngine,
};
