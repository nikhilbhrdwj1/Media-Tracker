const STORAGE_KEY = 'media_tracker_v31_entries';
let entries = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
let baseSeriesData = { volumes: 0, chapters: 0, pagesPerVol: 200, malId: '', anilistId: '', imdbId: '' };
let searchTimer = null;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.getElementById('tab-' + tab).classList.add('active');
  document.getElementById('sec-' + tab).classList.add('active');
  if (tab === 'library') renderLibrary();
  if (tab === 'stats') renderStats();
}

function onFormatChange() {
  const fmt = document.getElementById('format').value;
  const isManga = fmt === 'Manga' || fmt === 'Graphic Novel';
  const isBook = fmt === 'Book';
  const isAudio = fmt === 'Audiobook';
  const isScreen = fmt === 'Movie' || fmt === 'TV Show';
  const isAnime = fmt === 'Anime';
  const hasEpisodes = fmt === 'TV Show' || fmt === 'Anime';

  toggleGroup('field-print', isManga || isBook);
  toggleGroup('field-audio', isManga || isBook || isAudio);
  toggleGroup('field-vol', isManga);
  toggleGroup('field-chap', isManga);
  toggleGroup('field-pages', isManga || isBook);
  toggleGroup('field-ep', hasEpisodes);
  toggleGroup('field-runtime', isScreen || isAnime || isAudio);
  toggleGroup('field-rating-screen', isScreen);
  toggleGroup('field-rating-anime', isManga || isAnime);
  toggleGroup('field-rating-book', isBook || isAudio);
}

function toggleGroup(cls, show) {
  document.querySelectorAll('.' + cls).forEach(el => {
    el.classList.toggle('hidden', !show);
  });
}

