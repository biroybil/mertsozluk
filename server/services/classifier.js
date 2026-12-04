const config = require('../config');

const VALID_CATEGORIES = ['bilgi', 'mizah', 'ironi', 'yakinma'];
const BATCH_CHUNK_SIZE = 15;
const TOPIC_CHANNEL_SLUGS = (config.allChannels || config.channels || [])
  .filter((c) => c.group === 'channel')
  .map((c) => c.slug);

const PROVIDER_CATALOG = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    nativeSystem1: false
  },
  jev: {
    id: 'jev',
    label: 'Jev AI (System-1)',
    defaultModel: 'jev-system-1',
    nativeSystem1: true
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    nativeSystem1: false
  },
  claude: {
    id: 'claude',
    label: 'Anthropic Claude',
    defaultModel: 'claude-3-5-haiku-latest',
    nativeSystem1: false
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    defaultModel: 'llama-3.1-8b-instant',
    nativeSystem1: false
  },
  mock: {
    id: 'mock',
    label: 'Yerel Mock',
    defaultModel: 'mock',
    nativeSystem1: true
  }
};

const BYOK_PROVIDERS = new Set(['gemini', 'jev', 'openai', 'claude', 'groq']);

function getProviderLabel(providerId) {
  const clean = String(providerId || 'mock').toLowerCase().trim();
  return PROVIDER_CATALOG[clean]?.label || clean.toUpperCase();
}

/**
 * Kullanıcının girdiği API anahtarından sağlayıcıyı otomatik algılar.
 * Açıkça geçerli bir sağlayıcı seçilmişse (auto değilse) kullanıcı seçimine öncelik verir.
 */
function detectProviderFromApiKey(apiKey, explicitProvider = '') {
  const chosen = String(explicitProvider || '').toLowerCase().trim();
  if (chosen && chosen !== 'auto' && BYOK_PROVIDERS.has(chosen)) {
    return chosen;
  }

  const key = String(apiKey || '').trim();
  if (!key) return 'gemini';
  if (/^sk-ant-/i.test(key)) return 'claude';
  if (/^gsk_/i.test(key)) return 'groq';
  if (/^sk-/i.test(key)) return 'openai';
  if (/^(AIza|AQ\.)/.test(key)) return 'gemini';
  if (/^jev[_-]/i.test(key)) return 'jev';
  return 'gemini';
}

function isSafeExternalAiUrl(rawUrl, { allowLocalhost = !config.isProduction } = {}) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'eksisozluk.com' || host.endsWith('.eksisozluk.com')) return false;

    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (isLocal) {
      return Boolean(allowLocalhost && (parsed.protocol === 'http:' || parsed.protocol === 'https:'));
    }

    if (parsed.protocol !== 'https:') return false;
    // Özel ağ / metadata IP bloklarına SSRF engeli
    if (
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^127\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^0\./.test(host)
    ) {
      return false;
    }
    return host.includes('.');
  } catch {
    return false;
  }
}

function extractTopicChannelsMap(rawTopicChannels, defaultTopicTitle) {
  const topicChannelsByTitle = new Map();
  if (!Array.isArray(rawTopicChannels)) return topicChannelsByTitle;

  if (rawTopicChannels.every((x) => typeof x === 'string')) {
    const clean = normalizeTopicChannels(rawTopicChannels);
    if (clean.length > 0 && defaultTopicTitle) {
      topicChannelsByTitle.set(normalizeTitleKey(defaultTopicTitle), clean);
    }
  } else {
    for (const tc of rawTopicChannels) {
      if (!tc || typeof tc !== 'object') continue;
      const tKey = normalizeTitleKey(tc.topicTitle || defaultTopicTitle);
      const clean = normalizeTopicChannels(tc.channels);
      if (tKey && clean.length > 0) {
        const prev = topicChannelsByTitle.get(tKey) || [];
        topicChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...clean])).slice(0, 3));
      }
    }
  }
  return topicChannelsByTitle;
}

function buildSharedSystem1Prompt(topicTitle, chunk) {
  const uniqueTitles = Array.from(
    new Set(chunk.map((e) => String(e.topicTitle || topicTitle || '').trim()).filter(Boolean))
  );
  const itemsText = chunk
    .map(
      (e) =>
        `ID=${e.entryId}\n[Başlık]: ${e.topicTitle || topicTitle}\n[Yorum]: ${String(e.content || '').slice(0, 900)}`
    )
    .join('\n---\n');

  const systemInstruction =
    'Sen Mert Sözlük System-1 karar motorusun. Ekşi Sözlük yorumlarını hızlı, deterministik ve nesnel biçimde sınıflandırırsın. ' +
    'Her yorum için yalnızca 4 kategoriden birini seç: "bilgi" (teknik, öğretici, kaynaklı, analitik, bilgilendirici), ' +
    '"mizah" (espri, güldürü), "ironi" (kinaye, alaycı ters anlam, (!)), "yakinma" (şikayet, öfke, sitem, dert yanma). ' +
    'score: 1-10 tamsayı katkı puanı. probabilities: bilgi, mizah, ironi, yakinma toplamı 1.0 olan 4 olasılık. ' +
    `Ayrıca her benzersiz başlık için şu 27 Ekşi konu kanalından en uygun 1-2 slug seç (asla gundem/debe/basiboslar yazma): ${TOPIC_CHANNEL_SLUGS.join(', ')}. ` +
    'SADECE geçerli JSON döndür: {"decisions":[{"entryId":1,"category":"bilgi","score":8,"probabilities":{"bilgi":0.85,"mizah":0.05,"ironi":0.05,"yakinma":0.05}}],"topicChannels":[{"topicTitle":"...","channels":["teknoloji"]}]}.';

  const userPrompt = `Başlıklar: ${uniqueTitles.join(' | ')}\nAşağıdaki ${chunk.length} Ekşi Sözlük yorumunu sınıflandır:\n\n${itemsText}`;
  return { systemInstruction, userPrompt };
}

