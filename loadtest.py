"""Нагрузочный тест «Волны»: боты в реальном времени (многопроцессный клиент).

Регистрирует N ботов, собирает их в одну группу, держит long-poll у каждого
и одновременно отправляет сообщения. Клиент разнесён по процессам, чтобы
измерить сервер, а не GIL генератора нагрузки.

Запуск: py -3 loadtest.py --bots 100 --procs 4 --msgs 3 --port 9000
"""

import argparse
import http.cookiejar
import json
import multiprocessing as mp
import random
import statistics
import sys
import threading
import time
import urllib.error
import urllib.request

PASSWORD = "loadtest123"
BASE = "http://127.0.0.1:9000"


class Bot:
    def __init__(self, idx, run):
        self.username = "lt%s_%s" % (run, idx)
        self.name = "Бот %s" % idx
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.after = 0
        self.uid = None
        self.sent = 0
        self.delivered = 0
        self.delivery_lag = []
        self.send_lat = []
        self.errors = 0
        self.stop = False

    def call(self, path, method="GET", body=None, timeout=60):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            BASE + path, data=data, method=method,
            headers={"Content-Type": "application/json"})
        with self.opener.open(req, timeout=timeout) as r:
            raw = r.read().decode()
            return json.loads(raw) if raw else {}

    def login(self, run, register=False):
        if register:
            try:
                r = self.call("/api/register", "POST", {
                    "username": self.username, "name": self.name,
                    "password": PASSWORD, "device": "lt-%s-%s" % (run, self.username)})
                self.uid = r["user"]["id"]
                return self.uid
            except urllib.error.HTTPError as e:
                if e.code != 409:
                    raise
        r = self.call("/api/login", "POST", {
            "username": self.username, "password": PASSWORD,
            "device": "lt-%s-%s" % (run, self.username)})
        self.uid = r["user"]["id"]
        return self.uid

    def sync_loop(self):
        while not self.stop:
            try:
                d = self.call("/api/sync?after=%d" % self.after, timeout=40)
                now = time.time() * 1000
                for m in d.get("messages", []):
                    self.after = max(self.after, m["id"])
                    if m["user_id"] != self.uid:
                        self.delivered += 1
                        self.delivery_lag.append(now - m["ts"])
            except Exception:
                if self.stop:
                    return
                self.errors += 1
                time.sleep(0.5)

    def send_many(self, chat_id, count, start_at, jitter=0.03):
        time.sleep(random.uniform(0, 0.35))
        while time.time() < start_at:
            time.sleep(0.005)
        for i in range(count):
            t0 = time.time()
            try:
                self.call("/api/messages", "POST", {
                    "chat_id": chat_id,
                    "text": "%s #%d: тестовое сообщение под нагрузкой" % (self.username, i),
                }, timeout=30)
                self.send_lat.append((time.time() - t0) * 1000)
                self.sent += 1
            except Exception:
                self.errors += 1
            time.sleep(random.uniform(0, jitter))


def pct(values, p):
    if not values:
        return None
    v = sorted(values)
    k = max(0, min(len(v) - 1, int(round((p / 100.0) * (len(v) - 1)))))
    return round(v[k], 1)


def summarize(values):
    if not values:
        return {"n": 0}
    return {"n": len(values), "p50": pct(values, 50), "p95": pct(values, 95),
            "p99": pct(values, 99), "max": round(max(values), 1),
            "avg": round(statistics.mean(values), 1)}


def register_worker(args):
    lo, hi, run = args
    bots = [Bot(i, run) for i in range(lo, hi)]
    out = []
    for b in bots:
        try:
            out.append(b.login(run, register=True))
        except Exception:
            out.append(None)
    return out


def register_single(args):
    idx, run = args
    b = Bot(idx, run)
    return b.login(run, register=True)


def load_worker(args):
    lo, hi, run, chat_id, msgs, start_at, idle = args
    bots = [Bot(i, run) for i in range(lo, hi)]
    for b in bots:
        try:
            b.login(run)
        except Exception:
            b.errors += 1
    live = [b for b in bots if b.uid]
    for b in live:
        threading.Thread(target=b.sync_loop, daemon=True).start()
    time.sleep(max(0.0, start_at - time.time() - 0.3))
    ths = [threading.Thread(target=b.send_many, args=(chat_id, msgs, start_at)) for b in live]
    for t in ths:
        t.start()
    for t in ths:
        t.join()
    send_wall = max(0.0, time.time() - start_at)
    time.sleep(idle)
    for b in live:
        b.stop = True
    return {
        "send_wall": send_wall,
        "send_lat": [x for b in live for x in b.send_lat],
        "lag": [x for b in live for x in b.delivery_lag],
        "sent": sum(b.sent for b in live),
        "delivered": sum(b.delivered for b in live),
        "errors": sum(b.errors for b in live),
    }


def main():
    global BASE
    ap = argparse.ArgumentParser()
    ap.add_argument("--bots", type=int, default=100)
    ap.add_argument("--procs", type=int, default=4)
    ap.add_argument("--msgs", type=int, default=3)
    ap.add_argument("--idle", type=float, default=3.0)
    ap.add_argument("--port", type=int, default=9000)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    BASE = "http://%s:%d" % (args.host, args.port)

    run = str(int(time.time()))[-6:]
    n = args.bots
    p = max(1, min(args.procs, n))
    chunks = []
    step = max(1, n // p)
    i = 0
    while i < n:
        chunks.append((i, min(n, i + step)))
        i += step
    chunks = chunks[:p] if len(chunks) > p and chunks[p - 1][1] == n - step else chunks

    print("=== %d ботов, %d процессов, по %d сообщений ===" % (n, len(chunks), args.msgs))

    t0 = time.time()
    with mp.Pool(len(chunks)) as pool:
        uid_lists = pool.map(register_worker, [(lo, hi, run) for lo, hi in chunks])
    uids = [u for lst in uid_lists for u in lst if u]
    reg_time = time.time() - t0
    print("регистрация: %.2f с, ботов %d" % (reg_time, len(uids)))
    if len(uids) < 2:
        sys.exit("мало ботов")

    owner = Bot("owner", run)
    owner.login(run, register=True)
    chat_id = owner.call("/api/chats/group", "POST", {
        "title": "Нагрузка %s" % run,
        "members": [u for u in uids if u != owner.uid],
    })["chat_id"]
    print("группа: chat_id=%s, участников %d" % (chat_id, len(uids) + 1))

    start_at = time.time() + 6.0
    t1 = time.time()
    with mp.Pool(len(chunks)) as pool:
        parts = pool.map(load_worker, [(lo, hi, run, chat_id, args.msgs, start_at, args.idle)
                                       for lo, hi in chunks])
    wall = max([r.get("send_wall", 0.0) for r in parts] + [0.001])

    send_lat = [x for r in parts for x in r["send_lat"]]
    lag = [x for r in parts for x in r["lag"]]
    sent = sum(r["sent"] for r in parts)
    delivered = sum(r["delivered"] for r in parts)
    errors = sum(r["errors"] for r in parts)
    print(json.dumps({
        "bots": len(uids) + 1,
        "procs": len(chunks),
        "sent": sent,
        "delivered": delivered,
        "errors": errors,
        "wall_s": round(wall, 2),
        "msg_per_sec": round(sent / wall, 1) if wall else None,
        "send_ms": summarize(send_lat),
        "delivery_ms": summarize(lag),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
