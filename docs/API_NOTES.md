# Заметки по внешним API и файлам

> Документ хранит исходные наблюдения и требования к внешним интеграциям; формулировки «перед реализацией» могут описывать исторический этап. Актуальный статус функций находится в [ROADMAP.md](ROADMAP.md), фактические контракты — в `src/shared` и соответствующих core/main-модулях.

## MD5 API клиента

Источники:

- `https://s-patches.pro/api/client/patches`
- `https://s-patches.ru/api/client/patches`
- `https://sirus.world/api/client/patches`

Фактический формат (проверено 1 декабря 2026 года):

- Запрос с `?type=<тип>` возвращает список этого типа: `LIVE` — стандартный интерфейс, `PTR` — Dragonflight UI, `TEST` — 64-битная сборка Sirus Reborn. Без `type` сервер отдаёт список по умолчанию (`patch_list_type: "OLD"`). Неизвестный тип отвечает `404` с `{"error":"No patch list available for this type"}`.
- Ответ: `{ patches: [{ filename, path, size, md5, updated_at, storage_path, host }], delete: [{ path }], patch_list_type }`. `delete` — пути вида `Data/patch-A.mpq`, которые нужно удалить с диска; регистр важен: рядом живут рабочие `Data/patch-a.mpq`.
- Список типов: `GET /api/client/list` на тех же хостах → `{"patch_lists":[{"type":"LIVE","name":"1172","release_at":"..."},{"type":"PTR","name":"OBT Dragonflight UI12","release_at":"..."}]}`. Официальный лаунчер скрывает `TEST` и при недоступном типе переключается на `LIVE`.
- Списки `LIVE` и `PTR` отличаются только пятью файлами `Data/ruRU` (`patch-ruRU-a/c/d/e/i`) — и MD5, и размером; по размерам лаунчер определяет тип клиента.

Перед реализацией нужно сохранить пример ответа API в `docs/samples/patches-response.json` или в тестовый fixture. После этого зафиксировать:

- поля файла;
- формат пути;
- где находится URL скачивания;
- есть ли размер файла;
- есть ли версия/дата манифеста;
- как API сообщает удаленные или устаревшие файлы.

Ожидаемый контракт внутри приложения:

```ts
export interface ClientPatchFile {
	path: string
	md5: string
	size?: number
	url?: string
}

export interface ClientPatchManifest {
	sourceUrl: string
	receivedAt: string
	files: ClientPatchFile[]
}
```

## FPS-патч

Файл:

- `patch-ruRU-[.mpq`

Источники:

- metadata: `https://api.d1st4r.ru/patchfx`
- `https://d1st4r.ru/patch/patch-ruRU-[.mpq`
- `http://d1st4r.stream/patch/patch-ruRU-[.mpq`

Ответ metadata:

```json
{
	"build": 355,
	"hash": "f325d73bbb7ae38772d4c103408247cc"
}
```

Целевой путь:

- `<wowPath>/Data/ruRU/patch-ruRU-[.mpq`

Внутренний контракт:

```ts
export interface FpsPatchSource {
	url: string
	priority: number
	secure: boolean
}

export interface FpsPatchStatus {
	installed: boolean
	targetPath: string
	size?: number
	modifiedAt?: string
	localHash?: string
	remoteBuild?: number
	remoteHash?: string
}
```

## Каталог Sirus

Лаунчер получает список через `GET https://sirus.su/api/base/addons`. Успешный ответ определяет весь состав каталога. Для описания используется `GET /api/base/addons/{slug}`, для архива — `GET /api/base/addons/download/{slug}`. Значение `slug` берётся из последней части `repository` или из поля `slug`. GitHub-токен в эти запросы не передаётся.

Запросы к `sirus.su` выполняются в отдельной сессии Electron с системными настройками сети. Загрузчик проверяет каждый переход по HTTPS. Запросы к GitHub и его файловым серверам идут через сессию GitHub с выбранным пользователем прокси или системным подключением. В запросах за официальными ZIP отсутствуют токен и cookies. В сообщениях об ошибках и журнале остаются домены без подписи ссылки.

