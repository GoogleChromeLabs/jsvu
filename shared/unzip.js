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

'use strict';

const { constants: fsConstants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const yauzl = require('yauzl');

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;

const MAX_SYMLINK_TARGET_BYTES = 4096;
const MAX_SYMLINK_EXPANSIONS = 40;

const IS_CASE_INSENSITIVE_PLATFORM =
	process.platform === 'darwin' || process.platform === 'win32';

const FILE_OPEN_FLAGS =
	fsConstants.O_WRONLY |
	fsConstants.O_CREAT |
	fsConstants.O_TRUNC |
	(fsConstants.O_NOFOLLOW || 0);

const normalizeKey = (filePath) => {
	return IS_CASE_INSENSITIVE_PLATFORM ? filePath.toLowerCase() : filePath;
};

const isWithinDir = (rootDir, targetPath, { allowEqual = false } = {}) => {
	const relative = path.relative(rootDir, targetPath);
	if (relative === '') {
		return allowEqual;
	}
	return (
		relative !== '..' &&
		!relative.startsWith(`..${path.sep}`) &&
		!path.isAbsolute(relative)
	);
};

const validateEntryFileName = (fileName) => {
	if (
		typeof fileName !== 'string' ||
		fileName.length === 0 ||
		fileName.includes('\0') ||
		fileName.includes('\\') ||
		fileName.startsWith('/') ||
		/^[a-zA-Z]:/.test(fileName)
	) {
		throw new Error(`Unsafe archive entry path: ${JSON.stringify(fileName)}`);
	}
	const segments = fileName.split('/');
	for (const segment of segments) {
		if (segment === '..') {
			throw new Error(`Unsafe archive entry path: ${JSON.stringify(fileName)}`);
		}
	}
};

const classifyEntry = (entry) => {
	const mode = (entry.externalFileAttributes >>> 16) & 0xFFFF;
	const fileType = mode & S_IFMT;

	if (fileType === S_IFLNK) {
		if (entry.fileName.endsWith('/')) {
			throw new Error(
				`Unsafe symbolic link entry name: ${JSON.stringify(entry.fileName)}`
			);
		}
		return { type: 'symlink', mode: mode & 0o777 };
	}

	if (fileType !== 0 && fileType !== S_IFDIR && fileType !== S_IFREG) {
		throw new Error(
			`Unsupported archive entry type for ${JSON.stringify(entry.fileName)}`
		);
	}

	const madeBy = entry.versionMadeBy >> 8;
	const isWindowsDir =
		madeBy === 0 &&
		mode === 0 &&
		(entry.externalFileAttributes & 0x10) !== 0;
	const isDir =
		fileType === S_IFDIR ||
		entry.fileName.endsWith('/') ||
		isWindowsDir;

	if (isDir) {
		return { type: 'dir', mode: (mode & 0o777) || 0o755 };
	}

	return { type: 'file', mode: (mode & 0o777) || 0o644 };
};

const readSymlinkTarget = async (zipfile, entry) => {
	if (entry.uncompressedSize > MAX_SYMLINK_TARGET_BYTES) {
		throw new Error(
			`Symbolic link target is too large: ${JSON.stringify(entry.fileName)}`
		);
	}
	const readStream = await zipfile.openReadStreamPromise(entry);
	const chunks = [];
	let totalBytes = 0;
	for await (const chunk of readStream) {
		totalBytes += chunk.length;
		if (totalBytes > MAX_SYMLINK_TARGET_BYTES) {
			readStream.destroy();
			throw new Error(
				`Symbolic link target is too large: ${JSON.stringify(entry.fileName)}`
			);
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
};

const validateRawSymlinkTarget = (fileName, linkTarget) => {
	if (
		linkTarget.length === 0 ||
		linkTarget.includes('\0') ||
		linkTarget.startsWith('/') ||
		linkTarget.startsWith('\\') ||
		/^[a-zA-Z]:/.test(linkTarget) ||
		path.isAbsolute(linkTarget) ||
		path.posix.isAbsolute(linkTarget) ||
		path.win32.isAbsolute(linkTarget)
	) {
		throw new Error(
			`Unsafe symbolic link target for ${JSON.stringify(fileName)}: ${
				JSON.stringify(linkTarget)
			}`
		);
	}
};

const assertTargetStaysInsideRoot = (canonicalRoot, symlink) => {
	const stack = path.relative(canonicalRoot, path.dirname(symlink.dest))
		.split(path.sep)
		.filter(Boolean);
	const segments = symlink.linkTarget.replaceAll('\\', '/').split('/');
	for (const segment of segments) {
		if (segment === '' || segment === '.') {
			continue;
		}
		if (segment === '..') {
			if (stack.length === 0) {
				throw new Error(
					`Symbolic link escapes extraction directory: ${
						JSON.stringify(symlink.fileName)
					}`
				);
			}
			stack.pop();
		} else {
			stack.push(segment);
		}
	}
};

const validateResolvedSymlinkTarget = async (
	canonicalRoot,
	symlink,
	symlinkMap
) => {
	const stack = path.relative(canonicalRoot, path.dirname(symlink.dest))
		.split(path.sep)
		.filter(Boolean);
	const queue = symlink.linkTarget.replaceAll('\\', '/').split('/');
	let expansions = 0;

	while (queue.length > 0) {
		const segment = queue.shift();
		if (segment === '' || segment === '.') {
			continue;
		}
		if (segment === '..') {
			if (stack.length === 0) {
				throw new Error(
					`Symbolic link escapes extraction directory: ${
						JSON.stringify(symlink.fileName)
					}`
				);
			}
			stack.pop();
			continue;
		}

		stack.push(segment);
		const currentPath = path.join(canonicalRoot, ...stack);
		const currentKey = normalizeKey(currentPath);

		let nestedTarget = symlinkMap.get(currentKey);
		if (nestedTarget === undefined) {
			try {
				const stats = await fs.lstat(currentPath);
				if (stats.isSymbolicLink()) {
					nestedTarget = await fs.readlink(currentPath);
				}
			} catch (error) {
				if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
					throw error;
				}
			}
		}

		if (nestedTarget !== undefined) {
			expansions += 1;
			if (expansions > MAX_SYMLINK_EXPANSIONS) {
				throw new Error(
					`Too many symbolic link levels for ${JSON.stringify(symlink.fileName)}`
				);
			}
			validateRawSymlinkTarget(symlink.fileName, nestedTarget);
			stack.pop();
			const nestedSegments = nestedTarget.replaceAll('\\', '/').split('/');
			queue.unshift(...nestedSegments);
		}
	}
};

const assertNoSymlinkConflict = (
	canonicalRoot,
	targetPath,
	symlinkMap,
	{ includeSelf = true } = {}
) => {
	const relative = path.relative(canonicalRoot, targetPath);
	if (relative === '') {
		return;
	}
	const segments = relative.split(path.sep);
	const limit = includeSelf ? segments.length : segments.length - 1;
	let current = canonicalRoot;
	for (let i = 0; i < limit; i += 1) {
		current = path.join(current, segments[i]);
		if (symlinkMap.has(normalizeKey(current))) {
			throw new Error(
				`Archive entry conflicts with symbolic link: ${
					JSON.stringify(relative)
				}`
			);
		}
	}
};

const ensureSafeDir = async (canonicalRoot, dirPath, verifiedDirs) => {
	const relative = path.relative(canonicalRoot, dirPath);
	if (relative === '') {
		return;
	}
	const segments = relative.split(path.sep);
	let current = canonicalRoot;
	for (const segment of segments) {
		current = path.join(current, segment);
		const key = normalizeKey(current);
		if (verifiedDirs.has(key)) {
			continue;
		}
		try {
			const stats = await fs.lstat(current);
			if (!stats.isDirectory()) {
				throw new Error(
					`Refusing to traverse non-directory path: ${JSON.stringify(relative)}`
				);
			}
		} catch (error) {
			if (error.code !== 'ENOENT') {
				throw error;
			}
			await fs.mkdir(current);
		}
		verifiedDirs.add(key);
	}
};

const assertSafeAncestors = async (canonicalRoot, targetPath, verifiedDirs) => {
	const relative = path.relative(canonicalRoot, path.dirname(targetPath));
	if (relative === '') {
		return;
	}
	const segments = relative.split(path.sep);
	let current = canonicalRoot;
	for (const segment of segments) {
		current = path.join(current, segment);
		if (verifiedDirs.has(normalizeKey(current))) {
			continue;
		}
		try {
			const stats = await fs.lstat(current);
			if (!stats.isDirectory()) {
				throw new Error(
					`Refusing to traverse non-directory path: ${JSON.stringify(relative)}`
				);
			}
		} catch (error) {
			if (error.code === 'ENOENT') {
				return;
			}
			throw error;
		}
	}
};

const assertPathDoesNotExist = async (targetPath, fileName) => {
	try {
		await fs.lstat(targetPath);
	} catch (error) {
		if (error.code === 'ENOENT') {
			return;
		}
		throw error;
	}
	throw new Error(
		`Symbolic link conflicts with existing path: ${JSON.stringify(fileName)}`
	);
};

const extractFile = async (zipfile, entry, dest, fileMode) => {
	try {
		const stats = await fs.lstat(dest);
		if (stats.isSymbolicLink() || stats.isDirectory()) {
			throw new Error(
				`Refusing to overwrite non-file destination: ${
					JSON.stringify(entry.fileName)
				}`
			);
		}
	} catch (error) {
		if (error.code !== 'ENOENT') {
			throw error;
		}
	}

	const fileHandle = await fs.open(dest, FILE_OPEN_FLAGS, fileMode);
	let readStream;
	let writeStream;
	try {
		readStream = await zipfile.openReadStreamPromise(entry);
		writeStream = fileHandle.createWriteStream();
		await pipeline(readStream, writeStream);
	} catch (error) {
		if (readStream && !writeStream) {
			readStream.destroy();
		}
		throw error;
	} finally {
		if (!writeStream) {
			await fileHandle.close();
		}
	}
};

const unzip = async ({ from, to }) => {
	const resolvedRoot = path.resolve(to);
	await fs.mkdir(resolvedRoot, { recursive: true });
	const canonicalRoot = await fs.realpath(resolvedRoot);

	const verifiedDirs = new Set([normalizeKey(canonicalRoot)]);
	const symlinkMap = new Map();
	const pendingSymlinks = [];

	const zipfile = await yauzl.openPromise(from);
	try {
		// Extract directories and regular files first, and collect symbolic links.
		for await (const entry of zipfile.eachEntry()) {
			if (entry.fileName.startsWith('__MACOSX/')) {
				continue;
			}

			validateEntryFileName(entry.fileName);
			const { type, mode } = classifyEntry(entry);
			const dest = path.resolve(canonicalRoot, entry.fileName);

			if (!isWithinDir(canonicalRoot, dest, { allowEqual: type === 'dir' })) {
				throw new Error(
					`Archive entry escapes extraction directory: ${
						JSON.stringify(entry.fileName)
					}`
				);
			}

			if (type === 'symlink') {
				const destKey = normalizeKey(dest);
				if (symlinkMap.has(destKey)) {
					throw new Error(
						`Duplicate symbolic link entry: ${JSON.stringify(entry.fileName)}`
					);
				}
				const linkTarget = await readSymlinkTarget(zipfile, entry);
				validateRawSymlinkTarget(entry.fileName, linkTarget);
				const symlink = {
					fileName: entry.fileName,
					dest,
					linkTarget,
				};
				assertTargetStaysInsideRoot(canonicalRoot, symlink);
				symlinkMap.set(destKey, linkTarget);
				pendingSymlinks.push(symlink);
				continue;
			}

			assertNoSymlinkConflict(canonicalRoot, dest, symlinkMap);

			if (type === 'dir') {
				await ensureSafeDir(canonicalRoot, dest, verifiedDirs);
				continue;
			}

			await ensureSafeDir(canonicalRoot, path.dirname(dest), verifiedDirs);
			await extractFile(zipfile, entry, dest, mode);
		}
	} finally {
		zipfile.close();
	}

	// Validate all symbolic links, including multi-hop chains, before creating them.
	for (const symlink of pendingSymlinks) {
		assertNoSymlinkConflict(canonicalRoot, symlink.dest, symlinkMap, {
			includeSelf: false,
		});
		await assertSafeAncestors(canonicalRoot, symlink.dest, verifiedDirs);
		await assertPathDoesNotExist(symlink.dest, symlink.fileName);
		await validateResolvedSymlinkTarget(canonicalRoot, symlink, symlinkMap);
	}

	for (const symlink of pendingSymlinks) {
		await ensureSafeDir(
			canonicalRoot,
			path.dirname(symlink.dest),
			verifiedDirs
		);
		await fs.symlink(symlink.linkTarget, symlink.dest);
	}
};

module.exports = unzip;
