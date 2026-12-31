<div align="center">

<img src="promo/readme-banner.svg" alt="MP (MEX PLAYER)" width="100%" />

# MP (MEX PLAYER)

**Музыка, радио и ваши коллекции в одном плеере.**

Windows · Android · iPhone Web

[![Windows](https://img.shields.io/badge/Windows-EXE-7858d7?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Mextrim/MP/releases/tag/v2.0.27-windows)
[![Android](https://img.shields.io/badge/Android-APK-7858d7?style=for-the-badge&logo=android&logoColor=white)](https://github.com/Mextrim/MP/releases/tag/v2.0.27-android)
[![iPhone](https://img.shields.io/badge/iPhone-Web_App-29243f?style=for-the-badge&logo=apple&logoColor=white)](https://mextrim.github.io/MP/)

[Скачать для Windows](https://github.com/Mextrim/MP/releases/download/v2.0.27-windows/MP.exe) ·
[Скачать для Android](https://github.com/Mextrim/MP/releases/download/v2.0.27-android/MexPlayer-Android.apk) ·
[Все релизы](https://github.com/Mextrim/MP/releases)

</div>

---

## Интерфейс

<p align="center">
  <img src="promo/mp-2-desktop.png" alt="Главный экран MP (MEX PLAYER) на Windows: радио, меню коллекций и плеер" width="100%" />
</p>

## Возможности

| Раздел | Что умеет |
| --- | --- |
| **VK Музыка** | Поиск, коллекция, плейлисты и добавление треков |
| **Яндекс Музыка** | Вход через Яндекс, поиск и коллекция «Мне нравится» |
| **Радио** | Онлайн-станции, избранное и выбор качества доступных потоков |
| **Плеер** | Очередь, перемотка, повтор, плавные переходы и эквалайзер |
| **Качество** | Для Яндекса — уровни MP3; для VK — выбор варианта, если поток содержит несколько уровней HLS |
| **Скачивание на ПК** | Отдельные треки, альбомы и плейлисты VK и Яндекса в MP3 |
| **Кэш Android** | Сохранение треков и коллекций в приватное хранилище для прослушивания без сети |
| **Windows** | Виджеты OBS и Discord Rich Presence |
| **Android** | Фоновое воспроизведение и Android Auto |

Доступность треков и вариантов качества зависит от сервиса и аккаунта. Для онлайн-музыки может потребоваться подписка.

На Android используйте «В кэш» в разделе музыки или открытой коллекции. Кнопка «Кэш» открывает сохранённые треки. Файлы занимают место в хранилище приложения и удаляются при его удалении.

На ПК откройте альбом или плейлист и нажмите «Скачать». MP3 сохраняются в выбранную папку, в отдельную подпапку коллекции. Для потоков HLS и других форматов нужен FFmpeg с libmp3lame в PATH или файл ffmpeg.exe рядом с MP.exe. Доступность скачивания зависит от сервиса и прав аккаунта.

## Установка

### Windows

1. Скачайте [MP.exe](https://github.com/Mextrim/MP/releases/download/v2.0.27-windows/MP.exe).
2. Запустите файл. Для интерфейса нужен **Microsoft Edge WebView2 Runtime**.
3. Подключите VK или Яндекс в соответствующем разделе.

### Android

1. Скачайте [MexPlayer-Android.apk](https://github.com/Mextrim/MP/releases/download/v2.0.27-android/MexPlayer-Android.apk).
2. Откройте APK и при необходимости разрешите установку из выбранного приложения.
3. Подтвердите установку. Для фонового прослушивания разрешите уведомления.

### iPhone

Откройте [веб-версию MP (MEX PLAYER)](https://mextrim.github.io/MP/) в Safari и нажмите **Поделиться → На экран Домой**. Веб-версия поддерживает VK, радио и Яндекс Музыку при настроенном входе.

> **Переход с предыдущих версий.** Нумерация MP (MEX PLAYER) началась заново с 2.0.0. Установите эту версию вручную один раз — старый механизм обновлений может считать её более ранней. Android использует прежний идентификатор приложения и повышенный код версии.

## Управление

| Клавиши на Windows | Действие |
| --- | --- |
| `Пробел` | Играть / пауза |
| `Ctrl + →` / `Ctrl + ←` | Следующий / предыдущий трек |
| `→` / `←` | Перемотка на 5 секунд |
| `↑` / `↓` | Громкость |
| `M` | Выключить / включить звук |

Качество музыки меняется кнопкой с ползунками в плеере или через настройки. Для VK выбор применяется к доступным вариантам HLS.

## Сборка из исходников

### Журнал изменений

Перед выпуском добавьте новую версию в начало `ui/changelog.json` и выполните
`node scripts/sync-update-log.cjs`. Затем запустите
`node --test tests/update-log.test.cjs`. При публикации релизов заметки
генерируются из журнала автоматически.

### Windows

Установите Rust и Microsoft Edge WebView2 Runtime.

```powershell
cargo build --release --locked
```

Исполняемый файл находится в `target/release/mp.exe`. Для запуска из исходников используйте `cargo run --release`.

### Android

Нужны JDK 17, Android SDK 36 и Gradle 9.3.1. Для подписанной сборки настройте ключ подписи по инструкции в [android/README.md](android/README.md).

```powershell
cd android-native
gradle --no-daemon :app:assembleRelease
```

Для локальной отладочной сборки без ключа:

```powershell
gradle --no-daemon :app:assembleDebug -PskipReleaseSigning
```

### Проверки

```powershell
node --test tests/*.test.cjs
cargo test --locked
```

### Темы оформления

В Windows, Android и веб-версии доступны тринадцать палитр. Выбор сохраняется на устройстве. Светлая тема поддерживает светлые системные панели Android.

Цвета хранятся в [ui/theme-palettes.json](ui/theme-palettes.json). После их изменения обновите файлы интерфейсов командой `node scripts/build-themes.cjs` и проверьте контраст командой `node --test tests/themes.test.cjs`.

## Структура проекта

| Каталог | Назначение |
| --- | --- |
| [ui/](ui/) | Общий интерфейс плеера |
| [src/](src/) | Windows-приложение на Rust и локальный API |
| [android/](android/) | Android-мост, аудиосервис и интеграции |
| [android-native/](android-native/) | Gradle-проект Android |
| [iphone-pwa/](iphone-pwa/) | Устанавливаемая веб-версия |
| [tests/](tests/) | Тесты интерфейса |

## Конфиденциальность

Токены входа и сессии хранятся на устройстве. Не публикуйте файлы `vk_session.json`, `yandex_session.json`, `native_vk_token.txt` и ключи подписи. Для работы онлайн-сервисов приложение обращается к их API.

---

<div align="center">

**[MP (MEX PLAYER)](https://github.com/Mextrim/MP)** · [Сообщить об ошибке](https://github.com/Mextrim/MP/issues)

</div>
