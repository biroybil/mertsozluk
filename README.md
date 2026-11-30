# Süzgeç AI — Ekşi Sözlük Niyet Odaklı Kürasyon ve Akıllı Okuyucu (MVP)

**Süzgeç AI**, Ekşi Sözlük başlıklarını ve yorumlarını `[Başlık] + [Yorum]` bağlamıyla **Bilgi (`bilgi`)**, **Mizah (`mizah`)**, **İroni (`ironi`)** ve **Yakınma (`yakinma`)** eksenlerinde sınıflandıran, yüksek geliştirici yoğunluklu (`>= %50 Bilgi`) başlıkları düşük bilişsel yüklü temiz bir okuyucuda sunan ve **SponsorBlock modeli** pasif Chrome eklentisiyle beslenen tam yığın (Full-Stack) web uygulamasıdır.

---

## 1. Mimari ve Öne Çıkan Özellikler

- **Backend API (`server/` — `http://localhost:3000`):** Node.js + Express, MySQL 8+ bağlantı havuzu (`mysql2/promise`), `utf8mb4` / `utf8mb4_turkish_ci` Türkçe sıralama ve `FULLTEXT` + kısa kelime hibrit arama.
- **Karar Motoru (Strategy Deseni — `CLASSIFIER_PROVIDER`):**
  - `gemini` (**Varsayılan / Önerilen**): Google AI Studio Gemini API üzerinden **Structured Output (JSON Schema)** ve başlık bazlı toplu işleme (*batching*) ile tipli karar (`category`, `score: 1–10`, 4'lü `probabilities`) üretir.
  - `jev` (**Opsiyonel**): TypeSafe Jev System-1 (`Choice` + `Score`) API adaptörü.
  - `mock` (**Otomatik Yerel Yedek**): `.env` içinde API anahtarı bulunmadığında sistemin anında test edilebilmesi için aynı JSON sözleşmesini dönen deterministik Türkçe sınıflandırıcı devreye girer.
- **Gerçekçi Sahte Ekşi Sunucusu (`mock-eksi/` — `http://localhost:4000`):** Gerçek Ekşi Sözlük DOM seçicilerini (`ul.topic-list li a`, `h1#title[data-id]`, `ul#entry-item-list li[data-id]`, `.content`, `a.entry-author`, `a.entry-date`) birebir sunan 9 kanallı, 49 başlıklı ve 336 Türkçe entry'li yerel test sitesi.
- **Pasif Chrome Eklentisi (`extension/` — Manifest V3):**
  - **Sıfır IP Engeli Garantisi:** `eksisozluk.com` veya `localhost:4000` adresine arka planda **hiçbir `fetch` / `XMLHttpRequest` atmaz**.
  - Yalnızca kullanıcının kendi açtığı sayfadaki mevcut DOM'u okuyup `background.js` köprüsü üzerinden `http://localhost:3000/api/ingest` ucuna iletir ve sol sütun başlıklarının yanına canlı `%78 Bilgi` rozetleri basar.
  - `/mesaj`, `/ayarlar`, `/biri/` gibi kişisel sayfaları gizlilik filtresiyle kesin olarak dışlar.

---

## 2. Kurulum

### Adım 1: Veritabanını Hazırlama (MySQL 8+)

**Seçenek A — Docker ile Tek Komutta (Önerilen):**
```bash
docker compose up -d
```
*(Bu komut `utf8mb4_turkish_ci` ve `innodb_ft_min_token_size=2` ayarlı `suzgec-mysql` konteynerini `3306` portunda hazırlar.)*

**Seçenek B — Yerel MySQL 8+ Sunucusu:**
Yerel MySQL sunucunuz çalışıyorsa `.env` dosyasındaki `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` değerlerini kendi kurulumunuza göre güncelleyin. `npm run db:migrate` komutu veritabanını ve tabloları `utf8mb4_turkish_ci` ile otomatik oluşturur.

### Adım 2: Bağımlılıklar ve Ortam Değişkenleri (`.env`)

```bash
npm install
cp .env.example .env
```

`.env` dosyasında karar motorunu seçebilirsiniz:

```env
# 1) Google AI Studio Gemini (Önerilen)
CLASSIFIER_PROVIDER=gemini
GEMINI_API_KEY=AIzaSy...
GEMINI_MODEL=gemini-2.5-flash

# 2) Opsiyonel Jev System-1 API
# CLASSIFIER_PROVIDER=jev
# JEV_API_KEY=jev_...

# Not: Anahtar boş bırakılırsa sistem otomatik olarak 'mock' yerel sınıflandırıcıyla çalışır.
```

### Adım 3: Şema Migrasyonu ve Sunucuları Başlatma

```bash
npm run db:migrate
npm start
```

`npm start` komutu tek seferde:
1. **Sahte Ekşi Sözlük HTML Sunucusunu** (`http://localhost:4000`) başlatır,
2. Veritabanı boşsa soğuk başlangıç (Cold Start) için 9 kanalı senkronize eder,
3. **Süzgeç AI Web Okuyucu ve API Sunucusunu** (`http://localhost:3000`) ayağa kaldırır.

---

## 3. Chrome Eklentisini Yükleme ve Canlı Test Etme

1. Google Chrome veya Chromium tabanlı tarayıcınızda `chrome://extensions` adresini açın.
2. Sağ üst köşeden **Geliştirici modu (Developer mode)** anahtarını açın.
3. Sol üstteki **Paketlenmemiş öğe yükle (Load unpacked)** düğmesine tıklayın ve proje içindeki `extension/` klasörünü seçin.
4. Eklenti simgesine tıklayarak `localhost:3000 Bağlı` durumunu ve aktif karar motorunu doğrulayın.
5. Tarayıcıda `http://localhost:4000` (veya gerçek `https://eksisozluk.com`) adresine gidin:
   - Sol sütundaki başlıkların yanında canlı **`%88 Bilgi`** / **`%14 Bilgi`** rozetlerinin belirdiğini gözlemleyin.
   - Herhangi bir başlığa tıkladığınızda ekrandaki entry'ler sessizce sınıflandırılıp Süzgeç AI veritabanına işlenir.

---

## 4. Web Arayüzünde İş Kurallarını Canlı Deneme (`http://localhost:3000`)

Arama çubuğunda aşağıdaki hazır test kelimelerini hem **yazarken (anlık dropdown)** hem **`Enter` tuşuna basarak** deneyebilirsiniz:

| Arama Kelimesi | Yüksek Yoğunluklu (`>= %50`) | Düşük Yoğunluklu (`< %50`) | Beklenen Akıllı Arama Davranışı |
| :--- | :---: | :---: | :--- |
| `mimari` | **4** (`>= 3`) | 2 | **Dropdown & Enter:** Yalnızca yüksek yoğunluklular listelenir; diğer türler ve aşağı ok **gizlenir**. |
| `kuantum` | **2** | 2 | **Dropdown:** Yalnızca 2 yüksek başlık görünür. **Enter:** 2 yüksek başlık + altında kapalı `"Diğer türlerden 2 başlığı göster ⌄"` oku gelir. |
| `enflasyon` | **1** | 3 | **Dropdown:** Üstte 1 yüksek başlık + ayırıcı + `↗` ikonlu düşük başlıklar. **Enter:** 1 yüksek başlık + kapalı aşağı ok düğmesi gelir. |
| `trafik` | **0** | 3 | **Dropdown:** Uyarı notuyla genel başlıklar gösterilir. **Enter:** Kapalı `"Diğer türlerden 3 başlığı göster ⌄"` oku gelir. |
| `ai` veya `js` | **1** | 0 | 2 harfli kısa kelimelerde MySQL hibrit arama (`FULLTEXT` + kelime başı `LIKE`) doğru başlığı bulur. |

- **İkili Tıklama:** Yüksek yoğunluklu başlıklar **site içi çoklu filtreli okuyucuyu** açar; düşük yoğunluklu başlıklar (ve okuyucu içindeki *"Başlığı Ekşi'de Aç ↗"* / *"Yoruma Git ↗"* butonları) ekranın ortasında `"eksiPencere"` yüzen penceresini açar. Ana Süzgeç AI sayfasına tıkladığınız anda (`focus`) yüzen pencere otomatik kapanır.

---

## 5. Otomatik V-Model Doğrulama ve Geçerleme Testleri

Tüm 5 fazın birim, şema, API entegrasyon, JSDOM kullanıcı akışı, eklenti statik tarama ve uçtan uca kabul testlerini çalıştırmak için:

```bash
npm test
```

Faz bazlı ayrı çalıştırma komutları:
- `npm run test:phase1` — MySQL `utf8mb4_turkish_ci`, `FULLTEXT` ve `mock-eksi` DOM doğrulaması
- `npm run test:phase2` — Karar motoru, önbellek isabeti (*cache hit*) ve 4 arama eşiği API testleri
- `npm run test:phase3` — Web UI konsol/404 kontrolü, aşağı ok, okuyucu filtreleri ve `window.open` testleri
- `npm run test:phase4` — Manifest V3 şeması, sıfır dış `fetch` statik taraması ve eklenti E2E rozet testi
- `npm run test:uat` — Soğuk başlangıç + pasif eklenti besleme + Türkçe arama + okuyucu uçtan uca kabul testi
