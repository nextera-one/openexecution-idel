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

export function readingToolbar({ playground = false } = {}) {
  return `<!-- openat-reading:tools --><div class="openat-reading-tools" role="group" aria-label="Page appearance"><button type="button" data-openat-theme aria-pressed="false" disabled>Dark mode</button><button type="button" data-openat-reading aria-pressed="false" disabled>Reading mode</button></div>${playground ? '' : '<p class="openat-js-note" data-openat-js-notice>This page contains JavaScript.</p>'}<noscript><p>Appearance controls are unavailable with scripts disabled. The page content remains available.</p></noscript><!-- /openat-reading:tools -->`;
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
  html = html.replace(/<script\b[^>]*data-openat-reading-script[^>]*>[\s\S]*?<\/script>\s*/gi, '')
    .replace(/<link\b[^>]*data-openat-reading-style[^>]*>\s*/gi, '')
    .replace(/<!-- openat-reading:tools -->[\s\S]*?<!-- \/openat-reading:tools -->\s*/g, '');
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
  return /<main\b/i.test(html)
    ? html.replace(/<main\b/i, tools + '\n<main')
    : html.replace(/<body\b[^>]*>/i, match => match + '\n' + tools);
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
  return 'window.OpenatReadingAssets = ' + JSON.stringify({...readingAssets, toolbar: readingToolbar()}).replaceAll('<', '\\u003c') + ';\n';
}
