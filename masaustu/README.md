# Farabi Servis Takip — kişisel masaüstü uygulaması (Windows)

Servis Takip betiğini Tampermonkey olmadan, kendi penceresinde çalıştırır.

- Portalı (farabidoktor.ktu.edu.tr) kendi penceresinde açar; giriş her zamanki gibi portalın kendi sayfasından yapılır.
- Betik, portalın kendi JavaScript'inden ayrı bir dünyada çalışır (Tampermonkey gibi). Portal betiği ve verileri göremez.
- Hasta verileri yalnız bu bilgisayarda, `%APPDATA%\Farabi Servis Takip\veri.sifreli` dosyasında, Windows hesabınıza bağlı şifreyle (DPAPI) saklanır. Başka bir Windows hesabı ya da başka bir bilgisayar dosyayı açamaz.
- Pencere içinde yalnız portal ve `*.ktu.edu.tr` adresleri açılır; diğer bağlantılar varsayılan tarayıcıda açılır.
- Dışarıya giden tek istekler: isteğe bağlı ntfy bildirimi (hasta adı yok) ve betik güncellemesi (bu depodan, pdf.js parmak izi doğrulanarak). Güncelleme Yardım menüsünden kapatılabilir.
- Uygulama kapanırken tarayıcı önbelleği (açılan PDF'ler) silinir.
- Yardım → "Tüm hasta verilerini sil" her şeyi siler ve portal oturumunu kapatır.

## Geliştirme

```
npm install
npm start          # depodaki betikle açar
npm test           # depo, güncelleme ve sahte portalla uygulama testleri (Linux'ta xvfb + Playwright)
npm run paketle    # dist/ altına Windows 64 bit klasörü
```

Betik değiştiğinde uygulamayı yeniden paketlemek gerekmez: açılışta yeni sürümü depodan indirir.
