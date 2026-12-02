# Mert Sözlük — Ekşi Sözlük için Jev / System-1 İnce Karar Katmanı

**Mert Sözlük**, Ekşi Sözlük'e yeni entry eklenmeden; mevcut Ekşi Sözlük başlık ve entry'lerini **serbest metin üretmeyen, sabit 4 adaylı bir System-1 karar katmanından** geçirerek yalnızca bilgi/geliştirici yoğunluğu yüksek içerikleri sunan niyet odaklı bir kürasyon web uygulaması ve pasif Chrome/Edge eklentisidir.

- **Canlı Ürün (Render.com):** `<Render URL'nizi buraya ekleyin — ör. https://mert-sozluk.onrender.com>`
- **Demo Videosu (30–60 sn):** `<Demo video linkini buraya ekleyin>`
- **Chrome/Edge Eklenti Paketi:** Bu repodaki [`extension/`](./extension) klasörü veya GitHub Releases altındaki `mert-sozluk-eklenti.zip`

---

## Temel Yetenekler

- **Sadece Kürasyon (Yeni Entry Eklenmez):** Platform yeni içerik üretme veya paylaşma alanı değildir; yalnızca Ekşi Sözlük entry'lerini sabit aday havuzuyla sınıflandırıp okuma deneyimini iyileştirir.
- **Sabit 4 Adaylı System-1 Karar Motoru:** `bilgi`, `mizah`, `ironi`, `yakinma` sabit sınıf havuzu + `1–10` katkı puanı + toplamı kesin `1.0000` olan 4'lü olasılık dağılımı (`temperature = 0.0`, `thinkingLevel = MINIMAL`, JSON Schema zorlamalı Gemini 3.5 Flash-Lite / Jev uyumlu Strategy mimarisi).
- **%50 Bilgi Yoğunluğu Eşiği & Akıllı İkili Yönlendirme:**
  - Bilgi oranı **≥ %50** olan başlıklar doğrudan Mert Sözlük'ün temiz okuyucusunda açılır (çoklu kategori VEYA/VE filtreleri, minimum katkı puanı kaydırıcısı, elenenleri soluk gösterme).
  - Bilgi oranı **< %50** olan goygoy/mizah/yakınma ağırlıklı başlıklar okuyucuyu kirletmez; tıklandığında doğrudan senkron `window.open("eksiPencere")` ile Ekşi Sözlük'te açılır ve odak Mert Sözlük'e döndüğünde otomatik kapanır.
- **# Entry No veya Ekşi Linki ile Anlık Karar Sorgulama:** Ziyaretçiler `#174829102` veya `https://eksisozluk.com/entry/174829102` yapıştırarak entry'nin System-1 karar kartını anında görebilir (serbest metin ekleme kutusu bulunmaz).
- **Akıllı Revizyon Takibi (SHA-256 + %15 Fark Eşiği):** Bir entry Ekşi Sözlük'te düzenlendiğinde değişim `< %15` ise **0 AI çağrısıyla** eski sürüm `entry_revisions` tablosuna arşivlenip metin güncellenir; `≥ %15` anlamlı değişiklikte yeniden sınıflandırılır ve okuyucuda eski-yeni karar farkı gösterilir.
- **Pasif Chrome/Edge Eklentisi (SponsorBlock Modeli):** `eksisozluk.com` sunucusuna arka planda **sıfır** HTTP isteği atar (sıfır IP engeli / Cloudflare uyumlu). Kullanıcı Ekşi Sözlük'te gezinirken açık DOM'u pasif okuyup Mert Sözlük'e besler ve sol sütunda canlı `%XX Bilgi` rozetleri gösterir.
- **Kendi Gemini API Anahtarım (BYOK):** Hem web arayüzünde hem eklenti popup'ında kullanıcılar kendi Google AI Studio anahtarlarını girebilir. Anahtar yalnızca kullanıcının kendi tarayıcısında tutulur ve `X-User-Gemini-Key` başlığıyla yalnızca ilgili istekte geçici olarak kullanılır; sunucuya veya veritabanına asla kaydedilmez.

---

