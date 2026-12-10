# Постоянный сервер «Волны»: всегда включён, данные не теряются

Комплект для любого VPS или бесплатной VM: контейнер с приложением + Caddy,
который сам получает HTTPS-сертификат. Данные лежат в docker-томе и переживают
перезагрузки и обновления.

## Вариант 1. Oracle Cloud Always Free — 0 ₽/мес

Бесплатно навсегда (не «пробный период»): виртуальная машина с диском,
работает круглосуточно. Нужна банковская карта только для проверки (списывают
и возвращают ~$1).

1. Регистрация на cloud.oracle.com, домашний регион — поближе (Франкфурт,
   Амстердам).
2. **Compute → Instances → Create instance**:
   - образ **Canonical Ubuntu 24.04**;
   - форма **VM.Standard.E2.1.Micro** (Always Free) или **Ampere A1**
     (4 OCPU / 24 ГБ, тоже Always Free);
   - в разделе SSH keys вставьте свой публичный ключ (`ssh-keygen -t ed25519`).
3. **Networking → Virtual Cloud Networks → Security Lists → Default**:
   добавьте Ingress Rules для TCP **80** и **443** из `0.0.0.0/0`.
4. Подключитесь по SSH и откройте порты внутри машины (Ubuntu-образ Oracle их
   блокирует):

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo apt update && sudo apt install -y netfilter-persistent
sudo netfilter-persistent save
```

5. Поставьте Docker и запустите проект:

```bash
curl -fsSL https://get.docker.com | sh
git clone https://github.com/hunterxxx225/volna-messenger.git
cd volna-messenger/deploy
DOMAIN=$(curl -s ifconfig.me).nip.io docker compose up -d --build
```

6. Через минуту откройте `https://<ваш-ip>.nip.io` — сертификат Caddy получит
   автоматически. Адрес постоянный, компьютер можно выключать.

`nip.io` — бесплатный сервис, который превращает IP в доменное имя: `203.0.113.10.nip.io`
указывает на `203.0.113.10`. Если появится свой домен, просто замените `DOMAIN`
на него и перезапустите compose.

## Вариант 2. Любой VPS (Timeweb, Beget, Aeza, Hetzner) — 150–300 ₽/мес

Шаги те же, начиная с пункта 5. Минимальный конфиг 1 vCPU / 1 ГБ ОЗУ / 10 ГБ
диска хватает с запасом.

## Вариант 3. Amvera (Россия, ~170 ₽/мес)

При регистрации дают 111 ₽ на тест, карта сразу не нужна. Создайте приложение
типа **Docker**, подключите репозиторий, укажите:

- порт — `8000`;
- том (хранилище) — `/data`;
- переменную `VOLNA_DATA=/data`.

Тариф «Пробный» (170 ₽/мес): 2 ГБ диска, домен и SSL, без засыпания.

## Данные и бэкапы

- База и вложения лежат в томе `volna-data` (`VOLNA_DATA=/data`).
- Копия: `./backup.sh ~/backups` — получится `volna-<дата>.tar.gz`.
- Восстановление: распаковать архив в тот же том.
- Обновление кода: `git pull && docker compose up -d --build` — данные не
  затрагиваются.

## Проверка

```bash
curl -sI https://<адрес> | head -1        # 200
docker compose logs -f volna             # логи сервера
```