function stripJsonCodeFence(rawText) {
  const trimmed = String(rawText || '').trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function normalizeChannelKey(raw) {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

function normalizeTitleKey(raw) {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ');
}

function normalizeTopicChannels(rawList) {
  if (!Array.isArray(rawList)) return [];
  const validSet = new Set(TOPIC_CHANNEL_SLUGS);
  const out = [];
  for (const item of rawList) {
    const slug = normalizeChannelKey(item);
    if (slug && validSet.has(slug) && !out.includes(slug)) {
      out.push(slug);
      if (out.length >= 3) break;
    }
  }
  return out;
}

const LOCAL_CHANNEL_RULES = [
  { slug: 'teknoloji', re: /\b(yapay zeka|yazılım|algoritma|donanım|işlemci|snapdragon|iphone|samsung|android|linux|sunucu|veritabanı|kodlama|programlama|gpu|cpu|mikroçip|siber|bulut|uygulama|api|javascript|python|telefon|bilgisayar)\b/i },
  { slug: 'bilim', re: /\b(kuantum|fizik|biyoloji|kimya|astronomi|uzay|genetik|evrim|nörobilim|deney|akademik|bilimsel|molekül|atom|teleskop|nasa|cern)\b/i },
  { slug: 'ekonomi', re: /\b(enflasyon|faiz|merkez bankası|döviz|dolar|euro|borsa|ekonomi|vergi|maaş|asgari ücret|bütçe|yatırım|kredi|tahvil|tüfe|gsyh)\b/i },
  { slug: 'kripto', re: /\b(bitcoin|ethereum|kripto|blockchain|blokzincir|altcoin|binance|usdt|solana|web3|nft)\b/i },
  { slug: 'otomotiv', re: /\b(otomobil|araba|elektrikli araç|batarya|togg|tesla|bmw|mercedes|volkswagen|motor hacmi|şanzıman|lastik|suv|otomotiv)\b/i },
  { slug: 'motosiklet', re: /\b(motosiklet|motorcu|kask|cc motor|chopper|enduro|yamaha|ducati|honda motor)\b/i },
  { slug: 'havacilik', re: /\b(uçak|havayolu|thy|boeing|airbus|pilot|havalimanı|havacılık|jet motoru|radar)\b/i },
  { slug: 'saglik', re: /\b(sağlık|hastane|doktor|tedavi|ilaç|ameliyat|beslenme|vitamin|bağışıklık|tansiyon|diyabet|psikoloji|terapi|uyku)\b/i },
  { slug: 'spor', re: /\b(futbol|basketbol|voleybol|tenis|galatasaray|fenerbahçe|beşiktaş|trabzonspor|şampiyonlar ligi|olimpiyat|antrenman|maraton|laktat|aerobik|spor)\b/i },
  { slug: 'tarih', re: /\b(tarih|osmanlı|roma imparatorluğu|antik|arkeoloji|savaş tarihi|devrim|cumhuriyet tarihi|yüzyıl|kronoloji)\b/i },
  { slug: 'sinema', re: /\b(sinema|film|yönetmen|senaryo|oscar|oyunculuk|vizyon|belgesel|fragman)\b/i },
  { slug: 'tv', re: /\b(dizi|televizyon|netflix|sezon finali|bölüm|yayın akışı|reyting)\b/i },
  { slug: 'edebiyat', re: /\b(kitap|roman|yazar|şiir|edebiyat|öykü|çeviri|yayınevi|kütüphane)\b/i },
  { slug: 'muzik', re: /\b(müzik|albüm|şarkı|konser|orkestra|gitar|piyano|spotify|vokal|beste)\b/i },
  { slug: 'sanat', re: /\b(resim|heykel|tiyatro|müze|sergi|opera|bale|mimari|estetik|sanat)\b/i },
  { slug: 'oyun', re: /\b(bilgisayar oyunu|playstation|xbox|nintendo|steam|espor|rpg|fps|oyun motoru|gta|witcher)\b/i },
  { slug: 'egitim', re: /\b(üniversite|yks|lgs|kpss|öğretmen|öğrenci|müfredat|okul|fakülte|yüksek lisans|doktora|eğitim)\b/i },
  { slug: 'siyaset', re: /\b(seçim|meclis|parlamento|bakanlık|belediye|diplomasi|anayasa|siyaset|hükümet|muhalefet)\b/i },
  { slug: 'haber', re: /\b(son dakika|resmi gazete|açıklama yaptı|deprem|yangın|operasyon|soruşturma)\b/i },
  { slug: 'seyahat', re: /\b(seyahat|gezi|tatil|vize|pasaport|otel|uçuş|rota|kamp|turizm)\b/i },
  { slug: 'iliskiler', re: /\b(sevgili|evlilik|flört|ayrılık|ilişki|boşanma|aldatma|arkadaşlık)\b/i },
  { slug: 'moda', re: /\b(moda|giyim|kombin|kumaş|ayakkabı|parfüm|tasarım giyim)\b/i },
  { slug: 'magazin', re: /\b(magazin|ünlü|oyuncu çift|paparazzi|dedikodu)\b/i },
  { slug: 'eksi-sozluk', re: /\b(ekşi sözlük|sözlük yazarı|çaylak|debe|entry silinmesi|moderasyon)\b/i },
  { slug: 'spoiler', re: /\b(spoiler|sürpriz bozan|final sahnesi)\b/i },
  { slug: 'anket', re: /\b(anket|en sevdiğiniz|en iyi .* hangisi|tercih edersiniz)\b/i }
];

function inferTopicChannelsLocally(topicTitle, sampleTexts = []) {
  const haystack = `${topicTitle || ''} ${sampleTexts.slice(0, 3).join(' ')}`;
  const matched = [];
  for (const rule of LOCAL_CHANNEL_RULES) {
    if (rule.re.test(haystack)) {
      matched.push(rule.slug);
      if (matched.length >= 2) break;
    }
  }
  return matched;
}

/**
 * Model adına göre Jev System-1 hızında (sıfır/minimum düşünme gecikmeli) thinkingConfig üretir.
 * - Gemini 3.x / 4.x (örn. gemini-3.5-flash-lite, gemini-3.1-flash-lite): thinkingLevel = "MINIMAL"
 * - Gemini 2.5 (örn. gemini-2.5-flash-lite, gemini-2.5-flash): thinkingBudget = 0
 */
function buildSystem1ThinkingConfig(modelName) {
  const clean = String(modelName || '').toLowerCase().trim();
  if (/^gemini-[34]\b|^gemini-[34]\./.test(clean)) {
    return { thinkingLevel: 'MINIMAL' };
  }
  if (/^gemini-2\.5/.test(clean)) {
    return { thinkingBudget: 0 };
  }
  return undefined;
}

function sanitizeErrorMessage(err) {
  const raw = String(err?.message || err || 'Bilinmeyen hata');
  return raw.replace(/([?&]key=)[^&\s]+/gi, '$1***').slice(0, 260);
}

/**
 * Her sınıflandırma çıktısını kesin sözleşmeye zorlar:
 * - category: 'bilgi' | 'mizah' | 'ironi' | 'yakinma'
 * - score: 1..10 arası tamsayı
 * - probabilities: 4 negatif olmayan sayı, toplamı kesin olarak 1.0000
 */
function normalizeDecision(raw, providerName = 'mock') {
  const rawProbs = raw?.probabilities || {};
  const weights = {
    bilgi: Math.max(0, Number(rawProbs.bilgi) || 0),
    mizah: Math.max(0, Number(rawProbs.mizah) || 0),
    ironi: Math.max(0, Number(rawProbs.ironi) || 0),
    yakinma: Math.max(0, Number(rawProbs.yakinma) || 0)
  };

  let requestedCat = String(raw?.category || '').toLowerCase().trim();
  if (!VALID_CATEGORIES.includes(requestedCat)) {
    requestedCat = '';
  }

  let sum = weights.bilgi + weights.mizah + weights.ironi + weights.yakinma;
  if (sum <= 0) {
    const fallbackCat = requestedCat || 'bilgi';
    weights.bilgi = fallbackCat === 'bilgi' ? 0.76 : 0.08;
    weights.mizah = fallbackCat === 'mizah' ? 0.76 : 0.08;
    weights.ironi = fallbackCat === 'ironi' ? 0.76 : 0.08;
    weights.yakinma = fallbackCat === 'yakinma' ? 0.76 : 0.08;
    sum = 1.0;
  }

  const normalized = {};
  for (const cat of VALID_CATEGORIES) {
    normalized[cat] = Number((weights[cat] / sum).toFixed(4));
  }

  let dominantCat = VALID_CATEGORIES[0];
  for (const cat of VALID_CATEGORIES) {
    if (normalized[cat] > normalized[dominantCat]) {
      dominantCat = cat;
    }
  }

  const othersSum = VALID_CATEGORIES
    .filter((c) => c !== dominantCat)
    .reduce((acc, c) => acc + normalized[c], 0);
  normalized[dominantCat] = Number(Math.max(0, 1 - othersSum).toFixed(4));

  const finalCategory = requestedCat || dominantCat;
  const rawScore = Math.round(Number(raw?.score));
  const finalScore = Number.isFinite(rawScore) ? Math.min(10, Math.max(1, rawScore)) : 5;

  return {
    category: finalCategory,
    score: finalScore,
    probabilities: normalized,
    provider: providerName
  };
}

/**
 * Deterministik Yerel Sınıflandırıcı (Mock Adapter)
 */
class MockClassifierAdapter {
  constructor() {
    this.name = 'mock';
  }

  classifyOne(topicTitle, entryContent) {
    const contextText = `[Başlık]: ${topicTitle || ''}\n[Yorum]: ${entryContent || ''}`.toLowerCase();
    const body = String(entryContent || '').toLowerCase();

    const weights = {
      bilgi: 0.4,
      mizah: 0.25,
      ironi: 0.2,
      yakinma: 0.2
    };

    const countMatches = (text, patterns) =>
      patterns.reduce((acc, p) => acc + (p.test(text) ? 1 : 0), 0);

    const ironyPatterns = [
      /\(!\)/,
      /tabii canım/,
      /kesin öyledir/,
      /sözde/,
      /ütopyada/,
      /mucizevi/,
      /vizyoner/,
      /kervan yolda düzülür/,
      /ne kadar da kusursuz/,
      /sorsan dünyanın/
    ];

    const complaintPatterns = [
      /bıktım/,
      /bıktık/,
      /yıldık/,
      /yorulduk/,
      /tükendik/,
      /çile/,
      /işkence/,
      /rezalet/,
      /maalesef/,
      /sinir bozucu/,
      /şikayet/,
      /tahammülsüz/,
      /kabul edilemez/,
      /huzursuzluk/,
      /ömrümüzden ömür/,
      /mağduriyet/
    ];

    const humorPatterns = [
      /ahaha/,
      /kahkaha/,
      /espri/,
      /geyik/,
      /komik/,
      /güldür/,
      /gülmeme/,
      /eğlenceli/,
      /ketıla/,
      /pijamayla/,
      /tiyatrodur/,
      /yarışçıdır/,
      /makinesidir/
    ];

    const infoPatterns = [
      /temel prensip/,
      /teknik literatür/,
      /kavramsal çerçeve/,
      /darboğaz analizi/,
      /saha araştırmaları/,
      /akademik yayınlar/,
      /tarihsel gelişim/,
      /uygulama rehberi/,
      /karşılaştırmalı analiz/,
      /terminoloji/,
      /mekanizma/,
      /optimizasyon/,
      /parametre/,
      /ölçülebilir/,
      /standart/,
      /algoritma/,
      /katsayı/,
      /metodoloji/,
      /fizyoloji/,
      /%\d+/
    ];

    const ironyHits = countMatches(body, ironyPatterns);
    const complaintHits = countMatches(body, complaintPatterns);
    const humorHits = countMatches(body, humorPatterns);
    const infoHits = countMatches(contextText, infoPatterns);

    weights.ironi += ironyHits * 2.6 + (body.includes('(!)') ? 2.2 : 0);
    weights.yakinma += complaintHits * 2.5;
    weights.mizah += humorHits * 2.4;
    weights.bilgi += infoHits * 2.1 + (body.length > 150 && ironyHits === 0 && complaintHits === 0 && humorHits === 0 ? 1.8 : 0);

    let dominant = 'bilgi';
    for (const cat of VALID_CATEGORIES) {
      if (weights[cat] > weights[dominant]) {
        dominant = cat;
      }
    }

    let score = 5;
    if (dominant === 'bilgi') {
      score = Math.min(10, 7 + Math.min(3, Math.floor((infoHits + body.length / 110) / 2)));
    } else if (dominant === 'mizah') {
      score = Math.min(7, 4 + Math.min(3, humorHits));
    } else if (dominant === 'ironi') {
      score = Math.min(6, 3 + Math.min(3, ironyHits));
    } else {
      score = Math.max(1, 4 - Math.min(2, Math.floor(complaintHits / 2)));
    }

    return normalizeDecision(
      {
        category: dominant,
        score,
        probabilities: weights
      },
      this.name
    );
  }

  async classifyBatch(topicTitle, entries) {
    const map = new Map();
    const byTitleSamples = new Map();
    for (const entry of entries) {
      const title = entry.topicTitle || topicTitle || '';
      map.set(Number(entry.entryId), this.classifyOne(title, entry.content));
      const key = normalizeTitleKey(title);
      if (key) {
        if (!byTitleSamples.has(key)) byTitleSamples.set(key, { title, texts: [] });
        byTitleSamples.get(key).texts.push(String(entry.content || ''));
      }
    }
    const topicChannelsByTitle = new Map();
    for (const [key, info] of byTitleSamples.entries()) {
      const inferred = inferTopicChannelsLocally(info.title, info.texts);
      if (inferred.length > 0) {
        topicChannelsByTitle.set(key, inferred);
      }
    }
    map.topicChannelsByTitle = topicChannelsByTitle;
    map.topicChannels = topicChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];
    return map;
  }
}

/**
 * Google AI Studio Gemini Jev-System-1 Adapter
 * - Zaman aşımı korumalı (15 sn AbortSignal.timeout)
 * - 429 / Yetki hatalarında SIFIR yeniden deneme döngüsü (Zero Retry Loop)
 */
class GeminiClassifierAdapter {
  constructor({ apiKey, model, fallbackAdapter, timeoutMs = config.safety.aiTimeoutMs }) {
    this.name = 'gemini';
    this.apiKey = apiKey;
    this.model = model || 'gemini-3.5-flash-lite';
    this.fallbackAdapter = fallbackAdapter;
    this.timeoutMs = timeoutMs;
  }

  buildSchema() {
    return {
      type: 'OBJECT',
      required: ['decisions'],
      properties: {
        topicChannels: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            required: ['topicTitle', 'channels'],
            properties: {
              topicTitle: { type: 'STRING' },
              channels: {
                type: 'ARRAY',
                items: { type: 'STRING', enum: TOPIC_CHANNEL_SLUGS }
              }
            }
          }
        },
        decisions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            required: ['entryId', 'category', 'score', 'probabilities'],
            properties: {
              entryId: { type: 'INTEGER' },
              category: { type: 'STRING', enum: VALID_CATEGORIES },
              score: { type: 'INTEGER' },
              probabilities: {
                type: 'OBJECT',
                required: VALID_CATEGORIES,
                properties: {
                  bilgi: { type: 'NUMBER' },
                  mizah: { type: 'NUMBER' },
                  ironi: { type: 'NUMBER' },
                  yakinma: { type: 'NUMBER' }
                }
              }
            }
          }
        }
      }
    };
  }

  getCandidateModels() {
    const candidates = [
      this.model,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash'
    ];
    return Array.from(new Set(candidates.filter(Boolean)));
  }

  async requestModelGenerate(modelName, topicTitle, chunk) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const formattedItems = chunk.map((e) => ({
      entryId: Number(e.entryId),
      context: `[Başlık]: ${e.topicTitle || topicTitle}\n[Yorum]: ${e.content}`
    }));

    const systemInstruction = [
      'Sen Ekşi Sözlük yorumlarını Jev System-1 prensibiyle anında ve deterministik sınıflandıran bir karar motorusun.',
      'Uzun açıklama yapma; her yorumu mutlaka verilen [Başlık] + [Yorum] bağlamıyla değerlendir.',
      'Kategoriler: bilgi (somut bilgi, teknik/akademik analiz, rehber, geliştirici içerik), mizah (espri, geyik, komik benzetme), ironi (iğneleme, tersinleme, dalga geçme, (!)), yakinma (kişisel sitem, öfke, şikayet, trol).',
      'score: 1 ile 10 arası entelektüel ve bilgilendirici katkı puanı (tamsayı).',
      'probabilities: 4 kategorinin toplamı tam 1.0 olacak olasılık ağırlıkları.',
      `topicChannels: Girdideki her farklı başlık için yalnızca şu 27 Ekşi konu kanalından en uygun 1 veya 2 tanesini seç (gundem/debe/basiboslar asla yazma): ${TOPIC_CHANNEL_SLUGS.join(', ')}.`
    ].join(' ');

    const generationConfig = {
      temperature: 0.0,
      responseMimeType: 'application/json',
      responseSchema: this.buildSchema()
    };

    const thinkingConfig = buildSystem1ThinkingConfig(modelName);
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify({ topicTitle, items: formattedItems }) }]
          }
        ],
        generationConfig
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const error = new Error(`Gemini API hatası (${res.status} - ${modelName}): ${errText.slice(0, 240)}`);
      error.httpStatus = res.status;
      throw error;
    }

    const payload = await res.json();
    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const textPart = parts.find((p) => !p.thought && typeof p.text === 'string') || parts[0];
    const rawJsonText = textPart?.text || '{}';
    return JSON.parse(rawJsonText);
  }

  async classifyChunk(topicTitle, chunk, { strict = false, onExternalHttpCall } = {}) {
    const modelsToTry = this.getCandidateModels();
    let parsed = null;
    let lastError = null;

    for (const candidateModel of modelsToTry) {
      try {
        if (typeof onExternalHttpCall === 'function') {
          onExternalHttpCall();
        }
        parsed = await this.requestModelGenerate(candidateModel, topicTitle, chunk);
        this.model = candidateModel;
        break;
      } catch (err) {
        lastError = err;
        // Seçilen model bu hesapta/projede yoksa (404) bir sonraki aday modeli dene;
        // 400/401/403/429/500 hatalarında ASLA yeniden deneme döngüsüne girme!
        if (err.httpStatus === 404) {
          continue;
        }
        throw err;
      }
    }

    if (!parsed) {
      throw lastError || new Error('Uygun bir Gemini modeli yanıt vermedi.');
    }

    const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions : [];
    const resultMap = new Map();
    for (const item of decisions) {
      if (item && item.entryId != null) {
        resultMap.set(Number(item.entryId), normalizeDecision(item, this.name));
      }
    }

    const topicChannelsByTitle = new Map();
    if (Array.isArray(parsed?.topicChannels)) {
      if (parsed.topicChannels.every((x) => typeof x === 'string')) {
        const clean = normalizeTopicChannels(parsed.topicChannels);
        if (clean.length > 0 && topicTitle) {
          topicChannelsByTitle.set(normalizeTitleKey(topicTitle), clean);
        }
      } else {
        for (const tc of parsed.topicChannels) {
          if (!tc || typeof tc !== 'object') continue;
          const tKey = normalizeTitleKey(tc.topicTitle || topicTitle);
          const clean = normalizeTopicChannels(tc.channels);
          if (tKey && clean.length > 0) {
            const prev = topicChannelsByTitle.get(tKey) || [];
            topicChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...clean])).slice(0, 3));
          }
        }
      }
    }
    resultMap.topicChannelsByTitle = topicChannelsByTitle;
    resultMap.topicChannels = topicChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];

    if (!strict && this.fallbackAdapter) {
      for (const entry of chunk) {
        const id = Number(entry.entryId);
        if (!resultMap.has(id)) {
          resultMap.set(
            id,
            this.fallbackAdapter.classifyOne(entry.topicTitle || topicTitle, entry.content)
          );
        }
      }
    }

    return resultMap;
  }

  async classifyBatch(topicTitle, entries, hooks = {}) {
    const combined = new Map();
    const mergedChannelsByTitle = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk, hooks);
      for (const [k, v] of chunkResult.entries()) {
        combined.set(k, v);
      }
      if (chunkResult.topicChannelsByTitle instanceof Map) {
        for (const [tKey, chs] of chunkResult.topicChannelsByTitle.entries()) {
          const prev = mergedChannelsByTitle.get(tKey) || [];
          mergedChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...chs])).slice(0, 3));
        }
      }
    }
    combined.topicChannelsByTitle = mergedChannelsByTitle;
    combined.topicChannels = mergedChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];
    return combined;
  }
}

