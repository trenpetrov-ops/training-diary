const BUILD_STAMP_META_NAME = 'td-build-stamp';

function escapeHtmlAttribute(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function injectBuildStampMeta(html, buildStamp) {
  const source = String(html || '');
  const meta = `    <meta name="${BUILD_STAMP_META_NAME}" content="${escapeHtmlAttribute(buildStamp)}">`;
  const existingMetaPattern = new RegExp(
    `[\\t ]*<meta\\b[^>]*\\bname=(["'])${BUILD_STAMP_META_NAME}\\1[^>]*>`,
    'i'
  );

  if (existingMetaPattern.test(source)) {
    return source.replace(existingMetaPattern, meta);
  }
  if (source.includes('</head>')) {
    return source.replace('</head>', `${meta}\n</head>`);
  }
  return `${meta}\n${source}`;
}

module.exports = {
  BUILD_STAMP_META_NAME,
  injectBuildStampMeta
};
