import { URL } from 'url';

// Helper function to enforce a timeout on fetch requests
async function fetchWithTimeout(url, options = {}, timeout = 4500) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(id);
    return response;
  } catch (error) {
    clearTimeout(id);
    throw error;
  }
}

// Normalize URLs to strip protocols, www, and trailing slashes for robust de-duplication
function normalizeUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    let path = parsed.pathname.replace(/\/$/, '');
    return `${host}${path}${parsed.search}`;
  } catch (e) {
    return urlString.toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
  }
}

export default async function handler(req, res) {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

  const query = encodeURIComponent(q);
  const providers = [];

  // 1. Google CSE Provider Configuration
  if (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_CX) {
    providers.push(
      fetchWithTimeout(`https://www.googleapis.com/customsearch/v1?key=${process.env.GOOGLE_CSE_KEY}&cx=${process.env.GOOGLE_CSE_CX}&q=${query}`)
        .then(res => res.json())
        .then(data => {
          const web = (data.items || []).map(item => ({
            title: item.title,
            url: item.link,
            snippet: item.snippet || '',
            provider: 'Google'
          }));
          // Map default items containing images to standard interface
          const images = (data.items || [])
            .filter(item => item.pagemap && item.pagemap.cse_image && item.pagemap.cse_image[0])
            .map(item => ({
              title: item.title,
              url: item.link,
              image_url: item.pagemap.cse_image[0].src,
              provider: 'Google'
            }));
          return { web, images };
        })
        .catch(err => {
          console.error('Google CSE timed out or failed:', err.message);
          return { web: [], images: [] };
        })
    );
  }

  // 2. Brave Search API Provider Configuration
  if (process.env.BRAVE_SEARCH_API_KEY) {
    providers.push(
      fetchWithTimeout(`https://api.search.brave.com/res/v1/web/search?q=${query}`, {
        headers: { 'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY }
      })
        .then(res => res.json())
        .then(data => {
          const web = (data.web?.results || []).map(item => ({
            title: item.title,
            url: item.url,
            snippet: item.description || '',
            provider: 'Brave'
          }));
          const images = (data.web?.results || [])
            .filter(item => item.meta_url && item.meta_url.favicon)
            .map(item => ({
              title: item.title,
              url: item.url,
              image_url: item.meta_url.favicon,
              provider: 'Brave'
            }));
          return { web, images };
        })
        .catch(err => {
          console.error('Brave Search timed out or failed:', err.message);
          return { web: [], images: [] };
        })
    );
  }

  // 3. SearXNG Provider Configuration (falls back to a default public instance if env is omitted)
  const searxUrl = process.env.SEARXNG_URL || 'https://searx.space';
  providers.push(
    fetchWithTimeout(`${searxUrl}/search?q=${query}&format=json`)
      .then(res => res.json())
      .then(data => {
        const web = (data.results || [])
          .filter(item => !item.img_src)
          .map(item => ({
            title: item.title,
            url: item.url,
            snippet: item.content || '',
            provider: 'SearXNG'
          }));
        const images = (data.results || [])
          .filter(item => item.img_src)
          .map(item => ({
            title: item.title,
            url: item.url,
            image_url: item.img_src,
            provider: 'SearXNG'
          }));
        return { web, images };
      })
      .catch(err => {
        console.error('SearXNG timed out or failed:', err.message);
        return { web: [], images: [] };
      })
  );

  try {
    // Wait for all non-timing out providers to settle
    const settledResults = await Promise.all(providers);

    let rawWeb = [];
    let rawImages = [];

    settledResults.forEach(res => {
      rawWeb = rawWeb.concat(res.web);
      rawImages = rawImages.concat(res.images);
    });

    // Normalize and De-duplicate Web results
    const uniqueWeb = [];
    const webSeen = new Set();

    rawWeb.forEach(item => {
      const normalized = normalizeUrl(item.url);
      if (!webSeen.has(normalized)) {
        webSeen.add(normalized);
        uniqueWeb.push(item);
      } else {
        // Find existing record and append provider credit
        const existing = uniqueWeb.find(i => normalizeUrl(i.url) === normalized);
        if (existing && !existing.provider.includes(item.provider)) {
          existing.provider += `, ${item.provider}`;
        }
      }
    });

    // Normalize and De-duplicate Image results
    const uniqueImages = [];
    const imageSeen = new Set();

    rawImages.forEach(item => {
      const normalizedImg = normalizeUrl(item.image_url);
      if (!imageSeen.has(normalizedImg)) {
        imageSeen.add(normalizedImg);
        uniqueImages.push(item);
      }
    });

    return res.status(200).json({
      web: uniqueWeb,
      images: uniqueImages
    });
  } catch (error) {
    return res.status(500).json({ error: 'Meta-Search error occurring on aggregate pipeline' });
  }
}