/**
 * Jev System-1 TypeSafe API Adapter (Doğal System-1: thinking kısma ayarı gerekmez, doğrudan choice/score/topicChannels şeması gönderilir)
 */
class JevClassifierAdapter {
  constructor({ apiKey, apiUrl, model = 'jev-system-1', fallbackAdapter, timeoutMs = config.safety.aiTimeoutMs }) {
    this.name = 'jev';
    this.apiKey = apiKey;
    this.apiUrl = apiUrl || config.classifier.jevApiUrl;
    this.model = model || 'jev-system-1';
    this.fallbackAdapter = fallbackAdapter;
    this.timeoutMs = timeoutMs;
  }

  async classifyChunk(topicTitle, chunk, { strict = false, onExternalHttpCall } = {}) {
    if (typeof onExternalHttpCall === 'function') {
      onExternalHttpCall();
    }
    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({
        mode: 'system-1',
        schema: {
          choice: VALID_CATEGORIES,
          score: { min: 1, max: 10, integer: true },
          probabilities: true,
          topicChannels: {
            choices: TOPIC_CHANNEL_SLUGS,
            maxItems: 2
          }
        },
        inputs: chunk.map((e) => ({
          entryId: Number(e.entryId),
          topicTitle: e.topicTitle || topicTitle,
          prompt: `[Başlık]: ${e.topicTitle || topicTitle}\n[Yorum]: ${e.content}`
        }))
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`Jev API hatası (${res.status}): ${errText.slice(0, 200)}`);
      err.httpStatus = res.status;
      throw err;
    }

    const data = await res.json();
    const outputs = Array.isArray(data?.decisions || data?.results) ? (data.decisions || data.results) : [];
    const resultMap = new Map();
    for (const item of outputs) {
      if (item && item.entryId != null) {
        resultMap.set(
          Number(item.entryId),
          normalizeDecision(
            {
              category: item.choice || item.category,
              score: item.score,
              probabilities: item.probabilities
            },
            this.name
          )
        );
      }
    }

    const topicChannelsByTitle = extractTopicChannelsMap(data?.topicChannels, topicTitle);
    resultMap.topicChannelsByTitle = topicChannelsByTitle;
    resultMap.topicChannels = topicChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];

