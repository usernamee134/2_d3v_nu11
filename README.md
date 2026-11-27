# 2_d3v_nu11 — сайт CTF-команды

Статический сайт, без бэкенда. Хостится на GitHub Pages.

## Запуск локально
```bash
python -m http.server 8000
# открыть http://localhost:8000
```
Через `file://` не работает (браузер блокирует fetch к JSON).

## Как добавить райтап
1. Положи `writeups/<slug>.md` (slug: только `a-z 0-9 _ -`)
2. Добавь запись в `data/writeups.json`:
```json
{ "slug": "ctfname-task", "title": "task", "ctf": "CTFName", "category": "pwn", "date": "2026-12-01", "author": "username" }
```
Категории: `pwn web rev crypto forensics misc`. Картинки клади в `writeups/img/` и ссылайся `![](writeups/img/x.png)`.

## Как добавить CTF
Запись в `data/ctfs.json`:
```json
{ "name": "CTFName", "date": "2026-12-01", "place": 10, "total": 500, "points": 2000, "url": "https://ctftime.org/event/..." }
```
Райтапы с тем же `ctf` автоматически линкуются в таблице.

## Прочее
- Слоган, CTFtime, текст join → `data/site.json`
- Ники, био, ссылки → `data/team.json`
- Live-статус: оба участника должны быть на сервере `discord.gg/lanyard`

## Безопасность
- CSP в `index.html`: только свои скрипты, запросы только к discord.com и api.lanyard.rest
- Внешние данные выводятся через `textContent`, markdown — через DOMPurify
- Библиотеки (`lib/`) лежат локально, без CDN
- Защита от iframe-встраивания
- Никаких токенов/вебхуков в коде. **Включите 2FA на GitHub и Discord.**
- Если добавляете внешние картинки/API — обновите CSP в `index.html`
