# Lumos for Mac

Lumos’un mevcut web çalışma alanını native bir macOS penceresinde açan minimum uygulama kabuğu.

- Varsayılan giriş: `https://welockai.com/panel?source=desktop`
- Geliştirme URL’si: `LUMOS_APP_URL=http://127.0.0.1:4321/panel?source=desktop`
- Dış bağlantılar Lumos penceresi yerine varsayılan tarayıcıda açılır.
- Sohbet, dosya, görev ve onay davranışı mevcut panel/bridge sözleşmesini kullanır.

Derleme:

```bash
./macos/LumosApp/build-app.sh
```

Çıktı: `macos/LumosApp/dist/Lumos.app`

## Mac mikrofonu: cihaz içi tanıma

Normal mikrofon düğmesi native `AVAudioRecorder` → yerel `faster-whisper`
→ native soru seçimi → panel önizlemesi → Gönder akışını kullanır.
Web sayfasına ses veya tam döküm verilmez. Açık, tek ve bağımsız Türkçe soru
cihazda aday olarak seçilir; kullanıcı native pencerede kontrol eder.
Birden fazla soru, bağlama bağımlı ifade veya belirsiz ayrıştırmada varsayılan
seçim boştur. Kullanıcı yalnız ilgili metni işaretler veya iptal eder.
Bu kurallı aday seçimi genel bir anlamsal/PII çözümleyici değildir; yerel onay
bu yüzden korunur. Tanıma hatasında soru yeniden kaydedilebilir.

Önkoşullar:

- Mac'te `faster-whisper` kurulu bir Python ve önceden indirilmiş yerel model.
  Uygulama paketine Python/model ağırlıkları gömülmez; çalışma sırasında model
  indirilmez (`local_files_only`, `HF_HUB_OFFLINE`).
- Normal Finder açılışı için bir kez uygulama tercihlerine yorumlayıcı yolunu
  kaydet. Model adı varsayılan `small`; istenirse yerel model dizini belirt:

```bash
defaults write com.welockai.Lumos LumosSTTPython -string /absolute/path/to/venv/bin/python
defaults write com.welockai.Lumos LumosSTTModel -string /absolute/path/to/local-model
```

Geliştirmede `LUMOS_STT_PYTHON` ve `LUMOS_STT_MODEL` bu tercihleri geçersiz
kılabilir. Eksik yorumlayıcı/model, iptal veya zaman aşımında uzak STT'ye
geçilmez. Ses geçici dosyası başarı, hata, gezinme ve normal çıkışta kaldırılır.
Zorla kapatma/işletim sistemi çökmesi geçici dosya bırakabilir.

`build-app.sh`, SwiftPM `LumosApp_Lumos.bundle` kaynağını uygulamanın
`Contents/Resources` dizinine kopyalar. Mikrofon izni native uygulama içindir;
web içeriğine mikrofon izni verilmez. Köprü yalnız yapılandırılmış origin'deki
ana `/panel` çerçevesini kabul eder; aynı origin'deki başka sayfalar ve iframe
çağrıları reddedilir. Web içeriği yerel dosya yolu veremez.

Panel ve `/api/bridge/voice-question` endpoint'i de bu yamayla eşleşmelidir.
Soru isteği yalnız `{version: 1, question}` taşır. Sunucu oturumu doğrular,
profil/hafıza yüklemez; sağlayıcı girdisine yalnız soruyu koyar. Fazladan
alanlar reddedilir. Eski endpoint'e/sohbet yoluna fallback yoktur. Eski yayındaki
panel yeni uygulamada web mikrofonu kullanamaz; yerel yamayı test etmek üretim
panelini güncellemez. Klavyeden normal sohbet ve diğer platformların mevcut
akışı değişmez.

Doğrulama:

```bash
python3 -m unittest discover -s macos/LumosApp/tests -v
node --test tests/node/mac-local-voice.test.mjs
bash macos/LumosApp/build-app.sh
```

Yalnız DEBUG derlemesinde `LUMOS_TEST_AUDIO` ile sentetik bir ses dosyası,
fiziksel mikrofon yakalama adımının yerine verilebilir. Sonraki gerçek tanıma,
native seçim ve normal panel gönderim yolu aynıdır. RELEASE bu test girişini
içermez. DEBUG ayrıca ayrı, kalıcı olmayan WebKit oturumu kullanır. Bu test,
fiziksel mikrofon/TCC veya gerçek sağlayıcı yanıtının kanıtı değildir.