    if (!strict && this.fallbackAdapter) {
      for (const entry of chunk) {
        const id = Number(entry.entryId);
        if (!resultMap.has(id)) {
          resultMap.set(id, this.fallbackAdapter.classifyOne(entry.topicTitle || topicTitle, entry.content));
        }
      }
    }
    return resultMap;
  }

  async classifyBatch(topicTitle, entries, hooks = {}) {
    const combined = new Map();
    const mergedChannelsByTitle = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk, hooks);
      for (const [k, v] of chunkResult.entries()) {
        combined.set(k, v);
      }
      if (chunkResult.topicChannelsByTitle instanceof Map) {
        for (const [tKey, chs] of chunkResult.topicChannelsByTitle.entries()) {
          const prev = mergedChannelsByTitle.get(tKey) || [];
          mergedChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...chs])).slice(0, 3));
        }
      }
    }
    combined.topicChannelsByTitle = mergedChannelsByTitle;
    combined.topicChannels = mergedChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];
    return combined;
  }
}

/**
 * OpenAI & Groq (OpenAI-uyumlu Chat Completions) System-1 Adapter
 * Reasoning modellerde otomatik reasoning_effort="minimal"/"low", standart modellerde temperature=0 + JSON çıktı zorlar.
 */
class OpenAICompatibleClassifierAdapter {
  constructor({
    providerName = 'openai',
    apiKey,
    model,
    apiUrl,
    fallbackAdapter,
    timeoutMs = config.safety.aiTimeoutMs
  }) {
    this.name = providerName;
    this.apiKey = apiKey;
    const isGroq = providerName === 'groq';
    this.model = model || (isGroq ? 'llama-3.1-8b-instant' : 'gpt-4o-mini');
    this.apiUrl =
      apiUrl ||
      (isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions');
    this.fallbackAdapter = fallbackAdapter;
    this.timeoutMs = timeoutMs;
  }

  buildRequestBody(topicTitle, chunk) {
    const { systemInstruction, userPrompt } = buildSharedSystem1Prompt(topicTitle, chunk);
    const cleanModel = String(this.model || '').toLowerCase();
    const isReasoningModel = this.name === 'openai' && /^(o1|o3|o4|gpt-5)\b/.test(cleanModel);

    const body = {
      model: this.model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt }
      ]
    };

