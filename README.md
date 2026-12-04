# Mert Sözlük — Ekşi Sözlük için Jev / System-1 İnce Karar Katmanı

> *Dersteki konu dağılımı tablosunda yer alan **"Ali Sözlük" (Ekşi Sözlük Kürasyonu)** projesinin canlı ürünüdür.*

**Mert Sözlük**, Ekşi Sözlük'e yeni entry eklenmeden; mevcut Ekşi Sözlük başlık ve entry'lerini **serbest metin üretmeyen, sabit 4 adaylı bir System-1 karar katmanından** geçirerek yalnızca bilgi ve geliştirici yoğunluğu yüksek içerikleri sunan niyet odaklı bir kürasyon web uygulaması ve pasif Chrome/Edge eklentisidir.

- **Canlı Ürün (Render.com):** https://mert-sozluk.onrender.com
- **GitHub Deposu:** https://github.com/biroybil/mertsozluk
- **Chrome/Edge Eklentisi (v1.5.0 — Tek Tık İndirme):** [mert-sozluk-eklenti.zip (GitHub Release)](https://github.com/biroybil/mertsozluk/releases/latest/download/mert-sozluk-eklenti.zip)
- **Demo Videosu:** [Mert Sözlük Canlı Demo Kaydı (MP4 — GitHub Release)](https://github.com/biroybil/mertsozluk/releases/download/ve1.0.0/Ekran.Kaydi.2026-12-04.135116.mp4)

---

## Temel Yetenekler (v1.5.0)

- **Yalnızca Kürasyon (Yeni Entry Eklenmez):** Yeni içerik ekleme/paylaşma formu bulunmaz; yalnızca Ekşi Sözlük entry'lerini sabit aday havuzuyla sınıflandırır ve filtrelenmiş okuma deneyimi sunar.
- **Sabit 4 Adaylı System-1 Karar Motoru:** `bilgi`, `mizah`, `ironi`, `yakinma` sabit sınıf havuzu + `1–10` katkı puanı + toplamı kesin `1.0000` olan 4'lü olasılık dağılımı (`temperature = 0.0`, `thinkingLevel = MINIMAL`, katı JSON Schema zorlamalı Strategy mimarisi).
- **Çoklu Sağlayıcı BYOK (Kendi API Anahtarını Getir):** Eklenti popup'ı üzerinden kullanıcılar isteğe bağlı olarak **Google Gemini (AI Studio)**, **Jev AI (System-1)**, **Groq**, **OpenAI** veya **Anthropic Claude** anahtarlarını girebilir. Anahtar önekinden sağlayıcı otomatik algılanır, SSRF korumalı bağlantı testi yapılır; anahtar yalnızca kullanıcının tarayıcısında tutulur, sunucuya veya veritabanına asla kaydedilmez ve web sayfasına sızdırılmaz (`web-bridge.js` yalnızca aktif motor adını paylaşır).
- **Canlı Gündem / DEBE / Başıboşlar + 27 Konu Kanalı (Hibrit Mimari):**
  - Eklenti sol sütundaki canlı **Gündem**, **DEBE** ve **Başıboşlar** akışlarını sıfır AI maliyetiyle anlık görüntü (`feed_snapshots`) olarak aktarır.
  - Aynı AI sınıflandırma çağrısı içinde başlıklar ekstra istek harcamadan Ekşi'nin **27 konu kanalına** (teknoloji, bilim, ekonomi, spor, tarih vb.) otomatik etiketlenir (`topic_channels`).
- **%50 Bilgi Yoğunluğu Eşiği & Akıllı İkili Yönlendirme:**
  - Bilgi oranı **≥ %50** olan başlıklar doğrudan Mert Sözlük'ün temiz okuyucusunda açılır: çoklu kategori **`VEYA` / `VE`** bağlaçları (`VE` modu seçilen tüm tonları ≥ %15 taşıyan melez entry'leri yakalar), minimum katkı puanı kaydırıcısı, elenenleri soluk gösterme ve her entry kartında inceleyen karar motoru etiketi.
  - Bilgi oranı **< %50** olan goygoy/mizah/yakınma ağırlıklı başlıklar okuyucuyu kirletmez; tıklandığında senkron `window.open("eksiPencere")` ile Ekşi Sözlük'te açılır ve odak Mert Sözlük'e döndüğünde otomatik kapanır.
- **# Entry No veya Ekşi Linki ile Anlık Karar Sorgulama:** Ziyaretçiler `#174829102` veya `https://eksisozluk.com/entry/174829102` yapıştırarak entry'nin System-1 karar kartını anında görebilir.
- **Akıllı Revizyon Takibi & Kendini İyileştiren Önbellek:**
  - Bir entry Ekşi Sözlük'te düzenlendiğinde değişim `< %15` ise **0 AI çağrısıyla** eski sürüm `entry_revisions` tablosuna arşivlenip metin güncellenir; `≥ %15` anlamlı değişiklikte yeniden sınıflandırılır.
  - Anlık kota/zaman aşımı nedeniyle yerel yedeğe (`mock`) düşen nadir entry'ler, gerçek AI müsait olduğunda başlık açıldığında tek seferliğine gerçek karar motoruna yükseltilir; gerçek motorla incelenmiş entry'ler bir daha asla tekrar okutulmaz.
- **Pasif Chrome/Edge Eklentisi (SponsorBlock Modeli):** `eksisozluk.com` sunucusuna arka planda **sıfır** HTTP isteği atar (sıfır IP engeli / Cloudflare uyumlu). Eklenti yüklü olmayan ziyaretçilere web üst çubuğunda rehberli **"Eklentiyi Kur"** akışı gösterilir; eklenti kurulunca bu düğme otomatik gizlenir.

---

## "Deneyime Katkısı Ne?" Değerlendirmesi

### 1. Sürtünme ve Problem
Ekşi Sözlük'te bilgi arayan bir kullanıcı, aynı başlık altında teknik veya analitik bir açıklama okumaya çalışırken onlarca tek satırlık goygoy, ironi, kişisel serzeniş ve konu dışı yakınma entry'si arasında kaybolur. Kullanıcının **karar yorgunluğu ve bağlam kaybı** yaşadığı iki temel an vardır:
1. **Sol sütun / arama anı:** Başlığa tıklamadan önce o başlığın gerçekten bilgilendirici mi yoksa sadece goygoy/tepki alanı mı olduğu anlaşılamaz.
2. **Başlık içi okuma anı:** Onlarca entry arasında *"şükela"* filtresi bile çoğu zaman komik veya tepkisel entry'leri üste taşır; konuyu geliştiren içeriği bulmak için kullanıcı her entry'yi tek tek okuyup zihninde elemek zorunda kalır.

### 2. Aday Havuzu ve Refleks
Mert Sözlük, klasik üretken yapay zekâ gibi serbest metin veya özet üretmez. Karar katmanı **sabit ve sınırlı 4 adaylı bir sınıflandırma havuzu** içinden deterministiğe yakın (`temperature = 0.0`, `thinkingLevel = MINIMAL`, katı JSON Schema) seçim yapar:

| Sabit Aday Sınıfı | Anlamı | Tetiklenen Hazır Aksiyon (Refleks) |
|---|---|---|
| `bilgi` | Somut veri, teknik açıklama, deneyim aktarımı, konuyu geliştiren katkı | Başlığın `info_ratio` oranını yükseltir; **≥ %50** ise temiz site içi okuyucuda önceliklendirir |
| `mizah` | Esprili, goygoy veya eğlence amaçlı entry | Varsayılan bilgi akışında ikincil plana alınır; kullanıcı isterse çiple açabilir |
| `ironi` | İğneleme, sarkazm, ters anlamlı eleştiri | Bilgi sınıfıyla karışmasını önler; "İroni" filtresinde ayrıştırılır |
| `yakinma` | Şikâyet, öfke, sitem veya kişisel serzeniş | Düşük yoğunluklu başlıkları okuyucudan izole edip Ekşi yüzen penceresine yönlendirir |

**Tetikleyici Kullanıcı Sinyalleri:**
- **Pasif gezinme sinyali (DOM yükleme / SPA geçişi):** Kullanıcı Ekşi Sözlük'te bir başlık, kanal akışı (Gündem/DEBE/Başıboşlar) veya `/entry/<id>` sayfası açtığında eklenti sayfa başına en fazla 25 entry ile tek toplu karar isteği tetikler; önbellekte olanlar için **0 AI çağrısı** harcar.
- **Arama & eşik sinyali:** Kullanıcı arama yaparken yüksek yoğunluklu (`≥ %50`) sonuç sayısı `≥ 3` ise goygoy başlıkları tamamen gizlenir; `0–2` arasıysa *"Diğer türlerden X başlığı göster ⌄"* kapalı çekmecesi sunulur.
- **Tıklama & odak (focus) sinyali:** Düşük yoğunluklu başlığa tıklama anında senkron yüzen Ekşi penceresi açılır; kullanıcı Mert Sözlük'e geri odaklandığında pencere otomatik kapanır ve görünüm tazelenir.
- **Revizyon fark sinyali:** Aynı `entry_id` için SHA-256 özeti değiştiğinde `< %15` yazım düzeltmesinde AI tetiklenmez; `≥ %15` anlamlı içerik değişiminde System-1 refleksi yeniden çalışır.

### 3. Deneyime Katkı (V1 → V2/V10)
- **Bilişsel Yükte Keskin Düşüş:** Kullanıcı, bilgi aradığı bir konuda onlarca alakasız goygoy entry'sini tek tek taramak yerine yalnızca bilgi yoğunluğu yüksek başlıkları ve filtrelenmiş entry'leri görür. Tek satırlık odaklanmış kanal çubuğu ve yalnızca 2+ kategori seçilince aktifleşen `VEYA | VE` bağlaçlarıyla karar yorgunluğu (Hick-Hyman Yasası) en aza indirilmiştir.
- **Milisaniye Hızında Tekrar Okuma:** Sınıflandırılmış her entry Supabase PostgreSQL veritabanında kalıcı olarak önbelleklendiği için aynı başlık veya `#entryNo` sorgusu ikinci kez açıldığında **0 AI maliyetiyle ~10–20 ms** içinde ekrana düşer.
- **Güven & Şeffaflık:** Yapay zekânın "kara kutu" karar vermesi yerine her entry altında 4 sınıflı olasılık çubuğu (`Bilgi %82 | Mizah %8 | İroni %6 | Yakınma %4`), `1–10` katkı puanı, inceleyen motor adı (`Google Gemini`, `Jev AI`, `Groq` vb.) ve düzenlenmiş entry'lerde eski/yeni sürüm karar karşılaştırması açıkça gösterilir.
- **Sıfır Kaynak Hasarı & Bot Koruması Uyumu:** Arka planda otomatik kazıma yapılmadığı için Ekşi Sözlük tarafında IP engeli veya Cloudflare sürtünmesi yaşanmaz; kullanıcı kendi tarayıcı oturumuyla doğal gezinirken deneyim kendiliğinden zenginleşir.

### 4. Yapay Zekâ & Kaynak Beyanı
- **Kullanılan AI Araçları & Aşamaları:**
  - **Sistem İçi Karar Motoru:** Varsayılan sunucu motoru olarak Google AI Studio üzerinden `gemini-3.5-flash-lite` (katı `responseSchema`, `temperature = 0.0`, `thinkingLevel = MINIMAL`) ve çoklu BYOK Strategy katmanı üzerinden doğrudan **Jev AI (System-1)**, **Groq**, **OpenAI** ve **Claude** desteği.
  - **Geliştirme Asistanı:** Kod mimarisi, PostgreSQL/MySQL çift veritabanı adaptörü, Manifest V3 pasif eklenti köprüsü ve 6 fazlı otomatik test paketinin (`39/39` test) yazımında yapay zekâ destekli kodlama asistanından yararlanıldı.
- **Mühendislik Yargısıyla Değiştirilen / Eklenen Kritik Kararlar:**
  1. **Cloudflare 403 Gerçeği → Pasif DOM Köprüsü:** Sunucudan doğrudan Ekşi Sözlük çekimi Cloudflare tarafından engellendiği için klasik scraper mimarisi terk edilip sıfır arka plan istekli (SponsorBlock modeli) Chrome eklentisi + senkron `window.open` köprüsüne geçildi.
  2. **Sonsuz Döngü ve Kota Koruması:** Eklentinin kendi bastığı rozetlerin `MutationObserver`'ı yeniden tetiklemesini önleyen `isSelfBadgeMutation` filtresi, sayfa başına 25 entry tavanı, IP bazlı rate-limit ve `429` devre kesici soğuma kalkanı eklendi.
  3. **Akıllı Revizyon Eşiği (%15) ve Tek Seferlik Yedek Yükseltme:** Küçük yazım düzeltmelerinde gereksiz AI token harcanmaması için SHA-256 + Levenshtein/3-gram Dice fark motoru tasarlandı; ayrıca geçici 429 nedeniyle yerel yedeğe düşen nadir kayıtların gerçek AI müsaitken tek seferliğine yükseltilmesi sağlandı.
  4. **Çoklu BYOK İzolasyonu ve SSRF Koruması:** Kullanıcıların kendi Gemini / Jev AI / Groq / OpenAI / Claude anahtarları sunucu veritabanına veya web sayfası DOM'una hiç açılmadan yalnızca eklentiden ilgili isteğin başlığında taşınır; özel endpoint'lerde özel ağ/IP SSRF engeli uygulanır.

---

## Canlı Yayınlama (Render.com + Supabase — Ücretsiz)

1. **Supabase (PostgreSQL):** [supabase.com](https://supabase.com) üzerinde ücretsiz proje oluşturun → **Connect → Session Pooler / Transaction Pooler** URI adresini kopyalayın.
2. **Render.com:** **New + → Blueprint** seçip bu GitHub reposunu (`biroybil/mertsozluk`) bağlayın. Repo kökündeki [`render.yaml`](./render.yaml) yapılandırmayı otomatik okur.
3. **Ortam Değişkenleri:** Render ekranında yalnızca şu 2 değişkeni girip **Apply** deyin:
   - `DATABASE_URL`: Supabase Pooler PostgreSQL URI
   - `GEMINI_API_KEY`: Google AI Studio API anahtarınız
4. İlk açılışta tablolar (`topics`, `topic_channels`, `entries`, `entry_revisions`, `feed_snapshots`) Supabase'de otomatik oluşturulur ve `/api/status` ucu `200 OK` döner.

---

## Chrome / Edge Eklentisini Tek Adımda Kurma (Web Kodlarını İndirmeden)

1. Doğrudan [GitHub Releases'tan `mert-sozluk-eklenti.zip`](https://github.com/biroybil/mertsozluk/releases/latest/download/mert-sozluk-eklenti.zip) dosyasını indirin ve bir klasöre çıkarın *(yalnızca ~22 KB'lık v1.5.0 eklenti dosyalarını içerir; canlı `https://mert-sozluk.onrender.com` adresine önceden ayarlıdır)*.
2. Chrome/Edge adres çubuğuna `chrome://extensions` yazın ve **Geliştirici modu (Developer Mode)** anahtarını açın.
3. **"Açılmışı yükle" (Load unpacked)** düğmesine tıklayıp ZIP'ten çıkardığınız klasörü seçin.
4. Kurulum bitti! Hiçbir ayar yapmadan `eksisozluk.com` üzerinde gezinirken pasif besleme ve sol sütun `%XX Bilgi` rozetleri anında çalışır *(isteğe bağlı olarak eklenti simgesinden kendi Gemini, Jev AI, Groq, OpenAI veya Claude API anahtarınızı ekleyebilirsiniz)*.

---

## Yerel Test Ortamı

```bash
# 1. Yerel test veritabanını (Docker MySQL 8.4) başlat
docker compose up -d

# 2. Bağımlılıkları kur
npm install

# 3. .env oluştur (.env.example şablonundan)
cp .env.example .env

# 4. Yerel sunucu ve Mock Ekşi'yi başlat
npm start

# 5. Tüm 6 fazlı doğrulama testlerini çalıştır (39/39 test)
npm test
```

---

## Proje Yapısı

- [`server/`](./server) — Express API, üretim güvenlik katmanı, IP rate-limiter, çoklu sağlayıcı BYOK + SSRF koruması, Supabase PostgreSQL + yerel test MySQL adaptörü, System-1 Gemini/Jev/Groq/OpenAI/Claude/Mock Strategy motoru, SHA-256 revizyon fark motoru.
- [`public/`](./public) — Mert Sözlük web okuyucusu, tek satırlık odaklanmış kanal çubuğu, akıllı arama, DEBE görünümü, eklenti kurulum rehberi modalı ve `#entryNo` / Ekşi linki karar sorgulama modalı.
- [`extension/`](./extension) — Manifest V3 pasif Chrome/Edge eklentisi (`background.js` köprüsü, `content.js` DOM okuyucu, `web-bridge.js` sıfır-sızıntı web köprüsü, `selectors.js` gizlilik filtresi, `popup.html/js`).
- [`scripts/`](./scripts) — `pack-extension.js` (GitHub Release `.zip` üretici), `start-all.js`, `seed.js`.
- [`tests/`](./tests) — Faz 1–6 toplam 39 otomatik doğrulama, UAT ve üretim güvenlik testi.
