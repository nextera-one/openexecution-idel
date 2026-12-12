import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const css = readFileSync(new URL('../presentation/openat-reading.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../presentation/openat-reading.js', import.meta.url), 'utf8');
export const readingAssets = Object.freeze({
  css, js,
  cssHash: createHash('sha256').update(css).digest('hex'),
  jsHash: createHash('sha256').update(js).digest('hex'),
});
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
function bodyOpeningEnd(html) {
  const head = /<\/head\s*>/i.exec(html);
  const tags = /<!--[\s\S]*?-->|<body\b[^>]*>/gi;
  tags.lastIndex = head ? head.index + head[0].length : 0;
  for (let tag; (tag = tags.exec(html));) {
    if (/^<body\b/i.test(tag[0])) return tags.lastIndex;
  }
  throw new Error('A document body is required');
}

export function readingToolbar() {
  return `<!-- openat-reading:tools --><div class="openat-reading-tools" role="group" aria-label="Page appearance"><button type="button" data-openat-theme aria-pressed="false" disabled>Dark mode</button><button type="button" data-openat-reading aria-pressed="false" disabled>Reading mode</button></div><noscript><p>Appearance controls are unavailable with scripts disabled. The page content remains available.</p></noscript><!-- /openat-reading:tools -->`;
}

export function readingWarning() {
  return '<div class="openat-js-note" data-openat-js-notice role="note"><span aria-hidden="true">⚠️</span><span>This page contains JavaScript.</span></div>';
}

export function readingHead({ assetBase = '/' } = {}) {
  if (!/^(?:\/)?(?:(?:\.\.?|[A-Za-z0-9_-]+)\/)*$/.test(assetBase)) throw new Error('Use a local asset directory');
  return {
    early: `<script data-openat-reading-script src="${escape(assetBase)}openat-reading.js?v=${readingAssets.jsHash.slice(0, 12)}"></script>`,
    late: `<link data-openat-reading-style rel="stylesheet" href="${escape(assetBase)}openat-reading.css?v=${readingAssets.cssHash.slice(0, 12)}">`,
  };
}

export function applyReadingUI(html, { assetBase = '/', playground = false, legacyThemeKey, legacyReadingKey } = {}) {
  const head = readingHead({ assetBase });
  html = html.replace(/\n?<script\b[^>]*data-openat-reading-script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*data-openat-reading-style[^>]*>\n?/gi, '')
    .replace(/<!-- openat-reading:tools -->[\s\S]*?<!-- \/openat-reading:tools -->\n?/g, '')
    .replace(/<(p|div)\b[^>]*\bdata-openat-js-notice\b[^>]*>[\s\S]*?<\/\1>\n?/gi, '');
  html = html.replace(/<html\b([^>]*)>/i, (_, attributes) => {
    attributes = attributes.replace(/\sdata-(?:theme|reading)=(?:"[^"]*"|'[^']*')/gi, '');
    for (const [name, value] of [['theme', legacyThemeKey], ['reading', legacyReadingKey]]) {
      if (value !== undefined) {
        attributes = attributes.replace(new RegExp(`\\sdata-openat-legacy-${name}-key=(?:"[^"]*"|'[^']*')`, 'gi'), '');
        attributes += ` data-openat-legacy-${name}-key="${escape(value)}"`;
      }
    }
    return `<html${attributes} data-theme="light" data-reading="false">`;
  });
  html = html.replace(/(<head\b[^>]*>)([\s\S]*?)(<\/head>)/i, (_, opening, content, closing) => {
    let afterMetadata = 0;
    for (const match of content.matchAll(/<meta\b[^>]*>/gi)) {
      if (/\bcharset\s*=|\bhttp-equiv\s*=\s*["']Content-Security-Policy["']/i.test(match[0])) {
        afterMetadata = match.index + match[0].length;
      }
    }
    return opening + content.slice(0, afterMetadata) + '\n' + head.early + content.slice(afterMetadata) + head.late + '\n' + closing;
  });
  const tools = readingToolbar({ playground });
  const openingEnd = bodyOpeningEnd(html);
  let body = html.slice(openingEnd);
  body = /<main\b/i.test(body)
    ? body.replace(/<main\b/i, tools + '\n<main')
    : tools + '\n' + body.trimStart();
  return html.slice(0, openingEnd) + '\n' + readingWarning() + '\n' + body.trimStart();
}

export async function copyReadingAssets(directory, { generatorData = false } = {}) {
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'openat-reading.css'), css),
    writeFile(join(directory, 'openat-reading.js'), js),
    ...(generatorData ? [writeFile(join(directory, 'openat-reading-data.js'), generatorDataSource())] : []),
  ]);
}

export function generatorDataSource() {
  // Data only until the user previews/exports a standalone page. Exact canonical
  // source bytes are embedded there; no CDN or cross-origin request is needed.
  return 'window.OpenatReadingAssets = ' + JSON.stringify({...readingAssets, toolbar: readingToolbar(), warning: readingWarning()}).replaceAll('<', '\\u003c') + ';\n';
}

export function readingNotFound({ title, recordHref } = {}) {
  const record = recordHref ? `<link rel="alternate https://opp.openat.nextera.one/relations/project/" type="application/json" href="${escape(recordHref)}">` : '';
  return applyReadingUI(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found — ${escape(title)}</title><meta name="robots" content="noindex,follow"><meta name="description" content="Return to the current ${escape(title)} reference.">${record}<style>:root{color-scheme:light}body{margin:0;padding:0;font:1rem/1.7 system-ui,sans-serif;background:#fff;color:#172033}.openat-not-found-frame{margin:auto;max-width:52rem;padding:1.2rem}html[data-theme="dark"] body{background:#111827;color:#edf2fa}a{color:#1754a4}html[data-theme="dark"] a{color:#b9d4ff}</style></head><body><div class="openat-not-found-frame"><a href="#main">Skip to content</a><main id="main"><h1>Page not found</h1><p>The requested page is unavailable at this address.</p><p><a href="/">Return to ${escape(title)}</a></p></main></div></body></html>`);
}
