// Run with: node --test test/javascriptcore-win64.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { predictUrl } from '../engines/javascriptcore/predict-url.mjs';
import { config } from '../shared/config.mjs';

// Supply WebKit responses and already extracted files without downloading a
// Windows build or executing a Windows binary on the test host.
const mocks = new Set([
	import.meta.resolve('../shared/get.mjs'),
	import.meta.resolve('../shared/unzip.mjs'),
	import.meta.resolve('execa'),
	import.meta.resolve('tempy'),
]);

export const get = (url) => {
	const { pathname, searchParams } = new URL(url);
	if (pathname === '/repos/WebKit/WebKit/commits/abc123') {
		return { body: 'Canonical link: https://commits.webkit.org/331818@main' };
	}
	assert.equal(pathname, '/api/v2/builders/1192/builds');
	assert.equal(searchParams.get('complete'), 'true');
	assert.equal(searchParams.get('results'), '0');
	return { body: { builds: [{ properties: { got_revision: ['abc123'] } }] } };
};

export const unzip = () => {};
export const temporaryFile = () => path.join(config.path, 'check.js');

const commands = [];
export const execa = (command, args) => {
	commands.push([path.basename(command), ...args]);
	return { stdout: 'Hi!' };
};

test('Windows JavaScriptCore', async (t) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jsvu-test-'));
	t.after(() => fs.rmSync(home, { recursive: true, force: true }));
	t.mock.property(config, 'path', home);
	t.mock.property(config, 'binPath', path.join(home, 'bin'));
	fs.mkdirSync(config.binPath);
	const hooks = registerHooks({
		resolve(specifier, context, nextResolve) {
			const result = nextResolve(specifier, context);
			return mocks.has(result.url) ? { url: import.meta.url, shortCircuit: true } : result;
		},
	});
	t.after(() => hooks.deregister());

	await t.test('uses the Windows release builder', async () => {
		const { getLatestVersion } = await import('../engines/javascriptcore/get-latest-version.mjs');
		assert.equal(await getLatestVersion('win64'), '331818');
	});

	for (const [version, platform, directory] of [
		['283625', 'wincairo', 'bin64'],
		['283630', 'win', 'bin'],
	]) {
		await t.test(`predicts the ${platform} URL for revision ${version}`, () => {
			assert.equal(
				predictUrl(version, 'win64'),
				`https://s3-us-west-2.amazonaws.com/archives.webkit.org/${platform}-x86_64-release/${version}@main.zip`
			);
		});
		await t.test(`installs the executable and libraries from ${directory}`, async () => {
			const { extract } = await import('../engines/javascriptcore/extract.mjs');
			const binary = `javascriptcore-${version}`;
			const alias = `jsc-${version}`;
			const source = path.join(home, version, directory);
			fs.mkdirSync(source, { recursive: true });
			const files = ['jsc.exe', 'JavaScriptCore.dll', 'JavaScriptCore.pdb'];
			for (const file of files) fs.writeFileSync(path.join(source, file), file);
			await extract({ filePath: path.join(home, version, 'archive.zip'), binary, alias, os: 'win64' });
			for (const file of files) {
				assert.equal(fs.readFileSync(path.join(home, 'engines', binary, file), 'utf8'), file);
			}
			for (const name of [binary, alias]) {
				const wrapper = fs.readFileSync(path.join(config.binPath, `${name}.cmd`), 'utf8');
				assert.ok(wrapper.includes(`${binary}\\jsc.exe" %*`));
			}
		});
	}

	await t.test('keeps the installed binary if the archive has no jsc.exe', async () => {
		const { extract } = await import('../engines/javascriptcore/extract.mjs');
		const filePath = path.join(home, 'missing', 'archive.zip');
		const binary = 'javascriptcore';
		const target = path.join(home, 'engines', binary, 'jsc.exe');
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, 'existing');
		await assert.rejects(extract({ filePath, binary, os: 'win64' }), /jsc\.exe/);
		assert.equal(fs.readFileSync(target, 'utf8'), 'existing');
	});

	await t.test('passes a single line to the jsc.cmd wrapper', async () => {
		const { test: testEngine } = await import('../engines/javascriptcore/test.mjs');
		await testEngine({ binary: 'javascriptcore', alias: 'jsc' });
		assert.deepEqual(commands, [
			['javascriptcore', temporaryFile()],
			['jsc', '-e', `print('Hi!');`],
		]);
	});
});
