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

import { existsSync } from 'node:fs';
import path from 'node:path';

import { Installer } from '../../shared/installer.mjs';
import { unzip } from '../../shared/unzip.mjs';

export const extract = async ({ filePath, binary, alias, os }) => {
	const tmpPath = path.dirname(filePath);
	await unzip({
		from: filePath,
		to: tmpPath,
	});
	switch (os) {
		case 'mac64':
		case 'mac64arm': {
			const installer = new Installer({
				engine: binary,
				path: `${tmpPath}/Release`,
			});
			installer.installLibraryGlob('JavaScriptCore.framework/*');
			installer.installBinary({ 'jsc': binary }, { symlink: false });
			installer.installScript({
				name: binary,
				alias: alias,
				generateScript: (targetPath) => {
					return `
						#!/usr/bin/env bash
						DYLD_FRAMEWORK_PATH="${targetPath}" DYLD_LIBRARY_PATH="${targetPath}" "${targetPath}/${binary}" "$@"
					`;
				}
			});
			break;
		}
		case 'linux32':
		case 'linux64': {
			const installer = new Installer({
				engine: binary,
				path: tmpPath,
			});
			installer.installLibraryGlob('lib/*');
			installer.installBinary({ 'bin/jsc': binary }, { symlink: false });
			installer.installScript({
				name: binary,
				alias: alias,
				generateScript: (targetPath) => {
					return `
						#!/usr/bin/env bash
						LD_LIBRARY_PATH="${targetPath}/lib" exec "${targetPath}/lib/ld-linux${
							os === 'linux64' ? '-x86-64' : '' }.so.2" "${targetPath}/${binary}" "$@"
					`;
				}
			});
			break;
		}
		case 'win32':
		case 'win64': {
			// The Windows builder uses bin. Older WinCairo archives used bin64.
			const directories = os === 'win64' ? ['bin', 'bin64'] : ['bin32'];
			const directory = directories.find((dir) =>
				existsSync(path.join(tmpPath, dir, 'jsc.exe'))
			);
			if (!directory) {
				throw new Error('Could not find jsc.exe in the JavaScriptCore archive.');
			}
			const installer = new Installer({
				engine: binary,
				path: path.join(tmpPath, directory),
			});
			installer.installLibraryGlob('JavaScriptCore.resources/*');
			installer.installLibraryGlob('*.dll');
			installer.installLibraryGlob('*.pdb');
			// Older builds depend on the executable being named jsc.exe.
			installer.installBinary('jsc.exe', { symlink: false });
			installer.installScript({
				name: `${binary}.cmd`,
				alias: `${alias}.cmd`,
				symlink: false,
				generateScript: (targetPath) => {
					return `
						@echo off
						"${targetPath}\\jsc.exe" %*
					`;
				}
			});
			if (directory !== 'bin') {
				console.log('NOTE: JavaScriptCore requires external dependencies to run on Windows. Please see README.md for details.');
			}
			break;
		}
	}
};
