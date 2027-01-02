// Run with: node --test test/quickjs-versions.mjs

import assert from 'node:assert/strict';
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

	const download = path.join(home, 'download');
	fs.mkdirSync(download);
	const binaries = ['quickjs-0.10.0', 'quickjs', 'quickjs-0.11.0'];
	for (const binary of binaries) {
		const filePath = path.join(download, 'qjs-linux-x86_64');
		fs.writeFileSync(filePath, binary);
		await extract({ filePath, binary, os: 'linux64' });
	}

	for (const binary of binaries) {
		const installed = path.join(home, 'engines', binary, 'qjs');
		assert.equal(fs.readFileSync(installed, 'utf8'), binary);
		const wrapper = fs.readFileSync(path.join(config.binPath, binary), 'utf8');
		assert.ok(wrapper.includes(`"${installed}" "$@"`));
	}
	// No shared `qjs` symlink, which would belong to only one of the versions.
	assert.deepEqual(fs.readdirSync(config.binPath).sort(), [...binaries].sort());
});
