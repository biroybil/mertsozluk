const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM, VirtualConsole } = require('jsdom');

const { runMigrations } = require('../server/db/migrate');
const { closePool } = require('../server/db/pool');
const { createApp } = require('../server/app');
const { syncChannel } = require('../server/services/topicService');
const { startMockEksiServer } = require('../mock-eksi/server');
const config = require('../server/config');

function waitTick(ms = 40) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(fn, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await waitTick(25);
  }
  throw new Error('DOM koşulu zaman aşımına uğradı.');
}

describe('FAZ 3 — V&V Kapısı 3: Web Arayüzü, Akıllı Arama, Okuyucu ve window.open Doğrulaması', () => {
  let mockEksi = null;
  let apiServer = null;
  let apiUrl = '';
  let mockEksiUrl = '';
  let dom = null;
  const consoleErrors = [];
  const httpStatuses = [];

  before(async () => {
    await runMigrations({ silent: true });
    mockEksi = await startMockEksiServer(0);
    mockEksiUrl = `http://127.0.0.1:${mockEksi.port}`;

    // Veritabanında tüm kanalların hazır olmasını sağla
    for (const ch of config.channels) {
      await syncChannel(ch.slug, { baseUrl: mockEksiUrl });
    }

    const app = createApp({ eksiBaseUrl: mockEksiUrl });
    await new Promise((resolve) => {
      apiServer = app.listen(0, () => {
        apiUrl = `http://127.0.0.1:${apiServer.address().port}`;
        resolve();
      });
    });

    // Gerçek HTML ve JS varlıklarını sunucudan çek
    const indexRes = await fetch(`${apiUrl}/`);
    httpStatuses.push({ url: '/', status: indexRes.status });
    const indexHtml = await indexRes.text();

    const cssRes = await fetch(`${apiUrl}/styles.css`);
    httpStatuses.push({ url: '/styles.css', status: cssRes.status });

    const jsRes = await fetch(`${apiUrl}/app.js`);
    httpStatuses.push({ url: '/app.js', status: jsRes.status });
    const appJsCode = await jsRes.text();

    const favRes = await fetch(`${apiUrl}/favicon.ico`);
    httpStatuses.push({ url: '/favicon.ico', status: favRes.status });

    const virtualConsole = new VirtualConsole();
    virtualConsole.on('error', (...args) => {
      consoleErrors.push(args.map(String).join(' '));
    });
    virtualConsole.on('jsdomError', (err) => {
      consoleErrors.push(err.message || String(err));
    });

    // app.js etiketini çıkartıp kontrollü olarak çalıştıracağız (fetch + window.open sarmalayıcısı ile)
    const htmlWithoutExternalScript = indexHtml.replace('<script src="./app.js"></script>', '');

    dom = new JSDOM(htmlWithoutExternalScript, {
      url: `${apiUrl}/`,
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole
    });

    const { window } = dom;
    window.__SUZGEC_NO_DEBOUNCE = true;
    Object.defineProperty(window, 'screen', {
      value: { availWidth: 1920, availHeight: 1080 },
      configurable: true
    });

    window.addEventListener('error', (ev) => {
      consoleErrors.push(ev.message || 'window.error');
    });

    // Göreli URL'leri gerçek Express sunucusuna yönlendiren fetch ve 404 izleyicisi
    window.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' && input.startsWith('/')
        ? `${apiUrl}${input}`
        : input;
      const res = await fetch(urlStr, init);
      httpStatuses.push({ url: String(urlStr), status: res.status });
      return res;
    };

    // window.open casusu (senkron çağrı ve otomatik kapanma kanıtı için)
    window.__openCalls = [];
    window.open = (url, target, features) => {
      const fakePopup = {
        url,
        target,
        features,
        closed: false,
        closeCalls: 0,
        close() {
          this.closed = true;
          this.closeCalls += 1;
        }
      };
      window.__openCalls.push(fakePopup);
      return fakePopup;
    };

    window.eval(appJsCode);
    await window.__suzgecApp.ready;
  });

  after(async () => {
    if (dom) {
      dom.window.close();
    }
    if (apiServer) {
      await new Promise((r) => apiServer.close(r));
    }
    if (mockEksi?.server) {
      await new Promise((r) => mockEksi.server.close(r));
    }
    await closePool();
  });

  describe('Verification (Doğrulama — Sıfır Konsol Hatası, Sıfır 404, Durum Rozeti ve Ana Akış)', () => {
    it('Tüm statik dosyalar ve API çağrıları sıfır 404 ve sıfır JS konsol hatasıyla yüklenmeli', () => {
      assert.deepEqual(consoleErrors, [], 'Konsolda hiçbir JS hatası olmamalı');
      const any404 = httpStatuses.filter((s) => s.status === 404);
      assert.deepEqual(any404, [], 'Hiçbir HTTP 404 yanıtı olmamalı');
      assert.ok(httpStatuses.some((s) => s.url === '/' && s.status === 200));
      assert.ok(httpStatuses.some((s) => s.url === '/styles.css' && s.status === 200));
      assert.ok(httpStatuses.some((s) => s.url === '/app.js' && s.status === 200));
    });

    it('Üst barda aktif karar motoru rozeti, 9 kanal butonu ve Gündem akışında yüksek yoğunluklu kartlar görünmeli', () => {
      const { document } = dom.window;
      const badgeText = document.getElementById('classifier-badge-text').textContent;
      assert.match(badgeText, /Karar Motoru:\s*(Gemini AI|Jev System-1|Mock \(Yerel\))/);

      const channelBtns = document.querySelectorAll('#channel-list .channel-btn');
      assert.equal(channelBtns.length, 9, '9 kanal butonu render edilmeli');
      assert.equal(
        document.querySelector('#channel-list .channel-btn.active').dataset.channel,
        'gundem',
        'Varsayılan aktif kanal Gündem olmalı'
      );

      const cards = document.querySelectorAll('#feed-list .topic-card');
      assert.ok(cards.length >= 3, 'Gündem akışında yüksek yoğunluklu başlık kartları görünmeli');
      assert.match(cards[0].textContent, /Bilgi %\d+/, 'Başlık kartında açmadan önce kategori oranı görünmeli');
    });
  });

  describe('Validation (Geçerleme — Aşağı Ok, İkili Tıklama, Okuyucu Filtreleri ve Focus Popup Kapatma)', () => {
    it('3+ yüksek sonuçta ("mimari") Enter araması aşağı oku gizlemeli ve yalnızca yüksek yoğunlukluları listelemeli', async () => {
      const { document, __suzgecApp } = dom.window;
      await __suzgecApp.runFullSearch('mimari');

      const searchView = document.getElementById('search-view');
      const lowSection = document.getElementById('search-low-section');
      const highCards = document.querySelectorAll('#search-high-list .topic-card');

      assert.equal(searchView.classList.contains('hidden'), false);
      assert.ok(highCards.length >= 3, '3+ yüksek yoğunluklu başlık kartı listelenmeli');
      assert.equal(lowSection.classList.contains('hidden'), true, '3+ yüksek sonuçta aşağı ok bölümü gizli olmalı');
    });

    it('0–2 yüksek sonuçta ("enflasyon" & "trafik") aşağı ok varsayılan kapalı gelmeli, tıklayınca açılmalı', async () => {
      const { document, __suzgecApp } = dom.window;

      // 1 yüksek sonuç ("enflasyon")
      await __suzgecApp.runFullSearch('enflasyon');
      const lowSection = document.getElementById('search-low-section');
      const toggleBtn = document.getElementById('toggle-low-density-btn');
      const lowList = document.getElementById('search-low-list');

      assert.equal(lowSection.classList.contains('hidden'), false, 'Aşağı ok bölümü görünür olmalı');
      assert.equal(lowList.classList.contains('hidden'), true, 'Düşük yoğunluklu liste varsayılan olarak KAPALI olmalı');
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
      assert.match(toggleBtn.textContent, /^Diğer türlerden \d+ başlığı göster ⌄$/);

      // Aşağı oka tıkla -> liste açılmalı
      toggleBtn.click();
      assert.equal(lowList.classList.contains('hidden'), false, 'Tıklama sonrası düşük yoğunluklu başlıklar açılmalı');
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
      assert.ok(lowList.querySelectorAll('.low-topic-item').length >= 3);

      // 0 yüksek sonuç ("trafik")
      await __suzgecApp.runFullSearch('trafik');
      assert.equal(document.querySelectorAll('#search-high-list .topic-card').length, 0);
      assert.equal(lowSection.classList.contains('hidden'), false);
      assert.equal(lowList.classList.contains('hidden'), true, 'Yeni aramada yine varsayılan kapalı başlamalı');
      toggleBtn.click();
      assert.equal(lowList.classList.contains('hidden'), false);
    });

    it('Düşük yoğunluklu başlığa (hem aşağı ok listesinden hem dropdown içinden) tıklanınca okuyucu AÇILMAMALI, senkron window.open çağrılmalı ve focus olayında otomatik kapanmalı', async () => {
      const { window } = dom;
      const { document, __suzgecApp } = window;
      window.__openCalls.length = 0;

      // A) Aşağı ok listesindeki düşük yoğunluklu başlığa tıkla
      const lowItem = document.querySelector('#search-low-list .low-topic-item');
      assert.ok(lowItem, 'Açık listede düşük yoğunluklu başlık bulunmalı');
      lowItem.click(); // SENKRON tıklama — await olmadan hemen kontrol et!

      const readerView = document.getElementById('reader-view');
      assert.equal(readerView.classList.contains('hidden'), true, 'Düşük yoğunluklu başlıkta okuyucu ASLA açılmamalı');
      assert.equal(window.__openCalls.length, 1, 'Tıklama anında senkron olarak window.open çağrılmalı');

      const popup1 = window.__openCalls[0];
      assert.equal(popup1.target, 'eksiPencere', 'Pencere adı sabit "eksiPencere" olmalı');
      assert.match(popup1.features, /width=960,height=720,left=480,top=180,popup=yes/);
      assert.equal(popup1.closed, false);

      // Focus olayıyla otomatik kapanma kontrolü (80ms koruma penceresi sonrası)
      await waitTick(110);
      window.dispatchEvent(new window.Event('focus'));
      assert.equal(popup1.closed, true, 'Ana pencereye focus olunca eksiPopup.close() tetiklenmeli');
      assert.equal(popup1.closeCalls, 1);

      // B) Anlık dropdown içindeki düşük yoğunluklu başlığa tıkla
      await __suzgecApp.runDropdownSearch('enflasyon');
      const dropdownLow = document.querySelector('#search-dropdown .dropdown-item[data-density="low"]');
      assert.ok(dropdownLow, 'Dropdown içinde düşük yoğunluklu başlık satırı olmalı');
      dropdownLow.click();

      assert.equal(readerView.classList.contains('hidden'), true, 'Dropdown düşük başlıkta okuyucu ASLA açılmamalı');
      assert.equal(window.__openCalls.length, 2);
      assert.equal(window.__openCalls[1].target, 'eksiPencere');

      await waitTick(110);
      window.dispatchEvent(new window.Event('focus'));
      assert.equal(window.__openCalls[1].closed, true);
    });

    it('Yüksek yoğunluklu başlığa tıklanınca site içi okuyucu açılmalı; çoklu filtreler, soluk gösterim ve Ekşi butonları çalışmalı', async () => {
      const { window } = dom;
      const { document, __suzgecApp } = window;
      window.__openCalls.length = 0;

      await __suzgecApp.openReader(78101); // mikroservis mimari tasarım kalıpları (7 bilgi, 1 mizah)
      const readerView = document.getElementById('reader-view');
      assert.equal(readerView.classList.contains('hidden'), false, 'Yüksek yoğunluklu başlıkta okuyucu açılmalı');

      const initialEntries = document.querySelectorAll('#reader-entries-list .entry-card');
      assert.equal(initialEntries.length, 8);

      // Sadece "mizah" kategorisini seç
      const mizahChip = document.querySelector('#category-chips .cat-chip[data-category="mizah"]');
      mizahChip.click();
      await waitForCondition(
        () => document.querySelectorAll('#reader-entries-list .entry-card').length === 1
      );
      assert.equal(document.querySelectorAll('#reader-entries-list .entry-card').length, 1);

      // "Elenenleri soluk göster" seçeneğini aç -> tüm 8 entry görünmeli ve 7'si .is-faded olmalı
      const fadedCheckbox = document.getElementById('show-faded-checkbox');
      fadedCheckbox.checked = true;
      fadedCheckbox.dispatchEvent(new window.Event('change', { bubbles: true }));
      await waitForCondition(
        () => document.querySelectorAll('#reader-entries-list .entry-card').length === 8
      );
      assert.equal(document.querySelectorAll('#reader-entries-list .entry-card.is-faded').length, 7);

      // "Başlığı Ekşi'de Aç ↗" ve "Yoruma Git / İşlem Yap ↗" butonları "eksiPencere" açmalı
      document.getElementById('open-topic-eksi-btn').click();
      assert.equal(window.__openCalls.length, 1);
      assert.equal(window.__openCalls[0].target, 'eksiPencere');
      assert.match(window.__openCalls[0].url, /--78101$/);

      const entryActionBtn = document.querySelector('#reader-entries-list .btn-entry-action');
      entryActionBtn.click();
      assert.equal(window.__openCalls.length, 2);
      assert.equal(window.__openCalls[1].target, 'eksiPencere');
      assert.match(window.__openCalls[1].url, /\/entry\/\d+$/);

      // Konsol hala tertemiz olmalı
      assert.deepEqual(consoleErrors, []);
      assert.deepEqual(httpStatuses.filter((s) => s.status === 404), []);
    });
  });
});