## "Deneyime Katkısı Ne?" Değerlendirmesi

### 1. Sürtünme ve Problem
Ekşi Sözlük'te bilgi arayan bir kullanıcı, aynı başlık altında teknik/analitik bir açıklama okumaya çalışırken onlarca tek satırlık goygoy, ironi, kişisel serzeniş ve konu dışı yakınma entry'si arasında kaybolur. Kullanıcının **karar yorgunluğu ve bağlam kaybı** yaşadığı tam an iki noktadadır:
1. **Sol sütun / arama anı:** Başlığa tıklamadan önce o başlığın gerçekten bilgilendirici mi yoksa sadece goygoy/sinir boşaltma alanı mı olduğu anlaşılamaz.
2. **Başlık içi okuma anı:** 30–100 entry arasında *"şükela"* filtresi bile çoğu zaman komik veya tepkisel entry'leri üste taşır; konuyu geliştiren içeriği bulmak için kullanıcı her entry'yi tek tek okuyup zihninde elemek zorunda kalır.

### 2. Aday Havuzu ve Refleks
Mert Sözlük, klasik üretken yapay zekâ gibi serbest metin veya özet üretmez. Karar katmanı **sabit ve sınırlı 4 adaylı bir sınıflandırma havuzu** içinden deterministiğe yakın (`temperature = 0.0`, `thinkingLevel = MINIMAL`, katı JSON Schema) seçim yapar:

| Sabit Aday Sınıfı | Anlamı | Tetiklenen Hazır Aksiyon (Refleks) |
|---|---|---|
| `bilgi` | Somut veri, teknik açıklama, deneyim aktarımı, konuyu geliştiren katkı | Başlığın `info_ratio` oranını yükseltir; **≥ %50** ise temiz site içi okuyucuda önceliklendirir |
| `mizah` | Esprili, goygoy veya eğlence amaçlı entry | Varsayılan bilgi akışında ikincil plana alınır; kullanıcı isterse çiple açabilir |
| `ironi` | İğneleme, sarkazm, ters anlamlı eleştiri | Bilgi sınıfıyla karışmasını önler; "İroni" filtresinde ayrıştırılır |
| `yakinma` | Şikâyet, öfke, sitem veya kişisel serzeniş | Düşük yoğunluklu başlıkları okuyucudan izole edip Ekşi yüzen penceresine yönlendirir |

**Tetikleyici Kullanıcı Sinyalleri:**
- **Pasif gezinme sinyali (DOM yükleme / SPA geçişi):** Kullanıcı Ekşi Sözlük'te bir başlık, kanal akışı veya `/entry/<id>` sayfası açtığında eklenti 25 entry tavanıyla tek toplu batch karar isteği tetikler; önbellekte olanlar için **0 AI çağrısı** harcar.
- **Arama & eşik sinyali:** Kullanıcı arama yaparken yüksek yoğunluklu (`≥ %50`) sonuç sayısı `≥ 3` ise goygoy başlıkları tamamen gizlenir; `0–2` arasıysa *"Diğer türlerden X başlığı göster ⌄"* kapalı çekmecesi sunulur.
- **Tıklama & odak (focus) sinyali:** Düşük yoğunluklu başlığa tıklama anında senkron yüzen Ekşi penceresi açılır; kullanıcı Mert Sözlük'e geri odaklandığında pencere otomatik kapanır ve liste güncellenir.
- **Revizyon fark sinyali:** Aynı `entry_id` için SHA-256 özeti değiştiğinde `< %15` yazım düzeltmesinde AI tetiklenmez; `≥ %15` anlamlı içerik değişiminde System-1 refleksi yeniden çalışır.

