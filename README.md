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

`node testler/fourniertest.js farabi-servis-takip.user.js` — Fournier araştırma tablosunun doldurulmasını sahte portal ve sentetik rapor PDF'leriyle (testler/ornek/fournier, gerçek hasta yok) uçtan uca sınar: Excel'i açma, indeks yatışın raporlarını protokol numarasıyla seçme, debridman öncesi ilk lab değeri, dolu hücreye ve formüllere dokunmama (Playwright, Chromium).

`node testler/konstest.js farabi-servis-takip.user.js` — servise gelen konsültasyon isteklerinin sahte portal sayfalarından okunmasını, sekme/rozet/bildirim davranışını sınar (Playwright, Chromium).

## Araştırma tablosu (Fournier)

"Excel'e aktar" → "Araştırma tablosu doldur (Fournier)": veri toplama Excel'i seçilir, her satırın dosya ve indeks protokol numarasıyla Farabi'deki epikriz, ameliyat notları, laboratuvar ve gözlem kağıdı okunur. Yalnız boş hücreler doldurulur; dolu hücrelere, formüllere ve "Dışla" satırlarına dokunulmaz. Doldurulmuş kopya İndirilenler'e kaydedilir, yanına "Betik notları" sayfası eklenir (her satırda neyin yazıldığı, neyin neden boş kaldığı, doğrulanması gerekenler). Okunamayan değer boş bırakılır, tahmin yazılmaz. Klinik yayılım, kaynak, başvuru–debridman süresi, vazopressör, mekanik ventilasyon, idrar ve PaO₂/FiO₂ rapor düzeninde bulunmadığı için elle girilir.