    if (isReasoningModel) {
      body.reasoning_effort = /^gpt-5/.test(cleanModel) ? 'minimal' : 'low';
    } else {
      body.temperature = 0;
    }
    return body;
  }

  async classifyChunk(topicTitle, chunk, { strict = false, onExternalHttpCall } = {}) {
    if (typeof onExternalHttpCall === 'function') {
      onExternalHttpCall();
    }
    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify(this.buildRequestBody(topicTitle, chunk))
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(
        `${getProviderLabel(this.name)} API hatası (${res.status}): ${errText.slice(0, 200)}`
      );
      err.httpStatus = res.status;
      throw err;
    }

    const data = await res.json();
    const rawText = data?.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new Error(`${getProviderLabel(this.name)} boş içerik döndürdü.`);
    }

    const parsed = JSON.parse(stripJsonCodeFence(rawText));
    const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions : [];
    const resultMap = new Map();
    for (const item of decisions) {
      if (item && item.entryId != null) {
        resultMap.set(Number(item.entryId), normalizeDecision(item, this.name));
      }
    }

    const topicChannelsByTitle = extractTopicChannelsMap(parsed?.topicChannels, topicTitle);
    resultMap.topicChannelsByTitle = topicChannelsByTitle;
    resultMap.topicChannels = topicChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];

    if (!strict && this.fallbackAdapter) {
      for (const entry of chunk) {
        const id = Number(entry.entryId);
        if (!resultMap.has(id)) {
          resultMap.set(id, this.fallbackAdapter.classifyOne(entry.topicTitle || topicTitle, entry.content));
        }
      }
    }
    return resultMap;
  }

  async classifyBatch(topicTitle, entries, hooks = {}) {
    const combined = new Map();
    const mergedChannelsByTitle = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk, hooks);
      for (const [k, v] of chunkResult.entries()) {
        combined.set(k, v);
      }
      if (chunkResult.topicChannelsByTitle instanceof Map) {
        for (const [tKey, chs] of chunkResult.topicChannelsByTitle.entries()) {
          const prev = mergedChannelsByTitle.get(tKey) || [];
          mergedChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...chs])).slice(0, 3));
        }
      }
    }
    combined.topicChannelsByTitle = mergedChannelsByTitle;
    combined.topicChannels = mergedChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];
    return combined;
  }
}

