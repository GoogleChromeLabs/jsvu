'use strict';

// Checks that `jsvu <engine>@<version>` rejects versions that are not safe to
// use in download URLs and in file/directory names, before any network access.
// Run with: node --test test/cli-version.js

const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const cli = path.join(__dirname, '..', 'cli.js');

const withHome = (callback) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jsvu-test-'));
	try {
		return callback({ ...process.env, HOME: home, USERPROFILE: home });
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

test('a bare engine name works like --engines=<name>', () => {
	// Observe which engine is selected without downloading it.
	const select = (arg) => withHome((env) => spawnSync(process.execPath, [
		'-e', `
			const update = require.resolve('./shared/engine.js');
			require.cache[update] = {
				loaded: true,
				exports: ({ id }) => console.log('Updating ' + id),
			};
			require('./cli.js');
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
