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

import fs from 'node:fs/promises';

import { execa } from 'execa';
import { temporaryFile } from 'tempy';

import { config } from '../../shared/config.mjs';
const jsvuBinPath = config.binPath;

export const test = async ({ binary, alias }) => {
	const path = temporaryFile();
	// Windows .cmd wrappers cannot accept line breaks in the -e argument.
	const program = `print('Hi!');`;
	await fs.writeFile(path, program);
	console.assert(
		(await execa(`${jsvuBinPath}/${binary}`, [path])).stdout === 'Hi!'
	);
	console.assert(
		(await execa(`${jsvuBinPath}/${alias}`, ['-e', program])).stdout === 'Hi!'
	);
};