function stripEditionTerms(rawTitle) {
  return rawTitle
    .replace(/\b(2-in-1|3-in-1|perfect edition|viz signature|deluxe|hardcover|paperback|omnibus|complete|box set|vol\.?\s*\d+)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function debouncedSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(triggerSearch, 350);
}

async function triggerSearch() {
  const rawQuery = document.getElementById('title').value.trim();
  const listEl = document.getElementById('autocomplete');
  if (rawQuery.length < 2) {
    listEl.style.display = 'none';
    return;
  }
  const fmt = document.getElementById('format').value;
  const cleanQuery = stripEditionTerms(rawQuery);
  listEl.innerHTML = '<div style="padding:10px; color:var(--muted); font-size:0.85rem;">Searching across databases...</div>';
  listEl.style.display = 'block';

  const results = [];

  try {
    if (fmt === 'Manga' || fmt === 'Graphic Novel' || fmt === 'Anime') {
      const type = fmt === 'Anime' ? 'ANIME' : 'MANGA';
      const anilistQuery = `
        query ($search: String, $type: MediaType) {
          Page(perPage: 6) {
            media(search: $search, type: $type) {
              id idMal title { romaji english } startDate { year }
              volumes chapters averageScore coverImage { large medium }
            }
          }
        }`;
      const [alRes, jikanRes, gbRes] = await Promise.allSettled([
        fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: anilistQuery, variables: { search: cleanQuery, type } })
        }).then(r => r.ok ? r.json() : Promise.reject(r.status)),
        fetch(`https://api.jikan.moe/v4/${type.toLowerCase()}?q=${encodeURIComponent(cleanQuery)}&limit=5`).then(r => r.ok ? r.json() : Promise.reject(r.status)),
        fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(rawQuery)}&langRestrict=en&maxResults=5`).then(r => r.ok ? r.json() : Promise.reject(r.status))
      ]);

      if (alRes.status === 'fulfilled' && alRes.value?.data?.Page?.media) {
        alRes.value.data.Page.media.forEach(m => {
          results.push({
            source: 'AniList',
            title: m.title.english || m.title.romaji,
            year: m.startDate?.year || '',
            volumes: m.volumes || 0,
            chapters: m.chapters || 0,
            anilistScore: m.averageScore ? m.averageScore + '%' : '',
            anilistId: m.id,
            malId: m.idMal || '',
            poster: m.coverImage?.large || m.coverImage?.medium || ''
          });
        });
      }

      if (jikanRes.status === 'fulfilled' && jikanRes.value?.data) {
        jikanRes.value.data.forEach(m => {
          results.push({
            source: 'MAL',
            title: m.title_english || m.title,
            year: m.year || (m.published?.prop?.from?.year || ''),
            volumes: m.volumes || 0,
            chapters: m.chapters || 0,
            malScore: m.score ? String(m.score) : '',
            malId: m.mal_id,
            poster: m.images?.jpg?.image_url || ''
          });
        });
      }

      if (gbRes.status === 'fulfilled' && gbRes.value?.items) {
        gbRes.value.items.forEach(item => {
          const info = item.volumeInfo || {};
          const isbnObj = (info.industryIdentifiers || []).find(i => i.type === 'ISBN_13') || (info.industryIdentifiers || [])[0];
          results.push({
            source: 'Edition/Book',
            title: info.title,
            year: (info.publishedDate || '').slice(0, 4),
            pages: info.pageCount || 0,
            publisher: info.publisher || '',
            isbn: isbnObj ? isbnObj.identifier : '',
            poster: info.imageLinks?.thumbnail?.replace('http:', 'https:') || ''
          });
        });
      }
    } else if (fmt === 'Book' || fmt === 'Audiobook') {
      const [gbRes, olRes] = await Promise.allSettled([
        fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(rawQuery)}&langRestrict=en&maxResults=8`).then(r => r.ok ? r.json() : Promise.reject(r.status)),
        fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(cleanQuery)}&limit=8`).then(r => r.ok ? r.json() : Promise.reject(r.status))
      ]);

      if (gbRes.status === 'fulfilled' && gbRes.value?.items) {
        gbRes.value.items.forEach(item => {
          const info = item.volumeInfo || {};
          const isbnObj = (info.industryIdentifiers || []).find(i => i.type === 'ISBN_13') || (info.industryIdentifiers || [])[0];
          results.push({
            source: 'Google Books',
            title: info.title,
            year: (info.publishedDate || '').slice(0, 4),
            pages: info.pageCount || 0,
            publisher: info.publisher || '',
            isbn: isbnObj ? isbnObj.identifier : '',
            bookScore: info.averageRating ? String(info.averageRating) : '',
            poster: info.imageLinks?.thumbnail?.replace('http:', 'https:') || ''
          });
        });
      }

      if (olRes.status === 'fulfilled' && olRes.value?.docs) {
        olRes.value.docs.filter(doc => !doc.language || !doc.language.length || doc.language.some(l => /^(eng|en)$/i.test(String(l)))).slice(0, 5).forEach(doc => {
          const isbn = doc.isbn ? doc.isbn[0] : '';
          results.push({
            source: 'Open Library',
            title: doc.title,
            year: doc.first_publish_year || '',
            pages: doc.number_of_pages_median || 0,
            publisher: doc.publisher ? doc.publisher[0] : '',
            isbn,
            bookScore: doc.ratings_average ? doc.ratings_average.toFixed(2) : '',
            poster: isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg` : ''
          });
        });
      }
    } else {
      const omdbKey = (localStorage.getItem('omdb_key') || '').trim();
      const [omdbRes, tvmRes] = await Promise.allSettled([
        omdbKey
          ? fetch(`https://www.omdbapi.com/?s=${encodeURIComponent(cleanQuery)}&apikey=${encodeURIComponent(omdbKey)}`).then(r => r.ok ? r.json() : Promise.reject(r.status))
          : Promise.resolve({ Search: [] }),
        fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanQuery)}`).then(r => r.ok ? r.json() : Promise.reject(r.status))
      ]);

      if (omdbRes.status === 'fulfilled' && omdbRes.value?.Search) {
        omdbRes.value.Search.slice(0, 6).forEach(m => {
          results.push({
            source: 'IMDb',
            title: m.Title,
            year: m.Year,
            imdbId: m.imdbID,
            poster: m.Poster !== 'N/A' ? m.Poster : ''
          });
        });
      }
      if (tvmRes.status === 'fulfilled' && Array.isArray(tvmRes.value)) {
        tvmRes.value.slice(0, 4).forEach(s => {
          const show = s.show;
          results.push({
            source: 'TVMaze',
            title: show.name,
            year: (show.premiered || '').slice(0, 4),
            runtime: show.averageRuntime || 0,
            imdbId: show.externals?.imdb || '',
            poster: show.image?.medium || ''
          });
        });
      }
    }
  } catch (e) {}

  if (!results.length) {
    listEl.innerHTML = '<div style="padding:10px; color:var(--muted); font-size:0.85rem;">No direct matches found. You can enter details manually.</div>';
    return;
  }

  listEl.innerHTML = '';
  results.forEach(item => {
    const div = document.createElement('div');
    div.className = 'autocomplete-item';
    const extra = [
      item.year,
      item.volumes ? `${item.volumes} vols` : '',
      item.chapters ? `${item.chapters} ch` : '',
      item.pages ? `${item.pages} pp` : '',
      item.publisher
    ].filter(Boolean).join(' • ');

    div.innerHTML = `
      <img src="${item.poster || ''}" onerror="this.style.visibility='hidden'" />
      <div>
        <div style="font-weight:600; font-size:0.9rem;">${item.title}</div>
        <div class="ac-meta"><span class="ac-badge">${item.source}</span>${extra}</div>
      </div>`;
    div.onclick = () => selectSearchResult(item);
    listEl.appendChild(div);
  });
}

async function selectSearchResult(item) {
  document.getElementById('autocomplete').style.display = 'none';
  document.getElementById('title').value = item.title;
  if (item.year) document.getElementById('year').value = item.year;
  if (item.poster) document.getElementById('posterUrl').value = item.poster;
  if (item.malScore) document.getElementById('malScore').value = item.malScore;
  if (item.anilistScore) document.getElementById('anilistScore').value = item.anilistScore;
  if (item.bookScore) document.getElementById('bookScore').value = item.bookScore;
  if (item.pages) document.getElementById('pages').value = item.pages;
  if (item.runtime) document.getElementById('runtime').value = item.runtime;
  if (item.isbn) document.getElementById('isbn').value = item.isbn;

  if (item.publisher) {
    const pubSel = document.getElementById('publisher');
    const matched = Array.from(pubSel.options).find(o => item.publisher.toLowerCase().includes(o.value.toLowerCase()) && o.value !== '');
    if (matched) pubSel.value = matched.value;
  }

  baseSeriesData = {
    volumes: item.volumes || 0,
    chapters: item.chapters || 0,
    pagesPerVol: item.pages || 200,
    malId: item.malId || '',
    anilistId: item.anilistId || '',
    imdbId: item.imdbId || ''
  };

  if (item.imdbId) {
    try {
      const detail = await fetch(`https://www.omdbapi.com/?i=${item.imdbId}&apikey=${encodeURIComponent(localStorage.getItem('omdb_key') || '')}`).then(r => r.ok ? r.json() : Promise.reject(r.status));
      if (detail.imdbRating && detail.imdbRating !== 'N/A') document.getElementById('imdbScore').value = detail.imdbRating;
      const rt = (detail.Ratings || []).find(r => r.Source === 'Rotten Tomatoes');
      if (rt) document.getElementById('rtScore').value = rt.Value;
      if (detail.Runtime && detail.Runtime !== 'N/A') document.getElementById('runtime').value = parseInt(detail.Runtime) || '';
    } catch (e) {}
  }

  const fmt = document.getElementById('format').value;
  if ((fmt === 'Manga' || fmt === 'Anime') && (!item.malScore || !item.anilistScore)) {
    const cleanTitle = stripEditionTerms(item.title);
    try {
      const jRes = await fetch(`https://api.jikan.moe/v4/${fmt.toLowerCase()}?q=${encodeURIComponent(cleanTitle)}&limit=1`).then(r => r.ok ? r.json() : Promise.reject(r.status));
      if (jRes.data?.[0]) {
        const m = jRes.data[0];
        if (!document.getElementById('malScore').value && m.score) document.getElementById('malScore').value = m.score;
        if (!baseSeriesData.volumes && m.volumes) baseSeriesData.volumes = m.volumes;
        if (!baseSeriesData.chapters && m.chapters) baseSeriesData.chapters = m.chapters;
      }
    } catch (e) {}
  }

  applyEditionScaling();
  if (fmt === 'Manga' || fmt === 'Book' || fmt === 'Graphic Novel') {
    fetchEditionDetails();
  }
}