### 3. Deneyime Katkı (V1 → V2/V10)
- **Bilişsel Yükte Keskin Düşüş:** Kullanıcı, bilgi aradığı bir konuda 20–30 alakasız goygoy entry'sini tek tek taramak yerine yalnızca bilgi yoğunluğu yüksek başlıkları ve filtrelenmiş entry'leri görür.
- **Milisaniye Hızında Tekrar Okuma:** Sınıflandırılmış her entry kalıcı veritabanında (Supabase PostgreSQL / yerel MySQL) önbelleklendiği için aynı başlık veya `#entryNo` sorgusu ikinci kez açıldığında **0 AI maliyetiyle ~10–20 ms** içinde ekrana düşer.
- **Güven & Şeffaflık:** Yapay zekânın "kara kutu" karar vermesi yerine her entry altında 4 sınıflı olasılık çubuğu (`Bilgi %82 | Mizah %8 | İroni %6 | Yakınma %4`), `1–10` katkı puanı ve düzenlenmiş entry'lerde eski/yeni sürüm karar karşılaştırması açıkça gösterilir.
- **Sıfır Kaynak Hasarı & Bot Koruması Uyumu:** Arka planda otomatik scraping yapılmadığı için Ekşi Sözlük tarafında IP engeli veya Cloudflare sürtünmesi yaşanmaz; kullanıcı kendi tarayıcı oturumuyla doğal gezinirken deneyim kendiliğinden zenginleşir.

### 4. Yapay Zekâ & Kaynak Beyanı
- **Kullanılan AI Araçları & Aşamaları:**
  - **Sistem İçi Karar Motoru:** Google AI Studio üzerinden `gemini-3.5-flash-lite` modeli (katı `responseSchema`, `temperature = 0.0`, `thinkingLevel = MINIMAL`) ile sabit 4 adaylı System-1 sınıflandırma.
  - **Geliştirme Asistanı:** Kod mimarisi, PostgreSQL/MySQL çift veritabanı adaptörü, Manifest V3 pasif eklenti köprüsü ve 6 fazlı otomatik test paketinin (`39/39` test) yazımında yapay zekâ destekli kodlama asistanından yararlanıldı.
- **Mühendislik Yargısıyla Değiştirilen / Eklenen Kritik Kararlar:**
  1. **Cloudflare 403 Gerçeği → Pasif DOM Köprüsü:** Sunucudan doğrudan Ekşi Sözlük çekimi Cloudflare tarafından engellendiği için klasik scraper mimarisi tamamen terk edilip sıfır arka plan istekli (SponsorBlock modeli) Chrome eklentisi + senkron `window.open` köprüsüne geçildi.
  2. **Sonsuz Döngü ve Kota Koruması:** Eklentinin kendi bastığı rozetlerin `MutationObserver`'ı yeniden tetiklemesini önleyen `isSelfBadgeMutation` filtresi, sayfa başına 25 entry tavanı, IP bazlı rate-limit ve `429` devre kesici soğuma kalkanı eklendi.
  3. **Akıllı Revizyon Eşiği (%15):** Küçük yazım düzeltmelerinde gereksiz AI token harcanmaması için SHA-256 + Levenshtein/3-gram Dice fark motoru tasarlandı; yalnızca `≥ %15` değişimlerde yeniden sınıflandırma yapıldı.
  4. **BYOK (Kendi API Anahtarını Getir) Güvenliği:** Ziyaretçilerin kendi Gemini anahtarlarını sunucu global ayarına veya veritabanına yazmadan yalnızca tarayıcı + `X-User-Gemini-Key` istek başlığıyla izole biçimde kullanabilmesi sağlandı.

---

## Canlıya Alma Rehberi (Render.com + Supabase — %100 Ücretsiz)

