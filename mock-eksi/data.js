/**
 * Gerçekçi Sahte Ekşi Sözlük Veri Seti
 * - 9 Kanal, 49 Başlık, başlık başına 6–8 gerçekçi Türkçe entry (toplam 336 entry)
 * - 4 Arama Eşiği Test Anahtar Kelimesi:
 *   1) "mimari"    -> 4 Yüksek Yoğunluklu (>=3) + 2 Düşük Yoğunluklu
 *   2) "kuantum"   -> 2 Yüksek Yoğunluklu (==2) + 2 Düşük Yoğunluklu
 *   3) "enflasyon" -> 1 Yüksek Yoğunluklu (==1) + 3 Düşük Yoğunluklu
 *   4) "trafik"    -> 0 Yüksek Yoğunluklu (==0) + 3 Düşük Yoğunluklu
 *   5) "ai" / "js" -> 2 harfli Türkçe/teknik kısa kelime hibrit arama testi
 */

const CHANNELS = [
  { slug: 'gundem', name: 'Gündem', description: 'Günün öne çıkan tartışmaları ve gündem başlıkları' },
  { slug: 'teknoloji', name: 'Teknoloji', description: 'Yazılım mühendisliği, donanım, ağ ve yapay zeka' },
  { slug: 'bilim', name: 'Bilim', description: 'Fizik, biyoloji, bilgisayar bilimi ve temel araştırmalar' },
  { slug: 'tarih', name: 'Tarih', description: 'Uygarlık tarihi, mimarlık mirası ve belge incelemeleri' },
  { slug: 'ekonomi', name: 'Ekonomi', description: 'Makroekonomi, finansal okuryazarlık ve piyasa analizleri' },
  { slug: 'sinema', name: 'Sinema', description: 'Kurgu kuramı, sinematografi, ses ve yönetmenlik' },
  { slug: 'edebiyat', name: 'Edebiyat', description: 'Roman tekniği, şiir geleneği ve çeviri eleştirisi' },
  { slug: 'spor', name: 'Spor', description: 'Egzersiz fizyolojisi, taktik analiz ve saha kültürü' },
  { slug: 'saglik', name: 'Sağlık', description: 'Fizyoloji, metabolizma, uyku bilimi ve klinik ilkeler' }
];

const AUTHORS = [
  'kognitif_mimar', 'gece_derleyicisi', 'veri_madencisi', 'kronik_gozlemci',
  'analog_kurgu', 'ters_muhendis', 'not_tutan_okur', 'istasyon_sefi',
  'bayesian_filozof', 'caylak_analist', 'saha_kenari', 'mikro_ekonomist'
];

function slugifyTr(title) {
  const map = {
    'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u',
    'Ç': 'c', 'Ğ': 'g', 'İ': 'i', 'Ö': 'o', 'Ş': 's', 'Ü': 'u'
  };
  return title
    .replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => map[ch] || ch)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

// Gerçekçi Türkçe entry şablon üreticileri (konuya özgü bağlamla birleşir)
function buildInfoEntry(topicContext, index) {
  const templates = [
    `${topicContext.subject} incelendiğinde temel prensip, ${topicContext.fact1}. teknik literatürde bu yapı ölçülebilir metriklerle değerlendirilir ve sistemin uzun vadeli kararlılığını doğrudan belirler.`,
    `kavramsal çerçevesi çoğu zaman yanlış anlaşılan konudur. özetle ${topicContext.fact2}; pratikte uygularken darboğaz analizi ve veri tutarlılığı birlikte ele alınmalıdır.`,
    `saha araştırmaları ve akademik yayınlar gösteriyor ki ${topicContext.fact3}. özellikle ölçek büyüdükçe ilk başta önemsiz görünen parametreler belirleyici katman haline gelir.`,
    `tarihsel gelişimine bakıldığında üç ana aşamadan geçmiştir: standartlaşma, optimizasyon ve doğrulama. ${topicContext.fact1} ilkesi kavranmadan kurulan modeller hatalı sonuç üretir.`,
    `uygulama rehberi açısından dikkat edilmesi gereken kritik nokta: ${topicContext.fact2}. ölçüm yapılmadan yapılan her yorum eksik kalacaktır; önce referans metrikleri tanımlanmalıdır.`,
    `karşılaştırmalı analiz yapıldığında alternatif yöntemlere göre %30 ila %45 arasında verimlilik farkı doğurabilen yapıdır. bunun ana sebebi ${topicContext.fact3} mekanizmasının kayıpları azaltmasıdır.`,
    `terminoloji düzeyinde netleştirmek gerekirse; sebep-sonuç ilişkisini ${topicContext.fact1} ekseninde kurmak gerekir. doğru dokümantasyon ve tekrarlanabilir deney düzeneği şarttır.`
  ];
  return templates[index % templates.length];
}

function buildHumorEntry(topicContext, index) {
  const templates = [
    `${topicContext.joke || `${topicContext.subject} konuşulunca masada herkesin ciddiyetle kafa sallayıp beş dakika sonra çay söylemesiyle sonuçlanan sevimli durum.`} kahkaha attıran tatlı bir geyik malzemesidir.`,
    `arkadaş ortamında açıldığında üçüncü dakikada konu bir şekilde öğrencilik evindeki bozuk ketıla bağlanıyor, espri kalitesi bir anda zirve yapıyor ahaha.`,
    `ciddi ciddi okumaya başlayıp ikinci paragrafta "acaba ben yanlış gezegende mi yaşıyorum" diye kendi kendime gülmeme sebep olan komik detaylar bütünü.`,
    `uzmanların saatlerce tartıştığı meseleyi mahalle berberinin iki cümlelik espriyle özetleyip herkesi güldürmesi kadar eğlenceli başka bir şey yok.`
  ];
  return templates[index % templates.length];
}