function applyEditionScaling() {
  const edition = document.getElementById('edition').value;
  let factor = 1;
  if (edition.includes('2-in-1') || edition.includes('VIZ Signature')) factor = 2;
  if (edition.includes('3-in-1') || edition.includes('Deluxe')) factor = 3;

  if (baseSeriesData.volumes > 0) {
    const scaledVols = Math.ceil(baseSeriesData.volumes / factor);
    document.getElementById('volTotal').value = scaledVols;
  }
  if (baseSeriesData.chapters > 0) {
    document.getElementById('chapTotal').value = baseSeriesData.chapters;
  }
  syncChapterEstimate();
}

function syncChapterEstimate() {
  const volCur = parseInt(document.getElementById('volCurrent').value) || 0;
  const volTot = parseInt(document.getElementById('volTotal').value) || 0;
  const chapTot = parseInt(document.getElementById('chapTotal').value) || baseSeriesData.chapters || 0;
  if (volCur > 0 && volTot > 0 && chapTot > 0) {
    const chapsPerVol = Math.round(chapTot / volTot);
    document.getElementById('chapStart').value = (volCur - 1) * chapsPerVol + 1;
    document.getElementById('chapEnd').value = Math.min(chapTot, volCur * chapsPerVol);
  }
}

function onEditionOrPublisherChange() {
  applyEditionScaling();
  fetchEditionDetails();
}

