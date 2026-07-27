const E2E_CSP_SOURCES = {
  connect: [
    'http://127.0.0.1:8080',
    'ws://127.0.0.1:8080',
    'http://127.0.0.1:9099',
    'http://127.0.0.1:9199',
    'http://127.0.0.1:5001',
    'http://localhost:8080',
    'ws://localhost:8080',
    'http://localhost:9099',
    'http://localhost:9199',
    'http://localhost:5001'
  ],
  media: [
    'http://127.0.0.1:9199',
    'http://localhost:9199'
  ]
};

function appendDirectiveSources(policy, directive, sources) {
  const pattern = new RegExp(`(${directive}\\s+)([^;]*)`, 'i');
  return policy.replace(pattern, (match, prefix, value) => {
    const tokens = new Set(String(value || '').trim().split(/\s+/).filter(Boolean));
    sources.forEach((source) => tokens.add(source));
    return `${prefix}${Array.from(tokens).join(' ')}`;
  });
}

function injectE2eCsp(html) {
  return String(html || '').replace(
    /(<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*\scontent=)(["'])([\s\S]*?)\2/i,
    (match, prefix, quote, policy) => {
      let nextPolicy = appendDirectiveSources(policy, 'connect-src', E2E_CSP_SOURCES.connect);
      nextPolicy = appendDirectiveSources(nextPolicy, 'img-src', E2E_CSP_SOURCES.media);
      nextPolicy = appendDirectiveSources(nextPolicy, 'media-src', E2E_CSP_SOURCES.media);
      return `${prefix}${quote}${nextPolicy}${quote}`;
    }
  );
}

module.exports = {
  E2E_CSP_SOURCES,
  injectE2eCsp
};
