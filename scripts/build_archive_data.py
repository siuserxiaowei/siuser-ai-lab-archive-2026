#!/usr/bin/env python3
"""
ETL pipeline for siuser小伟的AI实验室 (2026-02 to 2026-12) GitHub Pages Archive.
- Parses all 4,345 messages + 61 members
- Parses Link, Quote, MergedMessages (nested), ChannelVideo (finderFeed/finderLive), File, MiniProgram, Pat, System
- Redacts wxid identifiers and sensitive access passcodes for safe public hosting
- Parallel WebP image optimization (full + thumb) + GIF & document copying
- Outputs chunked JSON datasets + editorial digest input for multi-model synthesis
"""

import concurrent.futures
import hashlib
import html
import json
import os
import re
import shutil
import sys
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageOps

ROOT = Path("/Users/siuserxiaowei/Projects/siuser-ai-lab-archive-2026")
RAW_DIR = ROOT / "raw-export"
RAW_JSON = RAW_DIR / "siuser小伟的AI实验室_2026-12-20.json"
MEMBERS_JSON = RAW_DIR / "members.json"
SITE_DIR = ROOT / "site"
ASSETS_DIR = SITE_DIR / "assets"
IMG_FULL_DIR = ASSETS_DIR / "img" / "full"
IMG_THUMB_DIR = ASSETS_DIR / "img" / "thumb"
VIDEO_COVER_DIR = ASSETS_DIR / "video-covers"
FILES_DIR = ASSETS_DIR / "files"
DATA_DIR = SITE_DIR / "data"
MONTHS_DIR = DATA_DIR / "months"
WORK_DIR = ROOT / "work"

URL_RE = re.compile(r'https?://[^\s<>"\'\]\)\}，。！？、；：（）【】《》]+')
WXID_SUFFIX_RE = re.compile(r'（[^（）]*(?:wxid_|@chatroom|[a-zA-Z0-9_-]{5,})[^（）]*）$')
PASSCODE_RE = re.compile(r'((?:密码|提取码|口令|会议密码|访问密码|passcode|password)\s*[:：=]\s*)([A-Za-z0-9!@#$%^&*_\-]{3,20})', re.I)

TOPIC_RULES = [
    ("agent-openclaw", "Agent & OpenClaw", [
        "openclaw", "clawdbot", "agent", "智能体", "mcp", "skill", "龙虾", "manus", "subagent", "workflow", "bot", "飞书", "多agent", "multi-agent", "harness"
    ]),
    ("coding-models", "Vibe Coding & 模型", [
        "claude", "codex", "cursor", "gemini", "gpt", "openai", "anthropic", "deepseek", "qwen", "编程", "vibecoding", "vibe coding", "代码", "ide", "antigravity", "opus", "sonnet", "prompt", "模型"
    ]),
    ("overseas-business", "AI出海 & 商业变现", [
        "出海", "美金", "变现", "赚钱", "商业", "独立开发", "saas", "app", "stripe", "订阅", "获客", "增长", "产品", "生财", "营收", "转化", "落地页", "payforgpt", "affiliate", "电商"
    ]),
    ("seo-geo", "GEO & SEO增长", [
        "seo", "geo", "流量", "搜索", "关键词", "外链", "谷歌", "google", "bing", "哥飞", "排名", "内容矩阵", "网站", "域名", "收录", "semrush", "ahrefs"
    ]),
    ("multimodal-video", "多模态 & AI视频生图", [
        "seedance", "sora", "视频", "短剧", "生图", "画图", "flux", "midjourney", "nano banana", "jimeng", "即梦", "可灵", "kling", "veo", "音频", "播客", "tts", "luxreal", "3d", "漫剧", "剪辑", "封面"
    ]),
    ("opensource-tools", "开源项目 & 效率工具", [
        "github.com", "开源", "工具", "插件", "chrome", "cli", "脚本", "教程", "文档", "模板", "知识库", "obsidian", "notion", "notebooklm", "n8n", "docker", "api"
    ]),
    ("hardware-local", "AI硬件 & 本地部署", [
        "硬件", "mac", "mini", "显卡", "本地", "ollama", "mlx", "端侧", "眼镜", "手机", "芯片", "服务器", "vps", "cloudflare", "部署"
    ]),
    ("community-events", "社群分享 & 直播活动", [
        "分享会", "直播", "线下", "腾讯会议", "闭门", "航海", "复盘", "答疑", "圆桌", "大会", "沙龙", "黑客松", "hackathon"
    ]),
]

VIDEO_DOMAINS = (
    "b23.tv", "bilibili.com", "youtube.com", "youtu.be",
    "meeting.tencent.com", "vc.feishu.cn", "v.douyin.com", "vimeo.com"
)


