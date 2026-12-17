import asyncio
import html
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import feedparser
import httpx
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.classifier import classify_item  # noqa: E402
from app.db import CATEGORIES, CATEGORY_GROUPS  # noqa: E402

DATA_DIR = ROOT / "data"
PUBLIC_DIR = ROOT / "public"
MY_LINKS_FILE = DATA_DIR / "my_links.json"
SOURCES_FILE = DATA_DIR / "sources.json"
OUTPUT_FILE = PUBLIC_DIR / "data.json"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}


def gh_headers() -> dict[str, str]:
    h = {"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def clean_text(text: str, max_len: int = 260) -> str:
    if not text:
        return ""
    text = html.unescape(text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return (text[: max_len - 1].rstrip() + "…") if len(text) > max_len else text


def favicon_for(url: str) -> str:
    host = urlparse(url).netloc
    return f"https://www.google.com/s2/favicons?domain={host}&sz=64" if host else ""


def parse_github_repo(url: str) -> tuple[str, str] | None:
    p = urlparse(url)
    if p.netloc.lower() not in ("github.com", "www.github.com"):
        return None
    parts = [x for x in p.path.strip("/").split("/") if x]
    if len(parts) < 2 or parts[0] in ("topics", "trending", "explore", "search", "orgs"):
        return None
    return parts[0], parts[1].removesuffix(".git")


async def fetch_meta(client: httpx.AsyncClient, url: str) -> dict[str, Any]:
    res: dict[str, Any] = {
        "title": "",
        "description": "",
        "thumbnail": "",
        "favicon": favicon_for(url),
        "stars": 0,
        "language": "",
        "extra_tags": [],
        "published_at": "",
    }
    gh = parse_github_repo(url)
    if gh:
        owner, repo = gh
        try:
            r = await client.get(f"https://api.github.com/repos/{owner}/{repo}", headers=gh_headers(), timeout=12.0)
            if r.status_code == 200:
                d = r.json()
                res["title"] = d.get("full_name") or f"{owner}/{repo}"
                res["description"] = clean_text(d.get("description") or "")
                res["stars"] = int(d.get("stargazers_count") or 0)
                res["language"] = d.get("language") or ""
                res["thumbnail"] = f"https://opengraph.githubassets.com/1/{owner}/{repo}"
                res["extra_tags"] = (d.get("topics") or [])[:5]
                res["published_at"] = d.get("pushed_at") or ""
                return res
        except Exception:
            pass
        res["title"] = f"{owner}/{repo}"
        res["thumbnail"] = f"https://opengraph.githubassets.com/1/{owner}/{repo}"

    try:
        r = await client.get(url, headers=DEFAULT_HEADERS, follow_redirects=True, timeout=12.0)
        if r.status_code < 400 and "text/html" in r.headers.get("content-type", "").lower():
            soup = BeautifulSoup(r.text, "lxml")

            def mval(attr: str, val: str) -> str:
                t = soup.find("meta", attrs={attr: val})
                return (t.get("content") or "").strip() if t else ""

            og_t = mval("property", "og:title") or mval("name", "twitter:title")
            ht = soup.title.string.strip() if soup.title and soup.title.string else ""
            if not res["title"]:
                res["title"] = clean_text(og_t or ht, 140)
            og_d = mval("property", "og:description") or mval("name", "description") or mval("name", "twitter:description")
            if not res["description"]:
                res["description"] = clean_text(og_d, 260)
            og_i = mval("property", "og:image") or mval("name", "twitter:image")
            if og_i and not res["thumbnail"]:
                res["thumbnail"] = urljoin(str(r.url), og_i)
    except Exception:
        pass

    if not res["thumbnail"] and url.startswith(("http://", "https://")):
        res["thumbnail"] = f"https://image.thum.io/get/width/640/crop/400/noanimate/{url}"
    return res


async def crawl_source(client: httpx.AsyncClient, src: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stype = src["source_type"]
    cfg = src.get("config", {})
    limit = int(cfg.get("limit", 12))
    out: list[dict[str, Any]] = []
    now = utc_now()

    try:
        if stype == "rss":
            r = await client.get(cfg["url"], headers=DEFAULT_HEADERS, follow_redirects=True, timeout=15.0)
            r.raise_for_status()
            parsed = feedparser.parse(r.text)
            for e in parsed.entries[:limit]:
                link = (e.get("link") or "").strip()
                if not link:
                    continue
                title = clean_text(e.get("title") or link, 140)
                raw = e.get("summary") or e.get("description") or ""
                desc = clean_text(raw, 260)
                thumb = ""
                mt = e.get("media_thumbnail") or e.get("media_content")
                if mt and isinstance(mt, list):
                    thumb = mt[0].get("url", "")
                if not thumb and raw:
                    m = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', raw, re.IGNORECASE)
                    if m:
                        thumb = m.group(1)
                if not thumb:
                    thumb = f"https://image.thum.io/get/width/640/crop/400/noanimate/{link}"
                etags = [t.get("term", "") for t in (e.get("tags") or []) if isinstance(t, dict)]
                cat, tags = classify_item(link, title, desc, fallback_category=src["category"], extra_tags=etags[:3])
                out.append({
                    "url": link, "title": title, "description": desc,
                    "category": src["category"] if src["category"] != "etc" else cat,
                    "tags": tags, "source_name": src["name"], "source_type": "rss",
                    "thumbnail": thumb, "favicon": favicon_for(link),
                    "stars": 0, "language": "", "memo": "", "is_favorite": False, "is_mine": False,
                    "published_at": e.get("published") or e.get("updated") or now,
                    "updated_at": now,
                })

        elif stype == "github_search":
            r = await client.get(
                "https://api.github.com/search/repositories",
                params={"q": cfg["query"], "sort": cfg.get("sort", "stars"), "order": "desc", "per_page": limit},
                headers=gh_headers(),
                timeout=15.0,
            )
            r.raise_for_status()
            for repo in (r.json().get("items") or []):
                link = repo.get("html_url", "")
                if not link:
                    continue
                full_name = repo.get("full_name") or link
                desc = clean_text(repo.get("description") or "", 260)
                lang = repo.get("language") or ""
                extra = ([lang] if lang else []) + (repo.get("topics") or [])[:4]
                cat, tags = classify_item(link, full_name, desc, fallback_category=src["category"], extra_tags=extra)
                owner = (repo.get("owner") or {}).get("login", "")
                rname = repo.get("name", "")
                out.append({
                    "url": link, "title": full_name, "description": desc,
                    "category": src["category"] if src["category"] != "etc" else cat,
                    "tags": tags, "source_name": src["name"], "source_type": "github_search",
                    "thumbnail": f"https://opengraph.githubassets.com/1/{owner}/{rname}" if owner and rname else "",
                    "favicon": "https://github.com/favicon.ico",
                    "stars": int(repo.get("stargazers_count") or 0), "language": lang,
                    "memo": "", "is_favorite": False, "is_mine": False,
                    "published_at": repo.get("pushed_at") or now, "updated_at": now,
                })

        elif stype == "hackernews":
            params: dict[str, Any] = {"tags": cfg.get("tags", "show_hn"), "hitsPerPage": limit}
            q = cfg.get("query", "")
            if q:
                params["query"] = q
            ep = "https://hn.algolia.com/api/v1/search_by_date" if not q else "https://hn.algolia.com/api/v1/search"
            r = await client.get(ep, params=params, headers={"User-Agent": USER_AGENT}, timeout=15.0)
            r.raise_for_status()
            for hit in (r.json().get("hits") or []):
                oid = hit.get("objectID", "")
                link = hit.get("url") or f"https://news.ycombinator.com/item?id={oid}"
                title = clean_text(hit.get("title") or "", 150)
                if not title:
                    continue
                pts = int(hit.get("points") or 0)
                cmts = int(hit.get("num_comments") or 0)
                desc = f"HN Points: {pts} · Comments: {cmts}"
                cat, tags = classify_item(link, title, desc, fallback_category=src["category"], extra_tags=["HackerNews"])
                out.append({
                    "url": link, "title": title, "description": desc,
                    "category": src["category"] if src["category"] != "etc" else cat,
                    "tags": tags, "source_name": src["name"], "source_type": "hackernews",
                    "thumbnail": "", "favicon": favicon_for(link),
                    "stars": pts, "language": "", "memo": "", "is_favorite": False, "is_mine": False,
                    "published_at": hit.get("created_at") or now, "updated_at": now,
                })

        return out, {"name": src["name"], "ok": True, "count": len(out), "error": ""}
    except Exception as e:
        return [], {"name": src["name"], "ok": False, "count": 0, "error": f"{type(e).__name__}: {str(e)[:100]}"}


async def main() -> None:
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    refresh_all = os.environ.get("REFRESH_ALL_META", "false").lower() == "true"

    existing_by_url: dict[str, dict[str, Any]] = {}
    if OUTPUT_FILE.exists():
        try:
            old = json.loads(OUTPUT_FILE.read_text(encoding="utf-8"))
            for it in old.get("items", []):
                existing_by_url[it["url"]] = it
        except Exception:
            pass

    my_links = json.loads(MY_LINKS_FILE.read_text(encoding="utf-8"))
    sources = [s for s in json.loads(SOURCES_FILE.read_text(encoding="utf-8")) if s.get("enabled", True)]

    merged: dict[str, dict[str, Any]] = dict(existing_by_url)
    now = utc_now()

    async with httpx.AsyncClient() as client:
        # 1. Process my_links.json (preserve user's curated links, memos, favorites)
        sem = asyncio.Semaphore(6)

        async def _process_mine(entry: dict[str, Any]) -> None:
            url = entry["url"].strip()
            prev = merged.get(url)
            need_fetch = refresh_all or (prev is None) or (not prev.get("description"))
            meta: dict[str, Any] = {}
            if need_fetch:
                async with sem:
                    meta = await fetch_meta(client, url)

            title = meta.get("title") or (prev or {}).get("title") or url.replace("https://", "").replace("http://", "").rstrip("/")
            desc = meta.get("description") or (prev or {}).get("description") or ""
            cat = entry.get("category") or (prev or {}).get("category") or "etc"
            _, tags = classify_item(url, title, desc, fallback_category=cat, extra_tags=meta.get("extra_tags"))
            old_tags = (prev or {}).get("tags") or []
            merged_tags = list(dict.fromkeys(old_tags + tags))[:8]

            merged[url] = {
                "url": url,
                "title": title,
                "description": desc,
                "category": cat,
                "tags": merged_tags,
                "source_name": "내 시드 목록",
                "source_type": "manual",
                "thumbnail": meta.get("thumbnail") or (prev or {}).get("thumbnail") or "",
                "favicon": meta.get("favicon") or (prev or {}).get("favicon") or favicon_for(url),
                "stars": meta.get("stars") or (prev or {}).get("stars") or 0,
                "language": meta.get("language") or (prev or {}).get("language") or "",
                "memo": entry.get("memo", (prev or {}).get("memo", "")),
                "is_favorite": bool(entry.get("is_favorite", (prev or {}).get("is_favorite", False))),
                "is_mine": True,
                "published_at": meta.get("published_at") or (prev or {}).get("published_at") or now,
                "updated_at": now,
            }

        await asyncio.gather(*[_process_mine(e) for e in my_links])

        # 2. Crawl all enabled sources
        crawl_results = await asyncio.gather(*[crawl_source(client, s) for s in sources])
        source_logs = []
        for items_list, log in crawl_results:
            source_logs.append(log)
            for it in items_list:
                u = it["url"]
                if u in merged and merged[u].get("is_mine"):
                    # Keep user's category/memo/favorite, only refresh stars/desc/thumb
                    if it["stars"] > merged[u].get("stars", 0):
                        merged[u]["stars"] = it["stars"]
                    if not merged[u].get("description") and it["description"]:
                        merged[u]["description"] = it["description"]
                else:
                    merged[u] = it

    items_sorted = sorted(
        merged.values(),
        key=lambda x: (1 if x.get("is_favorite") else 0, x.get("stars", 0), x.get("updated_at", "")),
        reverse=True,
    )

    payload = {
        "generated_at": now,
        "groups": CATEGORY_GROUPS,
        "categories": CATEGORIES,
        "sources": source_logs,
        "items": items_sorted,
    }
    OUTPUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    ok_cnt = sum(1 for x in source_logs if x["ok"])
    print(f"Built {OUTPUT_FILE}: {len(items_sorted)} items ({ok_cnt}/{len(source_logs)} sources OK)")


if __name__ == "__main__":
    asyncio.run(main())