/**
 * Anthropic Claude System-1 Adapter (temperature=0 + zorunlu tool_choice ile %100 şemaya uygun hızlı çıktı)
 */
class AnthropicClassifierAdapter {
  constructor({
    apiKey,
    model = 'claude-3-5-haiku-latest',
    apiUrl = 'https://api.anthropic.com/v1/messages',
    fallbackAdapter,
    timeoutMs = config.safety.aiTimeoutMs
  }) {
    this.name = 'claude';
    this.apiKey = apiKey;
    this.model = model || 'claude-3-5-haiku-latest';
    this.apiUrl = apiUrl;
    this.fallbackAdapter = fallbackAdapter;
    this.timeoutMs = timeoutMs;
  }

  buildRequestBody(topicTitle, chunk) {
    const { systemInstruction, userPrompt } = buildSharedSystem1Prompt(topicTitle, chunk);
    return {
      model: this.model,
      max_tokens: 2048,
      temperature: 0,
      system: systemInstruction,
      tools: [
        {
          name: 'submit_classification',
          description: 'Ekşi Sözlük yorumları için System-1 sınıflandırma ve kanal sonuçlarını kaydet.',
          input_schema: {
            type: 'object',
            properties: {
              decisions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    entryId: { type: 'integer' },
                    category: { type: 'string', enum: VALID_CATEGORIES },
                    score: { type: 'integer' },
                    probabilities: {
                      type: 'object',
                      properties: {
                        bilgi: { type: 'number' },
                        mizah: { type: 'number' },
                        ironi: { type: 'number' },
                        yakinma: { type: 'number' }
                      },
                      required: ['bilgi', 'mizah', 'ironi', 'yakinma']
                    }
                  },
                  required: ['entryId', 'category', 'score', 'probabilities']
                }
              },
              topicChannels: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    topicTitle: { type: 'string' },
                    channels: {
                      type: 'array',
                      items: { type: 'string', enum: TOPIC_CHANNEL_SLUGS }
                    }
                  },
                  required: ['topicTitle', 'channels']
                }
              }
            },
            required: ['decisions']
          }
        }
      ],
      tool_choice: { type: 'tool', name: 'submit_classification' },
      messages: [{ role: 'user', content: userPrompt }]
    };
  }

  async classifyChunk(topicTitle, chunk, { strict = false, onExternalHttpCall } = {}) {
    if (typeof onExternalHttpCall === 'function') {
      onExternalHttpCall();
    }
    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify(this.buildRequestBody(topicTitle, chunk))
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`Anthropic Claude API hatası (${res.status}): ${errText.slice(0, 200)}`);
      err.httpStatus = res.status;
      throw err;
    }

    const data = await res.json();
    const contentBlocks = Array.isArray(data?.content) ? data.content : [];
    const toolBlock = contentBlocks.find((b) => b?.type === 'tool_use' && b?.input);
    const parsed = toolBlock
      ? toolBlock.input
      : JSON.parse(stripJsonCodeFence(contentBlocks.find((b) => b?.text)?.text || '{}'));

    const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions : [];
    const resultMap = new Map();
    for (const item of decisions) {
      if (item && item.entryId != null) {
        resultMap.set(Number(item.entryId), normalizeDecision(item, this.name));
      }
    }

    const topicChannelsByTitle = extractTopicChannelsMap(parsed?.topicChannels, topicTitle);
    resultMap.topicChannelsByTitle = topicChannelsByTitle;
    resultMap.topicChannels = topicChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];

    if (!strict && this.fallbackAdapter) {
      for (const entry of chunk) {
        const id = Number(entry.entryId);
        if (!resultMap.has(id)) {
          resultMap.set(id, this.fallbackAdapter.classifyOne(entry.topicTitle || topicTitle, entry.content));
        }
      }
    }
    return resultMap;
  }

  async classifyBatch(topicTitle, entries, hooks = {}) {
    const combined = new Map();
    const mergedChannelsByTitle = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk, hooks);
      for (const [k, v] of chunkResult.entries()) {
        combined.set(k, v);
      }
      if (chunkResult.topicChannelsByTitle instanceof Map) {
        for (const [tKey, chs] of chunkResult.topicChannelsByTitle.entries()) {
          const prev = mergedChannelsByTitle.get(tKey) || [];
          mergedChannelsByTitle.set(tKey, Array.from(new Set([...prev, ...chs])).slice(0, 3));
        }
      }
    }
    combined.topicChannelsByTitle = mergedChannelsByTitle;
    combined.topicChannels = mergedChannelsByTitle.get(normalizeTitleKey(topicTitle)) || [];
    return combined;
  }
}

/**
 * Strategy Yöneticisi + Dakikalık Kota Devre Kesicisi (Circuit Breaker)
 */
class ClassifierService {
  constructor(customConfig = config.classifier, safetyConfig = config.safety) {
    this.mockAdapter = new MockClassifierAdapter();
    this.safety = {
      maxAiCallsPerMinute: safetyConfig?.maxAiCallsPerMinute || 10,
      maxEntriesPerClassifyCall: safetyConfig?.maxEntriesPerClassifyCall || 30,
      cooldownOn429Ms: safetyConfig?.cooldownOn429Ms || 60000
    };
    this.recentExternalCallTs = [];
    this.cooldownUntil = 0;
    this.configure(customConfig);
    this.resetStats();
  }