HISTORICAL_REMARK_ALIASES = {
    "静掌柜7.31 4.3季度clash": "Carrie Zhang",
    "蓝哥星球来的": "B.Cloud",
    "胡小胡 付费学员": "胡小胡",
    "郝晔 掌柜朋友": "郝晔",
    "改过自新卓伟东 100": "Emil",
    "卓伟东": "Emil",
}


def replace_remarks(text: str, remark_replacements: list) -> str:
    if not text or not remark_replacements:
        return text
    s = text
    for rem, nick in remark_replacements:
        if rem in s:
            s = s.replace(rem, nick)
    return s


def clean_display_name(raw_name: str, sender_id: str, member_map: dict, remark_replacements: list = None) -> str:
    if sender_id and sender_id in member_map:
        return member_map[sender_id]
    if not raw_name:
        return "群友"
    if "<msg" in raw_name or "\n" in raw_name:
        return "群友"
    # Strip trailing （wxid_xxx） or （username）
    cleaned = re.sub(r'（[^）]+）$', '', raw_name).strip()
    if cleaned and not cleaned.startswith("wxid_"):
        return replace_remarks(cleaned, remark_replacements or [])
    if sender_id and sender_id in member_map:
        return member_map[sender_id]
    return "群友"


def redact_text(text: str, member_map: dict) -> str:
    if not text:
        return ""
    s = PASSCODE_RE.sub(r'\1[已脱敏]', text)
    # Replace raw wxid mentions if any
    def repl_wxid(m):
        wid = m.group(0)
        return member_map.get(wid, "群友")
    s = re.sub(r'wxid_[a-zA-Z0-9_]+', repl_wxid, s)
    return s


def classify_topics(text: str) -> list:
    low = text.lower()
    tags = []
    for tid, _, kws in TOPIC_RULES:
        for kw in kws:
            if kw in low:
                tags.append(tid)
                break
    return tags


def safe_xml_root(raw_xml: str):
    if not raw_xml or "<!DOCTYPE" in raw_xml or "<!ENTITY" in raw_xml:
        return None
    try:
        return ET.fromstring(raw_xml)
    except Exception:
        # Try stripping leading garbage before <?xml or <msg
        idx = raw_xml.find("<msg")
        if idx >= 0:
            try:
                return ET.fromstring(raw_xml[idx:])
            except Exception:
                return None
    return None


def parse_merged_messages(raw_xml: str, member_map: dict) -> dict:
    out = {"title": "聊天记录", "summary": "", "items": []}
    root = safe_xml_root(raw_xml)
    if root is None:
        return out
    title = root.findtext(".//appmsg/title")
    des = root.findtext(".//appmsg/des")
    if title:
        out["title"] = title.strip()
    if des:
        out["summary"] = redact_text(des.strip(), member_map)

    rec_text = root.findtext(".//appmsg/recorditem")
    if rec_text:
        rec_root = safe_xml_root(html.unescape(rec_text))
        if rec_root is not None:
            for item in rec_root.findall(".//datalist/dataitem"):
                dtype = item.attrib.get("datatype", "")
                sname = (item.findtext("sourcename") or "群友").strip()
                stime = (item.findtext("sourcetime") or "").strip()
                desc = redact_text((item.findtext("datadesc") or "").strip(), member_map)
                dtitle = redact_text((item.findtext("datatitle") or "").strip(), member_map)
                link = (item.findtext("link") or item.findtext(".//weburlitem/link") or "").strip()
                if not link and dtype == "5":
                    # Check appmsg/url inside
                    link = (item.findtext(".//url") or "").strip()
                entry = {
                    "sender": sname,
                    "time": stime,
                    "dtype": dtype,
                    "title": dtitle,
                    "text": desc,
                    "url": link if link.startswith("http") else "",
                }
                if entry["text"] or entry["title"] or entry["url"]:
                    out["items"].append(entry)
    return out


def parse_channel_video(raw_xml: str, sub_type: int) -> dict:
    info = {
        "is_live": sub_type == 63,
        "creator": "",
        "desc": "",
        "duration": 0,
        "cover_url": "",
        "object_id": "",
        "width": 0,
        "height": 0,
    }
    root = safe_xml_root(raw_xml)
    if root is None:
        return info
    node = root.find(".//finderFeed")
    if node is None:
        node = root.find(".//finderLive")
        if node is not None:
            info["is_live"] = True
    if node is None:
        return info
    info["creator"] = (node.findtext("nickname") or node.findtext("bizNickname") or "").strip()
    info["desc"] = (node.findtext("desc") or "").strip()
    info["object_id"] = (node.findtext("objectId") or node.findtext("finderObjectID") or "").strip()
    media = node.find(".//mediaList/media") or node.find(".//media")
    if media is not None:
        info["cover_url"] = (media.findtext("coverUrl") or media.findtext("thumbUrl") or "").strip()
        try:
            info["duration"] = int(float(media.findtext("videoPlayDuration") or 0))
        except Exception:
            pass
        try:
            info["width"] = int(float(media.findtext("width") or 0))
            info["height"] = int(float(media.findtext("height") or 0))
        except Exception:
            pass
    return info


