import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const css = readFileSync(new URL('../presentation/openat-static.css', import.meta.url), 'utf8');
export const staticReadingAssets = Object.freeze({
  css,
  cssHash: createHash('sha256').update(css).digest('hex'),
});

export const staticReadingToolbar = `<!-- openat-reading:tools -->
<div class="openat-reading-tools" role="group" aria-label="Page appearance">
  <label><input type="checkbox" id="openat-dark" autocomplete="off"> Dark mode</label>
  <label><input type="checkbox" id="openat-reading" autocomplete="off"> Reading mode</label>
</div>
<!-- /openat-reading:tools -->`;
export const playgroundWarning = '<div class="openat-js-note" data-openat-js-notice role="note"><span aria-hidden="true">⚠️</span><span>This page contains JavaScript.</span></div>';

export function staticAppearanceSelectors(css) {
  return css
    .replace(/\[data-theme\s*=\s*["']?dark["']?\]/gi, ':has(#openat-dark:checked)')
    .replace(/\[data-reading\s*=\s*["']?true["']?\]/gi, ':has(#openat-reading:checked)');
}

export function staticReadingHead(assetBase = '/') {
  if (!/^(?:\/)?(?:(?:\.\.?|[A-Za-z0-9_-]+)\/)*$/.test(assetBase)) {
    throw new Error('Use a local stylesheet directory');
  }
  return `<link data-openat-static-style rel="stylesheet" href="${assetBase}openat-static.css?v=${staticReadingAssets.cssHash.slice(0, 12)}">`;
}

export function applyStaticReadingUI(html, { assetBase = '/', playground = false } = {}) {
  const link = staticReadingHead(assetBase);
  html = html
    .replace(/\n?<script\b[^>]*data-openat-reading-script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*(?:data-openat-reading-style|data-openat-static-style)[^>]*>\n?/gi, '')
    .replace(/<!-- openat-reading:tools -->[\s\S]*?<!-- \/openat-reading:tools -->\n?/g, '')
    .replace(/<(p|div)\b[^>]*\bdata-openat-js-notice\b[^>]*>[\s\S]*?<\/\1>\n?/gi, '')
    .replace(/<html\b([^>]*)>/i, (_, attrs) =>
      '<html' + attrs.replace(/\sdata-(?:theme|reading|openat-legacy-(?:theme|reading)-key)="[^"]*"/gi, '') + '>');
  html = html.replace(/(<head\b[^>]*>)([\s\S]*?)(<\/head>)/i, (_, opening, content, closing) => {
    const styles = content.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, start, css, end) =>
      start + staticAppearanceSelectors(css) + end);
    return opening + styles.trimEnd() + '\n' + link + '\n' + closing;
  });
  const headEnd = /<\/head\s*>/i.exec(html);
  if (!headEnd) throw new Error('A document head is required');
  const tags = /<!--[\s\S]*?-->|<body\b[^>]*>/gi;
  tags.lastIndex = headEnd.index + headEnd[0].length;
  for (let tag; (tag = tags.exec(html));) {
    if (!/^<body\b/i.test(tag[0])) continue;
    const split = tags.lastIndex;
    let body = html.slice(split).trimStart();
    body = /<main\b/i.test(body)
      ? body.replace(/<main\b/i, staticReadingToolbar + '\n<main')
      : staticReadingToolbar + '\n' + body;
    return html.slice(0, split) + '\n' + (playground ? playgroundWarning + '\n' : '') + body;
  }
  throw new Error('A document body is required');
}

export async function copyStaticReadingStyles(directory) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'openat-static.css'), css);
}

export function staticReadingNotFound({ title }) {
  return applyStaticReadingUI(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow"><title>Page not found · ${title}</title><style>body{margin:0;background:#fff;color:#172033;font:1rem/1.65 system-ui,sans-serif}html:has(#openat-dark:checked) body{background:#111827;color:#edf2fa}a{color:#1754a4}html:has(#openat-dark:checked) a{color:#b9d4ff}.frame{box-sizing:border-box;max-width:52rem;margin:auto;padding:1.2rem}</style></head><body><div class="frame"><main><h1>Page not found</h1><p>The requested page is unavailable at this address.</p><p><a href="/">Return to ${title}</a></p></main></div></body></html>`);
}