function buildIronyEntry(topicContext, index) {
  const templates = [
    `tabii canım kesin öyledir(!) ${topicContext.irony || `${topicContext.subject} sayesinde bütün dertlerimiz bir gecede çözüldü, şu an adeta ütopyada yaşıyoruz(!)`} sözde uzmanların harika(!) buluşu.`,
    `ne kadar da kusursuz işleyen muazzam(!) bir düzen değil mi; kağıt üzerinde her şey şahane, gerçek hayata inince nedense kimsenin haberi yok(!).`,
    `iki dakikalık sosyal medya videosu izleyip bu alanda otorite ilan edilenlerin engin(!) vizyonuyla aydınlandığımız bir başka mucizevi(!) gelişme.`,
    `sorsan dünyanın en ileri standartlarını uyguluyoruz(!), uygulamada ise kervan yolda düzülür felsefesinin parlak(!) bir örneği olarak tarihe geçiyor.`
  ];
  return templates[index % templates.length];
}

function buildComplaintEntry(topicContext, index) {
  const templates = [
    `gerçekten bıktım artık bu durumdan. ${topicContext.complaint || `${topicContext.subject} yüzünden her gün ayrı bir kaos ve zaman kaybı yaşıyoruz`}, kimsenin kalıcı bir çözüm ürettiği yok maalesef.`,
    `insanın sabrını zorlayan, sinir bozucu bir çile haline geldi. her seferinde aynı hataların tekrarlanmasından ve sorumluluk alınmamasından yıldık.`,
    `günün sonunda faturası yine sade vatandaşa ve çalışan insana kesilen yorucu süreç. yetmezmiş gibi bir de üstüne savunulması tam bir rezalet.`,
    `saatlerce uğraşıp en ufak bir ilerleme kaydedememenin verdiği o bıkkınlık hissi tarif edilemez; şikayet etsen muhatap bulamıyorsun.`,
    `her hafta aynı mağduriyeti yaşamaktan mental olarak tükendik, en temel kurallara bile uyulmaması insanı gerçekten çileden çıkarıyor.`,
    `plan program yapmayı imkansız hale getiren, ömrümüzden ömür çalan kronik sorun; düzeleceğine dair en ufak ümidim kalmadı.`
  ];
  return templates[index % templates.length];
}

