function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function renderRobotsTxt(origin: string): string {
  return ["User-agent: *", "Allow: /", "Disallow: /api/", "Disallow: /verify", "", `Sitemap: ${origin}/sitemap.xml`, ""].join(
    "\n",
  );
}

export function renderSitemapXml(origin: string, verifiedFingerprints: string[]): string {
  const urls = [`${origin}/`, `${origin}/publish`, `${origin}/docs`];
  for (const fingerprint of verifiedFingerprints) {
    urls.push(`${origin}/keys/${fingerprint}`);
  }
  const entries = urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