### 1. Supabase (Ücretsiz PostgreSQL) Kurulumu
1. [supabase.com](https://supabase.com) üzerinden ücretsiz bir proje oluşturun.
2. **Project Settings → Database → Connection String (URI)** bölümünden **Transaction Pooler (port `6543`)** veya **Session Pooler** URI adresini kopyalayın (`postgresql://postgres...:SIFRE@...pooler.supabase.com:6543/postgres`).
3. *(İsteğe bağlı — yerel verileri aktarmak için):* Yerel Docker MySQL'deki mevcut gerçek Ekşi başlıklarını canlı Supabase'e tek komutta aktarın:
   ```bash
   DATABASE_URL="postgresql://..." npm run sync:supabase
   ```

### 2. Render.com (Ücretsiz Web Service) Kurulumu
1. Bu projeyi herkese açık bir **GitHub** reposuna yükleyin (`.env` dosyası `.gitignore` içindedir, asla yüklenmez).
2. [render.com](https://render.com) → **New + → Blueprint** (veya **Web Service**) seçip GitHub reponuzu bağlayın. Repo kökündeki [`render.yaml`](./render.yaml) tüm yapılandırmayı otomatik tanır.
3. Render **Environment Variables** ekranında sadece şu 2 gizli değişkeni doldurun:
   - `DATABASE_URL`: Supabase'den kopyaladığınız PostgreSQL URI
   - `GEMINI_API_KEY`: Google AI Studio API anahtarınız
4. Deploy tamamlandığında `/api/status` ucu `200 OK` döner ve tablolar (`topics`, `topic_channels`, `entries`, `entry_revisions`) Supabase'de otomatik oluşturulur.

---

## Chrome / Edge Eklentisini Tek Adımda Kurma

1. Bu repoyu indirin veya GitHub Releases'tan `mert-sozluk-eklenti.zip` dosyasını çıkarın.
   - *(Kendi canlı Render URL'nizi varsayılan olarak paketlemek için:)*
     ```bash
     node scripts/pack-extension.js --api-url=https://mert-sozluk.onrender.com
     ```
2. Chrome/Edge adres çubuğuna `chrome://extensions` yazın ve sağ üstten **Geliştirici Modu (Developer Mode)** anahtarını açın.
3. **"Paketlenmemiş öğe yükle" (Load unpacked)** düğmesine tıklayıp `extension/` klasörünü (veya çıkardığınız ZIP klasörünü) seçin.
4. Eklenti simgesine tıklayın → **Mert Sözlük Sunucu Adresi** kutusuna canlı Render adresinizi (`https://mert-sozluk.onrender.com`) yapıştırıp **Kaydet**'e basın (isterseniz kendi Gemini API anahtarınızı da ekleyebilirsiniz).
5. `eksisozluk.com` üzerinde herhangi bir başlık, kanal veya `/entry/<id>` sayfasını açtığınızda pasif besleme ve sol sütun `%XX Bilgi` rozetleri anında çalışır.

---

## Yerel Geliştirme & Test Ortamı (Docker MySQL)

Yerel geliştirme ve otomatik testler gerçek canlı veritabanından (Supabase) tamamen yalıtılmıştır:
- `DATABASE_URL` boş bırakıldığında yerel **Docker MySQL 8.4** (`suzgec_ai`) kullanılır.
- `npm test` çalıştırıldığında testler otomatik olarak ayrı **`suzgec_ai_test`** veritabanında koşar ve gerçek verilerinize asla dokunmaz.

```bash
# 1. Yerel MySQL 8.4 başlat
docker compose up -d

# 2. Bağımlılıkları kur
npm install

# 3. .env oluştur (.env.example şablonundan)
cp .env.example .env

# 4. Sunucuyu başlat (Web + Mock Ekşi)
npm start

# 5. Tüm 6 fazlı doğrulama testlerini çalıştır (39/39 test)
npm test
```

---

## Proje Yapısı

- [`server/`](./server) — Express API, üretim güvenlik katmanı, IP rate-limiter, BYOK header desteği, çift veritabanı adaptörü (Supabase PostgreSQL + yerel MySQL), System-1 Gemini/Jev/Mock Strategy motoru, SHA-256 revizyon fark motoru.
- [`public/`](./public) — Mert Sözlük web okuyucusu, akıllı arama, `#entryNo` / Ekşi linki karar sorgulama modalı ve tarayıcı içi BYOK anahtar yönetimi.
- [`extension/`](./extension) — Manifest V3 pasif Chrome/Edge eklentisi (`background.js` köprüsü, `content.js` DOM okuyucu, `selectors.js` gizlilik filtresi, `popup.html/js`).
- [`scripts/`](./scripts) — `sync-to-supabase.js` (yerel MySQL → Supabase aktarıcı), `pack-extension.js` (GitHub Release `.zip` üretici), `start-all.js`.
- [`tests/`](./tests) — Faz 1–6 toplam 39 otomatik V&V, UAT ve üretim güvenlik testi.
