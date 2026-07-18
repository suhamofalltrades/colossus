let localImageStore = [];
let currentOpenImage = null;

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('search-form');
    const input = document.getElementById('query-input');
    const logo = document.querySelector('.logo');

    // Handle URL execution automatically on refresh
    const params = new URLSearchParams(window.location.search);
    const urlQuery = params.get('q');
    if (urlQuery) {
        input.value = urlQuery;
        triggerSearch(urlQuery);
    }

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const query = input.value.trim();
        if (query) {
            updateUrl(query);
            triggerSearch(query);
        }
    });

    logo.addEventListener('click', () => {
        window.history.pushState({}, '', '/');
        document.body.className = 'main initial-state';
        input.value = '';
    });

    // Handle switching tabs
    const tabButtons = document.querySelectorAll('.tab-btn');
    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const target = btn.dataset.tab;
            document.querySelectorAll('.tab-content').forEach(content => {
                content.classList.remove('active');
            });
            document.getElementById(`${target}-section`).classList.add('active');
        });
    });

    // Close modal click actions
    document.querySelector('.modal-close').addEventListener('click', closeModal);
    document.querySelector('.modal-backdrop').addEventListener('click', closeModal);
});

function updateUrl(query) {
    const newUrl = `${window.location.pathname}?q=${encodeURIComponent(query)}`;
    window.history.pushState({ path: newUrl }, '', newUrl);
}

// Orchestrator to load API search & async AI answer components concurrently
function triggerSearch(query) {
    document.body.className = 'main results-state';
    document.querySelector('.tabs-wrapper').classList.remove('hidden');
    document.querySelector('.content-wrapper').classList.remove('hidden');

    // Render Skeleton Placeholders immediately
    renderSkeletons();

    // Call AI response endpoint independently
    fetchAiResponse(query);

    // Call Web + Image aggregate endpoint
    fetch(`${window.location.origin}/api/search?q=${encodeURIComponent(query)}`)
    .then(res => {
        if (!res.ok) throw new Error('Search failed');
        return res.json();
    })
    .then(data => {
        localImageStore = data.images || [];
        renderWebResults(data.web);
        renderImageResults(data.images);
    })
    .catch(err => {
        console.error(err);
        renderErrorState();
    });
}

function renderSkeletons() {
    const webContainer = document.getElementById('web-results');
    const imgContainer = document.getElementById('images-results');

    // Show AI Pulse placeholder
    document.getElementById('ai-answer-box').classList.remove('hidden');
    document.getElementById('ai-text').innerHTML = `
    <span class="pulse-line"></span>
    <span class="pulse-line short"></span>
    `;

    let webSkeleton = '';
    for (let i = 0; i < 4; i++) {
        webSkeleton += `
        <div class="skeleton-card">
        <div class="skeleton-text-block short" style="background-color: var(--primary-color); opacity: 0.3;"></div>
        <div class="skeleton-text-block wide"></div>
        <div class="skeleton-text-block"></div>
        </div>
        `;
    }
    webContainer.innerHTML = webSkeleton;

    let imgSkeleton = '';
    for (let i = 0; i < 8; i++) {
        imgSkeleton += `
        <div class="image-card skeleton-card" style="aspect-ratio: 1/1.15;">
        <div style="flex-grow:1; background-color: var(--border-color);"></div>
        </div>
        `;
    }
    imgContainer.innerHTML = imgSkeleton;
}

function fetchAiResponse(query) {
    fetch(`${window.location.origin}/api/ai?q=${encodeURIComponent(query)}`)
    .then(res => res.json())
    .then(data => {
        const textContainer = document.getElementById('ai-text');
        if (data.answer) {
            textContainer.textContent = data.answer;
        } else {
            document.getElementById('ai-answer-box').classList.add('hidden');
        }
    })
    .catch(() => {
        document.getElementById('ai-answer-box').classList.add('hidden');
    });
}

