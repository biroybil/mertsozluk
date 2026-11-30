function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MOCK_EKSI_CSS = `
  :root {
    --eksi-green: #81c14b;
    --eksi-green-dark: #5b942b;
    --bg: #ffffff;
    --surface: #f7f8fa;
    --text: #22252a;
    --muted: #6e7681;
    --border: #e5e8ec;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.58;
  }
  header#top-bar {
    position: sticky;
    top: 0;
    z-index: 20;
    background: #fff;
    border-bottom: 2px solid var(--eksi-green);
    padding: 0 20px;
  }
  .top-inner {
    max-width: 1220px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 54px;
    flex-wrap: wrap;
  }
  .brand {
    font-weight: 800;
    font-size: 1.2rem;
    color: var(--text);
    text-decoration: none;
    letter-spacing: -0.02em;
  }
  .brand span { color: var(--eksi-green-dark); }
  .mock-pill {
    font-size: 0.72rem;
    background: #eef7e6;
    color: #3c6e14;
    border: 1px solid #cce5b5;
    padding: 2px 8px;
    border-radius: 999px;
    margin-left: 8px;
    vertical-align: middle;
  }
  nav#sub-navigation ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  nav#sub-navigation a {
    display: inline-block;
    padding: 6px 10px;
    text-decoration: none;
    color: #444;
    font-size: 0.86rem;
    font-weight: 600;
    border-radius: 4px;
  }
  nav#sub-navigation a:hover,
  nav#sub-navigation a.active {
    background: #eff7e8;
    color: var(--eksi-green-dark);
  }
  #container {
    max-width: 1220px;
    margin: 0 auto;
    display: grid;
    grid-template-columns: 290px 1fr;
    gap: 28px;
    padding: 20px;
  }
  aside#index-section {
    border-right: 1px solid var(--border);
    padding-right: 16px;
  }
  aside#index-section h2 {
    margin: 0 0 12px;
    font-size: 0.95rem;
    text-transform: lowercase;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  ul.topic-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  ul.topic-list li {
    border-bottom: 1px solid #f0f2f5;
  }
  ul.topic-list li a {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    padding: 9px 6px;
    text-decoration: none;
    color: #2b2f36;
    font-size: 0.88rem;
    border-radius: 4px;
  }
  ul.topic-list li a:hover,
  ul.topic-list li a.active-topic {
    background: var(--surface);
    color: #000;
  }
  ul.topic-list li a small {
    color: var(--muted);
    font-size: 0.78rem;
    flex-shrink: 0;
  }
  main#content-body {
    min-width: 0;
    max-width: 780px;
  }
  h1#title {
    margin: 0 0 18px;
    font-size: 1.45rem;
    line-height: 1.3;
  }
  h1#title a {
    color: var(--text);
    text-decoration: none;
  }
  h1#title a:hover {
    color: var(--eksi-green-dark);
  }
  .single-entry-banner {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 12px;
    margin-bottom: 16px;
    font-size: 0.85rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .single-entry-banner a {
    color: var(--eksi-green-dark);
    font-weight: 600;
    text-decoration: none;
  }
  ul#entry-item-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  ul#entry-item-list li {
    padding: 16px 0 18px;
    border-bottom: 1px solid var(--border);
  }
  ul#entry-item-list li .content {
    font-size: 0.96rem;
    color: #1f2328;
    margin-bottom: 12px;
    white-space: pre-line;
  }
  ul#entry-item-list li footer {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 12px;
    font-size: 0.8rem;
  }
  a.entry-date {
    color: var(--muted);
    text-decoration: none;
  }
  a.entry-date:hover { text-decoration: underline; }
  a.entry-author {
    color: var(--eksi-green-dark);
    font-weight: 600;
    text-decoration: none;
    margin-left: 10px;
  }
  a.entry-author:hover { text-decoration: underline; }
  @media (max-width: 820px) {
    #container { grid-template-columns: 1fr; }
    aside#index-section { border-right: none; border-bottom: 1px solid var(--border); padding-bottom: 16px; padding-right: 0; }
  }
`;

