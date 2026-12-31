#!/usr/bin/env node

// Copyright 2019 Google Inc.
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

import os from 'node:os';

import inquirer from 'inquirer';
import updateNotifier from 'update-notifier';

import pkg from './package.json' with { type: 'json' };
import {
	engineChoices,
	validEngineIds,
	isValidEngineId,
	loadEngine,
} from './shared/engines.mjs';
import { log } from './shared/log.mjs';
import { getStatus, setStatus } from './shared/status.mjs';

const CHAKRA_DEPRECATION_WARNING =
	'Chakra is no longer supported. https://github.com/GoogleChromeLabs/jsvu/issues/160';

const getPlatform = () => {
	const platform = os.platform();
	switch (platform) {
		case 'darwin': {
			return 'mac';
		}
		case 'win32': {
			return 'win';
		}
		default: {
			return 'linux';
		}
	}
};

const osChoices = [
	{ name: 'macOS 64-bit',     value: 'mac64'    },
	{ name: 'macOS M1 64-bit',  value: 'mac64arm' },
	{ name: 'Linux 32-bit',     value: 'linux32'  },
	{ name: 'Linux 64-bit',     value: 'linux64'  },
	{ name: 'Windows 32-bit',   value: 'win32'    },
	{ name: 'Windows 64-bit',   value: 'win64'    },
];

const validOsIds = new Set(osChoices.map((choice) => choice.value));

const isValidOsId = (value) => {
	return typeof value === 'string' && validOsIds.has(value);
};

// Versions end up in download URLs and in the names of installed files and
// directories (e.g. `quickjs-<version>`), so only allow characters that occur in
// real engine versions (`7.2.502`, `2019-08-18`, `66.0b13`) and never a path
// separator.
const isValidVersion = (value) => {
	return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(value);
};

const guessOs = () => {
	const platform = getPlatform();
	if (platform === 'mac') {
		if (os.arch() === 'arm64') {
			return 'mac64arm';
		}
		return 'mac64';
	}
	// Note: `os.arch()` returns the architecture of the Node.js process,
	// which does not necessarily correspond to the system architecture.
	// Still, if the user runs a 64-bit version of Node.js, it’s safe to
	// assume the underlying architecture is 64-bit as well.
	// https://github.com/nodejs/node/issues/17036
	const arch = os.arch().includes('64') ? '64' : '32';
	const identifier = `${platform}${arch}`;
	return identifier;
};

const promptOs = () => {
	return inquirer.prompt({
		name: 'step',
		type: 'select',
		message: 'What is your operating system?',
		choices: osChoices,
		default: guessOs(),
	});
};

const promptEngines = () => {
	return inquirer.prompt({
		name: 'step',
		type: 'checkbox',
		message: 'Which JavaScript engines would you like to install?',
		choices: engineChoices,
	});
};