async function fetchEditionDetails() {
  const title = stripEditionTerms(document.getElementById('title').value.trim());
  if (!title) return;
  const edition = document.getElementById('edition').value;
  const publisher = document.getElementById('publisher').value;
  const vol = document.getElementById('volCurrent').value || '1';

  const edKeyword = edition === 'Single Volume' ? '' : edition.replace(/\(.*?\)/g, '').trim();
  const query = `${title} ${edKeyword} Vol ${vol} ${publisher}`.trim();

  try {
    const gb = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=3`).then(r => r.ok ? r.json() : Promise.reject(r.status));
    const match = gb.items?.[0]?.volumeInfo;
    if (match) {
      if (match.pageCount) document.getElementById('pages').value = match.pageCount;
      const isbnObj = (match.industryIdentifiers || []).find(i => i.type === 'ISBN_13') || (match.industryIdentifiers || [])[0];
      if (isbnObj) {
        document.getElementById('isbn').value = isbnObj.identifier;
        if (match.imageLinks?.thumbnail) {
          document.getElementById('posterUrl').value = match.imageLinks.thumbnail.replace('http:', 'https:');
        } else {
          document.getElementById('posterUrl').value = `https://covers.openlibrary.org/b/isbn/${isbnObj.identifier}-L.jpg`;
        }
      }
    }
  } catch (e) {}
}