const TOPIC_BLUEPRINTS = [
  // ==================== 1. GÜNDEM (8 Başlık: 3 HIGH, 5 LOW) ====================
  {
    eksiTopicId: 78001,
    channel: 'gundem',
    title: 'uzaktan çalışma kültürü ve asenkron iletişim ilkeleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'dağıtık yazılım ve ürün ekiplerinde asenkron çalışma modeli',
      fact1: 'kararların anlık toplantılar yerine yazılı dokümanlar (rfc/adr) üzerinden kayıt altına alınmasıdır',
      fact2: 'odaklanma bloklarının (deep work) bildirim kirliliğinden korunması bilişsel bağlam değişim maliyetini düşürür',
      fact3: 'açık kabul kriterleri ve saat diliminden bağımsız görev devri ekip çıktısını standartlaştırır',
      joke: 'kamera kapalıyken pijamayla kurumsal strateji anlatıp üstte gömlek taşıma sanatıdır.'
    }
  },
  {
    eksiTopicId: 78002,
    channel: 'gundem',
    title: 'kent içi raylı sistem planlama kriterleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'yakinma'],
    context: {
      subject: 'metropol ölçeğinde metro ve hafif raylı ulaşım mühendisliği',
      fact1: 'hat kapasitesinin zirve saat yolcu talebi (pphpd) ve sinyalizasyon sıklığına göre modellenmesidir',
      fact2: 'aktarma düğümlerinin yaya erişim yarıçapı (800 metre kuralı) ve entegre besleme hatlarıyla tasarlanması gerekir',
      fact3: 'zemin etüdü, tünel açma yöntemi (tbm/natm) ve işletme bakım maliyetleri fizibilite aşamasında birlikte hesaplanır'
    }
  },
  {
    eksiTopicId: 78003,
    channel: 'gundem',
    title: 'dijital okuryazarlık ve kaynak doğrulama yöntemleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'bilgi ekosisteminde birincil veri ve çapraz kaynak doğrulaması',
      fact1: 'iddianın ilk yayımlandığı ham veri setine, metodolojiye ve bağımsız hakemli kaynağa inilmesidir',
      fact2: 'tersine görsel arama, zaman damgası kontrolü ve örneklem büyüklüğü incelemesi dezenformasyonu filtreler',
      fact3: 'algoritmik yankı odalarının farkında olarak karşıt hipotezleri test etmek analitik okumanın temelidir'
    }
  },
  {
    eksiTopicId: 78004,
    channel: 'gundem',
    title: 'açık ofis mimari saçmalığı ve gürültü çilesi',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'ironi', 'bilgi'],
    context: {
      subject: 'bölmesiz açık ofis düzeni',
      fact1: 'akustik yalıtım katsayısı düşük salonlarda arka plan konuşma gürültüsünün dikkat süresini kısalttığı ölçülmüştür',
      complaint: 'yan masada yüksek sesle telefon görüşmesi yapılırken iki satır kod veya rapor yazmaya çalışmak tam bir işkence',
      irony: 'sözde sinerji ve yaratıcılık patlaması(!) yaşatacak diye kulaklıksız nefes alamadığımız muhteşem(!) tasarım'
    }
  },
  {
    eksiTopicId: 78005,
    channel: 'gundem',
    title: 'kuantum düşünce tekniğiyle zengin olma hayali',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'mizah', 'mizah', 'bilgi'],
    context: {
      subject: 'fizik terimlerini kişisel gelişim sloganına dönüştüren popüler akım',
      fact1: 'atom altı ölçekteki olasılık dalga fonksiyonunun makroskobik insan dilekleriyle fiziksel bir bağı bulunmaz',
      irony: 'evrene olumlu mesaj gönderince kredi kartı ekstresinin kendiliğinden sıfırlandığı bilimsel(!) mucize',
      joke: 'sabah alarmı erteleyip zenginlik frekansı beklerken mesaiye geç kalma garantili komik ritüeldir.'
    }
  },
  {
    eksiTopicId: 78006,
    channel: 'gundem',
    title: 'enflasyon sepetindeki pinpon topu gizemi',
    expectedProfile: 'low',
    recipe: ['mizah', 'mizah', 'mizah', 'mizah', 'ironi', 'ironi', 'ironi'],
    context: {
      subject: 'fiyat endeksi sepetlerindeki egzotik kalemler geyiği',
      joke: 'kahvaltıda peynir yerine üç adet pinpon topu tüketirsek bütçeyi dengeleyeceğimiz komik hesaplama.',
      irony: 'her ay düzenli olarak pinpon topu stoklayan vatandaşın yüzünü güldüren şahane(!) istatistik başarısı'
    }
  },
  {
    eksiTopicId: 78007,
    channel: 'gundem',
    title: 'pazartesi sabahı istanbul trafik çilesi',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'mizah', 'bilgi'],
    context: {
      subject: 'haftanın ilk iş gününde ana arterlerdeki kilitlenme',
      fact1: 'şerit daralması noktalarında oluşan şok dalgası etkisi ortalama hızı saatte 12 kilometrenin altına düşürür',
      complaint: 'on kilometrelik yolu iki saatte gidip mesai başlamadan bütün enerjinin direksiyon başında tükenmesi'
    }
  },
  {
    eksiTopicId: 78008,
    channel: 'gundem',
    title: 'yağmur çiseleyince kilitlenen trafik klasiği',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'yakinma', 'yakinma', 'yakinma'],
    context: {
      subject: 'iki damla yağışla birlikte durma noktasına gelen şehir ulaşımı',
      irony: 'sanki gökten ilk defa su damlası düşüyormuş gibi tüm sürücülerin senkronize şekilde frene bastığı harika(!) organizasyon',
      complaint: 'otobüs durağında sırılsıklam beklerken navigasyon ekranının kıpkırmızı kesilmesi sinirleri altüst ediyor'
    }
  },

  // ==================== 2. TEKNOLOJİ (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78101,
    channel: 'teknoloji',
    title: 'mikroservis mimari tasarım kalıpları',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'dağıtık arka uç sistemlerinde mikroservis mimari desenleri',
      fact1: 'servis sınırlarının domain-driven design (bounded context) ilkelerine göre ayrıştırılması ve veritabanı izolasyonudur',
      fact2: 'outbox pattern, saga orkestrasyonu ve idempotent tüketici yapısı dağıtık veri tutarlılığını garanti altına alır',
      fact3: 'devre kesici (circuit breaker), gözlemlenebilirlik (distributed tracing) ve geri basınç (backpressure) hataya dayanıklılık sağlar',
      joke: 'beş kullanıcılı yan projeye on iki mikroservis kurup hafta sonunu yaml dosyası ayıklayarak geçirme sanatıdır.'
    }
  },
  {
    eksiTopicId: 78102,
    channel: 'teknoloji',
    title: 'yerel ai modelleri ve donanım gereksinimleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'açık ağırlıklı büyük dil modellerinin yerel donanımda çıkarım (inference) performansı',
      fact1: 'bellek bant genişliği (gb/s) ve vram kapasitesinin saniyede üretilen token hızını belirleyen birincil darboğaz olmasıdır',
      fact2: '4-bit niceleme (quantization - q4_k_m) doğruluk kaybını sınırlı tutarken bellek ayak izini yaklaşık yarıya indirir',
      fact3: 'kv-cache boyutu bağlam penceresi uzadıkça doğrusal büyüdüğü için flash-attention optimizasyonu kritik rol oynar'
    }
  },
  {
    eksiTopicId: 78103,
    channel: 'teknoloji',
    title: 'modern js çalışma zamanları ve v8 motoru',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'v8 jit derleme hattı ve olay döngüsü (event loop) çalışma prensipleri',
      fact1: 'ignition yorumlayıcısının ürettiği bytecode akışının sıcak fonksiyonlarda turbofan ile makine koduna derlenmesidir',
      fact2: 'gizli sınıflar (hidden classes) ve satır içi önbellekleme (inline caching) nesne erişim maliyetini minimize eder',
      fact3: 'libuv tabanlı asenkron g/ç kuyruğu ile microtask aşaması arasındaki öncelik sırası gecikme profilini belirler'
    }
  },
  {
    eksiTopicId: 78104,
    channel: 'teknoloji',
    title: 'ilişkisel veritabanlarında indeksleme stratejileri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'b+tree ve fulltext indeks yapılarının sorgu optimizasyonundaki rolü',
      fact1: 'bileşik indekslerde seçiciliği (cardinality) yüksek ve eşitlik koşulunda kullanılan kolonların sol önek kuralına göre dizilmesidir',
      fact2: 'örtücü indeks (covering index) ana tablo sayfasına rastgele disk erişimini (bookmark lookup) ortadan kaldırır',
      fact3: 'gereksiz indeks fazlalığı yazma (insert/update) işlemlerinde sayfa bölünmesi ve tampon havuzu baskısı yaratır'
    }
  },
  {
    eksiTopicId: 78105,
    channel: 'teknoloji',
    title: 'her toplantıda blokzincir öneren yönetici tipi',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'mizah', 'mizah'],
    context: {
      subject: 'basit bir ilişkisel tabloyla çözülecek işe moda kavramlar yamama alışkanlığı',
      irony: 'yemekhane menüsünü dağıtık mutabakat zincirine taşıyarak şirketi çağın ötesine(!) geçiren vizyoner(!) hamle',
      joke: 'sunumda üç kez web3 ve yapay zeka deyince bütçenin kendiliğinden onaylandığı komik kurumsal tiyatrodur.'
    }
  },

  // ==================== 3. BİLİM (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78201,
    channel: 'bilim',
    title: 'modern işlemci mimari önbellek hiyerarşisi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'mikroişlemcilerde l1, l2 ve l3 önbellek tutarlılığı ve bellek erişim gecikmesi',
      fact1: 'zamansal ve uzamsal yerellik (spatial locality) ilkeleri sayesinde önbellek satırlarının (64 byte cache line) önceden getirilmesidir',
      fact2: 'çok çekirdekli sistemlerde mesi protokolü kirli önbellek satırlarının tutarlılığını donanım seviyesinde denetler',
      fact3: 'false sharing durumu farklı çekirdeklerin aynı önbellek satırındaki bağımsız değişkenleri güncellemesiyle ciddi performans kaybı yaratır'
    }
  },
  {
    eksiTopicId: 78202,
    channel: 'bilim',
    title: 'kuantum bilgisayarların kriptografiye etkisi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'shor ve grover algoritmalarının açık anahtarlı şifreleme standartlarına etkisi',
      fact1: 'yeterli sayıda hata düzeltmeli mantıksal kübite ulaşıldığında çarpanlara ayırma tabanlı rsa ve ecc şemalarının polinom zamanda çözülebilmesidir',
      fact2: 'simetrik şifrelemede grover algoritması etkin anahtar güvenliğini karekök oranında azalttığı için aes-256 güvenli kalmaya devam eder',
      fact3: 'nist tarafından standartlaştırılan kafes tabanlı (ml-kem / ml-dsa) post-kuantum algoritmalar geçiş sürecinin temelini oluşturur'
    }
  },
  {
    eksiTopicId: 78203,
    channel: 'bilim',
    title: 'kuantum alan teorisi temel kavramları',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'parçacık fiziğinde özel görelilik ile kuantum mekaniğini birleştiren kuramsal çerçeve',
      fact1: 'temel parçacıkların uzay-zamana yayılmış sürekli kuantum alanlarının uyarılmış enerji paketleri olarak modellenmesidir',
      fact2: 'ayar simetrileri (gauge symmetries) ve noether teoremi korunum yasaları ile temel etkileşim bozonlarını matematiksel olarak türetir',
      fact3: 'renormalizasyon teknikleri pertürbasyon açılımlarında ortaya çıkan yüksek enerjili sonsuzlukları ölçülebilir büyüklüklere bağlar'
    }
  },
  {
    eksiTopicId: 78204,
    channel: 'bilim',
    title: 'crispr gen düzenleme teknolojisi ve çalışma mekanizması',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'yakinma'],
    context: {
      subject: 'rehber rna ve cas9 endonükleaz kompleksiyle hedefli genom düzenleme',
      fact1: 'pam dizisini tanıyan cas9 enziminin hedef dna bölgesinde çift zincir kırığı oluşturarak hücresel onarım yolaklarını tetiklemesidir',
      fact2: 'baz düzenleme (base editing) ve prime editing yöntemleri çift zincir kırığı açmadan tek nükleotid dönüşümü yapabilmektedir',
      fact3: 'hedef dışı (off-target) kesim riskinin biyoinformatik rehber tasarımı ve yüksek doğruluklu varyantlarla sınırlandırılması şarttır'
    }
  },
  {
    eksiTopicId: 78205,
    channel: 'bilim',
    title: 'retro merkür yüzünden bozulan elektronik eşyalar',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'mizah', 'mizah'],
    context: {
      subject: 'optik gezegen hareketini bozuk modeme bahane etme geleneği',
      irony: 'milyonlarca kilometre ötedeki kayaç gezegenin bizim mutfaktaki tost makinesine özel garezi olduğu kesin(!) bilgi',
      joke: 'faturayı ödemeyi unutunca internet kesilmesini gökyüzü olaylarına bağlayan yaratıcı savunma mekanizmasıdır.'
    }
  },

  // ==================== 4. TARİH (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78301,
    channel: 'tarih',
    title: 'osmanlı klasik dönem cami mimari ilkeleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: '16. yüzyıl osmanlı külliye ve merkezi kubbe strüktür mühendisliği',
      fact1: 'merkezi kubbe yükünün yarım kubbeler, kemerler ve filayakları aracılığıyla kademeli biçimde zemine aktarılmasıdır',
      fact2: 'mimar sinan döneminde iç mekan bütünlüğü altıgen ve sekizgen çardak şemalarıyla genişletilerek akustik rezonans optimize edilmiştir',
      fact3: 'külliye yerleşiminde medrese, darüşşifa ve imaret birimleri topografyaya ve kentsel yaya akslarına uyumlu konumlandırılır'
    }
  },
  {
    eksiTopicId: 78302,
    channel: 'tarih',
    title: 'matbaanın avrupa bilgi ağlarına tarihsel etkisi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'hareketli metal harfli baskı teknolojisinin erken modern avrupa bilim devrimindeki rolü',
      fact1: 'el yazması kopyalama hatalarının ortadan kalkmasıyla astronomi tabloları ve anatomi çizimlerinin standart hale gelmesidir',
      fact2: 'baskı maliyetinin düşmesi yerel dillerde okuryazarlığı artırarak üniversiteler dışı bağımsız entelektüel ağları doğurmuştur',
      fact3: 'kaynakça gösterimi, dizinleme ve karşılaştırmalı metin eleştirisi basılı kitap kültürüyle kurumsallaşmıştır'
    }
  },
  {
    eksiTopicId: 78303,
    channel: 'tarih',
    title: 'antik anadolu ticaret yolları ve kervansaray ağı',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'asur ticaret kolonilerinden selçuklu ribatlarına uzanan anadolu lojistik koridorları',
      fact1: 'konaklama menzillerinin bir deve kervanının günlük yürüyüş mesafesi olan 30 ila 40 kilometre aralıklarla planlanmasıdır',
      fact2: 'selçuklu kervansaraylarında kervan güvenliği, veterinerlik, bakım ve sigorta benzeri tazmin mekanizmaları vakıf gelirleriyle karşılanmıştır',
      fact3: 'kültepe tabletleri anadolu ile mezopotamya arasında gelişmiş kredi, vergi ve mukavele hukukunun varlığını belgeler'
    }
  },
  {
    eksiTopicId: 78304,
    channel: 'tarih',
    title: 'cumhuriyetin ilk yıllarında sanayi planlaması',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: '1923-1938 dönemi iktisadi kalkınma ve birinci beş yıllık sanayi planı',
      fact1: 'hammaddesi yurt içinde bulunan dokuma, demir-çelik, cam ve kimya tesislerinin demiryolu ağlarıyla entegre kurulmasıdır',
      fact2: 'sümerbank ve etibank modeli hem finansman hem teknik kadro yetiştirme işlevini aynı kurumsal çatı altında birleştirmiştir',
      fact3: 'fabrikaların anadolu kentlerine dağıtılması bölgesel istihdam ve kentsel modernleşme politikasının parçası olarak tasarlanmıştır'
    }
  },
  {
    eksiTopicId: 78305,
    channel: 'tarih',
    title: 'tarih dizisi izleyip strateji uzmanı kesilen akraba',
    expectedProfile: 'low',
    recipe: ['mizah', 'mizah', 'mizah', 'mizah', 'ironi', 'ironi'],
    context: {
      subject: 'kurgu senaryoyu arşiv belgesi sanan bayram ziyareti yorumcusu',
      joke: 'elindeki kumandayla harita çizer gibi koltuk takımını fetheden amcanın kahkaha attıran jeopolitik analizleridir.',
      irony: 'akademisyenlerin kırk yılda çözemediği arşiv meselelerini iki sezonluk diziyle çözen muazzam(!) tarihçilik'
    }
  },

  // ==================== 5. EKONOMİ (6 Başlık: 3 HIGH, 3 LOW) ====================
  {
    eksiTopicId: 78401,
    channel: 'ekonomi',
    title: 'enflasyon muhasebesi ve bilanço okuma rehberi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'yakinma'],
    context: {
      subject: 'yüksek fiyat artışı dönemlerinde ufrs/tms 29 standardına göre mali tablo düzeltmesi',
      fact1: 'parasal olmayan varlık ve özkaynak kalemlerinin satın alma gücü katsayısıyla bilanço tarihindeki cari değere taşınmasıdır',
      fact2: 'net parasal pozisyon kar veya zararı, şirketin nakit ve borç dengesinin fiyat artışları karşısındaki gerçek erimesini gösterir',
      fact3: 'stok devir hızı ve amortisman giderleri düzeltildiğinde fiktif karlar elenir ve gerçek faaliyet marjı ortaya çıkar'
    }
  },
  {
    eksiTopicId: 78402,
    channel: 'ekonomi',
    title: 'merkez bankası faiz koridoru mekanizması',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'para politikası aktarım mekanizmasında gecelik borç alma ve borç verme faiz bandı',
      fact1: 'haftalık repo politika faizi etrafında tanımlanan alt ve üst sınırların bankalararası para piyasası oynaklığını sınırlamasıdır',
      fact2: 'likidite açığı veya fazlası dönemlerinde ağırlıklı ortalama fonlama maliyeti kredi ve mevduat fiyatlamasını yönlendirir',
      fact3: 'zorunlu karşılık oranları ve açık piyasa işlemleriyle birlikte kullanıldığında parasal sıkılaştırmanın hızını ayarlar'
    }
  },
  {
    eksiTopicId: 78403,
    channel: 'ekonomi',
    title: 'tedarik zinciri finansmanı ve işletme sermayesi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'nakit dönüşüm döngüsü (cash conversion cycle) ve ters faktoring modelleri',
      fact1: 'stokta kalma süresi ile alacak tahsil süresi toplamından ticari borç ödeme süresinin çıkarılmasıyla nakit ihtiyacının ölçülmesidir',
      fact2: 'alıcı firmanın kredi notuna dayalı tedarikçi finansmanı küçük üreticilerin erken ve düşük maliyetli nakde erişimini sağlar',
      fact3: 'emniyet stoku optimizasyonu ile finansman maliyeti arasındaki denge kırılgan dönemlerde iflas riskini belirler'
    }
  },
  {
    eksiTopicId: 78404,
    channel: 'ekonomi',
    title: 'müteahhitlerin mimari estetikle imtihanı',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'mizah', 'mizah', 'bilgi'],
    context: {
      subject: 'antrasit cephe boyası ve altın varaklı tabela tutkusu',
      fact1: 'imar yönetmeliklerindeki emsal ve çıkma hesapları cephe oranlarını doğrudan etkileyen teknik kısıtlardır',
      irony: 'üç metrekare bahçeye plastik palmiye dikip projeye venedik rezidans adı veren göz kamaştırıcı(!) vizyon',
      joke: 'her sokağa birbirinin kopyası gri kutular dizip broşürde butik tasarım yazması her seferinde güldürüyor.'
    }
  },
  {
    eksiTopicId: 78405,
    channel: 'ekonomi',
    title: 'markette enflasyon karşısında eriyen maaşlar',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'ironi', 'bilgi'],
    context: {
      subject: 'temel gıda ve mutfak harcamalarının hane gelirindeki payının artması',
      fact1: 'engel yasasına göre reel gelir düştükçe hane bütçesinde zorunlu gıda harcamalarının oranı yükselir',
      complaint: 'iki poşet temel mutfak alışverişinin bile bütçeyi sarsması yüzünden etiket bakmaktan yorulduk artık'
    }
  },
  {
    eksiTopicId: 78406,
    channel: 'ekonomi',
    title: 'ev kiralarında enflasyon üstü zam talebi',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'bilgi'],
    context: {
      subject: 'barınma maliyetleri ve kira yenileme dönemlerindeki uyuşmazlıklar',
      fact1: 'türk borçlar kanunu uyarınca konut kiralarında artış oranı on iki aylık tüfe ortalamasını aşamaz',
      complaint: 'sözleşme ayı yaklaşırken ev sahibinden gelecek mesajı beklemek bile başlı başına stres ve huzursuzluk kaynağı'
    }
  },

  // ==================== 6. SİNEMA (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78501,
    channel: 'sinema',
    title: 'sinemada mekan ve mimari anlatım dili',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah', 'mizah'],
    context: {
      subject: 'mizansen tasarımında geometrik perspektif, ölçek ve mekan psikolojisi',
      fact1: 'antonioni ve tati filmlerinde olduğu gibi bina ölçeğinin karakterin yabancılaşmasını diyalogsuz biçimde görselleştirmesidir',
      fact2: 'geniş açılı lensler, tavan yüksekliği ve koridor derinliği sahnedeki güç ilişkilerini çerçeve kompozisyonuyla kurar',
      fact3: 'üretim tasarımı (production design) renk paleti ve doku seçimiyle dönemsel gerçekliği alt metne dönüştürür'
    }
  },
  {
    eksiTopicId: 78502,
    channel: 'sinema',
    title: 'soviet montaj kuramı ve kurgu ritmi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'kuleşov etkisi ve eisenstein kurgu tipolojisi',
      fact1: 'ardışık iki planın çarpışmasından tek tek planlarda bulunmayan üçüncü bir kavramsal anlamın doğmasıdır',
      fact2: 'metrik, ritmik, tonal ve entelektüel montaj katmanları izleyicinin duygusal ve düşünsel tepkisini yönlendirir',
      fact3: 'kesme sıklığı ile plan içi hareket vektörlerinin uyumu aksiyon ve gerilim sahnelerinin omurgasını oluşturur'
    }
  },
  {
    eksiTopicId: 78503,
    channel: 'sinema',
    title: 'bağımsız sinemada doğal ışık kullanımı',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'görüntü yönetiminde altın saat (magic hour) ve pratik ışık kaynakları',
      fact1: 'yüksek dinamik aralıklı sensörler ve hızlı prime lenslerle yapay set aydınlatmasını minimumda tutarak atmosfer yaratılmasıdır',
      fact2: 'negatif dolgu (negative fill) ve difüzyon panelleri doğal gün ışığının kontrast oranını kontrol altında tutar',
      fact3: 'çekim takviminin güneş açısına göre saatlik planlanması süreklilik (continuity) hatalarını önlemek için zorunludur'
    }
  },
  {
    eksiTopicId: 78504,
    channel: 'sinema',
    title: 'ses tasarımının dramatik gerilime etkisi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'diegetik olmayan ses katmanları, foley ve sessizlik kullanımı',
      fact1: 'çerçeve dışı ses ipuçlarının (off-screen sound) izleyicinin zihninde görsel efektlerden daha güçlü tehdit algısı üretmesidir',
      fact2: 'alt frekanslı uğultular (sub-bass) ve ani dinamik sessizlik geçişleri otonom sinir sistemi tepkisini tetikler',
      fact3: 'temiz diyalog kaydı ile mekan ambiyansı arasındaki miksaj dengesi sahnenin gerçekçilik hissini belirler'
    }
  },
  {
    eksiTopicId: 78505,
    channel: 'sinema',
    title: 'sinema salonunda telefon ekranı parlayan insan',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'yakinma', 'ironi'],
    context: {
      subject: 'karanlık salonda tam parlaklıkla mesajlaşan seyirci profili',
      complaint: 'filmin en kritik sahnesinde ön sıradan gözümüze projektör gibi ekran tutulmasından gerçekten bıktık',
      irony: 'iki saat bildirimlerine bakmazsa dünya duracağı için hepimizi aydınlatan çok önemli(!) şahsiyet'
    }
  },

  // ==================== 7. EDEBİYAT (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78601,
    channel: 'edebiyat',
    title: 'modern türk romanında bilinç akışı tekniği',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'oğuz atay, yusuf atılgan ve adalet ağaoğlu anlatılarında iç konuşma ve çağrışım zinciri',
      fact1: 'kronolojik olay örgüsünün kırılarak karakterin zihnindeki sıçramalı düşünce akışının noktalama kısıtları olmadan aktarılmasıdır',
      fact2: 'klasik iç monologdan farkı, mantıksal cümle düzeni yerine duyusal çağrışımlar ve yarım kalan imgelerle ilerlemesidir',
      fact3: 'bireyin toplumsal modernleşme karşısındaki içsel bölünmüşlüğünü biçimsel düzeyde yansıtan en güçlü anlatım aracıdır'
    }
  },
  {
    eksiTopicId: 78602,
    channel: 'edebiyat',
    title: 'çeviri edebiyatta üslup sadakati ve yerelleştirme',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'edebi çeviribilimde kaynak metin ritmi ile hedef dil doğallığı arasındaki denge',
      fact1: 'yazarın sözdizimsel tercihlerini, cümle uzunluğunu ve ironi tonunu hedef dilde düzleştirmeden yeniden kurabilmektir',
      fact2: 'aşırı yerelleştirme (domestication) eserin kültürel bağlamını silerken, aşırı yabancılaştırma okuma akıcılığını zedeler',
      fact3: 'dipnot kullanımı ve dönem sözlüğü araştırması çok katmanlı klasik metinlerin aktarımında belirleyici rol oynar'
    }
  },
  {
    eksiTopicId: 78603,
    channel: 'edebiyat',
    title: 'rus gerçekçiliğinde karakter inşası',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: '19. yüzyıl rus romanında çok seslilik (polifoni) ve psikolojik derinlik',
      fact1: 'bahtin tarafından tanımlanan çok sesli yapıda her karakterin yazarın sözcüsü olmadan kendi özerk dünya görüşüyle konuşmasıdır',
      fact2: 'ahlaki ikilemler siyah-beyaz karşıtlığı yerine sıradan bürokratların ve taşra insanlarının gündelik çelişkileri üzerinden işlenir',
      fact3: 'mekan tasvirleri ile karakterin ruh hali arasındaki simetri anlatının dramatik yoğunluğunu destekler'
    }
  },
  {
    eksiTopicId: 78604,
    channel: 'edebiyat',
    title: 'divan şiirinde mazmun sistemi ve vezin yapısı',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'klasik şiir geleneğinde kalıplaşmış simgeler ağı ve aruz prosodisi',
      fact1: 'beyit birimi içinde açık ve kapalı hece dizilimlerinin müzikal ritim üretecek şekilde aruz kalıplarına oturtulmasıdır',
      fact2: 'mazmunlar ortak bir estetik kod sunduğu için şairin ustalığı yeni konu bulmaktan çok bilinen imgeyi özgün hayalle işlemektedir',
      fact3: 'şerh geleneği metnin tasavvufi ve retorik alt katmanlarını çözümlemek için tarihsel sözlük bilgisini zorunlu kılar'
    }
  },
  {
    eksiTopicId: 78605,
    channel: 'edebiyat',
    title: 'kitaplığı renk uyumuna göre dizen sosyal medya okuru',
    expectedProfile: 'low',
    recipe: ['ironi', 'ironi', 'ironi', 'ironi', 'mizah', 'mizah'],
    context: {
      subject: 'yazar ve tür tasnifini bırakıp sırt rengine göre raf düzenleme akımı',
      irony: 'suç ve ceza birinci cildini mavi rafa, ikinci cildini sarı rafa koyarak edebiyat tarihine yön veren müthiş(!) kürasyon',
      joke: 'aradığı kitabı bulmak için "kapağı fıstık yeşiliydi galiba" diye envanter taraması yapan komik okur modelidir.'
    }
  },

  // ==================== 8. SPOR (5 Başlık: 3 HIGH, 2 LOW) ====================
  {
    eksiTopicId: 78701,
    channel: 'spor',
    title: 'modern futbolda beklenen gol xg metriği analizi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'şut kalitesini olasılıksal olarak ölçen expected goals (xg) modeli',
      fact1: 'şutun çekildiği açı, kaleye mesafe, vuruş uzvu, savunma baskısı ve pas türüne göre tarihsel gol olma olasılığının (0-1 arası) hesaplanmasıdır',
      fact2: 'tek maçlık skor tabelası şans faktöründen etkilenirken sezonluk xg farkı takımın gerçek hücum ve savunma üretimini gösterir',
      fact3: 'kaleci performansını değerlendirmek için hedefi bulan şutların kalitesini ölçen psxg (post-shot xg) metriği kullanılır'
    }
  },
  {
    eksiTopicId: 78702,
    channel: 'spor',
    title: 'dayanıklılık sporlarında vo2 max ve laktat eşiği',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'yakinma'],
    context: {
      subject: 'aerobik kapasite üst sınırı ve sürdürülebilir tempo fizyolojisi',
      fact1: 'vo2 max vücudun dakikada kilogram başına kullanabildiği maksimum oksijen hacmini (ml/kg/dk) ifade eden tavan göstergedir',
      fact2: 'laktat eşiği ise kanda laktat birikiminin temizlenme hızını aştığı kritik şiddet noktasıdır ve yarış temposunu asıl belirleyen parametredir',
      fact3: 'polarize antrenman modeli (%80 düşük yoğunluklu zone 2, %20 yüksek yoğunluk) mitokondriyal yoğunluğu güvenli biçimde artırır'
    }
  },
  {
    eksiTopicId: 78703,
    channel: 'spor',
    title: 'basketbolda alan paylaşımı ve şut seçimi verimliliği',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'modern hücum geometrisinde spacing ve beklenen sayı değeri (epv)',
      fact1: 'beş dışarıda (five-out) yerleşimin çember savunucusunu boyalı alandan uzaklaştırarak penetre koridorları açmasıdır',
      fact2: 'orta mesafe zorlama atışlar yerine çember altı bitirişler ve köşe üçlükleri pozisyon başına beklenen sayıyı maksimize eder',
      fact3: 'topsuz perdeleme (off-ball screen) senkronizasyonu savunma yardımlarını geciktirerek açık şut penceresi üretir'
    }
  },
  {
    eksiTopicId: 78704,
    channel: 'spor',
    title: 'trafik ışıklarında sarı yanmadan korna çalan tip',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'mizah', 'mizah'],
    context: {
      subject: 'kavşakta milisaniye refleks testi yapan sabırsız sürücü sendromu',
      complaint: 'kırmızı ışık sönmeden arkadan uzun uzun kornaya asılan tahammülsüz sürücüler yüzünden direksiyon başına geçmek istemiyorum',
      joke: 'formula 1 pit stop ekibinden emekli olmuş gibi yeşil yanmadan 0.02 saniye önce kalkış bekleyen komik yarışçıdır.'
    }
  },
  {
    eksiTopicId: 78705,
    channel: 'spor',
    title: 'halı sahada ısınmadan depar atıp sakatlanan forvet',
    expectedProfile: 'low',
    recipe: ['mizah', 'mizah', 'mizah', 'mizah', 'mizah', 'yakinma'],
    context: {
      subject: 'altı aydır koltuktan kalkmayıp ilk dakikada röveşata deneyen efsane',
      joke: 'maçın dördüncü dakikasında arka adalesini tutup kalan elli altı dakikayı kalede taktik vererek geçiren kahkaha makinesidir.'
    }
  },

  // ==================== 9. SAĞLIK (5 Başlık: 4 HIGH, 1 LOW) ====================
  {
    eksiTopicId: 78801,
    channel: 'saglik',
    title: 'sirkadiyen ritim ve melatonin salgısı mekanizması',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'suprakiazmatik çekirdek (scn) yönetimindeki 24 saatlik biyolojik saat',
      fact1: 'retinadaki melanopsin duyarlı gangliyon hücrelerinin mavi dalga boylu ışığı algılayarak epifiz bezinden melatonin salınımını baskılamasıdır',
      fact2: 'sabah erken saatte alınan doğal gün ışığı kortizol pikini hizalarken akşam karanlığı uyku başlangıç zamanını sabitler',
      fact3: 'kronik vardiyalı yaşam ve gece ekran maruziyeti glikoz toleransı ile derin uyku mimarisini olumsuz etkiler'
    }
  },
  {
    eksiTopicId: 78802,
    channel: 'saglik',
    title: 'insülin direnci patofizyolojisi ve beslenme ilkeleri',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'yakinma'],
    context: {
      subject: 'iskelet kası ve karaciğer dokusunda glikoz alım duyarlılığının azalması',
      fact1: 'hücre içi lipid birikiminin insülin reseptör sinyal yolağını zayıflatarak pankreası telafi edici hiperinsülinemiye zorlamasıdır',
      fact2: 'direnç egzersizi glut-4 taşıyıcılarını insülinden bağımsız mekanizmayla hücre zarına taşıyarak glisemik kontrolü hızla iyileştirir',
      fact3: 'çözünür lif oranı yüksek beslenme ve viseral yağ dokusunun azaltılması klinik tabloyu geri döndürebilen temel müdahaledir'
    }
  },
  {
    eksiTopicId: 78803,
    channel: 'saglik',
    title: 'antibiyotik direnci gelişimi ve akılcı ilaç kullanımı',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'ironi'],
    context: {
      subject: 'bakteriyel seçilim baskısı, plazmid aracılı gen aktarımı ve klinik sonuçları',
      fact1: 'viral üst solunum yolu enfeksiyonlarında gereksiz antibiyotik kullanımının duyarlı florayı silip dirençli suşları baskın hale getirmesidir',
      fact2: 'tedavi süresinin erken kesilmesi veya yetersiz doz uygulanması minimum inhibitör konsantrasyon (mik) eşiğini yükseltir',
      fact3: 'kültür-antibiyogram sonucuna dayalı dar spektrumlu hedef tedavi hastane enfeksiyonlarını önlemenin altın standardıdır'
    }
  },
  {
    eksiTopicId: 78804,
    channel: 'saglik',
    title: 'her şeye kuantum diyen yaşam koçu sendromu',
    expectedProfile: 'low',
    recipe: ['yakinma', 'yakinma', 'yakinma', 'yakinma', 'ironi', 'ironi', 'ironi'],
    context: {
      subject: 'tıbbi ve bilimsel kavramları istismar eden sözde şifa seansları',
      complaint: 'gerçek sağlık sorunları yaşayan insanların kanıtsız vaatlerle oyalanması ve suistimal edilmesi gerçekten kabul edilemez',
      irony: 'iki günlük sertifikayla hem hücre biyolojisini hem teorik fiziği çözen(!) mucizevi(!) enerji uzmanları'
    }
  },
  {
    eksiTopicId: 78805,
    channel: 'saglik',
    title: 'kas hipertrofisi ve mekanik gerilim ilişkisi',
    expectedProfile: 'high',
    recipe: ['bilgi', 'bilgi', 'bilgi', 'bilgi', 'bilgi', 'mizah'],
    context: {
      subject: 'iskelet kasında mekanotransdüksiyon ve protein sentezi uyarımı',
      fact1: 'kas liflerinin tam hareket açıklığında (rom) tükenişe yakın üretilen mekanik gerilimin mtor sinyal yolağını aktive etmesidir',
      fact2: 'haftalık kademeli yüklenme (progressive overload) ve yeterli lösin içeren protein alımı miyofibriler adaptasyonu belirler',
      fact3: 'aşırı kas ağrısı (doms) büyümenin zorunlu göstergesi değildir; toparlanma kapasitesini aşan hacim performansı düşürür'
    }
  }
];

