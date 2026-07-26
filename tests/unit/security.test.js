import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    escapeHtml,
    sanitizeMediaUrl,
    sanitizeNavigationUrl,
    setElementText
} from '../../utils/security.js';

describe('HTML security helpers', () => {
    it('escapes executable markup before generated HTML is assembled', () => {
        const payload = `<img src=x onerror="globalThis.__xssExecuted = true"><script>alert(1)</script>`;

        expect(escapeHtml(payload)).toBe(
            '&lt;img src=x onerror=&quot;globalThis.__xssExecuted = true&quot;&gt;'
            + '&lt;script&gt;alert(1)&lt;/script&gt;'
        );
    });

    it('renders a malicious value as text without evaluating it', () => {
        globalThis.__xssExecuted = false;
        const element = { textContent: '' };
        const payload = `<img src=x onerror="globalThis.__xssExecuted = true">`;

        setElementText(element, payload);

        expect(element.textContent).toBe(payload);
        expect(globalThis.__xssExecuted).toBe(false);
        delete globalThis.__xssExecuted;
    });
});

describe('URL allowlists', () => {
    it('allows expected application media URLs', () => {
        expect(sanitizeMediaUrl('https://firebasestorage.googleapis.com/v0/b/test/o/photo.jpg?alt=media'))
            .toContain('firebasestorage.googleapis.com');
        expect(sanitizeMediaUrl('https://res.cloudinary.com/demo/image/upload/photo.jpg'))
            .toContain('res.cloudinary.com');
        expect(sanitizeMediaUrl('blob:https://training-diary-51f0f.web.app/1234')).toContain('blob:');
        expect(sanitizeMediaUrl('local-media://pending/abc-123')).toBe('local-media://pending/abc-123');
    });

    it('blocks executable or unexpected media URLs', () => {
        expect(sanitizeMediaUrl('javascript:alert(1)')).toBe('');
        expect(sanitizeMediaUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBe('');
        expect(sanitizeMediaUrl('https://evil.example/photo.jpg')).toBe('');
        expect(sanitizeMediaUrl('http://firebasestorage.googleapis.com/photo.jpg')).toBe('');
    });

    it('only opens the expected Apple Shortcuts URL', () => {
        expect(sanitizeNavigationUrl(
            'shortcuts://x-callback-url/run-shortcut?name=Sync',
            {
                allowedProtocols: ['shortcuts:'],
                allowedHosts: ['x-callback-url']
            }
        )).toContain('shortcuts://x-callback-url/');

        expect(sanitizeNavigationUrl(
            'shortcuts://attacker.example/run-shortcut',
            {
                allowedProtocols: ['shortcuts:'],
                allowedHosts: ['x-callback-url']
            }
        )).toBe('');
    });
});

describe('application CSP', () => {
    const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

    it('blocks inline JavaScript and only loads external scripts', () => {
        expect(indexHtml).toContain("script-src 'self'");
        expect(indexHtml).toContain("script-src-attr 'none'");
        expect(indexHtml).toContain("object-src 'none'");

        const scriptTags = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
        expect(scriptTags.length).toBeGreaterThan(0);
        scriptTags.forEach(([, attributes, body]) => {
            expect(attributes).toMatch(/\bsrc\s*=/i);
            expect(body.trim()).toBe('');
        });
    });

    it('contains explicit Firebase and media origins instead of wildcard servers', () => {
        expect(indexHtml).toContain('https://firestore.googleapis.com');
        expect(indexHtml).toContain('https://firebasestorage.googleapis.com');
        expect(indexHtml).toContain('https://api.cloudinary.com');
        expect(indexHtml).not.toMatch(/connect-src[^;]*\*/i);
    });
});

describe('media deletion authority', () => {
    const storageRules = readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8');
    const clientScript = readFileSync(resolve(process.cwd(), 'script.js'), 'utf8');

    it('allows physical Storage deletion only through the Admin SDK', () => {
        expect(storageRules).toContain('allow update, delete: if false;');
        expect(clientScript).not.toMatch(/\bdeleteObject\s*\(/);
        expect(clientScript).not.toContain('queuePendingStorageDeleteUrl(');
        expect(clientScript).not.toContain('processPendingStorageDeleteQueue(');
    });
});