function renderNav(channels, activeChannelSlug) {
  const items = channels
    .map((ch) => {
      const href = ch.slug === 'gundem' ? '/basliklar/gundem' : `/basliklar/kanal/${encodeURIComponent(ch.slug)}`;
      const cls = ch.slug === activeChannelSlug ? ' class="active"' : '';
      return `<li><a href="${href}" data-channel="${escapeHtml(ch.slug)}"${cls}>#${escapeHtml(ch.name.toLowerCase())}</a></li>`;
    })
    .join('\n');
  return `<nav id="sub-navigation" aria-label="Kanallar"><ul>${items}</ul></nav>`;
}

function renderSidebar(channelObj, sidebarTopics, activeTopicId) {
  const items = sidebarTopics
    .map((t) => {
      const href = `/${encodeURIComponent(t.slug)}--${t.eksiTopicId}`;
      const cls = t.eksiTopicId === activeTopicId ? ' class="active-topic"' : '';
      return `<li><a href="${href}"${cls}>${escapeHtml(t.title)} <small>${t.entries.length}</small></a></li>`;
    })
    .join('\n');

  return `
    <aside id="index-section">
      <h2><span>${escapeHtml(channelObj.name)}</span> <small>${sidebarTopics.length} başlık</small></h2>
      <ul class="topic-list partial">
        ${items}
      </ul>
    </aside>
  `;
}

function renderEntriesList(entries) {
  const items = entries
    .map(
      (e) => `
      <li data-id="${e.entryId}" data-author="${escapeHtml(e.author)}" data-flags="share vote">
        <div class="content">${escapeHtml(e.content)}</div>
        <footer>
          <div class="info">
            <a class="entry-date permalink" href="/entry/${e.entryId}">${escapeHtml(e.date)}</a>
            <a class="entry-author" href="/biri/${encodeURIComponent(e.author)}">${escapeHtml(e.author)}</a>
          </div>
        </footer>
      </li>`
    )
    .join('\n');

  return `<ul id="entry-item-list">${items}</ul>`;
}

function renderTopicPage({ channels, activeChannel, sidebarTopics, topic, singleEntry = null }) {
  const topicHref = `/${encodeURIComponent(topic.slug)}--${topic.eksiTopicId}`;
  const entriesToRender = singleEntry ? [singleEntry] : topic.entries;
  const pageTitle = singleEntry
    ? `${topic.title} - #${singleEntry.entryId} - mock ekşi sözlük`
    : `${topic.title} - mock ekşi sözlük`;

  const bannerHtml = singleEntry
    ? `<div class="single-entry-banner">
         <span>Tekil entry görünümü (#${singleEntry.entryId})</span>
         <a href="${topicHref}">başlıktaki tüm entry'leri göster (${topic.entries.length}) →</a>
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(pageTitle)}</title>
  <style>${MOCK_EKSI_CSS}</style>
</head>
<body>
  <header id="top-bar">
    <div class="top-inner">
      <div>
        <a class="brand" href="/basliklar/gundem">ekşi<span>sözlük</span></a>
        <span class="mock-pill">mock yerel sunucu (:4000)</span>
      </div>
      ${renderNav(channels, activeChannel.slug)}
    </div>
  </header>
  <div id="container">
    ${renderSidebar(activeChannel, sidebarTopics, topic.eksiTopicId)}
    <main id="content-body">
      <div id="topic">
        <h1 id="title" data-title="${escapeHtml(topic.title)}" data-id="${topic.eksiTopicId}" data-slug="${escapeHtml(topic.slug)}">
          <a href="${topicHref}"><span itemprop="name">${escapeHtml(topic.title)}</span></a>
        </h1>
        ${bannerHtml}
        ${renderEntriesList(entriesToRender)}
      </div>
    </main>
  </div>
</body>
</html>`;
}

function renderPersonalPage({ channels, heading, bodyText }) {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)} - mock ekşi sözlük</title>
  <style>${MOCK_EKSI_CSS}</style>
</head>
<body>
  <header id="top-bar">
    <div class="top-inner">
      <div>
        <a class="brand" href="/basliklar/gundem">ekşi<span>sözlük</span></a>
        <span class="mock-pill">mock yerel sunucu (:4000)</span>
      </div>
      ${renderNav(channels, '')}
    </div>
  </header>
  <div id="container">
    <aside id="index-section"><h2>kişisel alan</h2></aside>
    <main id="content-body">
      <h2>${escapeHtml(heading)}</h2>
      <p>${escapeHtml(bodyText)}</p>
    </main>
  </div>
</body>
</html>`;
}

module.exports = {
  renderTopicPage,
  renderPersonalPage
};
