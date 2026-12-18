# Farabi Servis Takip

Farabi doktor portalında (farabidoktor.ktu.edu.tr) seçtiğiniz yatan hastaların laboratuvar, mikrobiyoloji, BT ve MR raporlarını okuyup sabah özeti, uyarılar ve seyir tablosu gösteren kişisel bir kullanıcı betiği (Tampermonkey).

- Okunan hasta verileri yalnızca kullandığınız tarayıcının Tampermonkey deposunda durur, hiçbir sunucuya gönderilmez.
- Bu depoda hasta verisi yoktur; yalnızca betiğin kodu ve sahte verili testler bulunur.
- PDF okuma kütüphanesi (pdf.js 2.16.105, npm `pdfjs-dist` paketinden değiştirilmeden alındı) `kutuphane/` klasöründedir. Betik bu dosyaları sha256 parmak iziyle yükler; dosya değişirse Tampermonkey yüklemeyi reddeder. Kütüphane güncellenirse betikteki `@require` satırlarındaki parmak izleri de güncellenmelidir.

## Kurulum (her cihazda bir kez)

1. Tarayıcınıza Tampermonkey eklentisini kurun (iPhone'da Safari için "Userscripts" uygulaması).
2. Şu bağlantıyı açın ve "Yükle" / "Güncelle"ye basın:
   https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/farabi-servis-takip.user.js
3. Farabi hasta listesi sayfasını yenileyin.

Sonraki sürümler otomatik gelir (Tampermonkey günde bir kez kontrol eder; hemen almak için Tampermonkey panelinde "Güncellemeleri denetle").

## Testler

`node testler/tmtest.js farabi-servis-takip.user.js` — laboratuvar raporu okuma kurallarını örnek tablo düzenleriyle sınar.

`node testler/dvttest.js farabi-servis-takip.user.js` — hastanın ilaçlarında antikoagülan ve antiplatelet adlarının (Clexane, Enox, Oksapar, Ecopirin, Plavix…) bulunmasını sınar.

`node testler/idrartest.js farabi-servis-takip.user.js` — kandaki lökositin (WBC) tam idrar tetkikindeki lökositle (5-10 /HPF, ++, Negatif) karışmadığını sentetik rapor düzenleriyle sınar.

`node testler/kilittest.js farabi-servis-takip.user.js` — hasta listesi iki sekmede açıkken yalnızca bir sekmenin güncelleme yapmasını sınar.

`node testler/konstest.js farabi-servis-takip.user.js` — servise gelen konsültasyon isteklerinin sahte portal sayfalarından okunmasını, sekme/rozet/bildirim davranışını sınar (Playwright, Chromium).

`node testler/sunucutest.js farabi-servis-takip.user.js` — hastane rapor sunucusu PDF yerine hata sayfası gönderdiğinde ya da raporun PDF'i olmadığında yanlış "portal yapısı değişmiş" uyarısı çıkmadığını sınar.

`node testler/otolistetest.js farabi-servis-takip.user.js` — hasta seçmeden listedeki tüm hastaların takip edilmesini, yeni yatanın eklenip çıkanın taburcu sayılmasını, doktor süzgecini, dışarıda bırakmayı ve saat başı kendiliğinden güncellemeyi sahte portal sayfalarıyla sınar (Playwright, Chromium).
