const express = require('express');
const config = require('../server/config');
const {
  CHANNELS,
  TOPICS,
  getChannelBySlug,
  getTopicsByChannel,
  getTopicById,
  getEntryWithTopic
} = require('./data');
const { renderTopicPage, renderPersonalPage } = require('./renderer');

function createMockEksiApp() {
  const app = express();

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'mock-eksi',
      channelCount: CHANNELS.length,
      topicCount: TOPICS.length
    });
  });

  app.get('/', (req, res) => {
    const q = String(req.query.q || '').trim().toLocaleLowerCase('tr-TR');
    if (q) {
      const matched = TOPICS.find((t) => t.title.toLocaleLowerCase('tr-TR').includes(q));
      if (matched) {
        return res.redirect(302, `/${matched.slug}--${matched.eksiTopicId}`);
      }
    }
    return res.redirect(302, '/basliklar/gundem');
  });

  app.get('/basliklar/gundem', (_req, res) => {
    const channelObj = getChannelBySlug('gundem');
    const sidebarTopics = getTopicsByChannel('gundem');
    const activeTopic = sidebarTopics[0];
    res
      .status(200)
      .type('html')
      .send(
        renderTopicPage({
          channels: CHANNELS,
          activeChannel: channelObj,
          sidebarTopics,
          topic: activeTopic
        })
      );
  });

  app.get('/basliklar/kanal/:slug', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const channelObj = getChannelBySlug(slug);
    if (!channelObj) {
      return res
        .status(404)
        .type('html')
        .send(
          renderPersonalPage({
            channels: CHANNELS,
            heading: 'kanal bulunamadı',
            bodyText: `'${slug}' adında bir kanal mevcut değil.`
          })
        );
    }

    const sidebarTopics = getTopicsByChannel(slug);
    const activeTopic = sidebarTopics[0];
    return res
      .status(200)
      .type('html')
      .send(
        renderTopicPage({
          channels: CHANNELS,
          activeChannel: channelObj,
          sidebarTopics,
          topic: activeTopic
        })
      );
  });

  app.get('/entry/:entryId', (req, res) => {
    const entryId = Number(req.params.entryId);
    const found = getEntryWithTopic(entryId);
    if (!found) {
      return res
        .status(404)
        .type('html')
        .send(
          renderPersonalPage({
            channels: CHANNELS,
            heading: 'entry bulunamadı',
            bodyText: `#${req.params.entryId} numaralı entry bulunamadı.`
          })
        );
    }

    const topic = getTopicById(found.eksiTopicId);
    const channelObj = getChannelBySlug(topic.channel) || CHANNELS[0];
    const sidebarTopics = getTopicsByChannel(channelObj.slug);

    return res
      .status(200)
      .type('html')
      .send(
        renderTopicPage({
          channels: CHANNELS,
          activeChannel: channelObj,
          sidebarTopics,
          topic,
          singleEntry: found.entry
        })
      );
  });

  // Kişisel / özel sayfa simülasyonu (#6 eklenti gizlilik filtresi testi için)
  app.get('/biri/:nick', (req, res) => {
    res
      .status(200)
      .type('html')
      .send(
        renderPersonalPage({
          channels: CHANNELS,
          heading: `yazar profili: ${req.params.nick}`,
          bodyText: 'Bu sayfa kişisel yazar profilidir; Süzgeç pasif eklentisi burada veri okumaz.'
        })
      );
  });

  app.get('/mesaj', (_req, res) => {
    res
      .status(200)
      .type('html')
      .send(
        renderPersonalPage({
          channels: CHANNELS,
          heading: 'mesajlar',
          bodyText: 'Özel mesaj kutusu (gizlilik korumalı alan).'
        })
      );
  });

  // Başlık rotası: /:slug--:topicId
  app.get(/^\/([a-z0-9-]+)--(\d+)\/?$/i, (req, res) => {
    const topicId = Number(req.params[1]);
    const topic = getTopicById(topicId);
    if (!topic) {
      return res
        .status(404)
        .type('html')
        .send(
          renderPersonalPage({
            channels: CHANNELS,
            heading: 'başlık bulunamadı',
            bodyText: 'Aradığınız başlık mock-eksi veri setinde yer almıyor.'
          })
        );
    }

    const channelObj = getChannelBySlug(topic.channel) || CHANNELS[0];
    const sidebarTopics = getTopicsByChannel(channelObj.slug);

    return res
      .status(200)
      .type('html')
      .send(
        renderTopicPage({
          channels: CHANNELS,
          activeChannel: channelObj,
          sidebarTopics,
          topic
        })
      );
  });

  return app;
}

function startMockEksiServer(port = config.mockEksiPort) {
  const app = createMockEksiApp();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      const actualPort = server.address().port;
      console.log(`[mock-eksi] Gerçekçi Ekşi HTML sunucusu çalışıyor: http://localhost:${actualPort}`);
      resolve({ app, server, port: actualPort });
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startMockEksiServer().catch((err) => {
    console.error('[mock-eksi] Başlatma hatası:', err.message);
    process.exit(1);
  });
}

module.exports = {
  createMockEksiApp,
  startMockEksiServer
};