При временном сетевом сбое возможна одна дополнительная попытка. Если Sirus выдал ссылку на релиз своего репозитория, запасной адрес строится по тому же тегу на `codeload.github.com`. Пока тег неизвестен, повторяется запрос к API. При ошибках сертификата, настройки прокси, прав доступа или записи на диск загрузчик останавливается. Перед установкой проверяются сигнатура ZIP, состав модулей и ревизия. Если в ответе API сразу указан архив ветки, лаунчер следует этой ссылке в пределах соответствующего репозитория Sirus.

Кнопка «Сохранить и проверить» выполняет запросы `HEAD` для архива исходников GitHub и файла релиза `sirus-addons/BadBoy_CCleaner`. При проверке запасной путь отключён, чтобы было видно, какой сервер недоступен.

Проверка обновлений запрашивает список заново. При сетевой ошибке или некорректном ответе используется последняя успешная копия из памяти или `sirus-addons.json`, затем встроенная копия `src/shared/addons/sirusCatalog.json`. Она содержит проверенные по манифестам ревизии и папки. API может отставать от архива, поэтому для совпадающих имени и репозитория берётся более новая из двух ревизий. Для Auctionator дополнительно проверяется `addon-meta.yml` в официальном репозитории.

Для Sirus читается ревизия `|@Version: N@|` в строке `## Notes` основного TOC. Перед заменой проверяются имена папок, комплектность модулей, TOC и ревизия. Состав новых пакетов сохраняется отдельно для каждого хранилища. При ошибке замены восстанавливаются старые папки.

У Auctionator одна папка для двух сборок. Сборка InnK определяется по автору или адресу обновления в TOC, её обновления проверяются по `## Version` из репозитория InnK. Смена источника требует подтверждения. Перед запуском читается TOC из выбранного клиента, в том числе через junction. Если у InnK ревизия отсутствует или ниже последней известной ревизии Sirus, лаунчер предупреждает игрока. Минимальную допустимую ревизию определяет клиент. Проверка не записывает данные в TOC.

## GitHub аддоны

Каталог сообщества хранится в `src/shared/addons/addonCatalog.json`. По умолчанию лаунчер скачивает ZIP исходников ветки GitHub. Поле `archiveUrl` позволяет указать ZIP из GitHub Releases того же репозитория. Подстановка `{version}` использует версию из файла `.toc` по адресу `versionUrl`. Поле `requires` перечисляет `id` записей каталога, которые ставятся и обновляются перед этим аддоном.

```ts
type AddonDownloadFields = Pick<AddonCatalogEntry, 'repo' | 'branch' | 'versionUrl' | 'archiveUrl'>
```

Правила:

- без токена использовать публичный GitHub endpoint и учитывать rate limit;
- опциональный GitHub token хранить через защищенное хранилище ОС;
- при наличии токена добавлять `Authorization: Bearer <token>` к GitHub-запросам;
- не писать токен в config, логи, ошибки, changelog или telemetry;
- считывать заголовки `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, если они есть;
- при 401/403 различать неверный токен, недостаточные права и превышение лимита, насколько это позволяет ответ GitHub;
- основной URL для ветки: `https://github.com/{owner}/{repo}/archive/refs/heads/{ref}.zip`;
- для tag/commit позже можно добавить отдельный resolver;
- скачивать zip во временный файл;
- распаковывать во временную директорию;
- не ставить верхнюю папку GitHub-архива в `Interface/AddOns`;
- искать реальные папки аддонов по наличию `.toc`;
- переносить найденные папки в `<wowPath>/Interface/AddOns`;
- перед заменой существующей папки использовать временный backup или atomic replace;
- обработать zip slip;
- позволить ручную установку zip, если GitHub недоступен.