const main = async () => {

	log.banner(pkg.version);

	// Warn if an update is available.
	updateNotifier({ pkg }).notify();

	// Read the user configuration + CLI arguments, and prompt for any
	// missing info.
	const status = getStatus();

	const args = process.argv.slice(2);
	for (const arg of args) {
		if (arg.startsWith('--os=')) {
			const os = arg.slice('--os='.length);
			status.os = os === 'default' ? guessOs() : os;
		}
		else if (arg.startsWith('--engines=')) {
			const enginesArg = arg.slice('--engines='.length);
			const engines = enginesArg === 'all' ?
				engineChoices.filter((choice) => choice.checked).map((choice) => choice.value) :
				enginesArg.split(',');
			status.engines = engines;
		}
		else if (isValidEngineId(arg)) {
			status.engines = [arg];
		}
		else if (arg.includes('@')) {
			const separatorIndex = arg.indexOf('@');
			const engine = arg.slice(0, separatorIndex);
			const version = arg.slice(separatorIndex + 1);
			if (!engine || !version) {
				log.failure(`Invalid engine@version argument: ${JSON.stringify(arg)}.`);
				process.exitCode = 1;
				return;
			}
			if (!isValidVersion(version)) {
				log.failure(`Invalid version: ${JSON.stringify(version)}.`);
				process.exitCode = 1;
				return;
			}
			status.engine = engine;
			status.version = version;
		}
		else {
			const wantsHelp = arg === '--help' || arg === '-h';
			if (!wantsHelp) {
				console.error('\nUnrecognized argument: ' + JSON.stringify(arg) + '\n');
			}
			console.log('[<engine> | <engine>@<version>]');
			console.log(`[--os={${ osChoices.map((choice) => choice.value).join(',') },default}]`);
			console.log(`[--engines={${ engineChoices.map((choice) => choice.value).join(',') }},…]`);

			console.log('\nComplete documentation is online:');
			console.log('https://github.com/GoogleChromeLabs/jsvu#readme');
			return;
		}
	}

	if (status.os !== undefined && !isValidOsId(status.os)) {
		log.failure(
			`Invalid OS: ${JSON.stringify(status.os)}. Valid values are: ${
				[...validOsIds].join(', ')
			}.`
		);
		process.exitCode = 1;
		return;
	}

	if (status.engine !== undefined) {
		if (status.engine === 'chakra') {
			console.warn(CHAKRA_DEPRECATION_WARNING);
			process.exitCode = 1;
			return;
		}
		if (!isValidEngineId(status.engine)) {
			log.failure(
				`Unknown JavaScript engine: ${JSON.stringify(status.engine)}. ` +
				`Valid engines are: ${[...validEngineIds].join(', ')}.`
			);
			process.exitCode = 1;
			return;
		}
	}

	if (status.version !== undefined && !isValidVersion(status.version)) {
		log.failure(`Invalid version: ${JSON.stringify(status.version)}.`);
		process.exitCode = 1;
		return;
	}

	if (status.engines !== undefined) {
		if (!Array.isArray(status.engines)) {
			log.failure(
				'Invalid `engines` configuration: expected an array of engine IDs.'
			);
			process.exitCode = 1;
			return;
		}
		const invalidEngines = status.engines.filter(
			(engine) => engine !== 'chakra' && !isValidEngineId(engine)
		);
		if (invalidEngines.length > 0) {
			log.failure(
				`Unknown JavaScript engine(s): ${
					invalidEngines.map((engine) => JSON.stringify(engine)).join(', ')
				}. Valid engines are: ${[...validEngineIds].join(', ')}.`
			);
			process.exitCode = 1;
			return;
		}
	}

	if (status.os === undefined) {
		status.os = (await promptOs()).step;
		setStatus(status);
	} else {
		log.success(`Read OS from config: ${status.os}`);
	}

	// The user provided a specific engine + version, e.g. `jsvu v8@7.2`.
	if (status.engine && status.version) {
		const { engine, version } = status;
		log.success(`Read engine + version from CLI argument: ${engine} v${
			version}`);
		const { installSpecificEngineVersion } =
			await import('./shared/install-specific-version.mjs');
		await installSpecificEngineVersion({
			...loadEngine(engine),
			status: status,
		});
		return;
	}

	// The user wants to install or update engines, but we don’t know
	// which ones.
	if (status.engines === undefined || status.engines.length === 0) {
		status.engines = (await promptEngines()).step;
		if (status.engines.length === 0) {
			log.failure('No JavaScript engines selected. Nothing to do…');
		}
		setStatus(status);
	} else {
		log.success(`Read engines from config: ${status.engines.join(', ')}`);
	}

	// Install the desired JavaScript engines.
	const { updateEngine } = await import('./shared/engine.mjs');
	for (const engine of status.engines) {
		if (engine === 'chakra') {
			console.warn(CHAKRA_DEPRECATION_WARNING);
			continue;
		}
		await updateEngine({
			status: status,
			...loadEngine(engine),
		});
	}

};

await main();
