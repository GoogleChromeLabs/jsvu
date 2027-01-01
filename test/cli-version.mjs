// Checks that `jsvu <engine>@<version>` rejects versions that are not safe to
// use in download URLs and in file/directory names, before any network access.
// Run with: node --test test/cli-version.mjs

import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

const withHome = (callback) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jsvu-test-'));
	try {
		return callback({ ...process.env, HOME: home, USERPROFILE: home, JSVU_HOME: '' });
	} finally {
		fs.rmSync(home, { recursive: true, force: true });
	}
};

const run = (args) => withHome((env) => {
	return spawnSync(process.execPath, [cli, '--os=linux64', ...args], {
		env,
		encoding: 'utf8',
		timeout: 20000,
	});
});

test('an empty JSVU_HOME uses ~/.jsvu', () => withHome((env) => {
	const result = spawnSync(process.execPath, [cli, '--help'], { env, encoding: 'utf8' });
	assert.strictEqual(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(path.join(env.HOME, '.jsvu', 'bin')));
}));

test('JSVU_HOME keeps engine files, launchers and status together', () => withHome((env) => {
	const directory = process.platform === 'win32' ? 'tools $HOME' : 'tools $HOME\tjs';
	const root = path.join(env.HOME, directory);
	const file = path.join(env.HOME, 'download');
	fs.writeFileSync(file, '#!/bin/sh\necho installed\n');
	const result = spawnSync(process.execPath, [
		'--input-type=module',
		'-e', `
			import { setStatus } from './shared/status.mjs';
			import { extract } from './engines/quickjs/extract.mjs';
			const os = process.platform === 'win32' ? 'win64' : 'linux64';
			setStatus({ os, engines: ['quickjs'] });
			await extract({ filePath: process.argv[1], binary: 'quickjs', os });
		`, file,
	], {
		cwd: path.dirname(cli),
		env: { ...env, JSVU_HOME: root },
		encoding: 'utf8',
	});
	assert.strictEqual(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(path.join(env.HOME, '.jsvu')));
	const status = JSON.parse(fs.readFileSync(path.join(root, 'status.json'), 'utf8'));
	assert.deepStrictEqual(status.engines, ['quickjs']);
	const windows = process.platform === 'win32';
	const binary = path.join(root, 'engines', 'quickjs', windows ? 'qjs.exe' : 'qjs');
	const launcher = path.join(root, 'bin', windows ? 'quickjs.cmd' : 'quickjs');
	assert.ok(fs.existsSync(binary));
	assert.ok(fs.existsSync(launcher));
	if (!windows) {
		const output = spawnSync(launcher, { encoding: 'utf8', cwd: env.HOME });
		assert.strictEqual(output.status, 0, output.stderr);
		assert.strictEqual(output.stdout.trim(), 'installed');
	}
}));

test('a bare engine name works like --engines=<name>', () => {
	// Observe which engine is selected without downloading it.
	const select = (arg) => withHome((env) => spawnSync(process.execPath, [
		'--input-type=module',
		'-e', `
			import module from 'node:module';
			import { pathToFileURL } from 'node:url';
			const targetUrl = pathToFileURL('./shared/engine.mjs').href;
			module.registerHooks({
				load(url, context, nextLoad) {
					if (url === targetUrl) {
						return {
							format: 'module',
							shortCircuit: true,
							source: 'export const updateEngine = ({ id }) => console.log("Updating " + id);',
						};
					}
					return nextLoad(url, context);
				},
			});
			await import('./cli.mjs');
		`, '--', cli, '--os=linux64', arg,
	], { cwd: path.dirname(cli), env, encoding: 'utf8', timeout: 20000 }));
	const result = select('v8');
	assert.strictEqual(result.status, 0);
	assert.match(result.stdout, /Updating v8/);
	assert.strictEqual(result.stdout, select('--engines=v8').stdout);
});

for (const version of [
	'../../escape',
	'1/../../escape',
	'1\\..\\escape',
	'/etc/passwd',
	'1%2f..%2fescape',
	'1 2',
	'.hidden',
]) {
	test(`rejects unsafe version ${JSON.stringify(version)}`, () => {
		const result = run([`quickjs@${version}`]);
		assert.strictEqual(result.status, 1);
		assert.match(result.stdout, /Invalid version/);
		// Validation must happen before any URL is built or downloaded.
		assert.doesNotMatch(result.stdout, /Predicting URL/);
	});
}

for (const version of ['7.2.502', '7.2', '2019-08-18', '66.0b13', '242640']) {
	test(`accepts real-world version ${JSON.stringify(version)}`, () => {
		return withHome((env) => new Promise((resolve, reject) => {
			const child = spawn(
				process.execPath,
				[cli, '--os=linux64', `v8@${version}`],
				{ env }
			);
			let stdout = '';
			// The version check is passed once this line is printed; stop before
			// the CLI starts downloading anything.
			child.stdout.on('data', (chunk) => {
				stdout += chunk;
				if (/Read engine \+ version from CLI argument/.test(stdout)) {
					child.kill();
				}
			});
			child.on('error', reject);
			child.on('close', () => {
				try {
					assert.doesNotMatch(stdout, /Invalid version/);
					assert.match(stdout, /Read engine \+ version from CLI argument/);
					resolve();
				} catch (error) {
					reject(error);
				}
			});
		}));
	});
}
