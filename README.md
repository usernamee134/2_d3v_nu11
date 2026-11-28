# 2_d3v_nu11

Сайт CTF-команды: обычная страница (красно-чёрная) + терминальная версия в `shell.html`. Статика, без бэкенда, хостится на GitHub Pages.

## Локально
```bash
python -m http.server 8000   # → http://localhost:8000
```
Через `file://` не работает (браузер блокирует fetch к JSON).

## Структура
```
index.html         — основной сайт (разметка + CSP)
site.js / site.css — логика и стили основного сайта
shell.html         — терминальная версия (v2)
terminal.js        — шелл: виртуальная ФС, команды, автодополнение, Discord/Lanyard
term.css           — базовые стили
themes/pane.css    — дизайн (crt + tmux-панель справа)
data/site.json     — слоган, about, CTFtime, запасной инвайт
data/team.json     — ID сервера, участники (id, nick, bio, links)
data/ctfs.json     — участия
data/writeups.json — список райтапов
writeups/*.md      — сами райтапы
lib/               — marked + DOMPurify (локально, без CDN)
```

## Добавить райтап
1. `writeups/<slug>.md` (slug: `a-z 0-9 _ -`)
2. Строка в `data/writeups.json`:
```json
{ "slug": "ctfname-task", "title": "task", "ctf": "CTFName", "category": "pwn", "date": "2026-12-01", "author": "username" }
```
Категории: `pwn web rev crypto forensics misc`. Картинки → `writeups/img/`.
Прямая ссылка на райтап: `https://<site>/#/writeups/<slug>` (в терминале: `shell.html#/writeups/<slug>.md`)

## Добавить CTF
```json
{ "name": "CTFName", "date": "2026-12-01", "place": 10, "total": 500, "points": 2000, "url": "https://ctftime.org/event/..." }
```

## Live-статус
Оба участника должны быть на сервере `discord.gg/lanyard`. Без этого статус берётся из Discord-виджета.

## Безопасность
- CSP: только свои скрипты, запросы только к discord.com и api.lanyard.rest
- Ввод и данные из API выводятся через `textContent`, без `eval`
- Markdown → DOMPurify; грузятся только райтапы из `writeups.json`
- Файловая система виртуальная, deep-link принимает только `#/writeups/<slug>.md`
- Защита от iframe-встраивания; секретов в коде нет
- **2FA на GitHub и Discord обязательна**

Старая версия сайта (вкладки) — в первом коммите истории.

## Рейтинг CTFtime (плашка в шапке)
Заполнить в `data/site.json` (пока `rating` нет — плашка скрыта):
```json
"ctftime": "https://ctftime.org/team/<id>",
"rating": { "year": 2026, "global": 412, "country": 3, "country_name": "Ukraine", "points": 87.5 }
```
Цифры с CTFtime обновлять руками.