function renderWebResults(webData) {
    const container = document.getElementById('web-results');
    if (!webData || webData.length === 0) {
        container.innerHTML = '<p class="result-snippet">No web results discovered for this query.</p>';
        return;
    }

    container.innerHTML = webData.map(item => `
    <article class="result-card">
    <div class="result-domain">${item.provider} &bull; ${item.url}</div>
    <h3 class="result-title"><a href="${item.url}" target="_blank" rel="noopener">${escapeHTML(item.title)}</a></h3>
    <p class="result-snippet">${escapeHTML(item.snippet)}</p>
    </article>
    `).join('');
}

function renderImageResults(imageData) {
    const container = document.getElementById('images-results');
    if (!imageData || imageData.length === 0) {
        container.innerHTML = '<p class="result-snippet">No visual media discovered.</p>';
        return;
    }

    container.innerHTML = imageData.map((img, index) => `
    <div class="image-card" onclick="openImageModal(${index})">
    <div class="img-container">
    <img src="${img.image_url}" alt="${escapeHTML(img.title)}" loading="lazy">
    </div>
    <div class="image-info">
    <p>${escapeHTML(img.title)}</p>
    </div>
    </div>
    `).join('');
}

function openImageModal(index) {
    const img = localImageStore[index];
    if (!img) return;
    currentOpenImage = img;

    const modal = document.getElementById('image-modal');
    document.getElementById('modal-img').src = img.image_url;
    document.getElementById('modal-title').textContent = img.title;
    document.getElementById('modal-desc').textContent = img.title;
    document.getElementById('modal-link').href = img.url;

    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    // Compute and display locally filtered similar images
    renderSimilarImages(img);
}

function closeModal() {
    document.getElementById('image-modal').classList.add('hidden');
    document.body.style.overflow = '';
    currentOpenImage = null;
}

// Client-side Keyword Extraction and Ranking Pipeline for Similars
function renderSimilarImages(targetImg) {
    const grid = document.getElementById('modal-similar-grid');

    // Extract keywords, omitting common stop words
    const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'with', 'by', 'from', 'in', 'on', 'at', 'this', 'that', 'is', 'are', 'was', 'were']);
    const targetWords = targetImg.title.toLowerCase()
    .replace(/[^\w\s]/g, '')
    .split(/\s+/)
    .filter(word => word.length > 2 && !stopWords.has(word));

    const scoredImages = localImageStore
    .filter(item => item.image_url !== targetImg.image_url) // omit active image
    .map(item => {
        const itemWords = item.title.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/);
        let matchCount = 0;
        targetWords.forEach(word => {
            if (itemWords.includes(word)) matchCount++;
        });
            return { item, score: matchCount };
    });

    // Sort by score (descending)
    scoredImages.sort((a, b) => b.score - a.score);

    // Take top 6 results
    const topSix = scoredImages.slice(0, 6).map(x => x.item);

    if (topSix.length === 0) {
        grid.innerHTML = '<p class="result-snippet">No related images found in the query set.</p>';
        return;
    }

    grid.innerHTML = topSix.map(img => {
        // Find index of image in the original array
        const origIndex = localImageStore.findIndex(x => x.image_url === img.image_url);
        return `
        <div class="image-card" onclick="openImageModal(${origIndex})">
        <div class="img-container">
        <img src="${img.image_url}" alt="${escapeHTML(img.title)}" loading="lazy">
        </div>
        <div class="image-info">
        <p>${escapeHTML(img.title)}</p>
        </div>
        </div>
        `;
    }).join('');

    // Configure 'See More' to trigger a full web query using current context description
    const seeMoreBtn = document.getElementById('modal-see-more-btn');
    seeMoreBtn.onclick = () => {
        closeModal();
        const cleanSearchQuery = targetImg.title.replace(/[^\w\s]/g, ' ').trim();
        document.getElementById('query-input').value = cleanSearchQuery;
        updateUrl(cleanSearchQuery);
        triggerSearch(cleanSearchQuery);

        // Switch active UI view to Images tab
        document.querySelector('.tab-btn[data-tab="images"]').click();
    };
}

function renderErrorState() {
    document.getElementById('web-results').innerHTML = '<p class="result-snippet" style="color: var(--primary-bright);">Failed to fetch metadata. Check environment parameters.</p>';
    document.getElementById('images-results').innerHTML = '<p class="result-snippet" style="color: var(--primary-bright);">Failed to load visuals.</p>';
}

function escapeHTML(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g,
                       tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
}
