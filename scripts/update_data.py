"""把 data.js（台股）和 data-us.js（美股）補到最新交易日。

用法：
  python scripts/update_data.py            # 補新資料（每日排程用）
  python scripts/update_data.py --early    # 重做台股 2003 年以前的含息估算，再補新資料

只用標準函式庫和 curl。台股、美股分開處理，其中一邊失敗不影響另一邊；
任何檢查不通過就不寫檔，並以非 0 結束。
"""
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import time
import traceback

ROOT = pathlib.Path(__file__).resolve().parent.parent
OFFICIAL = "2003-01-02"  # 證交所含息指數第一天

# 2003 年以前的現金股息率（%）。來源：MSCI 台灣指數「含息 ÷ 不含息」回推。
# 1987-12-31 兩者同為 100，到 2000-12-29 含息多 12.98%，平均每年 0.94%；2001、2002 為各年實際值。
EARLY_YIELD = {**{y: 0.94 for y in range(1990, 2001)}, 2001: 1.56, 2002: 1.24}
METHOD = ("股息率以 MSCI 台灣指數含息與不含息版本的差距回推：1988–2000 年平均每年 0.94%"
          "（當時公司多半配股票、很少配現金），2001 年 1.56%，2002 年 1.24%。"
          "同一個比法在 2004 年以後和證交所官方含息指數每年只差 0.3 個百分點以內。")


class CheckFailed(Exception):
    pass


def check(ok, msg):
    if not ok:
        raise CheckFailed(msg)


def get(url):
    for i in range(4):
        r = subprocess.run(["curl", "-sS", "-L", "--max-time", "25", "-A", "Mozilla/5.0", url], capture_output=True)
        try:
            return json.loads(r.stdout.decode("utf-8"))
        except ValueError:
            print("重試", url, r.stderr.decode("utf-8", "replace")[:120], r.stdout[:80], flush=True)
            time.sleep(5 * (i + 1))
    raise CheckFailed(f"抓不到資料：{url}")


def read(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))


def write(name, var, data):
    body = f"window.{var}=" + json.dumps(data, separators=(",", ":"), ensure_ascii=False) + ";\n"
    (ROOT / name).write_text(body, encoding="utf-8", newline="\n")


def roc(s):
    y, m, d = re.findall(r"\d+", s)[:3]
    return f"{int(y) + 1911}-{int(m):02d}-{int(d):02d}"


def num(s):
    try:
        return float(str(s).replace(",", ""))
    except ValueError:
        return None


# ---------- 台股 ----------
def early(d):
    """用每日加權指數（不含息）加上每年股息率，從官方第一天往回推。"""
    px = dict(d["taiexPx"])
    days = [x for x, _ in d["taiexPx"]]
    per_year = {}
    for x in days:
        per_year[int(x[:4])] = per_year.get(int(x[:4]), 0) + 1
    tr = {x: v for x, v in d["taiex"] if x >= OFFICIAL}
    last_y = max(EARLY_YIELD)
    for i in range(days.index(OFFICIAL), 0, -1):
        a, b = days[i - 1], days[i]
        y = min(int(b[:4]), last_y)  # 2003-01-02 當天只算一天份，沿用 2002 年的股息率
        day_div = (1 + EARLY_YIELD[y] / 100) ** (1 / per_year[y])
        tr[a] = tr[b] * px[a] / px[b] / day_div
    d["taiex"] = [[x, round(tr[x], 2)] for x in days]
    d["yields"] = {str(y): v for y, v in EARLY_YIELD.items()}
    d["method"] = METHOD


def months(since, until):
    y, m = int(since[:4]), int(since[5:7])
    while f"{y}-{m:02d}" <= until[:7]:
        yield f"{y}{m:02d}01"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def month_rows(path, key, last, today, cols):
    out = [{} for _ in cols]
    for ym in months(last, today):
        r = get(f"https://www.twse.com.tw/rwd/zh/{path}?date={ym}{key}&response=json")
        for row in r.get("data") or []:
            if not re.match(r"\s*\d+/\d+/\d+", row[0]):
                continue
            for o, c in zip(out, cols):
                v = num(row[c])
                if v:
                    o[roc(row[0])] = v
        time.sleep(1.5)
    return out