async function lookupISBN() {
  const isbn = document.getElementById('isbn').value.replace(/[^0-9X]/gi, '');
  if (!isbn) return;
  try {
    const gb = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`).then(r => r.ok ? r.json() : Promise.reject(r.status));
    const info = gb.items?.[0]?.volumeInfo;
    if (info) {
      if (info.pageCount) document.getElementById('pages').value = info.pageCount;
      if (info.publisher) {
        const pubSel = document.getElementById('publisher');
        const matched = Array.from(pubSel.options).find(o => info.publisher.toLowerCase().includes(o.value.toLowerCase()) && o.value !== '');
        if (matched) pubSel.value = matched.value;
      }
    }
    if (info?.imageLinks?.thumbnail) {
      document.getElementById('posterUrl').value = info.imageLinks.thumbnail.replace('http:', 'https:');
    } else {
      document.getElementById('posterUrl').value = `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg`;
    }
  } catch (e) {}
}

function saveEntry() {
  const title = document.getElementById('title').value.trim();
  if (!title) return alert('Please enter a title.');

  const entry = {
    id: Date.now(),
    format: document.getElementById('format').value,
    status: document.getElementById('status').value,
    title,
    year: document.getElementById('year').value.trim(),
    loggedMonth: document.getElementById('loggedMonth').value,
    edition: document.getElementById('edition').value,
    publisher: document.getElementById('publisher').value,
    isbn: document.getElementById('isbn').value.trim(),
    volCurrent: parseInt(document.getElementById('volCurrent').value) || 0,
    volTotal: parseInt(document.getElementById('volTotal').value) || 0,
    chapStart: parseInt(document.getElementById('chapStart').value) || 0,
    chapEnd: parseInt(document.getElementById('chapEnd').value) || 0,
    chapTotal: parseInt(document.getElementById('chapTotal').value) || 0,
    epCurrent: parseInt(document.getElementById('epCurrent').value) || 0,
    epTotal: parseInt(document.getElementById('epTotal').value) || 0,
    pages: parseInt(document.getElementById('pages').value) || 0,
    runtime: parseInt(document.getElementById('runtime').value) || 0,
    imdbScore: document.getElementById('imdbScore').value.trim(),
    rtScore: document.getElementById('rtScore').value.trim(),
    malScore: document.getElementById('malScore').value.trim(),
    anilistScore: document.getElementById('anilistScore').value.trim(),
    bookScore: document.getElementById('bookScore').value.trim(),
    posterUrl: document.getElementById('posterUrl').value.trim(),
    notes: document.getElementById('notes').value.trim(),
    imdbId: baseSeriesData.imdbId || ''
  };

  entries.unshift(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  updateCounts();
  renderRecent();
  clearForm();
}

function clearForm() {
  ['title','year','isbn','volCurrent','volTotal','chapStart','chapEnd','chapTotal','epCurrent','epTotal','pages','runtime','imdbScore','rtScore','malScore','anilistScore','bookScore','posterUrl','notes'].forEach(id => {
    document.getElementById(id).value = '';
  });
  baseSeriesData = { volumes: 0, chapters: 0, pagesPerVol: 200, malId: '', anilistId: '', imdbId: '' };
}

function deleteEntry(id) {
  entries = entries.filter(e => e.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  updateCounts();
  renderRecent();
  renderLibrary();
}

function buildCardHTML(e) {
  const q = encodeURIComponent(stripEditionTerms(e.title));
  const isManga = e.format === 'Manga' || e.format === 'Graphic Novel';
  const isBook = e.format === 'Book';
  const isAudio = e.format === 'Audiobook';
  const isScreen = e.format === 'Movie' || e.format === 'TV Show';
  const isAnime = e.format === 'Anime';

  let badges = `<span class="pill">${e.format}</span><span class="pill">${e.status}</span>`;
  if (e.year) badges += `<span class="pill">${e.year}</span>`;
  if ((isManga || isBook) && e.edition) badges += `<span class="pill">${e.edition}</span>`;
  if ((isManga || isBook || isAudio) && e.publisher) badges += `<span class="pill pill-pub">${e.publisher}</span>`;
  if ((isManga || isBook) && e.pages) badges += `<span class="pill">${e.pages} pages</span>`;
  if ((isScreen || isAnime || isAudio) && e.runtime) badges += `<span class="pill">${e.runtime} mins</span>`;

  if (isManga && (e.volCurrent || e.volTotal)) {
    badges += `<span class="pill">Volume ${e.volCurrent}/${e.volTotal || '?'}</span>`;
  }
  if (isManga && (e.chapEnd || e.chapTotal)) {
    const range = e.chapStart && e.chapEnd ? `${e.chapStart}-${e.chapEnd}` : (e.chapEnd || '0');
    badges += `<span class="pill">Chapter ${range}/${e.chapTotal || '?'}</span>`;
  }
  if ((e.format === 'TV Show' || isAnime) && (e.epCurrent || e.epTotal)) {
    badges += `<span class="pill">Ep ${e.epCurrent}/${e.epTotal || '?'}</span>`;
  }

  let progressHTML = '';
  if (isManga && e.volTotal > 0) {
    const pct = Math.min(100, Math.round((e.volCurrent / e.volTotal) * 100));
    const rem = Math.max(0, e.volTotal - e.volCurrent);
    progressHTML = `
      <div class="progress-wrap">
        <div class="progress-label">
          <span>Volume ${e.volCurrent}/${e.volTotal} (${pct}%)</span>
          <span>${rem} remaining</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>`;
  }

  let ratingsHTML = '';
  if (isScreen) {
    const imdbUrl = e.imdbId ? `https://www.imdb.com/title/${e.imdbId}/` : `https://www.imdb.com/find/?q=${q}`;
    ratingsHTML += `<a class="rating-link" href="${imdbUrl}" target="_blank" rel="noopener">IMDb ${e.imdbScore || 'Lookup'} ↗</a>`;
    ratingsHTML += `<a class="rating-link" href="https://www.rottentomatoes.com/search?search=${q}" target="_blank" rel="noopener">RT ${e.rtScore || 'Lookup'} ↗</a>`;
  } else if (isManga || isAnime) {
    const typePath = isAnime ? 'anime' : 'manga';
    ratingsHTML += `<a class="rating-link" href="https://myanimelist.net/${typePath}.php?q=${q}" target="_blank" rel="noopener">MAL ${e.malScore || 'Lookup'} ↗</a>`;
    ratingsHTML += `<a class="rating-link" href="https://anilist.co/search/${typePath}?search=${q}" target="_blank" rel="noopener">AniList ${e.anilistScore || 'Lookup'} ↗</a>`;
  } else if (isBook || isAudio) {
    ratingsHTML += `<a class="rating-link" href="https://www.goodreads.com/search?q=${q}" target="_blank" rel="noopener">Goodreads ${e.bookScore || 'Lookup'} ↗</a>`;
    ratingsHTML += `<a class="rating-link" href="https://openlibrary.org/search?q=${q}" target="_blank" rel="noopener">OpenLibrary ↗</a>`;
  }

  return `
    <div class="media-card">
      <img class="media-poster" src="${e.posterUrl || ''}" alt="${e.title}" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2282%22 height=%22120%22><rect width=%22100%25%22 height=%22100%25%22 fill=%22%230f172a%22/></svg>'" />
      <div class="media-body">
        <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
          <div class="media-title">${e.title}</div>
          <button class="btn btn-danger btn-sm" onclick="deleteEntry(${e.id})">×</button>
        </div>
        <div class="media-sub">${badges}</div>
        ${progressHTML}
        ${e.notes ? `<div style="font-size:0.8rem; color:var(--muted); margin-top:4px;">${e.notes}</div>` : ''}
        <div class="ratings-row">${ratingsHTML}</div>
      </div>
    </div>`;
}

