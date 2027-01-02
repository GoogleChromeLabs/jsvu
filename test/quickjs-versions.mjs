// Run with: node --test test/quickjs-versions.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { config } from '../shared/config.mjs';

test('installs QuickJS versions alongside the main binary', {
	skip: process.platform === 'win32',
}, async (t) => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jsvu-test-'));
	t.after(() => fs.rmSync(home, { recursive: true, force: true }));
	t.mock.property(config, 'path', home);
	t.mock.property(config, 'binPath', path.join(home, 'bin'));
	fs.mkdirSync(config.binPath);
	// The installer reads the paths from the config when it is first imported.
	const { extract } = await import('../engines/quickjs/extract.mjs');

	const binaries = ['quickjs-0.10.0', 'quickjs', 'quickjs-0.11.0'];
	for (const binary of binaries) {
		const filePath = path.join(home, 'download');
		fs.writeFileSync(filePath, `#!/bin/sh\necho ${binary}\n`);
		await extract({ filePath, binary, os: 'linux64' });
	}

	const run = (name) => execFileSync(path.join(config.binPath, name), { encoding: 'utf8' }).trim();
	for (const binary of binaries) assert.equal(run(binary), binary);
	assert.equal(run('qjs'), 'quickjs');
});
