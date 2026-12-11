// Build-time metadata only. No executable script or runtime dependency is exported.
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function pageMetadata({siteURL, url, title, description, siteName, siteDescription, noindex = false}) {
  if (noindex) return '';
  const site = new URL(siteURL), page = new URL(url);
  if (site.protocol !== 'https:' || page.origin !== site.origin || site.search || site.hash || page.search || page.hash || site.username || page.username || !page.href.startsWith(site.href)) throw new Error('Metadata requires canonical HTTPS site/page URLs');
  if (![title, description, siteName].every(value => typeof value === 'string' && value.trim())) throw new Error('Metadata needs factual title, description and site name');
  const website = {'@type':'WebSite','@id':site.href+'#website',url:site.href,name:siteName,inLanguage:'en'};
  if (siteDescription) website.description = siteDescription;
  const graph = {'@context':'https://schema.org','@graph':[website,{'@type':'WebPage','@id':page.href+'#webpage',url:page.href,name:title,description,inLanguage:'en',isPartOf:{'@id':website['@id']}}]};
  const data = JSON.stringify(graph).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return `<meta property="og:type" content="website"><meta property="og:site_name" content="${escape(siteName)}"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:url" content="${escape(page.href)}"><meta property="og:image" content="https://nextera.one/nextera-logo-0b75dbfb164e.png"><meta property="og:image:alt" content="Nextera logo"><meta property="og:image:width" content="512"><meta property="og:image:height" content="512"><meta property="og:image:type" content="image/png"><meta name="twitter:card" content="summary"><meta name="twitter:image" content="https://nextera.one/nextera-logo-0b75dbfb164e.png"><meta name="twitter:image:alt" content="Nextera logo"><meta name="twitter:title" content="${escape(title)}"><meta name="twitter:description" content="${escape(description)}"><script type="application/ld+json">${data}</script>`;
}