function formatDateForIndex(topicIdx, entryIdx) {
  const day = String(((topicIdx + entryIdx) % 27) + 1).padStart(2, '0');
  const month = String(((topicIdx % 10) + 1)).padStart(2, '0');
  const hour = String((9 + entryIdx * 2) % 24).padStart(2, '0');
  const minute = String((12 + topicIdx * 3 + entryIdx * 7) % 60).padStart(2, '0');
  return `${day}.${month}.2026 ${hour}:${minute}`;
}

function buildDataset() {
  let nextEntryId = 900100;
  const topics = [];
  const entriesById = new Map();
  const topicsById = new Map();

  TOPIC_BLUEPRINTS.forEach((bp, topicIdx) => {
    const slug = slugifyTr(bp.title);
    let infoCount = 0, humorCount = 0, ironyCount = 0, complaintCount = 0;

    const entries = bp.recipe.map((kind, entryIdx) => {
      nextEntryId += 1;
      let content;
      if (kind === 'bilgi') {
        content = buildInfoEntry(bp.context, infoCount++);
      } else if (kind === 'mizah') {
        content = buildHumorEntry(bp.context, humorCount++);
      } else if (kind === 'ironi') {
        content = buildIronyEntry(bp.context, ironyCount++);
      } else {
        content = buildComplaintEntry(bp.context, complaintCount++);
      }

      const entry = {
        entryId: nextEntryId,
        eksiTopicId: bp.eksiTopicId,
        author: AUTHORS[(topicIdx + entryIdx) % AUTHORS.length],
        date: formatDateForIndex(topicIdx, entryIdx),
        content,
        expectedCategory: kind
      };
      entriesById.set(entry.entryId, { entry, topicSlug: slug, topicTitle: bp.title, eksiTopicId: bp.eksiTopicId, channel: bp.channel });
      return entry;
    });

    const topic = {
      eksiTopicId: bp.eksiTopicId,
      slug,
      title: bp.title,
      channel: bp.channel,
      expectedProfile: bp.expectedProfile,
      entries
    };

    topics.push(topic);
    topicsById.set(topic.eksiTopicId, topic);
  });

  return {
    channels: CHANNELS,
    topics,
    topicsById,
    entriesById
  };
}

const dataset = buildDataset();

function getChannelBySlug(slug) {
  return dataset.channels.find((c) => c.slug === slug) || null;
}

function getTopicsByChannel(channelSlug) {
  return dataset.topics.filter((t) => t.channel === channelSlug);
}

function getTopicById(eksiTopicId) {
  return dataset.topicsById.get(Number(eksiTopicId)) || null;
}

function getEntryWithTopic(entryId) {
  return dataset.entriesById.get(Number(entryId)) || null;
}

module.exports = {
  CHANNELS: dataset.channels,
  TOPICS: dataset.topics,
  slugifyTr,
  getChannelBySlug,
  getTopicsByChannel,
  getTopicById,
  getEntryWithTopic
};
