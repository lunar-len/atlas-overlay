import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';

// tweetnacl asks Node.js for random numbers when there is no browser. Atlas makes
// its own with crypto.getRandomValues(), so the bundle does not need them.
const noNodeCrypto = {
    name: 'no-node-crypto',
    resolveId: id => id === 'crypto' ? '\0crypto' : null,
    load: id => id === '\0crypto' ? 'export default {};' : null
};

export default [
    {
        input: 'node_modules/pmtiles/dist/esm/index.js',
        output: {
            file: 'lib/pmtiles/pmtiles-bundle.js',
            format: 'esm',
        },
        plugins: [resolve()]
    },
    {
        input: 'lib/turf/turf-entry.js',
        output: {
            file: 'lib/turf/turf-bundle.js',
            format: 'esm',
        },
        plugins: [
            resolve(),
            commonjs({
                include: /node_modules/,
                transformMixedEsModules: true
            })
        ]
    },
    {
        input: 'lib/tweetnacl/tweetnacl-entry.js',
        output: {
            file: 'lib/tweetnacl/tweetnacl-bundle.js',
            format: 'esm',
        },
        plugins: [noNodeCrypto, resolve(), commonjs()]
    }
];
