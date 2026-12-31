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

import ProgressBar from 'progress';
import { temporaryFile } from 'tempy';

import { get } from './get.mjs';

export const download = async (url) => {
	const bar = new ProgressBar('  [:bar] :percent', {
		complete: '=',
		incomplete: ' ',
		width: 72,
		total: 100,
	});
	const response = await get(url, {
		// Download as binary file.
		responseType: 'buffer',
	}).on('downloadProgress', (progress) => {
		if (!bar.complete) {
			bar.update(progress.percent);
		}
	});
	// Clear the progress bar.
	console.log('\x1B[1A\x1B[2K\x1B[1A');
	const buffer = response.body;
	// Passing in `name` ensures that `tempy` creates a temporary directory
	// in which the file is created. Thus, we can later extract the archive
	// within this same directory and use wildcards to move its contents,
	// knowing that there are no other files in the directory.
	const filePath = temporaryFile({
		name: 'jsvutmpf',
	});
	await fs.writeFile(filePath, buffer);
	return filePath;
};