def update_tw(rebuild):
    d = read("data.js")
    if rebuild:
        early(d)
    last = d["taiex"][-1][0]
    today = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).date().isoformat()
    tr, = month_rows("TAIEX/MFI94U", "", last, today, [1])
    p50, t50 = month_rows("FTSE/TAI50I", "", last, today, [1, 2])
    px, = month_rows("afterTrading/FMTQIK", "", last, today, [4])
    etf, = month_rows("afterTrading/STOCK_DAY", "&stockNo=0050", last, today, [6])
    div = {}
    r = get("https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate="
            f"{last.replace('-', '')}&endDate={today.replace('-', '')}&response=json")
    for row in r.get("data") or []:
        if row[1].strip() == "0050":
            div[roc(row[0])] = num(row[5]) or 0

    src = {"taiex": tr, "taiexPx": px, "tw50": t50, "tw50Px": p50}
    for k, new in src.items():  # 重疊的日子必須和已存的官方數字一致
        for x, v in d[k][-25:]:
            if x in new:
                check(abs(new[x] - v) < 0.02, f"{k} {x} 已存 {v}，官方 {new[x]}")
    cp = d["etfClose"][-1][1]
    check(d["etfClose"][-1][0] == last, "0050 最後收盤日和指數不一致")
    if last in etf:
        check(abs(etf[last] - cp) < 0.011, f"0050 {last} 已存 {cp}，官方 {etf[last]}")

    days = sorted(x for x in set(tr) & set(px) & set(t50) & set(p50) & set(etf) if x > last)
    for x in days:
        for k, new in src.items():
            check(abs(new[x] / d[k][-1][1] - 1) < 0.11, f"{k} {x} 單日變動超過漲跌停")
            d[k].append([x, new[x]])
        v = etf[x] + div.get(x, 0)
        if not 0.88 < v / cp < 1.12:  # 分割或反分割：漲跌停只有 10%，超過就是面額變動
            ratio = cp / v
            ratio = round(ratio) if ratio > 1 else 1 / round(1 / ratio)
            check(0.88 < v * ratio / cp < 1.12, f"0050 {x} 價格異常：{cp} → {etf[x]}")
            print("0050 分割", x, ratio)
            cp /= ratio
        d["etf"].append([x, round(d["etf"][-1][1] * v / cp, 2)])
        cp = etf[x]
        d["etfClose"] = [d["etfClose"][-1], [x, etf[x]]]
        if x in div:
            print("0050 除息", x, div[x])
    n = {k: len(d[k]) for k in ("taiex", "taiexPx")}
    check(n["taiex"] == n["taiexPx"], f"天數不一致 {n}")
    write("data.js", "TW_DATA", d)
    print(f"台股：{last} → {d['taiex'][-1][0]}，新增 {len(days)} 天")


# ---------- 美股 ----------
def yahoo(sym, last):
    p1 = int(dt.datetime.fromisoformat(last).replace(tzinfo=dt.timezone.utc).timestamp()) - 20 * 86400
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?period1={p1}"
           f"&period2={int(time.time())}&interval=1d&events=div")
    r = get(url)["chart"]["result"][0]
    off = r["meta"].get("gmtoffset", -18000)
    local = lambda t: dt.datetime.fromtimestamp(t + off, dt.timezone.utc)
    now = local(time.time())
    done = now.date() if now.hour >= 17 else now.date() - dt.timedelta(days=1)  # 盤中的當日價不算
    close = {local(t).date().isoformat(): v
             for t, v in zip(r["timestamp"], r["indicators"]["quote"][0]["close"])
             if v and local(t).date() <= done}
    div = {local(int(t)).date().isoformat(): v["amount"]
           for t, v in r.get("events", {}).get("dividends", {}).items()}
    return close, div


def update_us():
    d = read("data-us.js")
    last = d["spx"][-1][0]
    (gspc, _), (sptr, _), (ndx, _), (qqq, qdiv) = (yahoo(s, last) for s in ("%5EGSPC", "%5ESP500TR", "%5ENDX", "QQQ"))
    for k, new in {"spx": sptr, "spxPx": gspc, "ndxPx": ndx}.items():
        for x, v in d[k][-10:]:
            if x in new:
                check(abs(new[x] / v - 1) < 1e-4, f"{k} {x} 已存 {v}，Yahoo {new[x]}")
    days = sorted(x for x in set(gspc) & set(sptr) & set(ndx) & set(qqq) if x > last)
    for x in days:
        for k, v in {"spx": sptr[x], "spxPx": gspc[x], "ndxPx": ndx[x]}.items():
            check(abs(v / d[k][-1][1] - 1) < 0.25, f"{k} {x} 單日變動異常")
        div = qdiv.get(x, 0) * ndx[x] / qqq[x]  # QQQ 配息換算成指數點數
        d["ndx"].append([x, round(d["ndx"][-1][1] * (ndx[x] + div) / d["ndxPx"][-1][1], 4)])
        d["spx"].append([x, round(sptr[x], 4)])
        d["spxPx"].append([x, round(gspc[x], 2)])
        d["ndxPx"].append([x, round(ndx[x], 2)])
        if div:
            print("QQQ 除息", x, qdiv[x])
    end = d["spx"][-1][0]
    e = dt.date.fromisoformat(end)
    start = f"{e.year - 40}{end[4:]}"  # 固定看最近 40 年
    for k in ("spx", "ndx", "spxPx", "ndxPx"):
        d[k] = [p for p in d[k] if p[0] >= start]
    d["spxClose"], d["ndxClose"] = d["spxPx"][-2:], d["ndxPx"][-2:]
    check(len({len(d[k]) for k in ("spx", "ndx", "spxPx", "ndxPx")}) == 1, "美股各序列天數不一致")
    write("data-us.js", "US_DATA", d)
    print(f"美股：{last} → {end}，新增 {len(days)} 天，起點 {d['spx'][0][0]}")


if __name__ == "__main__":
    failed = False
    for job in (lambda: update_tw("--early" in sys.argv), update_us):
        try:
            job()
        except Exception:
            failed = True
            traceback.print_exc()
    sys.exit(failed)
