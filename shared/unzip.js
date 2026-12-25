const path = require('path');
const { execFileSync } = require('child_process');
const { path7za } = require('7zip-bin');

module.exports = async function (arg1, arg2) {
    const isObj = typeof arg1 === 'object' && arg1 !== null;
    const src = isObj ? (arg1.from || arg1.source || arg1.file || arg1.zipFile) : arg1;
    const dest = isObj
        ? (arg1.to || arg1.destination || arg1.dir || arg1.target || path.dirname(src))
        : (typeof arg2 === 'string' ? arg2 : (arg2?.to || arg2?.dir || arg2?.target || arg2?.destination || path.dirname(src)));

    execFileSync(path7za, ['x', src, `-o${dest}`, '-y'], {
        stdio: 'ignore',
    });
};