function renderRecent() {
  const container = document.getElementById('recent-list');
  const recent = entries.slice(0, 4);
  container.innerHTML = recent.length
    ? recent.map(buildCardHTML).join('')
    : '<div style="color:var(--muted); font-size:0.85rem;">No entries logged yet.</div>';
}

function renderLibrary() {
  const fmt = document.getElementById('filter-format').value;
  const st = document.getElementById('filter-status').value;
  const filtered = entries.filter(e => (fmt === 'ALL' || e.format === fmt) && (st === 'ALL' || e.status === st));
  const container = document.getElementById('library-list');
  container.innerHTML = filtered.length
    ? filtered.map(buildCardHTML).join('')
    : '<div style="color:var(--muted); font-size:0.85rem;">No matching entries in Library.</div>';
}

function renderStats() {
  const completed = entries.filter(e => e.status === 'Completed');
  const totalPages = entries.reduce((sum, e) => sum + (e.pages || 0), 0);
  const totalMins = entries.reduce((sum, e) => sum + (e.runtime || 0), 0);
  const totalVols = entries.reduce((sum, e) => sum + (e.volCurrent || 0), 0);

  document.getElementById('stats-summary').innerHTML = `
    <div class="stat-box"><div class="stat-val">${entries.length}</div><div class="stat-lbl">Total Logged</div></div>
    <div class="stat-box"><div class="stat-val">${completed.length}</div><div class="stat-lbl">Completed</div></div>
    <div class="stat-box"><div class="stat-val">${totalVols}</div><div class="stat-lbl">Volumes Read</div></div>
    <div class="stat-box"><div class="stat-val">${totalPages.toLocaleString()}</div><div class="stat-lbl">Total Pages</div></div>
    <div class="stat-box"><div class="stat-val">${Math.round(totalMins / 60)}h</div><div class="stat-lbl">Logged Runtime</div></div>
  `;

  const counts = {};
  entries.forEach(e => { counts[e.format] = (counts[e.format] || 0) + 1; });
  document.getElementById('stats-formats').innerHTML = Object.entries(counts).map(([k, v]) =>
    `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border);"><span>${k}</span><strong>${v}</strong></div>`
  ).join('') || '<div style="color:var(--muted);">No data yet.</div>';
}

function updateCounts() {
  document.getElementById('lib-count').textContent = entries.length;
}

function exportCSV() {
  if (!entries.length) return;
  const headers = Object.keys(entries[0]);
  const rows = [headers.join(',')];
  entries.forEach(e => {
    rows.push(headers.map(h => `"${String(e[h] ?? '').replace(/"/g, '""')}"`).join(','));
  });
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'media_tracker_v31.csv';
  a.click();
}

function importCSV(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const lines = e.target.result.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return;
    const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, ''));
    for (let i = 1; i < lines.length; i++) {
      const vals = lines[i].match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g) || [];
      const obj = {};
      headers.forEach((h, idx) => {
        let v = (vals[idx] || '').replace(/^"|"$/g, '').replace(/""/g, '"');
        if (['id','volCurrent','volTotal','chapStart','chapEnd','chapTotal','epCurrent','epTotal','pages','runtime'].includes(h)) v = Number(v) || 0;
        obj[h] = v;
      });
      if (!obj.id) obj.id = Date.now() + i;
      entries.push(obj);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    updateCounts();
    renderRecent();
    renderLibrary();
  };
  reader.readAsText(file);
}

onFormatChange();
updateCounts();
renderRecent();