def parse_pat(raw_xml: str, member_map: dict, remark_replacements: list = None) -> str:
    root = safe_xml_root(raw_xml)
    if root is None:
        return "拍了拍"
    tpl = root.findtext(".//patinfo/template")
    if tpl:
        def repl(m):
            uid = m.group(1)
            return member_map.get(uid, "群友")
        s = re.sub(r'\$\{([^}]+)\}', repl, tpl)
        return redact_text(replace_remarks(s.strip(), remark_replacements or []), member_map)
    fallback = root.findtext(".//appmsg/title") or "拍了拍"
    return redact_text(replace_remarks(fallback.strip(), remark_replacements or []), member_map)


def parse_system_message(raw_sys: str, member_map: dict, remark_replacements: list) -> str:
    if not raw_sys:
        return "系统消息"
    if "sysmsgtemplate" in raw_sys:
        tpl_m = re.search(r'<template><!\[CDATA\[(.*?)\]\]></template>', raw_sys, re.S)
        unames = re.findall(r'<username><!\[CDATA\[(.*?)\]\]></username>', raw_sys, re.S)
        unique_names = []
        for u in unames:
            u = u.strip()
            if not u:
                continue
            nick = member_map.get(u, "群友")
            if nick not in unique_names:
                unique_names.append(nick)
        tpl = tpl_m.group(1) if tpl_m else ""
        if tpl and unique_names:
            names_str = "、".join(unique_names)
            s = tpl.replace("$names$", names_str)
            s = re.sub(r'，并分享了\$history\$\s*\$revoke\$', '', s)
            s = s.replace("$history$", "聊天记录").replace("$revoke$", "").strip()
            return redact_text(replace_remarks(s, remark_replacements), member_map)
        if unique_names:
            return f'邀请"{"、".join(unique_names)}"加入了群聊'
        return "群聊系统消息"
    cleaned = re.sub(r'<[^>]+>', '', raw_sys).strip()
    cleaned = re.sub(r'\s+', ' ', cleaned)
    cleaned = replace_remarks(cleaned, remark_replacements)
    return redact_text(cleaned, member_map)


def parse_link_xml(raw_xml: str) -> dict:
    extra = {"source": "", "thumb": ""}
    root = safe_xml_root(raw_xml)
    if root is None:
        return extra
    extra["source"] = (root.findtext(".//appmsg/sourcedisplayname") or root.findtext(".//appinfo/appname") or "").strip()
    return extra


def parse_miniprogram_xml(raw_xml: str) -> dict:
    info = {"title": "", "source": "", "app_name": ""}
    root = safe_xml_root(raw_xml)
    if root is None:
        return info
    info["title"] = (root.findtext(".//appmsg/title") or "").strip()
    info["source"] = (root.findtext(".//appmsg/sourcedisplayname") or root.findtext(".//appmsg/des") or "").strip()
    info["app_name"] = (root.findtext(".//weappinfo/weappiconurl") and info["source"]) or info["source"]
    return info


def optimize_one_image(task):
    src_path, full_dst, thumb_dst, is_gif = task
    src = Path(src_path)
    full_p = Path(full_dst)
    thumb_p = Path(thumb_dst)
    if full_p.exists() and thumb_p.exists() and full_p.stat().st_size > 0 and thumb_p.stat().st_size > 0:
        try:
            with Image.open(full_p) as im:
                w, h = im.size
            return (src.name, w, h, full_p.stat().st_size, is_gif)
        except Exception:
            pass
    if not src.exists():
        return None
    try:
        if is_gif:
            shutil.copy2(src, full_dst)
            with Image.open(src) as im:
                w, h = im.size
                # Generate static webp thumbnail from first frame for fast gallery grid
                frame = im.convert("RGB")
                frame.thumbnail((420, 420), Image.Resampling.LANCZOS)
                frame.save(thumb_dst, "WEBP", quality=72, method=4)
            return (src.name, w, h, os.path.getsize(full_dst), True)
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            w, h = im.size
            # Full version: max 1440px on long side
            full_im = im.copy()
            if max(w, h) > 1440:
                full_im.thumbnail((1440, 1440), Image.Resampling.LANCZOS)
            fw, fh = full_im.size
            full_im.save(full_dst, "WEBP", quality=78, method=4)
            # Thumb version: max 420px wide
            thumb_im = im.copy()
            thumb_im.thumbnail((420, 640), Image.Resampling.LANCZOS)
            thumb_im.save(thumb_dst, "WEBP", quality=70, method=4)
            return (src.name, fw, fh, os.path.getsize(full_dst), False)
    except Exception as e:
        return ("ERR", src.name, str(e))


