# Telegram Voice Messages for Plasmo Voice

Fabric-модификация Minecraft с отдельным Telegram Bridge. Обычный proximity voice Plasmo Voice остаётся отдельным и не перехватывается.

## Что уже реализовано

- голосовые сообщения через Plasmo Voice
- удержание ЛКМ для записи, отпускание отправляет сообщение
- ПКМ отменяет запись
- воспроизведение, пауза, продолжение, остановка и перемотка
- видеосообщения с веб-камеры в формате круглых Telegram video notes
- удержание V для записи и J для открытия списка видео
- контейнер TGV1 со строгой проверкой размеров, версии, кадров и временных меток
- Minecraft ↔ Telegram Bridge для voice и video note
- команды `/tglink`, `/tgunlink`, `/tgstatus` и `/tgchat`
- повторная отправка с idempotency по message ID
- ограниченные очереди, кэш кадров и освобождение GPU-текстур
- wall-clock playback tick, который не зависит от FPS интерфейса

## Требования

- Minecraft 26.1.2
- Fabric Loader 0.18.4
- Fabric API 0.155.2+26.1.2
- Java 25
- Plasmo Voice API 2.1.13
- Node.js 22 или новее для Bridge
- ffmpeg и ffprobe для конвертации video note

## Сборка модификации

В корне репозитория:

```text
gradle build
```

В CI используется Gradle 9.4.0. Готовый JAR появляется в `build/libs/`.

## Запуск Telegram Bridge

В каталоге `telegram-bridge/`:

```text
npm install
```

Проверки Bridge

```text
npm run build
npm test
```

Тесты поднимают локальный mock Telegram API и проверяют HTTP round-trip, повторную отправку, дедупликацию и восстановление `state.json`. Для обычного запуска дополнительные URL не нужны.

Задайте секреты до запуска. `BRIDGE_TOKEN` должен содержать минимум 32 символа.

PowerShell:

```powershell
$env:BRIDGE_TOKEN = "замените-на-длинный-секрет"
$env:TELEGRAM_BOT_TOKEN = "токен-бота"
npm start
```

Bridge слушает порт `8080` по умолчанию. Minecraft-сервер использует тот же адрес по умолчанию.

Для другого адреса задайте на стороне Minecraft:

```text
TGVOICE_BRIDGE_URL=http://127.0.0.1:8080
TGVOICE_BRIDGE_TOKEN=тот-же-секрет
```

Проверка доступности:

```text
GET /health
```

## Управление

- ЛКМ удерживается во время записи голосового сообщения
- ПКМ отменяет голосовую запись
- V удерживается во время записи видео
- J открывает видео-сообщения
- G открывает голосовые сообщения
- H открывает настройки голоса

## Ограничения видео

- максимум 60 секунд
- запись 15 FPS
- максимум 512 × 512
- максимум 512 KiB на JPEG-кадр
- максимум 8 MiB на TGV1
- максимум 30 FPS в формате

## Проверка

GitHub Actions собирает Minecraft-модификацию, компилирует Bridge, устанавливает ffmpeg и запускает Bridge-тесты.

Успешная CI-сборка не заменяет проверку с реальной веб-камерой и Telegram-аккаунтом. Полный обмен четырьмя направлениями требует ручного запуска Minecraft-сервера, Bridge и Telegram-бота.

Перед внешней проверкой можно выполнить Windows preflight из корня репозитория:

```powershell
pwsh -NoProfile -File .\scripts\external-preflight.ps1 `
  -RequireCamera -RequireTelegram -RequireBridge -RequireMinecraftServer
```

Скрипт проверяет версии Node.js, npm, Java, ffmpeg и ffprobe, физическую камеру, наличие секретов без их вывода и слушающие порты Bridge и Minecraft. При отсутствии обязательного компонента он возвращает код `1`.