  configure(classifierConfig = config.classifier) {
    const requested = String(classifierConfig.requestedProvider || 'gemini').toLowerCase();
    this.requestedProvider = requested;
    this.configuredModel = classifierConfig.geminiModel || 'gemini-3.5-flash-lite';
    this.hasGeminiKey = Boolean(classifierConfig.geminiApiKey && classifierConfig.geminiApiKey.trim());
    this.cooldownUntil = 0;

    if (requested === 'gemini' && this.hasGeminiKey) {
      this.adapter = new GeminiClassifierAdapter({
        apiKey: classifierConfig.geminiApiKey.trim(),
        model: this.configuredModel,
        fallbackAdapter: this.mockAdapter
      });
      this.isFallback = false;
    } else if (requested === 'jev' && classifierConfig.jevApiKey) {
      this.adapter = new JevClassifierAdapter({
        apiKey: classifierConfig.jevApiKey.trim(),
        apiUrl: classifierConfig.jevApiUrl,
        fallbackAdapter: this.mockAdapter
      });
      this.isFallback = false;
    } else {
      this.adapter = this.mockAdapter;
      this.isFallback = requested !== 'mock';
    }
  }

  resetStats() {
    this.stats = {
      batchCalls: 0,
      entriesClassified: 0,
      externalHttpCalls: 0,
      circuitBreakerTrips: 0
    };
    this.recentExternalCallTs = [];
    this.cooldownUntil = 0;
  }

  pruneSlidingWindow(now = Date.now()) {
    this.recentExternalCallTs = this.recentExternalCallTs.filter((ts) => now - ts < 60000);
  }

  checkAndConsumeExternalQuota() {
    const now = Date.now();
    if (now < this.cooldownUntil) {
      const waitSec = Math.ceil((this.cooldownUntil - now) / 1000);
      const err = new Error(`Kota koruma soğuması aktif (${waitSec} sn kaldı).`);
      err.code = 'AI_CIRCUIT_OPEN';
      err.statusCode = 429;
      throw err;
    }

    this.pruneSlidingWindow(now);
    if (this.recentExternalCallTs.length >= this.safety.maxAiCallsPerMinute) {
      this.stats.circuitBreakerTrips += 1;
      const err = new Error(
        `Dakikalık maksimum AI istek sınırına (${this.safety.maxAiCallsPerMinute}/dk) ulaşıldı; sonsuz döngü/kota aşımı engellendi.`
      );
      err.code = 'AI_RATE_CAP_REACHED';
      err.statusCode = 429;
      throw err;
    }

    this.recentExternalCallTs.push(now);
    this.stats.externalHttpCalls += 1;
  }

