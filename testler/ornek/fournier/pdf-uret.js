// Fournier testi için SENTETİK rapor PDF'leri üretir (gerçek hasta yok; düzen Farabi raporlarının
// etiketlerine benzetildi). Bir kez çalıştırılır, çıktılar depoda durur:
//   npm i pdfkit@0.15 && node testler/ornek/fournier/pdf-uret.js
const PDFDocument = require('pdfkit');
const fs = require('fs'), path = require('path');
const FONT = process.env.FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
// satırlar: [[x, metin], ...] dizileri; her satır 14 birim aşağı
function pdf(ad, satirlar) {
  return new Promise(res => {
    const d = new PDFDocument({ size: 'A4', margin: 30 }); const out = fs.createWriteStream(path.join(__dirname, ad));
    d.pipe(out); d.font(FONT).fontSize(9);
    let y = 40;
    for (const s of satirlar) { for (const [x, t] of s) d.text(t, x, y, { lineBreak: false }); y += 14; }
    d.end(); out.on('finish', res);
  });
}
const L = (...h) => h;
(async () => {
  await pdf('epikriz.pdf', [
    L([200, 'K.T.Ü TIP FAKÜLTESİ']), L([40, 'Tarih'], [110, ':'], [120, '25/03/2024'], [300, 'Sayı'], [330, ':'], [340, 'B.30.2.KTÜ.0.0.H.00.00/ 2024 / 123456']),
    L([40, 'Adı Soyadı'], [110, ':'], [120, 'SAHTE HASTA'], [300, 'Yatış Tarihi'], [370, ':'], [380, '10/03/2024']),
    L([40, 'T.C. Kimlik No'], [110, ':'], [120, '111*****111'], [300, 'Çıkış Tarihi'], [370, ':'], [380, '25/03/2024']),
    L([40, 'Dosyano-Protokol'], [110, ':'], [120, 'L0000001'], [170, 'Y00000001']),
    L([40, 'Çıkış Şekli'], [110, ':'], [120, 'Taburcu']),
    L([40, 'Doğum Tar./Cins'], [110, ':'], [120, '15/06/1960'], [175, '-'], [180, 'E']),
    L([40, 'ICD Tanılar'], [110, ':'], [120, 'N49.2-Fournier gangreni'], [260, 'E11.9-Diabetes mellitus']),
    L([40, 'Yakınması'], [110, ':'], [120, 'Perianal ağrı ve şişlik']),
    L([40, 'Öyküsü'], [110, ':'], [120, 'Bilinen DM ve HT. KOAH yok. Üç gün önce dış merkezde opere edilmiş, debridman sonrası sevk edildi.']),
    L([40, 'Soygeçmiş'], [110, ':'], [120, 'Özellik yok']),
    L([40, 'Tanı'], [110, ':'], [120, 'Fournier gangreni']),
    L([40, 'Fizik Muayene'], [110, ':'], [120, 'Genel durum orta. Ateş: 38,6 TA: 100/60 mmHg Nabız: 118/dk SS: 24 GKS: 15']),
    L([40, 'Klinik Seyir'], [110, ':'], [120, 'Acil debridmana alındı, postop yoğun bakımda 3 gün izlendi. Pansumanlarla takip edildi.']),
    L([40, 'Labaratuvar'], [110, ':'], [120, 'Ekte']),
    L([40, 'Radyoloji ve Diğer Tetkikler'], [170, ':'], [180, 'Pelvik BT çekildi']),
  ]);
  await pdf('epikriz-eski.pdf', [
    L([40, 'Adı Soyadı'], [110, ':'], [120, 'SAHTE HASTA'], [300, 'Yatış Tarihi'], [370, ':'], [380, '01/01/2023']),
    L([40, 'Çıkış Tarihi'], [110, ':'], [120, '05/01/2023']), L([40, 'Dosyano-Protokol'], [110, ':'], [120, 'L0000001'], [170, 'Y00000777']),
    L([40, 'Çıkış Şekli'], [110, ':'], [120, 'Exitus']), L([40, 'Doğum Tar./Cins'], [110, ':'], [120, '15/06/1960'], [175, '-'], [180, 'K']),
  ]);
  const am = (tarih, bas, yapilan, govde) => [
    L([250, 'Ameliyat Notu']), L([40, 'SAHTE HASTA']), L([40, 'Yaşı'], [120, '63']), L([40, 'Cinsiyeti'], [120, 'Erkek']), L([40, 'Servis'], [120, 'Genel Cerrahi Servisi']),
    L([40, 'Ameliyat Öncesi Tanı'], [160, 'Fournier gangreni']), L([40, 'Yapılan Ameliyat']), L([40, '61234500'], [100, yapilan]),
    L([200, 'Başlama Tarih Saati'], [350, 'Bitiş Tarih Saat']), L([40, 'Ameliyat Tarihi'], [120, tarih], [200, `${tarih} ${bas}:00`], [350, `${tarih} 23:59:00`]),
    L([40, 'Asistan'], [120, 'DR. SAHTE']), L([40, 'Anestezi'], [120, 'Genel Anestezi']), L([40, govde]),
  ];
  await pdf('ameliyat1.pdf', am('11/03/2024', '02:30', 'FOURNIER GANGRENİ DEBRİDMANI', 'Perine ve skrotumdaki nekrotik dokular debride edildi. Kolostomi ihtiyacı değerlendirilecek.'));
  await pdf('ameliyat2.pdf', am('13/03/2024', '10:00', 'LOOP KOLOSTOMİ', 'Sol alt kadrandan sigmoid loop kolostomi açıldı.'));
  await pdf('ameliyat3.pdf', am('15/03/2024', '09:00', 'YARA DEBRİDMANI', 'Nekrotik doku kalıntıları debride edildi.'));
  const lab = (onay, testler) => [
    L([180, 'TIBBİ LABORATUVAR TETKİK SONUÇ RAPORU']), L([40, 'Tetkiki İsteyen'], [110, ':']),
    L([40, 'Numune Alma Zamanı'], [130, ':'], [300, 'Onay Zamanı'], [360, `: ${onay}`]),
    L([40, 'Tetkik Adı'], [250, 'Sonuç'], [330, 'Birim'], [420, 'Referans Aralığı']),
    ...testler.map(([a, s, b, r]) => L([40, a], [250, s], [330, b], [420, r])),
    L([40, 'Onaylayan Uzman']),
  ];
  await pdf('lab1.pdf', lab('10.03.2024 23:10', [['Sodyum', '131', 'mmol/L', '136 - 145'], ['Potasyum', '4.8', 'mmol/L', '3.5 - 5.1'], ['Kreatinin', '1.9', 'mg/dL', '0.7 - 1.2'],
    ['Bikarbonat', '18', 'mmol/L', '22 - 29'], ['Albümin', '26', 'g/L', '35 - 52'], ['Total Bilirubin', '0.9', 'mg/dL', '0.3 - 1.2'], ['Lökosit', '24.5', '10^3/µL', '4 - 10'],
    ['Hemoglobin', '12.1', 'g/dL', '13 - 17'], ['Hematokrit', '36.2', '%', '40 - 52'], ['Trombosit', '310', '10^3/µL', '150 - 400'], ['Lenfosit %', '4.9', '%', '20 - 40'],
    ['Nötrofil #', '21.0', '10^3/µL', '2 - 7'], ['Lenfosit #', '1.2', '10^3/µL', '1 - 3']]));
  await pdf('lab2.pdf', lab('11.03.2024 08:00', [['Sodyum', '135', 'mmol/L', '136 - 145'], ['Total Kolesterol', '132', 'mg/dL', '0 - 200']]));
  await pdf('lab-eski.pdf', lab('01.03.2024 09:00', [['Sodyum', '140', 'mmol/L', '136 - 145']]));
  await pdf('gozlem.pdf', [L([40, 'Tarih'], [80, ': 10/03/2024']), L([40, 'By/Kl/VKI'], [100, ':'], [110, '175-82,0-26,8'], [300, 'Allerji :']),
    L([40, 'Saat'], [80, 'Ateş'], [120, 'Nabız'], [160, 'Solunum'], [210, 'Tansiyon'], [260, 'sPO2'])]);
  console.log('tamam');
})();
