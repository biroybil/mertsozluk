const config = require('../config');

const VALID_CATEGORIES = ['bilgi', 'mizah', 'ironi', 'yakinma'];
const BATCH_CHUNK_SIZE = 15;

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
    for (const entry of entries) {
      map.set(Number(entry.entryId), this.classifyOne(entry.topicTitle || topicTitle, entry.content));
    }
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
      'probabilities: 4 kategorinin toplamı tam 1.0 olacak olasılık ağırlıkları.'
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
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk, hooks);
      for (const [k, v] of chunkResult.entries()) {
        combined.set(k, v);
      }
    }
    return combined;
  }
}

/**
 * Jev System-1 TypeSafe API Adapter (Choice + Score)
 */
class JevClassifierAdapter {
  constructor({ apiKey, apiUrl, fallbackAdapter, timeoutMs = config.safety.aiTimeoutMs }) {
    this.name = 'jev';
    this.apiKey = apiKey;
    this.apiUrl = apiUrl;
    this.fallbackAdapter = fallbackAdapter;
    this.timeoutMs = timeoutMs;
  }

  async classifyBatch(topicTitle, entries, { onExternalHttpCall } = {}) {
    const combined = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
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
            probabilities: true
          },
          inputs: chunk.map((e) => ({
            entryId: Number(e.entryId),
            prompt: `[Başlık]: ${topicTitle}\n[Yorum]: ${e.content}`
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
      for (const item of outputs) {
        if (item && item.entryId != null) {
          combined.set(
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

      for (const entry of chunk) {
        const id = Number(entry.entryId);
        if (!combined.has(id)) {
          combined.set(id, this.fallbackAdapter.classifyOne(topicTitle, entry.content));
        }
      }
    }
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

  async classifyEntries(
    topicTitle,
    entries,
    { strictExternal = false, overrideApiKey = '', overrideModel = '' } = {}
  ) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return new Map();
    }

    // Tek çağrıda işlenebilecek maksimum entry tavanı (ör. 30 entry)
    const boundedEntries = entries.slice(0, this.safety.maxEntriesPerClassifyCall);
    this.stats.batchCalls += 1;
    this.stats.entriesClassified += boundedEntries.length;

    // BYOK (Bring Your Own Key): Kullanıcı kendi Gemini API anahtarını gönderdiyse
    // sunucu kotasını veya global ayarları etkilemeden yalnızca bu istek için geçici adaptör kullanılır.
    const cleanOverrideKey = String(overrideApiKey || '').trim();
    if (cleanOverrideKey) {
      const targetModel = String(overrideModel || this.configuredModel || 'gemini-3.5-flash-lite').trim();
      const userScopedAdapter = new GeminiClassifierAdapter({
        apiKey: cleanOverrideKey,
        model: targetModel,
        fallbackAdapter: this.mockAdapter
      });
      try {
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

        const statusTag = err.httpStatus || err.code || 'hata';
        const warningText = `Kendi Gemini API anahtarınız yanıt vermedi (${statusTag}); güvenli sunucu yedeği kullanıldı.`;
        console.warn(`[mert-sozluk-byok] ${warningText}`);

        // Ortak canlı veritabanına sahte 'mock' puanı yazmamak için önce sunucunun gerçek Gemini adaptörünü dene!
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

  async testGeminiConnection({ apiKey, model, isUserScoped = false } = {}) {
    const keyToUse = String(apiKey || (!isUserScoped ? config.classifier.geminiApiKey : '') || '').trim();
    if (!keyToUse) {
      const err = new Error('Test için geçerli bir GEMINI_API_KEY girilmelidir.');
      err.statusCode = 400;
      throw err;
    }

    const probeAdapter = new GeminiClassifierAdapter({
      apiKey: keyToUse,
      model: String(model || this.configuredModel || 'gemini-3.5-flash-lite').trim(),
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
      modelUsed: probeAdapter.model,
      thinkingConfig: buildSystem1ThinkingConfig(probeAdapter.model) || null,
      latencyMs,
      sampleDecision
    };
  }
}

const classifierService = new ClassifierService();

module.exports = {
  VALID_CATEGORIES,
  BATCH_CHUNK_SIZE,
  buildSystem1ThinkingConfig,
  normalizeDecision,
  MockClassifierAdapter,
  GeminiClassifierAdapter,
  JevClassifierAdapter,
  ClassifierService,
  classifierService
};