def download_video_cover(task):
    vid_key, url, dst_path = task
    dst = Path(dst_path)
    if dst.exists() and dst.stat().st_size > 500:
        return (vid_key, f"assets/video-covers/{dst.name}")
    if not url or not url.startswith("http"):
        return (vid_key, None)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=6) as resp:
            raw = resp.read()
        if len(raw) < 500:
            return (vid_key, None)
        from io import BytesIO
        with Image.open(BytesIO(raw)) as im:
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            im.thumbnail((480, 640), Image.Resampling.LANCZOS)
            im.save(dst_path, "WEBP", quality=74, method=4)
        return (vid_key, f"assets/video-covers/{Path(dst_path).name}")
    except Exception:
        return (vid_key, None)


def main():
    for d in (IMG_FULL_DIR, IMG_THUMB_DIR, VIDEO_COVER_DIR, FILES_DIR, MONTHS_DIR, WORK_DIR):
        d.mkdir(parents=True, exist_ok=True)

    # Load members — ALWAYS use public WeChat nick_name, NEVER private remark/display_name
    member_map = {}
    members_clean = []
    remark_pairs = dict(HISTORICAL_REMARK_ALIASES)
    if MEMBERS_JSON.exists():
        mdata = json.loads(MEMBERS_JSON.read_text(encoding="utf-8"))
        for mem in mdata.get("members", []):
            uname = mem.get("username", "")
            nick = (mem.get("nick_name") or "群友").strip()
            rem = (mem.get("remark") or "").strip()
            if uname:
                member_map[uname] = nick
            if rem and rem != nick:
                remark_pairs[rem] = nick
            members_clean.append({
                "name": nick,
                "is_owner": bool(mem.get("is_owner")),
            })
    # Longest remark first so prefix remarks never shadow longer historical remarks
    remark_replacements = sorted(remark_pairs.items(), key=lambda kv: -len(kv[0]))

    raw_data = json.loads(RAW_JSON.read_text(encoding="utf-8"))
    raw_msgs = raw_data["items"]
    print(f"Loaded {len(raw_msgs)} messages and {len(member_map)} members.")

    # Step 1: Collect unique image tasks and optimize in parallel
    img_tasks = {}
    for m in raw_msgs:
        if m.get("msg_type") == 3:
            for mf in (m.get("media_files") or []):
                src = RAW_DIR / mf
                if not src.exists():
                    continue
                ext = src.suffix.lower()
                if ext == ".wxgf":
                    continue
                stem = src.stem
                if stem in img_tasks:
                    continue
                is_gif = ext == ".gif"
                full_dst = IMG_FULL_DIR / (f"{stem}.gif" if is_gif else f"{stem}.webp")
                thumb_dst = IMG_THUMB_DIR / f"{stem}.webp"
                img_tasks[stem] = (str(src), str(full_dst), str(thumb_dst), is_gif)

    print(f"Optimizing {len(img_tasks)} images in parallel...")
    img_meta = {}
    err_count = 0
    with concurrent.futures.ProcessPoolExecutor(max_workers=os.cpu_count() or 4) as ex:
        for res in ex.map(optimize_one_image, img_tasks.values()):
            if res is None:
                continue
            if res[0] == "ERR":
                err_count += 1
                continue
            src_name, w, h, sz, is_gif = res
            stem = Path(src_name).stem
            img_meta[stem] = {
                "full": f"assets/img/full/{stem}.{'gif' if is_gif else 'webp'}",
                "thumb": f"assets/img/thumb/{stem}.webp",
                "w": w,
                "h": h,
                "gif": is_gif,
                "size": sz,
            }
    print(f"Optimized {len(img_meta)} images ({err_count} errors).")

    # Step 2: Process messages
    parsed_msgs = []
    months_bucket = defaultdict(list)
    links_map = {}  # url -> record
    media_gallery = []
    videos_list = []
    files_list = []
    sender_counts = Counter()
    month_counts = Counter()
    type_counts = Counter()
    topic_counts = Counter()
    domain_counts = Counter()
    hourly_counts = Counter()
    daily_counts = Counter()
    cover_tasks = []

    # Copy exported local files
    copied_files = {}

    for idx, m in enumerate(raw_msgs):
        ts = int(m.get("create_time") or 0)
        dt = datetime.fromtimestamp(ts)
        month_key = dt.strftime("%Y-%m")
        date_str = dt.strftime("%Y-%m-%d")
        time_str = dt.strftime("%H:%M")
        hourly_counts[dt.hour] += 1
        daily_counts[date_str] += 1
        month_counts[month_key] += 1

        mt = m.get("msg_type")
        st = m.get("sub_type")
        sender_id = m.get("sender") or ""
        sender_name = clean_display_name(m.get("sender_display_name") or "", sender_id, member_map, remark_replacements)
        is_owner = sender_id == "wxid_276exkqyuyd422"
        content = m.get("content") or {}

        msg_id = f"m{idx+1:04d}"
        rec = {
            "id": msg_id,
            "seq": idx + 1,
            "ts": ts,
            "month": month_key,
            "date": date_str,
            "time": time_str,
            "sender": sender_name,
            "owner": is_owner,
            "kind": "other",
            "text": "",
            "tags": [],
        }

        extracted_urls = []
        searchable_parts = [sender_name]

        if mt == 1 and "Text" in content:
            rec["kind"] = "text"
            txt = redact_text(str(content["Text"]), member_map)
            rec["text"] = txt
            searchable_parts.append(txt)
            for u in URL_RE.findall(txt):
                extracted_urls.append((u, "", txt[:140]))

        elif mt == 3:
            rec["kind"] = "image"
            mf = m.get("media_files") or []
            if mf:
                stem = Path(mf[0]).stem
                im = img_meta.get(stem)
                if im:
                    rec["image"] = im
                else:
                    rec["text"] = "[图片未能转码]"
            else:
                rec["text"] = "[图片未缓存]"

        elif mt == 49 and st in (5, 4) and "Link" in content:
            rec["kind"] = "link"
            lk = content["Link"]
            title = redact_text(str(lk.get("title") or "").strip(), member_map)
            des = redact_text(str(lk.get("des") or "").strip(), member_map)
            url = str(lk.get("url") or "").strip()
            extra = parse_link_xml(lk.get("raw_xml") or "")
            dom = urlparse(url).netloc.lower() if url.startswith("http") else ""
            rec["link"] = {
                "title": title or url,
                "desc": des[:280],
                "url": url,
                "domain": dom,
                "source": extra["source"],
            }
            rec["text"] = title
            searchable_parts.extend([title, des, dom, extra["source"]])
            if url.startswith("http"):
                extracted_urls.append((url, title, des[:200]))

        elif mt == 49 and st == 19 and "MergedMessages" in content:
            rec["kind"] = "merged"
            mm = parse_merged_messages(content["MergedMessages"].get("raw_xml") or "", member_map)
            rec["merged"] = mm
            rec["text"] = mm["title"]
            searchable_parts.append(mm["title"])
            searchable_parts.append(mm["summary"])
            for sub in mm["items"]:
                searchable_parts.append(sub.get("text", ""))
                searchable_parts.append(sub.get("title", ""))
                if sub.get("url"):
                    extracted_urls.append((sub["url"], sub.get("title") or mm["title"], sub.get("text", "")[:160]))
                for u in URL_RE.findall(sub.get("text", "")):
                    extracted_urls.append((u, mm["title"], sub.get("text", "")[:160]))

        elif mt == 49 and st in (51, 63) and "ChannelVideo" in content:
            rec["kind"] = "video_channel"
            cv = parse_channel_video(content["ChannelVideo"].get("raw_xml") or "", st)
            rec["video_channel"] = {
                "creator": cv["creator"] or "微信视频号",
                "desc": redact_text(cv["desc"], member_map) or ("视频号直播" if cv["is_live"] else "视频号内容"),
                "duration": cv["duration"],
                "is_live": cv["is_live"],
                "cover": "",
            }
            rec["text"] = f"{rec['video_channel']['creator']}：{rec['video_channel']['desc']}"
            searchable_parts.extend([rec["video_channel"]["creator"], rec["video_channel"]["desc"]])
            if cv["cover_url"]:
                cover_file = VIDEO_COVER_DIR / f"{msg_id}.webp"
                cover_tasks.append((msg_id, cv["cover_url"], str(cover_file)))

        elif mt == 49 and st == 6 and "File" in content:
            rec["kind"] = "file"
            fl = content["File"]
            fname = str(fl.get("title") or "未命名文件").strip()
            fext = str(fl.get("file_ext") or Path(fname).suffix.lstrip(".")).lower()
            fsize = int(fl.get("file_size") or 0)
            local_asset = ""
            preview_md = ""
            mf = m.get("media_files") or []
            if mf:
                src_fp = RAW_DIR / mf[0]
                if src_fp.exists():
                    safe_name = f"{msg_id}_{re.sub(r'[^0-9A-Za-z\u4e00-\u9fff._-]+', '_', fname)}"
                    dst_fp = FILES_DIR / safe_name
                    if not dst_fp.exists():
                        shutil.copy2(src_fp, dst_fp)
                    local_asset = f"assets/files/{safe_name}"
                    fsize = src_fp.stat().st_size
                    if fext == "md":
                        try:
                            preview_md = src_fp.read_text(encoding="utf-8", errors="ignore")[:1200]
                        except Exception:
                            pass
            rec["file"] = {
                "name": fname,
                "ext": fext,
                "size": fsize,
                "url": local_asset,
                "available": bool(local_asset),
                "preview": preview_md,
            }
            rec["text"] = fname
            searchable_parts.append(fname)

        elif mt == 49 and st == 57 and "Quote" in content:
            rec["kind"] = "quote"
            qt = content["Quote"]
            reply_text = redact_text(str(qt.get("reply_text") or "").strip(), member_map)
            ref_sender_raw = str(qt.get("refer_sender") or "")
            ref_sender = member_map.get(ref_sender_raw, "" if "@chatroom" in ref_sender_raw else clean_display_name(ref_sender_raw, ref_sender_raw, member_map, remark_replacements))
            ref_content = redact_text(str(qt.get("refer_content") or "").strip(), member_map)
            rec["quote"] = {
                "reply": reply_text,
                "ref_sender": ref_sender,
                "ref_content": ref_content[:300],
            }
            rec["text"] = reply_text
            searchable_parts.extend([reply_text, ref_content])
            for u in URL_RE.findall(reply_text + "\n" + ref_content):
                extracted_urls.append((u, "", reply_text[:140]))

        elif mt == 49 and st == 33 and "MiniProgram" in content:
            rec["kind"] = "miniprogram"
            mp = parse_miniprogram_xml(content["MiniProgram"].get("raw_xml") or "")
            title = mp["title"] or str(content["MiniProgram"].get("title") or "小程序")
            rec["miniprogram"] = {"title": title, "source": mp["source"]}
            rec["text"] = title
            searchable_parts.extend([title, mp["source"]])

        elif mt == 43:
            rec["kind"] = "video"
            rec["text"] = "[群内短视频（微信本地未缓存原文件）]"

        elif mt == 49 and st == 62 and "Pat" in content:
            rec["kind"] = "pat"
            rec["text"] = parse_pat(content["Pat"].get("raw_xml") or "", member_map, remark_replacements)
            rec["sender"] = "系统互动"

        elif mt == 10000:
            rec["kind"] = "system"
            raw_sys = str(content.get("System") or m.get("snippet") or "系统消息")
            rec["text"] = parse_system_message(raw_sys, member_map, remark_replacements)
            rec["sender"] = "系统消息"

        elif mt == 47:
            rec["kind"] = "emoji"
            rec["text"] = "[动画表情]"

        elif mt == 49 and st == 2001:
            rec["kind"] = "red_envelope"
            rec["text"] = "[微信红包]"

        else:
            rec["kind"] = "other"
            rec["text"] = redact_text(str(m.get("snippet") or ""), member_map)
            searchable_parts.append(rec["text"])

        # Classify topics
        full_blob = " ".join(searchable_parts)
        tags = classify_topics(full_blob)
        rec["tags"] = tags
        for t in tags:
            topic_counts[t] += 1

        type_counts[rec["kind"]] += 1
        if rec["kind"] not in ("pat", "system") and rec["sender"] != "群友":
            sender_counts[rec["sender"]] += 1

        # Deduplicate & collect external URLs
        for u, utitle, uctx in extracted_urls:
            u = u.rstrip(".,;:!?)\"'`>")
            if not u.startswith(("http://", "https://")):
                continue
            dom = urlparse(u).netloc.lower()
            if not dom or any(skip in dom for skip in ("qlogo.cn", "tc.qq.com", "support.weixin.qq.com", "dldir1v6.qq.com")):
                continue
            if u not in links_map:
                domain_counts[dom] += 1
                ltags = classify_topics(f"{utitle} {uctx} {u}")
                is_video_url = any(vd in dom for vd in VIDEO_DOMAINS)
                links_map[u] = {
                    "url": u,
                    "domain": dom,
                    "title": utitle or uctx[:80] or dom,
                    "desc": uctx[:200] if utitle else "",
                    "month": month_key,
                    "date": date_str,
                    "sender": rec["sender"],
                    "msg_id": msg_id,
                    "tags": ltags or tags,
                    "is_video": is_video_url,
                }
            else:
                # Prefer non-empty title
                if utitle and links_map[u]["title"].startswith("http"):
                    links_map[u]["title"] = utitle

        parsed_msgs.append(rec)

    # Step 3: Download ChannelVideo covers in parallel (best effort, fast timeout)
    print(f"Fetching {len(cover_tasks)} ChannelVideo cover thumbnails...")
    cover_results = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for mid, rel in ex.map(download_video_cover, cover_tasks):
            if rel:
                cover_results[mid] = rel
    print(f"Cached {len(cover_results)}/{len(cover_tasks)} ChannelVideo cover thumbnails.")

    # Attach covers & build specialized catalogs (media, videos, files) + adjacent caption context for images
    for i, rec in enumerate(parsed_msgs):
        if rec["kind"] == "video_channel":
            if rec["id"] in cover_results:
                rec["video_channel"]["cover"] = cover_results[rec["id"]]
            videos_list.append({
                "id": rec["id"],
                "source_type": "live" if rec["video_channel"]["is_live"] else "channel",
                "creator": rec["video_channel"]["creator"],
                "title": rec["video_channel"]["desc"],
                "duration": rec["video_channel"]["duration"],
                "cover": rec["video_channel"]["cover"],
                "url": "",
                "month": rec["month"],
                "date": rec["date"],
                "sender": rec["sender"],
                "tags": rec["tags"],
            })
        elif rec["kind"] == "video":
            # Grab nearby text caption within +/- 2 messages from same sender
            cap = ""
            for j in (i - 1, i + 1, i - 2, i + 2):
                if 0 <= j < len(parsed_msgs) and parsed_msgs[j]["sender"] == rec["sender"] and parsed_msgs[j]["kind"] == "text":
                    if abs(parsed_msgs[j]["ts"] - rec["ts"]) < 300:
                        cap = parsed_msgs[j]["text"][:140]
                        break
            videos_list.append({
                "id": rec["id"],
                "source_type": "chat_video",
                "creator": rec["sender"],
                "title": cap or "群聊短视频（本地未缓存原文件）",
                "duration": 0,
                "cover": "",
                "url": "",
                "month": rec["month"],
                "date": rec["date"],
                "sender": rec["sender"],
                "tags": rec["tags"],
            })
        elif rec["kind"] == "image" and "image" in rec:
            # Find nearby caption from same sender within 3 minutes
            cap = ""
            cap_tags = list(rec["tags"])
            for j in (i - 1, i + 1, i - 2, i + 2):
                if 0 <= j < len(parsed_msgs) and parsed_msgs[j]["sender"] == rec["sender"] and parsed_msgs[j]["kind"] in ("text", "link", "quote"):
                    if abs(parsed_msgs[j]["ts"] - rec["ts"]) < 240:
                        cap = parsed_msgs[j]["text"][:120]
                        for t in parsed_msgs[j]["tags"]:
                            if t not in cap_tags:
                                cap_tags.append(t)
                        break
            rec["tags"] = cap_tags
            media_gallery.append({
                "id": rec["id"],
                "month": rec["month"],
                "date": rec["date"],
                "time": rec["time"],
                "sender": rec["sender"],
                "caption": cap,
                "tags": cap_tags,
                **rec["image"],
            })
        elif rec["kind"] == "file" and "file" in rec:
            files_list.append({
                "id": rec["id"],
                "month": rec["month"],
                "date": rec["date"],
                "sender": rec["sender"],
                "tags": rec["tags"],
                **rec["file"],
            })

        months_bucket[rec["month"]].append(rec)

    # Also append external video links (Bilibili, YouTube, Tencent Meeting replays, Feishu VC) to videos_list!
    for u, lrec in links_map.items():
        if lrec["is_video"]:
            videos_list.append({
                "id": lrec["msg_id"],
                "source_type": "external_video",
                "creator": lrec["domain"],
                "title": lrec["title"],
                "duration": 0,
                "cover": "",
                "url": u,
                "month": lrec["month"],
                "date": lrec["date"],
                "sender": lrec["sender"],
                "tags": lrec["tags"],
            })

    # Sort videos chronologically descending (newest first or ascending - keep chronological asc with month filter)
    videos_list.sort(key=lambda x: (x["date"], x["id"]))
    links_list = sorted(links_map.values(), key=lambda x: (x["date"], x["msg_id"]))
    files_list.sort(key=lambda x: (not x["available"], x["date"]))

    # Write monthly JSON chunks
    for mk, mlist in sorted(months_bucket.items()):
        (MONTHS_DIR / f"{mk}.json").write_text(
            json.dumps({"month": mk, "count": len(mlist), "messages": mlist}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # Write specialized catalogs
    (DATA_DIR / "links.json").write_text(json.dumps(links_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (DATA_DIR / "media.json").write_text(json.dumps(media_gallery, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (DATA_DIR / "videos.json").write_text(json.dumps(videos_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (DATA_DIR / "files.json").write_text(json.dumps(files_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Compact client-side search index (exclude pats & emojis to stay super lightweight & high-signal)
    search_index = []
    for rec in parsed_msgs:
        if rec["kind"] in ("pat", "emoji"):
            continue
        blob = rec.get("text", "")
        if rec["kind"] == "link" and "link" in rec:
            blob = f"{rec['link']['title']} {rec['link']['desc']} {rec['link']['domain']}"
        elif rec["kind"] == "merged" and "merged" in rec:
            sub_txt = " ".join((it.get("title", "") + " " + it.get("text", ""))[:120] for it in rec["merged"]["items"][:8])
            blob = f"{rec['merged']['title']} {rec['merged']['summary']} {sub_txt}"
        elif rec["kind"] == "quote" and "quote" in rec:
            blob = f"{rec['quote']['reply']} {rec['quote']['ref_content']}"
        if not blob.strip():
            continue
        search_index.append({
            "id": rec["id"],
            "m": rec["month"],
            "d": rec["date"],
            "t": rec["time"],
            "s": rec["sender"],
            "k": rec["kind"],
            "g": rec["tags"],
            "x": blob[:320],
        })
    (DATA_DIR / "search-index.json").write_text(json.dumps(search_index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Manifest
    manifest = {
        "group_name": "siuser小伟的 AI 实验室",
        "subtitle": "2026 年度全景聊天档案馆 · 从 0 到 1 完整沉淀",
        "member_count": len(members_clean) or 61,
        "date_start": datetime.fromtimestamp(raw_data["conversation"]["time_range_start"]).strftime("%Y-%m-%d"),
        "date_end": datetime.fromtimestamp(raw_data["conversation"]["time_range_end"]).strftime("%Y-%m-%d"),
        "exported_at": raw_data["export_info"]["exported_at"],
        "totals": {
            "messages": len(parsed_msgs),
            "substantive_messages": sum(1 for r in parsed_msgs if r["kind"] not in ("pat", "system", "emoji")),
            "images": len(media_gallery),
            "links": len(links_list),
            "videos": len(videos_list),
            "channel_videos": sum(1 for v in videos_list if v["source_type"] in ("channel", "live")),
            "external_videos": sum(1 for v in videos_list if v["source_type"] == "external_video"),
            "files": len(files_list),
            "files_downloadable": sum(1 for f in files_list if f["available"]),
            "merged_logs": type_counts["merged"],
            "active_days": len(daily_counts),
        },
        "months": [
            {
                "key": mk,
                "label": f"{int(mk.split('-')[1])}月",
                "full_label": f"{mk.split('-')[0]}年{int(mk.split('-')[1])}月",
                "total": len(mlist),
                "images": sum(1 for r in mlist if r["kind"] == "image"),
                "links": sum(1 for r in mlist if r["kind"] == "link"),
                "merged": sum(1 for r in mlist if r["kind"] == "merged"),
                "videos": sum(1 for r in mlist if r["kind"] in ("video_channel", "video")),
                "files": sum(1 for r in mlist if r["kind"] == "file"),
            }
            for mk, mlist in sorted(months_bucket.items())
        ],
        "topics": [
            {"id": tid, "label": tlabel, "count": topic_counts[tid]}
            for tid, tlabel, _ in TOPIC_RULES
        ],
        "top_senders": [{"name": k, "count": v} for k, v in sender_counts.most_common(15)],
        "top_domains": [{"domain": k, "count": v} for k, v in domain_counts.most_common(20)],
        "type_breakdown": dict(type_counts),
        "hourly": [hourly_counts[h] for h in range(24)],
        "daily_heatmap": sorted(daily_counts.items()),
    }
    (DATA_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # Step 4: Build compact editorial brief for Codex multi-model synthesis
    brief_lines = [
        "# siuser小伟的 AI 实验室 2026 年度精华素材（供多模型深度提炼）",
        f"时间跨度：{manifest['date_start']} 至 {manifest['date_end']}，总消息 {len(parsed_msgs)} 条，图片 {len(media_gallery)} 张，外部链接 {len(links_list)} 条，视频号/视频 {len(videos_list)} 条，文件 {len(files_list)} 份，合并转发 {type_counts['merged']} 组。",
        "",
    ]
    for mk, mlist in sorted(months_bucket.items()):
        brief_lines.append(f"## {mk} (共 {len(mlist)} 条消息)")
        # Pick top substantive texts (longer or owner insights), top links, files, videos
        texts = [r for r in mlist if r["kind"] in ("text", "quote") and len(r["text"]) >= 25]
        # Score by length + owner weight
        texts.sort(key=lambda r: (r["owner"], len(r["text"])), reverse=True)
        brief_lines.append("### 精选观点/讨论:")
        for r in texts[:18]:
            snippet = r["text"].replace("\n", " ")[:180]
            brief_lines.append(f"- [{r['date']} {r['sender']}] {snippet}")

        lks = [r["link"] for r in mlist if r["kind"] == "link" and "link" in r]
        if lks:
            brief_lines.append("### 分享链接/文章:")
            for lk in lks[:14]:
                brief_lines.append(f"- {lk['title'][:90]} ({lk['domain']})")

        fls = [r["file"]["name"] for r in mlist if r["kind"] == "file" and "file" in r]
        if fls:
            brief_lines.append("### 分享文档: " + " | ".join(fls[:10]))

        vids = [f"{r['video_channel']['creator']}:{r['video_channel']['desc'][:50]}" for r in mlist if r["kind"] == "video_channel" and "video_channel" in r]
        if vids:
            brief_lines.append("### 视频号/直播: " + " | ".join(vids[:8]))

        merges = [r["merged"]["summary"][:100].replace("\n", " ") for r in mlist if r["kind"] == "merged" and "merged" in r and r["merged"]["summary"]]
        if merges:
            brief_lines.append("### 合并转发精华: " + " || ".join(merges[:6]))
        brief_lines.append("")

    brief_path = WORK_DIR / "codex-digest-input.md"
    brief_path.write_text("\n".join(brief_lines), encoding="utf-8")
    print(f"Wrote manifest, monthly JSONs, catalogs, and editorial brief ({brief_path.stat().st_size/1024:.1f} KB).")


if __name__ == "__main__":
    main()
