import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { injectBuildStampMeta } = require('../../scripts/build-stamp.cjs');
const { injectE2eCsp } = require('../../scripts/e2e-build.cjs');

describe('CSP-safe build stamp', () => {
    it('replaces the placeholder meta without adding inline JavaScript', () => {
        const html = [
            '<html>',
            '<head>',
            '    <meta name="td-build-stamp" content="">',
            '</head>',
            '</html>'
        ].join('\n');
        const result = injectBuildStampMeta(html, '1785071564823');

        expect(result).toContain(
            '<meta name="td-build-stamp" content="1785071564823">'
        );
        expect(result).not.toContain('<script>');
        expect(result).not.toContain('__TD_BUILD_STAMP__');
    });

    it('adds the meta to older HTML that has no placeholder', () => {
        const result = injectBuildStampMeta(
            '<html><head><title>App</title></head><body></body></html>',
            '12345'
        );

        expect(result).toContain('<meta name="td-build-stamp" content="12345">');
        expect(result.indexOf('td-build-stamp')).toBeLessThan(result.indexOf('</head>'));
    });
});

describe('E2E-only CSP', () => {
    it('adds emulator origins without damaging quoted CSP sources', () => {
        const html = [
            '<html>',
            '<head>',
            '    <meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'self\' https://example.test; img-src \'self\' data:; media-src \'self\' blob:;">',
            '</head>',
            '</html>'
        ].join('\n');

        const result = injectE2eCsp(html);

        expect(result).toContain("default-src 'self'");
        expect(result).toContain('connect-src');
        expect(result).toContain('http://127.0.0.1:8080');
        expect(result).toContain('http://127.0.0.1:9099');
        expect(result).toContain('http://127.0.0.1:5001');
        expect(result).toContain('img-src');
        expect(result).toContain('http://127.0.0.1:9199');
        expect(result).toContain('media-src');
        expect(result.match(/Content-Security-Policy/g)).toHaveLength(1);
    });
});