  getStats() {
    this.pruneSlidingWindow();
    return {
      ...this.stats,
      callsInLastMinute: this.recentExternalCallTs.length,
      maxAiCallsPerMinute: this.safety.maxAiCallsPerMinute,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - Date.now())
    };
  }

  getStatus() {
    return {
      requestedProvider: this.requestedProvider,
      activeProvider: this.adapter.name,
      isFallback: this.isFallback,
      hasGeminiKey: Boolean(this.hasGeminiKey),
      model: this.adapter.name === 'gemini' ? this.adapter.model : this.configuredModel,
      thinkingMode:
        this.adapter.name === 'gemini'
          ? buildSystem1ThinkingConfig(this.adapter.model) || null
          : null,
      batchChunkSize: BATCH_CHUNK_SIZE,
      maxEntriesPerCall: this.safety.maxEntriesPerClassifyCall,
      stats: this.getStats()
    };
  }

  buildUserScopedAdapter({
    apiKey,
    provider = 'auto',
    model = '',
    apiUrl = '',
    fallbackAdapter = this.mockAdapter
  }) {
    const resolvedProvider = detectProviderFromApiKey(apiKey, provider);
    const cleanModel = String(model || '').trim();
    const cleanUrl = String(apiUrl || '').trim();

    if (resolvedProvider === 'jev') {
      let targetUrl = config.classifier.jevApiUrl;
      if (cleanUrl) {
        if (!isSafeExternalAiUrl(cleanUrl)) {
          const err = new Error(
            'Geçersiz Jev API adresi. Yalnızca güvenli HTTPS uç noktası kullanılabilir.'
          );
          err.statusCode = 400;
          throw err;
        }
        targetUrl = cleanUrl;
      }
      return {
        provider: 'jev',
        adapter: new JevClassifierAdapter({
          apiKey,
          apiUrl: targetUrl,
          model: cleanModel || PROVIDER_CATALOG.jev.defaultModel,
          fallbackAdapter
        })
      };
    }

    if (resolvedProvider === 'openai' || resolvedProvider === 'groq') {
      const defModel = PROVIDER_CATALOG[resolvedProvider].defaultModel;
      let targetUrl = undefined;
      if (cleanUrl) {
        if (!isSafeExternalAiUrl(cleanUrl)) {
          const err = new Error('Geçersiz API adresi. Yalnızca güvenli HTTPS uç noktası kullanılabilir.');
          err.statusCode = 400;
          throw err;
        }
        targetUrl = cleanUrl;
      }
      return {
        provider: resolvedProvider,
        adapter: new OpenAICompatibleClassifierAdapter({
          providerName: resolvedProvider,
          apiKey,
          model: cleanModel || defModel,
          apiUrl: targetUrl,
          fallbackAdapter
        })
      };
    }

    if (resolvedProvider === 'claude') {
      return {
        provider: 'claude',
        adapter: new AnthropicClassifierAdapter({
          apiKey,
          model: cleanModel || PROVIDER_CATALOG.claude.defaultModel,
          fallbackAdapter
        })
      };
    }

    const targetModel = cleanModel || this.configuredModel || PROVIDER_CATALOG.gemini.defaultModel;
    return {
      provider: 'gemini',
      adapter: new GeminiClassifierAdapter({
        apiKey,
        model: targetModel,
        fallbackAdapter
      })
    };
  }

  async classifyEntries(
    topicTitle,
    entries,
    {
      strictExternal = false,
      overrideApiKey = '',
      overrideProvider = 'auto',
      overrideModel = '',
      overrideApiUrl = ''
    } = {}
  ) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return new Map();
    }

    // Tek çağrıda işlenebilecek maksimum entry tavanı (ör. 30 entry)
    const boundedEntries = entries.slice(0, this.safety.maxEntriesPerClassifyCall);
    this.stats.batchCalls += 1;
    this.stats.entriesClassified += boundedEntries.length;

    // BYOK (Bring Your Own Key): Kullanıcı kendi AI anahtarını gönderdiyse (Gemini, Jev AI, OpenAI, Claude, Groq)
    // sunucu kotasını veya global ayarları etkilemeden yalnızca bu istek için geçici adaptör kullanılır.
    const cleanOverrideKey = String(overrideApiKey || '').trim();
    if (cleanOverrideKey) {
      const resolvedProvider = detectProviderFromApiKey(cleanOverrideKey, overrideProvider);
      try {
        const { adapter: userScopedAdapter } = this.buildUserScopedAdapter({
          apiKey: cleanOverrideKey,
          provider: resolvedProvider,
          model: overrideModel,
          apiUrl: overrideApiUrl,
          fallbackAdapter: this.mockAdapter
        });
        return await userScopedAdapter.classifyBatch(topicTitle, boundedEntries, {
          strict: strictExternal,
          onExternalHttpCall: () => {
            this.stats.externalHttpCalls += 1;
          }
        });
      } catch (err) {
        const safeErr = new Error(sanitizeErrorMessage(err));
        safeErr.httpStatus = err.httpStatus;
        safeErr.statusCode = err.httpStatus || err.statusCode;

        if (strictExternal) {
          throw safeErr;
        }

        const statusTag = err.httpStatus || err.statusCode || err.code || 'hata';
        const warningText = `Kendi ${getProviderLabel(resolvedProvider)} API anahtarınız yanıt vermedi (${statusTag}); güvenli sunucu yedeği kullanıldı.`;
        console.warn(`[mert-sozluk-byok] ${warningText}`);

        // Ortak canlı veritabanına sahte 'mock' puanı yazmamak için önce sunucunun gerçek adaptörünü dene!
        if (this.adapter.name !== 'mock') {
          try {
            const serverResult = await this.adapter.classifyBatch(topicTitle, boundedEntries, {
              onExternalHttpCall: () => this.checkAndConsumeExternalQuota()
            });
            serverResult.byokFallbackError = warningText;
            return serverResult;
          } catch (serverErr) {
            if (
              serverErr.httpStatus === 429 ||
              serverErr.httpStatus === 401 ||
              serverErr.httpStatus === 403
            ) {
              this.cooldownUntil = Date.now() + this.safety.cooldownOn429Ms;
              this.stats.circuitBreakerTrips += 1;
            }
          }
        }

        const mockResult = await this.mockAdapter.classifyBatch(topicTitle, boundedEntries);
        mockResult.byokFallbackError = warningText;
        return mockResult;
      }
    }

    if (this.adapter.name === 'mock') {
      return this.mockAdapter.classifyBatch(topicTitle, boundedEntries);
    }

    try {
      return await this.adapter.classifyBatch(topicTitle, boundedEntries, {
        onExternalHttpCall: () => this.checkAndConsumeExternalQuota()
      });
    } catch (err) {
      // 429 / 401 / 403 durumunda 60 sn devre kesici soğuması başlat — ASLA sonsuz döngüye girme!
      if (err.httpStatus === 429 || err.httpStatus === 401 || err.httpStatus === 403) {
        this.cooldownUntil = Date.now() + this.safety.cooldownOn429Ms;
        this.stats.circuitBreakerTrips += 1;
      }

      if (strictExternal) {
        throw err;
      }

      // Pasif eklenti beslemesinde hata olursa akışı kırmadan yerel motorla güvenli tamamla
      console.warn(`[suzgec-guard] Dış AI çağrısı koruma kalkanına takıldı, yerel yedek kullanıldı: ${err.message}`);
      return this.mockAdapter.classifyBatch(topicTitle, boundedEntries);
    }
  }

  async testUserApiConnection({
    apiKey,
    provider = 'auto',
    model = '',
    apiUrl = '',
    isUserScoped = false
  } = {}) {
    const keyToUse = String(apiKey || (!isUserScoped ? config.classifier.geminiApiKey : '') || '').trim();
    if (!keyToUse) {
      const err = new Error('Test için geçerli bir API anahtarı girilmelidir.');
      err.statusCode = 400;
      throw err;
    }

    const { provider: resolvedProvider, adapter: probeAdapter } = this.buildUserScopedAdapter({
      apiKey: keyToUse,
      provider,
      model,
      apiUrl,
      fallbackAdapter: null
    });

    const sampleTitle = 'veritabanı indeksleme mimarisi';
    const sampleEntry = {
      entryId: 1,
      content:
        'B-Tree indeksler aralık sorgularında logaritmik erişim sağlarken, yüksek kardinaliteli metin aramalarında ters çevrilmiş indeks (FULLTEXT) tercih edilir.'
    };

    const startedAt = Date.now();
    const map = await probeAdapter.classifyChunk(sampleTitle, [sampleEntry], {
      strict: true,
      onExternalHttpCall: () => {
        if (!isUserScoped) {
          this.checkAndConsumeExternalQuota();
        }
      }
    });
    const latencyMs = Date.now() - startedAt;
    const sampleDecision = map.get(1);

    return {
      ok: true,
      provider: resolvedProvider,
      providerLabel: getProviderLabel(resolvedProvider),
      nativeSystem1: Boolean(PROVIDER_CATALOG[resolvedProvider]?.nativeSystem1),
      modelUsed: probeAdapter.model,
      thinkingConfig:
        resolvedProvider === 'gemini' ? buildSystem1ThinkingConfig(probeAdapter.model) || null : null,
      latencyMs,
      sampleDecision
    };
  }

  async testGeminiConnection({ apiKey, model, isUserScoped = false } = {}) {
    return this.testUserApiConnection({
      apiKey,
      provider: 'gemini',
      model,
      isUserScoped
    });
  }
}

const classifierService = new ClassifierService();

module.exports = {
  VALID_CATEGORIES,
  TOPIC_CHANNEL_SLUGS,
  BATCH_CHUNK_SIZE,
  PROVIDER_CATALOG,
  BYOK_PROVIDERS,
  getProviderLabel,
  detectProviderFromApiKey,
  isSafeExternalAiUrl,
  buildSystem1ThinkingConfig,
  normalizeDecision,
  normalizeTopicChannels,
  normalizeTitleKey,
  inferTopicChannelsLocally,
  MockClassifierAdapter,
  GeminiClassifierAdapter,
  JevClassifierAdapter,
  OpenAICompatibleClassifierAdapter,
  AnthropicClassifierAdapter,
  ClassifierService,
  classifierService
};
