const config = require('../config');

const VALID_CATEGORIES = ['bilgi', 'mizah', 'ironi', 'yakinma'];
const BATCH_CHUNK_SIZE = 12;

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

  // Olasılıkları 4 ondalık basamağa yuvarla ve toplamın tam 1.0000 olmasını garanti et
  const normalized = {};
  for (const cat of VALID_CATEGORIES) {
    normalized[cat] = Number((weights[cat] / sum).toFixed(4));
  }

  // En yüksek olasılıklı kategoriyi bul ve yuvarlama farkını ona ekle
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
 * API anahtarı olmadığında [Başlık] + [Yorum] bağlamını Türkçe dil ipuçlarıyla analiz eder.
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
      map.set(Number(entry.entryId), this.classifyOne(topicTitle, entry.content));
    }
    return map;
  }
}

/**
 * Google AI Studio Gemini Structured Output Adapter (JSON Schema + Batching #4)
 */
class GeminiClassifierAdapter {
  constructor({ apiKey, model, fallbackAdapter }) {
    this.name = 'gemini';
    this.apiKey = apiKey;
    this.model = model || 'gemini-2.5-flash';
    this.fallbackAdapter = fallbackAdapter;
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

  async classifyChunk(topicTitle, chunk) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const formattedItems = chunk.map((e) => ({
      entryId: Number(e.entryId),
      context: `[Başlık]: ${topicTitle}\n[Yorum]: ${e.content}`
    }));

    const systemInstruction = [
      'Sen Ekşi Sözlük yorumlarını Jev System-1 prensibiyle hızlı ve kesin sınıflandıran bir karar motorusun.',
      'Her yorumu mutlaka verilen [Başlık] + [Yorum] bağlamıyla değerlendir.',
      'Kategoriler: bilgi (bilgilendirici/analitik/geliştirici), mizah (espri/geyik), ironi (iğneleme/dalga geçme), yakinma (kişisel şikayet/trol).',
      'score: 1 ile 10 arası entelektüel/bilgilendirici katkı puanı (tamsayı).',
      'probabilities: 4 kategorinin toplamı 1.0 olacak olasılık dağılımı.'
    ].join(' ');

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify({ topicTitle, items: formattedItems }) }]
          }
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: this.buildSchema()
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API hatası (${res.status}): ${errText.slice(0, 200)}`);
    }

    const payload = await res.json();
    const rawJsonText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawJsonText);
    const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions : [];

    const resultMap = new Map();
    for (const item of decisions) {
      if (item && item.entryId != null) {
        resultMap.set(Number(item.entryId), normalizeDecision(item, this.name));
      }
    }

    // Eksik dönen kayıt varsa güvenli yerel yedekle tamamla
    for (const entry of chunk) {
      const id = Number(entry.entryId);
      if (!resultMap.has(id)) {
        resultMap.set(id, this.fallbackAdapter.classifyOne(topicTitle, entry.content));
      }
    }

    return resultMap;
  }

  async classifyBatch(topicTitle, entries) {
    const combined = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResult = await this.classifyChunk(topicTitle, chunk);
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
  constructor({ apiKey, apiUrl, fallbackAdapter }) {
    this.name = 'jev';
    this.apiKey = apiKey;
    this.apiUrl = apiUrl;
    this.fallbackAdapter = fallbackAdapter;
  }

  async classifyBatch(topicTitle, entries) {
    const combined = new Map();
    for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE);
      const res = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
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
        throw new Error(`Jev API hatası (${res.status}): ${errText.slice(0, 200)}`);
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
 * Strategy Yöneticisi ve Telemetri Sayacı (Cache Hit & AI Çağrı Kanıtı için)
 */
class ClassifierService {
  constructor(customConfig = config.classifier) {
    this.mockAdapter = new MockClassifierAdapter();
    this.configure(customConfig);
    this.resetStats();
  }

  configure(classifierConfig = config.classifier) {
    const requested = String(classifierConfig.requestedProvider || 'gemini').toLowerCase();
    this.requestedProvider = requested;

    if (requested === 'gemini' && classifierConfig.geminiApiKey) {
      this.adapter = new GeminiClassifierAdapter({
        apiKey: classifierConfig.geminiApiKey,
        model: classifierConfig.geminiModel,
        fallbackAdapter: this.mockAdapter
      });
      this.isFallback = false;
    } else if (requested === 'jev' && classifierConfig.jevApiKey) {
      this.adapter = new JevClassifierAdapter({
        apiKey: classifierConfig.jevApiKey,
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
      entriesClassified: 0
    };
  }

  getStats() {
    return { ...this.stats };
  }

  getStatus() {
    return {
      requestedProvider: this.requestedProvider,
      activeProvider: this.adapter.name,
      isFallback: this.isFallback,
      model: this.adapter.name === 'gemini' ? this.adapter.model : null,
      stats: this.getStats()
    };
  }

  async classifyEntries(topicTitle, entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return new Map();
    }
    this.stats.batchCalls += 1;
    this.stats.entriesClassified += entries.length;
    return this.adapter.classifyBatch(topicTitle, entries);
  }
}

const classifierService = new ClassifierService();

module.exports = {
  VALID_CATEGORIES,
  normalizeDecision,
  MockClassifierAdapter,
  GeminiClassifierAdapter,
  JevClassifierAdapter,
  ClassifierService,
  classifierService
};
