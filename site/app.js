(() => {
  "use strict";

  const state = {
    manifest: null,
    editorial: null,
    links: null,
    media: null,
    videos: null,
    files: null,
    searchIndex: null,
    monthCache: new Map(),

    tab: "overview",
    timeline: {
      month: "2026-02",
      kind: "all",
      topic: "all",
      sender: "all",
      q: "",
      hideNoise: true,
      order: "asc",
      limit: 120,
      highlightId: null,
    },
    linksFilter: { domain: "all", topic: "all", month: "all", q: "", limit: 120 },
    galleryFilter: { month: "all", topic: "all", sender: "all", q: "", limit: 120 },
    videosFilter: { source: "all", month: "all", q: "", limit: 90 },
    filesFilter: { onlyAvailable: false, q: "" },
    search: { kind: "all", q: "" },
    lightbox: { list: [], index: 0 },
  };

  const TOPIC_MAP = {};
  const KIND_LABELS = {
    text: "文本",
    image: "图片",
    link: "链接",
    merged: "转发聊天记录",
    video_channel: "视频号/直播",
    file: "文件",
    quote: "引用回复",
    miniprogram: "小程序",
    video: "短视频",
    pat: "拍一拍",
    system: "系统",
    emoji: "表情",
    red_envelope: "红包",
    other: "其他",
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function linkify(text) {
    const escaped = esc(text);
    return escaped.replace(
      /(https?:\/\/[^\s<>"'\]\)\}，。！？、；：（）【】《》]+)/g,
      (m) => `<a href="${m}" target="_blank" rel="noopener noreferrer">${m}</a>`
    );
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString("zh-CN");
  }

  function fmtSize(bytes) {
    const b = Number(bytes || 0);
    if (!b) return "未知大小";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(2)} MB`;
  }

  function fmtDur(sec) {
    const s = Number(sec || 0);
    if (!s) return "";
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function weekdayCN(dateStr) {
    const d = new Date(dateStr + "T00:00:00");
    const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return isNaN(d.getTime()) ? "" : days[d.getDay()];
  }

  async function fetchJSON(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`Failed to load ${path} (${res.status})`);
    return res.json();
  }

  async function ensureMonth(monthKey) {
    if (state.monthCache.has(monthKey)) return state.monthCache.get(monthKey);
    const data = await fetchJSON(`data/months/${monthKey}.json`);
    state.monthCache.set(monthKey, data);
    return data;
  }

  async function ensureLinks() {
    if (!state.links) state.links = await fetchJSON("data/links.json");
    return state.links;
  }

  async function ensureMedia() {
    if (!state.media) state.media = await fetchJSON("data/media.json");
    return state.media;
  }

  async function ensureVideos() {
    if (!state.videos) state.videos = await fetchJSON("data/videos.json");
    return state.videos;
  }

  async function ensureFiles() {
    if (!state.files) state.files = await fetchJSON("data/files.json");
    return state.files;
  }

  async function ensureSearchIndex() {
    if (!state.searchIndex) state.searchIndex = await fetchJSON("data/search-index.json");
    return state.searchIndex;
  }

  function getEditorialMonth(monthKey) {
    if (!state.editorial || !Array.isArray(state.editorial.monthly_digests)) return null;
    return state.editorial.monthly_digests.find((d) => d.month === monthKey) || null;
  }

  /* Theme */
  function initTheme() {
    const saved = localStorage.getItem("ailab_theme");
    if (saved === "dark" || saved === "light") {
      document.documentElement.setAttribute("data-theme", saved);
    }
    $("#themeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      const next = cur === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("ailab_theme", next);
    });
  }

  /* Navigation & Routing */
  function setActiveNav(tab) {
    $$(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
  }

  function navigateTo(tab, opts = {}) {
    state.tab = tab;
    if (tab === "timeline") {
      if (opts.month) state.timeline.month = opts.month;
      if (opts.topic !== undefined) state.timeline.topic = opts.topic;
      if (opts.kind !== undefined) state.timeline.kind = opts.kind;
      if (opts.sender !== undefined) state.timeline.sender = opts.sender;
      if (opts.highlightId !== undefined) {
        state.timeline.highlightId = opts.highlightId;
        state.timeline.hideNoise = false;
        state.timeline.limit = 1000;
      } else {
        state.timeline.highlightId = null;
        state.timeline.limit = 120;
      }
      const hash = opts.highlightId
        ? `#timeline/${state.timeline.month}/${opts.highlightId}`
        : `#timeline/${state.timeline.month}`;
      if (location.hash !== hash) history.pushState(null, "", hash);
    } else {
      const hash = `#${tab}`;
      if (location.hash !== hash) history.pushState(null, "", hash);
    }
    setActiveNav(tab);
    renderCurrentView();
    if (!opts.highlightId) window.scrollTo({ top: 0, behavior: "instant" });
  }

  function jumpToMessage(monthKey, msgId) {
    closeSearchModal();
    closeLightbox();
    state.timeline.kind = "all";
    state.timeline.topic = "all";
    state.timeline.sender = "all";
    state.timeline.q = "";
    state.timeline.order = "asc";
    navigateTo("timeline", { month: monthKey, highlightId: msgId });
  }

  function parseHash() {
    const raw = (location.hash || "#overview").replace(/^#/, "");
    const parts = raw.split("/").filter(Boolean);
    const tab = parts[0] || "overview";
    const validTabs = ["overview", "timeline", "links", "gallery", "videos", "files"];
    state.tab = validTabs.includes(tab) ? tab : "overview";
    if (state.tab === "timeline") {
      if (parts[1] && /^\d{4}-\d{2}$/.test(parts[1])) state.timeline.month = parts[1];
      if (parts[2]) {
        state.timeline.highlightId = parts[2];
        state.timeline.hideNoise = false;
        state.timeline.limit = 1000;
      }
    }
    setActiveNav(state.tab);
  }

  /* ==================== OVERVIEW VIEW ==================== */
  function renderOverview() {
    const m = state.manifest;
    const ed = state.editorial || {};
    const t = m.totals;

    const phasesHTML = (ed.evolution_phases || [])
      .map(
        (p) => `
      <article class="phase-card">
        <span class="phase-period">${esc(p.period)}</span>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.summary)}</p>
        <div class="tag-row">
          ${(p.keywords || []).map((k) => `<span class="tag-pill teal">${esc(k)}</span>`).join("")}
        </div>
      </article>`
      )
      .join("");

    // Heatmap across all days from 2026-02-14 to 2026-12-20
    const dailyMap = new Map(m.daily_heatmap || []);
    const startD = new Date(m.date_start + "T00:00:00");
    const endD = new Date(m.date_end + "T00:00:00");
    // Align to Sunday start for neat 7-row calendar
    const cur = new Date(startD);
    cur.setDate(cur.getDate() - cur.getDay());
    const cells = [];
    while (cur <= endD) {
      const ds = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
      const cnt = dailyMap.get(ds) || 0;
      let cls = "hm-cell";
      if (cnt >= 35) cls += " hm-l4";
      else if (cnt >= 18) cls += " hm-l3";
      else if (cnt >= 7) cls += " hm-l2";
      else if (cnt >= 1) cls += " hm-l1";
      const mk = ds.slice(0, 7);
      cells.push(`<div class="${cls}" title="${ds} · ${cnt} 条消息" data-hm-month="${mk}" data-hm-date="${ds}"></div>`);
      cur.setDate(cur.getDate() + 1);
    }

    const maxHour = Math.max(...(m.hourly || [1]), 1);
    const hourlyHTML = (m.hourly || [])
      .map((val, hr) => {
        const pct = Math.max(4, Math.round((val / maxHour) * 100));
        return `<div class="h-bar-col" title="${String(hr).padStart(2, "0")}:00 — ${val} 条消息">
          <div class="h-bar" style="height:${pct}%"></div>
          <span class="h-lbl">${hr % 3 === 0 ? String(hr).padStart(2, "0") : ""}</span>
        </div>`;
      })
      .join("");

    const maxTopic = Math.max(...m.topics.map((x) => x.count), 1);
    const topicsHTML = m.topics
      .map((tp) => {
        const pct = Math.round((tp.count / maxTopic) * 100);
        return `<div class="bar-row" data-jump-topic="${esc(tp.id)}">
          <span class="bar-name">${esc(tp.label)}</span>
          <div class="bar-track"><div class="bar-fill accent" style="width:${pct}%"></div></div>
          <span class="bar-num">${fmtNum(tp.count)}</span>
        </div>`;
      })
      .join("");

    const maxSender = Math.max(...m.top_senders.map((x) => x.count), 1);
    const sendersHTML = m.top_senders
      .slice(0, 10)
      .map((s) => {
        const pct = Math.max(4, Math.round((s.count / maxSender) * 100));
        return `<div class="bar-row" data-jump-sender="${esc(s.name)}">
          <span class="bar-name" title="${esc(s.name)}">${esc(s.name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-num">${fmtNum(s.count)}</span>
        </div>`;
      })
      .join("");

    const monthsHTML = m.months
      .map((mo) => {
        const dig = getEditorialMonth(mo.key);
        return `
        <article class="month-card" data-open-month="${mo.key}">
          <div class="month-card-top">
            <span class="month-badge">${esc(mo.full_label)}</span>
            ${dig?.theme_tag ? `<span class="tag-pill accent">${esc(dig.theme_tag)}</span>` : ""}
          </div>
          <h3>${esc(dig?.headline || `${mo.full_label} 群聊档案`)}</h3>
          ${dig?.summary ? `<p>${esc(dig.summary)}</p>` : ""}
          ${
            dig?.highlights?.length
              ? `<ul class="month-highlights">${dig.highlights
                  .slice(0, 3)
                  .map((h) => `<li>${esc(h)}</li>`)
                  .join("")}</ul>`
              : ""
          }
          ${
            dig?.notable_tools?.length
              ? `<div class="tag-row">${dig.notable_tools
                  .slice(0, 5)
                  .map((tl) => `<span class="tag-pill">${esc(tl)}</span>`)
                  .join("")}</div>`
              : ""
          }
          <div class="month-stats-row">
            <span>💬 ${fmtNum(mo.total)} 条</span>
            <span>🖼️ ${mo.images} 图</span>
            <span>🔗 ${mo.links} 链</span>
            <span>📦 ${mo.merged} 转发</span>
            <span>🎬 ${mo.videos} 视频</span>
            ${mo.files ? `<span>📄 ${mo.files} 文件</span>` : ""}
          </div>
        </article>`;
      })
      .join("");

    const quotesHTML = (ed.golden_quotes || [])
      .map(
        (q) => `
      <article class="quote-card">
        <blockquote>“${esc(q.quote)}”</blockquote>
        ${q.note ? `<div class="quote-note">${esc(q.note)}</div>` : ""}
        <div class="quote-meta">
          <strong>${esc(q.sender)}</strong>
          <span class="mono">${esc(q.date)}</span>
        </div>
      </article>`
      )
      .join("");

    const picksHTML = (ed.editors_picks || [])
      .map(
        (pk) => `
      <article class="pick-card">
        <div class="tag-row">
          <span class="tag-pill gold">${esc(pk.category)}</span>
          <span class="tag-pill mono">${esc(pk.month)}</span>
        </div>
        <h4>${esc(pk.title)}</h4>
        <p>${esc(pk.reason)}</p>
      </article>`
      )
      .join("");

    $("#appRoot").innerHTML = `
      <section class="hero-editorial">
        <div>
          <div class="hero-kicker">
            <span>ANNUAL CHRONICLE · VOL. 2026</span>
            <span>·</span>
            <span>${m.member_count} 位群成员</span>
            <span>·</span>
            <span>${t.active_days} 天持续高能</span>
          </div>
          <h1 class="hero-title">${esc(m.group_name)}</h1>
          <p class="hero-tagline">${esc(ed.annual_tagline || m.subtitle)}</p>
          <p class="hero-summary">${esc(ed.annual_summary || "完整收录 2026 年全年聊天记录、精选外链、高清图片、视频号分享、转发精华与群文件资料。")}</p>
          <div class="hero-cta-row">
            <button class="btn-solid" id="heroStartTimeline" type="button">从头阅读 2026 全量聊天 →</button>
            <button class="btn-outline" id="heroOpenLinks" type="button">浏览 ${fmtNum(t.links)} 条外部链接</button>
            <button class="btn-outline" id="heroOpenGallery" type="button">进入 ${fmtNum(t.images)} 张图片画廊</button>
          </div>
        </div>

        <div class="hero-metrics-grid">
          <div class="metric-tile" data-nav-card="timeline">
            <div class="metric-val">${fmtNum(t.messages)}</div>
            <div class="metric-label">全量聊天记录（${m.date_start} — ${m.date_end}）</div>
            <div class="metric-sub">${fmtNum(t.substantive_messages)} 条实质干货 · ${t.merged_logs} 组转发精华</div>
          </div>
          <div class="metric-tile" data-nav-card="links">
            <div class="metric-val">${fmtNum(t.links)}</div>
            <div class="metric-label">去重外部链接与文章宝库</div>
            <div class="metric-sub">255 公众号 · 141 GitHub · 68 X/Twitter</div>
          </div>
          <div class="metric-tile" data-nav-card="gallery">
            <div class="metric-val">${fmtNum(t.images)}</div>
            <div class="metric-label">全量高清群聊图片画廊</div>
            <div class="metric-sub">双分辨率 WebP + GIF · 支持大图缩放</div>
          </div>
          <div class="metric-tile" data-nav-card="videos">
            <div class="metric-val">${fmtNum(t.videos)}</div>
            <div class="metric-label">视频号、直播与回放收录</div>
            <div class="metric-sub">${t.channel_videos} 条视频号封面本地缓存 · ${t.files_downloadable}/${t.files} 份文档直下</div>
          </div>
        </div>
      </section>

      ${
        phasesHTML
          ? `<section class="section-block">
              <div class="section-head">
                <h2><span class="section-num">01</span>2026 年度演进四阶段</h2>
                <span class="section-note">Codex × Gemini 多模型联合梳理全年技术与商业跃迁脉络</span>
              </div>
              <div class="phases-grid">${phasesHTML}</div>
            </section>`
          : ""
      }

      <section class="section-block">
        <div class="section-head">
          <h2><span class="section-num">02</span>全年活跃热力图与主题雷达</h2>
          <span class="section-note">点击任意月份热力格、主题或成员可直达对应记录</span>
        </div>
        <div class="analytics-grid">
          <div class="panel">
            <h3>306 天活跃日历与 24 小时发言节律 <small>高峰时段 11:00 & 23:00</small></h3>
            <div class="heatmap-wrap"><div class="heatmap-grid">${cells.join("")}</div></div>
            <div class="hourly-bars">${hourlyHTML}</div>
          </div>
          <div class="panel">
            <h3>8 大核心主题分布 <small>自动语义归类</small></h3>
            <div class="bar-list">${topicsHTML}</div>
          </div>
        </div>
        <div class="analytics-grid" style="margin-top:16px">
          <div class="panel">
            <h3>核心贡献群友 TOP 10 <small>不含拍一拍与系统提示</small></h3>
            <div class="bar-list">${sendersHTML}</div>
          </div>
          <div class="panel">
            <h3>高频分享域名 TOP 10 <small>点击进入链接宝库</small></h3>
            <div class="bar-list">
              ${m.top_domains
                .slice(0, 10)
                .map((d) => {
                  const pct = Math.round((d.count / m.top_domains[0].count) * 100);
                  return `<div class="bar-row" data-jump-domain="${esc(d.domain)}">
                    <span class="bar-name mono">${esc(d.domain)}</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                    <span class="bar-num">${d.count}</span>
                  </div>`;
                })
                .join("")}
            </div>
          </div>
        </div>
      </section>

      <section class="section-block">
        <div class="section-head">
          <h2><span class="section-num">03</span>2026 逐月编年卷宗（2 月 — 12 月）</h2>
          <span class="section-note">点击任意月份卡片进入该月 100% 原始完整聊天记录</span>
        </div>
        <div class="months-grid">${monthsHTML}</div>
      </section>

      ${
        quotesHTML
          ? `<section class="section-block">
              <div class="section-head">
                <h2><span class="section-num">04</span>全年高认知原话与金句</h2>
                <span class="section-note">精选自实验室真实讨论原声</span>
              </div>
              <div class="quotes-grid">${quotesHTML}</div>
            </section>`
          : ""
      }

      ${
        picksHTML
          ? `<section class="section-block">
              <div class="section-head">
                <h2><span class="section-num">05</span>编辑部年度必看精选</h2>
                <span class="section-note">贯穿全年的高价值手册、开源项目、文章与视频分享</span>
              </div>
              <div class="picks-grid">${picksHTML}</div>
            </section>`
          : ""
      }
    `;

    // Bind overview interactions
    $("#heroStartTimeline").addEventListener("click", () => navigateTo("timeline", { month: m.months[0].key }));
    $("#heroOpenLinks").addEventListener("click", () => navigateTo("links"));
    $("#heroOpenGallery").addEventListener("click", () => navigateTo("gallery"));
    $$("[data-nav-card]").forEach((el) => el.addEventListener("click", () => navigateTo(el.dataset.navCard)));
    $$("[data-open-month]").forEach((el) => el.addEventListener("click", () => navigateTo("timeline", { month: el.dataset.openMonth })));
    $$("[data-hm-month]").forEach((el) =>
      el.addEventListener("click", () => {
        const mk = el.dataset.hmMonth;
        if (m.months.some((x) => x.key === mk)) navigateTo("timeline", { month: mk });
      })
    );
    $$("[data-jump-topic]").forEach((el) =>
      el.addEventListener("click", () => {
        state.linksFilter.topic = el.dataset.jumpTopic;
        navigateTo("links");
      })
    );
    $$("[data-jump-sender]").forEach((el) =>
      el.addEventListener("click", () => navigateTo("timeline", { month: m.months[0].key, sender: el.dataset.jumpSender }))
    );
    $$("[data-jump-domain]").forEach((el) =>
      el.addEventListener("click", () => {
        state.linksFilter.domain = el.dataset.jumpDomain;
        navigateTo("links");
      })
    );
  }

  /* ==================== TIMELINE VIEW ==================== */
  function renderMessageCard(msg) {
    if (msg.kind === "pat" || msg.kind === "system" || msg.kind === "emoji") {
      return `<article class="msg-card msg-compact" id="msg-${msg.id}">
        <span class="mono">${msg.time}</span> · <strong>${esc(msg.sender)}</strong>：${esc(msg.text)}
      </article>`;
    }

    const avatarChar = (msg.sender || "群").slice(0, 1);
    const tagHTML = (msg.tags || [])
      .slice(0, 3)
      .map((t) => `<span class="tag-pill">${esc(TOPIC_MAP[t] || t)}</span>`)
      .join("");

    let bodyHTML = "";
    if (msg.kind === "text") {
      bodyHTML = `<div class="msg-body-text">${linkify(msg.text)}</div>`;
    } else if (msg.kind === "image" && msg.image) {
      const im = msg.image;
      bodyHTML = `<div class="msg-img-wrap" data-lb-msg="${msg.id}">
        <img src="${esc(im.thumb)}" data-full="${esc(im.full)}" width="${im.w}" height="${im.h}" loading="lazy" alt="${esc(msg.sender)} 分享的图片" />
      </div>`;
    } else if (msg.kind === "link" && msg.link) {
      const lk = msg.link;
      bodyHTML = `<a class="msg-link-card" href="${esc(lk.url)}" target="_blank" rel="noopener noreferrer">
        <div class="msg-link-domain">
          <span>🔗 ${esc(lk.domain || "外部链接")}</span>
          ${lk.source ? `<span class="tag-pill teal">${esc(lk.source)}</span>` : ""}
        </div>
        <div class="msg-link-title">${esc(lk.title)}</div>
        ${lk.desc ? `<div class="msg-link-desc">${esc(lk.desc)}</div>` : ""}
      </a>`;
    } else if (msg.kind === "quote" && msg.quote) {
      const q = msg.quote;
      bodyHTML = `<div class="msg-quote-ref">
          ${q.ref_sender ? `<strong>${esc(q.ref_sender)}</strong>：` : ""}${esc(q.ref_content)}
        </div>
        <div class="msg-body-text">${linkify(q.reply)}</div>`;
    } else if (msg.kind === "merged" && msg.merged) {
      const mm = msg.merged;
      const itemsHTML = (mm.items || [])
        .map(
          (it) => `<div class="merged-item">
            <div class="merged-item-meta"><strong>${esc(it.sender)}</strong><span class="mono">${esc(it.time)}</span></div>
            ${it.title ? `<div style="font-weight:600;margin-bottom:2px">${esc(it.title)}</div>` : ""}
            ${it.text ? `<div style="white-space:pre-wrap;word-break:break-word">${linkify(it.text)}</div>` : ""}
            ${it.url ? `<div style="margin-top:4px"><a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">↗ ${esc(it.url)}</a></div>` : ""}
          </div>`
        )
        .join("");
      bodyHTML = `<details class="merged-drawer">
        <summary>
          <span>📦 ${esc(mm.title)}</span>
          <span class="tag-pill accent">${mm.items.length} 条嵌套记录 · 点击展开</span>
        </summary>
        ${mm.summary ? `<div class="merged-preview">${esc(mm.summary)}</div>` : ""}
        <div class="merged-items">${itemsHTML || `<div class="merged-item">${esc(mm.summary)}</div>`}</div>
      </details>`;
    } else if (msg.kind === "video_channel" && msg.video_channel) {
      const vc = msg.video_channel;
      bodyHTML = `<div class="video-inline-card">
        <div class="video-thumb-box">
          ${vc.cover ? `<img src="${esc(vc.cover)}" loading="lazy" alt="${esc(vc.creator)}" />` : `<div class="video-card-placeholder">微信视频号</div>`}
          <span class="video-badge-pill ${vc.is_live ? "live" : ""}">${vc.is_live ? "LIVE" : "视频号"}</span>
          ${vc.duration ? `<span class="video-dur-pill">${fmtDur(vc.duration)}</span>` : ""}
        </div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;color:var(--teal);margin-bottom:4px">@${esc(vc.creator)}</div>
          <div class="msg-body-text">${esc(vc.desc)}</div>
          <div class="mono" style="font-size:11px;color:var(--ink-3);margin-top:8px">微信视频号原生卡片（可在微信搜索创作者与标题观看原片）</div>
        </div>
      </div>`;
    } else if (msg.kind === "file" && msg.file) {
      const fl = msg.file;
      bodyHTML = `<div class="file-inline-card">
        <div style="display:flex;align-items:center;gap:12px;min-width:0">
          <span class="file-ext-badge">${esc(fl.ext || "DOC")}</span>
          <div style="min-width:0">
            <div style="font-weight:600;word-break:break-word">${esc(fl.name)}</div>
            <div class="mono" style="font-size:11.5px;color:var(--ink-3)">${fmtSize(fl.size)} ${fl.available ? "· 已随档案馆归档" : "· 仅保留元数据索引"}</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-shrink:0">
          ${
            fl.available && fl.ext === "md"
              ? `<button class="btn-outline" data-read-md="${esc(fl.url)}" data-md-title="${esc(fl.name)}" type="button">在线阅读</button>`
              : ""
          }
          ${fl.available ? `<a class="btn-solid" href="${esc(fl.url)}" target="_blank" download>下载</a>` : ""}
        </div>
      </div>`;
    } else if (msg.kind === "miniprogram" && msg.miniprogram) {
      bodyHTML = `<div class="msg-link-card">
        <div class="msg-link-domain"><span>🧩 微信小程序</span>${msg.miniprogram.source ? `<span class="tag-pill">${esc(msg.miniprogram.source)}</span>` : ""}</div>
        <div class="msg-link-title">${esc(msg.miniprogram.title)}</div>
      </div>`;
    } else {
      bodyHTML = `<div class="msg-body-text" style="color:var(--ink-2)">${esc(msg.text || `[${KIND_LABELS[msg.kind] || msg.kind}]`)}</div>`;
    }

    return `<article class="msg-card ${msg.owner ? "is-owner" : ""}" id="msg-${msg.id}">
      <div class="msg-head">
        <span class="sender-avatar">${esc(avatarChar)}</span>
        <span class="sender-name">${esc(msg.sender)}</span>
        ${msg.owner ? `<span class="owner-badge">群主</span>` : ""}
        <span class="msg-time">${msg.date} ${msg.time}</span>
        <span class="tag-pill">${esc(KIND_LABELS[msg.kind] || msg.kind)}</span>
        ${tagHTML}
        <a class="msg-seq" href="#timeline/${msg.month}/${msg.id}" title="复制此消息永久链接">#${msg.seq}</a>
      </div>
      ${bodyHTML}
    </article>`;
  }

  async function renderTimeline() {
    const m = state.manifest;
    const tl = state.timeline;
    const root = $("#appRoot");

    const monthNavHTML = m.months
      .map(
        (mo) => `<button class="month-nav-btn ${mo.key === tl.month ? "active" : ""}" data-tl-month="${mo.key}" type="button">
          <span>${esc(mo.full_label)}</span>
          <span class="cnt">${mo.total}</span>
        </button>`
      )
      .join("");

    const kindOptions = [
      ["all", "全部类型"],
      ["text", "文本讨论"],
      ["image", "图片"],
      ["link", "分享链接"],
      ["merged", "转发聊天记录"],
      ["video_channel", "视频号/直播"],
      ["file", "文档文件"],
      ["quote", "引用回复"],
    ];

    root.innerHTML = `
      <div class="timeline-layout">
        <aside class="timeline-rail">
          <div class="rail-section">
            <h4>2026 月份卷宗</h4>
            <div class="month-nav-list">${monthNavHTML}</div>
          </div>
          <div class="rail-section">
            <h4>当月筛检</h4>
            <input id="tlSearchInput" class="filter-input" type="search" placeholder="筛选当月关键词…" value="${esc(tl.q)}" />
          </div>
          <div class="rail-section">
            <h4>消息类型</h4>
            <select id="tlKindSelect" class="filter-select">
              ${kindOptions.map(([v, l]) => `<option value="${v}" ${tl.kind === v ? "selected" : ""}>${l}</option>`).join("")}
            </select>
          </div>
          <div class="rail-section">
            <h4>主题标签</h4>
            <select id="tlTopicSelect" class="filter-select">
              <option value="all">全部主题</option>
              ${m.topics.map((tp) => `<option value="${tp.id}" ${tl.topic === tp.id ? "selected" : ""}>${esc(tp.label)}</option>`).join("")}
            </select>
          </div>
          <div class="rail-section">
            <h4>发言人</h4>
            <select id="tlSenderSelect" class="filter-select">
              <option value="all" ${tl.sender === "all" ? "selected" : ""}>全部群友</option>
              <option value="siuser小伟" ${tl.sender === "siuser小伟" ? "selected" : ""}>只看群主（siuser小伟）</option>
              ${m.top_senders
                .filter((s) => s.name !== "siuser小伟")
                .map((s) => `<option value="${esc(s.name)}" ${tl.sender === s.name ? "selected" : ""}>${esc(s.name)} (${s.count})</option>`)
                .join("")}
            </select>
          </div>
          <div class="rail-section">
            <label class="toggle-row">
              <input id="tlHideNoise" type="checkbox" ${tl.hideNoise ? "checked" : ""} />
              <span>隐藏拍一拍/表情/系统提示</span>
            </label>
          </div>
        </aside>

        <section class="timeline-stream" id="tlStreamContainer">
          <div class="loading-shell"><div class="spinner"></div><p>正在加载 ${esc(tl.month)} 全量聊天记录…</p></div>
        </section>
      </div>
    `;

    // Bind sidebar events
    $$("[data-tl-month]").forEach((btn) =>
      btn.addEventListener("click", () => {
        tl.month = btn.dataset.tlMonth;
        tl.limit = 120;
        tl.highlightId = null;
        history.replaceState(null, "", `#timeline/${tl.month}`);
        renderTimeline();
      })
    );
    $("#tlSearchInput").addEventListener("input", (e) => {
      tl.q = e.target.value.trim();
      tl.limit = 120;
      paintTimelineStream();
    });
    $("#tlKindSelect").addEventListener("change", (e) => {
      tl.kind = e.target.value;
      tl.limit = 120;
      paintTimelineStream();
    });
    $("#tlTopicSelect").addEventListener("change", (e) => {
      tl.topic = e.target.value;
      tl.limit = 120;
      paintTimelineStream();
    });
    $("#tlSenderSelect").addEventListener("change", (e) => {
      tl.sender = e.target.value;
      tl.limit = 120;
      paintTimelineStream();
    });
    $("#tlHideNoise").addEventListener("change", (e) => {
      tl.hideNoise = e.target.checked;
      paintTimelineStream();
    });

    await paintTimelineStream();
  }

  async function paintTimelineStream() {
    const tl = state.timeline;
    const box = $("#tlStreamContainer");
    const monthData = await ensureMonth(tl.month);
    const dig = getEditorialMonth(tl.month);
    const qLow = tl.q.toLowerCase();

    let filtered = monthData.messages.filter((msg) => {
      if (tl.hideNoise && (msg.kind === "pat" || msg.kind === "system" || msg.kind === "emoji")) return false;
      if (tl.kind !== "all" && msg.kind !== tl.kind) return false;
      if (tl.topic !== "all" && !(msg.tags || []).includes(tl.topic)) return false;
      if (tl.sender !== "all" && msg.sender !== tl.sender) return false;
      if (qLow) {
        const hay = `${msg.sender} ${msg.text} ${msg.link?.title || ""} ${msg.link?.desc || ""} ${msg.merged?.summary || ""} ${msg.file?.name || ""}`.toLowerCase();
        if (!hay.includes(qLow)) return false;
      }
      return true;
    });

    if (tl.order === "desc") filtered = filtered.slice().reverse();

    const uniqueDays = [...new Set(filtered.map((x) => x.date))];
    const slice = filtered.slice(0, tl.limit);

    // Build month images list for lightbox browsing within timeline
    const tlImages = filtered
      .filter((x) => x.kind === "image" && x.image)
      .map((x) => ({
        id: x.id,
        month: x.month,
        date: x.date,
        time: x.time,
        sender: x.sender,
        caption: "",
        full: x.image.full,
        thumb: x.image.thumb,
      }));

    let streamHTML = "";
    let lastDay = "";
    for (const msg of slice) {
      if (msg.date !== lastDay) {
        lastDay = msg.date;
        streamHTML += `<div class="day-divider" id="day-${msg.date}"><span>${msg.date} · ${weekdayCN(msg.date)}</span></div>`;
      }
      streamHTML += renderMessageCard(msg);
    }

    const digestBanner = dig
      ? `<details class="month-digest-banner" open>
          <summary>
            <div>
              <div class="tag-row" style="margin-bottom:6px">
                <span class="month-badge">${esc(tl.month)}</span>
                <span class="tag-pill accent">${esc(dig.theme_tag)}</span>
                <span class="tag-pill teal">月度编辑导读</span>
              </div>
              <h3>${esc(dig.headline)}</h3>
            </div>
            <span class="mono" style="font-size:12px;color:var(--ink-3)">展开/收起</span>
          </summary>
          <div class="month-digest-body">
            <p style="margin:0 0 10px;color:var(--ink-2)">${esc(dig.summary)}</p>
            <ul class="month-highlights">${(dig.highlights || []).map((h) => `<li>${esc(h)}</li>`).join("")}</ul>
            ${
              dig.notable_tools?.length
                ? `<div class="tag-row" style="margin-top:10px">${dig.notable_tools.map((x) => `<span class="tag-pill">${esc(x)}</span>`).join("")}</div>`
                : ""
            }
          </div>
        </details>`
      : "";

    box.innerHTML = `
      ${digestBanner}
      <div class="timeline-toolbar">
        <div class="toolbar-left">
          <span class="toolbar-count">共 <strong>${fmtNum(filtered.length)}</strong> 条匹配记录（当月原始总计 ${fmtNum(monthData.count)} 条）</span>
        </div>
        <div class="toolbar-left">
          <select id="tlDayJump" class="filter-select" style="width:auto">
            <option value="">快速跳转到日期…</option>
            ${uniqueDays.map((d) => `<option value="${d}">${d} (${weekdayCN(d)})</option>`).join("")}
          </select>
          <button id="tlOrderBtn" class="btn-outline" type="button">${tl.order === "asc" ? "↑ 按时间正序" : "↓ 按时间倒序"}</button>
        </div>
      </div>

      <div class="msg-list">${streamHTML || `<div class="panel" style="text-align:center;color:var(--ink-3)">当前筛选条件下暂无消息，请调整左侧筛选条件。</div>`}</div>

      ${
        filtered.length > slice.length
          ? `<div class="load-more-wrap">
              <button id="tlLoadMore" class="btn-outline" type="button">再加载 150 条（剩余 ${filtered.length - slice.length} 条）</button>
              <button id="tlLoadAll" class="btn-solid" type="button" style="margin-left:8px">一次展开当月全部 ${filtered.length} 条</button>
            </div>`
          : ""
      }
    `;

    $("#tlOrderBtn").addEventListener("click", () => {
      tl.order = tl.order === "asc" ? "desc" : "asc";
      paintTimelineStream();
    });
    $("#tlDayJump").addEventListener("change", (e) => {
      const targetDay = e.target.value;
      if (!targetDay) return;
      // Ensure enough items rendered to include targetDay
      const idx = filtered.findIndex((x) => x.date === targetDay);
      if (idx >= tl.limit) {
        tl.limit = idx + 120;
        paintTimelineStream().then(() => {
          const el = $(`#day-${targetDay}`);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      } else {
        const el = $(`#day-${targetDay}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    const loadMoreBtn = $("#tlLoadMore");
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener("click", () => {
        tl.limit += 150;
        paintTimelineStream();
      });
    }
    const loadAllBtn = $("#tlLoadAll");
    if (loadAllBtn) {
      loadAllBtn.addEventListener("click", () => {
        tl.limit = filtered.length;
        paintTimelineStream();
      });
    }

    // Bind image lightbox & markdown reader
    $$("[data-lb-msg]", box).forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.lbMsg;
        const idx = tlImages.findIndex((x) => x.id === id);
        if (idx >= 0) openLightbox(tlImages, idx);
      });
    });
    bindMarkdownReaders(box);

    // Scroll to highlighted message if jumping from search/links/gallery
    if (tl.highlightId) {
      const target = $(`#msg-${tl.highlightId}`);
      if (target) {
        target.classList.add("flash-highlight");
        setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      }
      tl.highlightId = null;
    }
  }

  /* ==================== LINKS DIRECTORY VIEW ==================== */
  async function renderLinks() {
    const root = $("#appRoot");
    root.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在加载 1,234 条链接宝库…</p></div>`;
    const allLinks = await ensureLinks();
    const m = state.manifest;
    const lf = state.linksFilter;

    root.innerHTML = `
      <div class="catalog-header">
        <div>
          <h1>链接与文章宝库</h1>
          <p>全年去重沉淀 ${fmtNum(allLinks.length)} 条高质量外链（含正文 URL、链接卡片与合并转发里的隐藏链接）</p>
        </div>
      </div>

      <div class="filter-bar">
        <input id="lkSearch" class="filter-input" type="search" placeholder="搜索链接标题、域名或简介…" value="${esc(lf.q)}" />
        <select id="lkDomain" class="filter-select">
          <option value="all">全部域名</option>
          <option value="mp.weixin.qq.com" ${lf.domain === "mp.weixin.qq.com" ? "selected" : ""}>微信公众号 (255)</option>
          <option value="github.com" ${lf.domain === "github.com" ? "selected" : ""}>GitHub 开源项目 (141)</option>
          <option value="x.com" ${lf.domain === "x.com" ? "selected" : ""}>X / Twitter (68)</option>
          <option value="__feishu__" ${lf.domain === "__feishu__" ? "selected" : ""}>飞书文档 / Lark</option>
          ${m.top_domains
            .filter((d) => !["mp.weixin.qq.com", "github.com", "x.com"].includes(d.domain))
            .slice(0, 12)
            .map((d) => `<option value="${esc(d.domain)}" ${lf.domain === d.domain ? "selected" : ""}>${esc(d.domain)} (${d.count})</option>`)
            .join("")}
        </select>
        <select id="lkTopic" class="filter-select">
          <option value="all">全部主题</option>
          ${m.topics.map((tp) => `<option value="${tp.id}" ${lf.topic === tp.id ? "selected" : ""}>${esc(tp.label)}</option>`).join("")}
        </select>
        <select id="lkMonth" class="filter-select">
          <option value="all">全年月份</option>
          ${m.months.map((mo) => `<option value="${mo.key}" ${lf.month === mo.key ? "selected" : ""}>${esc(mo.full_label)}</option>`).join("")}
        </select>
        <span class="toolbar-count" id="lkCount"></span>
      </div>

      <div id="lkListBox"></div>
    `;

    function paint() {
      const qLow = lf.q.toLowerCase();
      const filtered = allLinks.filter((lk) => {
        if (lf.domain === "__feishu__") {
          if (!lk.domain.includes("feishu.cn") && !lk.domain.includes("larkoffice.com")) return false;
        } else if (lf.domain !== "all" && lk.domain !== lf.domain) {
          return false;
        }
        if (lf.topic !== "all" && !(lk.tags || []).includes(lf.topic)) return false;
        if (lf.month !== "all" && lk.month !== lf.month) return false;
        if (qLow) {
          const hay = `${lk.title} ${lk.desc} ${lk.domain} ${lk.url} ${lk.sender}`.toLowerCase();
          if (!hay.includes(qLow)) return false;
        }
        return true;
      });
      $("#lkCount").innerHTML = `匹配 <strong>${fmtNum(filtered.length)}</strong> 条`;
      const slice = filtered.slice(0, lf.limit);
      $("#lkListBox").innerHTML = `
        <div class="links-list">
          ${slice
            .map(
              (lk) => `<article class="link-row-card">
                <div class="link-row-main">
                  <div class="tag-row" style="margin-bottom:5px">
                    <span class="tag-pill teal mono">${esc(lk.domain)}</span>
                    <span class="tag-pill mono">${esc(lk.date)}</span>
                    <span class="tag-pill">${esc(lk.sender)}</span>
                    ${(lk.tags || []).slice(0, 2).map((t) => `<span class="tag-pill accent">${esc(TOPIC_MAP[t] || t)}</span>`).join("")}
                  </div>
                  <a class="link-row-title" href="${esc(lk.url)}" target="_blank" rel="noopener noreferrer">${esc(lk.title)}</a>
                  <span class="link-row-url">${esc(lk.url)}</span>
                  ${lk.desc ? `<div style="font-size:13px;color:var(--ink-2)">${esc(lk.desc)}</div>` : ""}
                </div>
                <div class="link-row-actions">
                  <button class="btn-outline" data-jump-msg="${lk.month}|${lk.msg_id}" type="button">原对话</button>
                  <a class="btn-solid" href="${esc(lk.url)}" target="_blank" rel="noopener noreferrer">打开 ↗</a>
                </div>
              </article>`
            )
            .join("")}
        </div>
        ${
          filtered.length > slice.length
            ? `<div class="load-more-wrap"><button id="lkMoreBtn" class="btn-outline" type="button">加载更多链接（剩余 ${filtered.length - slice.length} 条）</button></div>`
            : ""
        }
      `;
      $$("[data-jump-msg]", $("#lkListBox")).forEach((b) =>
        b.addEventListener("click", () => {
          const [mo, id] = b.dataset.jumpMsg.split("|");
          jumpToMessage(mo, id);
        })
      );
      const mb = $("#lkMoreBtn");
      if (mb) mb.addEventListener("click", () => { lf.limit += 150; paint(); });
    }

    $("#lkSearch").addEventListener("input", (e) => { lf.q = e.target.value.trim(); lf.limit = 120; paint(); });
    $("#lkDomain").addEventListener("change", (e) => { lf.domain = e.target.value; lf.limit = 120; paint(); });
    $("#lkTopic").addEventListener("change", (e) => { lf.topic = e.target.value; lf.limit = 120; paint(); });
    $("#lkMonth").addEventListener("change", (e) => { lf.month = e.target.value; lf.limit = 120; paint(); });
    paint();
  }

  /* ==================== GALLERY VIEW ==================== */
  async function renderGallery() {
    const root = $("#appRoot");
    root.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在加载 1,055 张群聊图片画廊…</p></div>`;
    const allMedia = await ensureMedia();
    const m = state.manifest;
    const gf = state.galleryFilter;

    root.innerHTML = `
      <div class="catalog-header">
        <div>
          <h1>群聊图片与截图画廊</h1>
          <p>完整归档 ${fmtNum(allMedia.length)} 张实战截图、架构图、数据面板与动态 GIF，支持键盘 ← / → 沉浸浏览并一键跳回原对话</p>
        </div>
      </div>

      <div class="filter-bar">
        <input id="galSearch" class="filter-input" type="search" placeholder="按相邻文字说明或分享人搜索图片…" value="${esc(gf.q)}" />
        <select id="galMonth" class="filter-select">
          <option value="all">全年月份</option>
          ${m.months.map((mo) => `<option value="${mo.key}" ${gf.month === mo.key ? "selected" : ""}>${esc(mo.full_label)} (${mo.images}张)</option>`).join("")}
        </select>
        <select id="galTopic" class="filter-select">
          <option value="all">全部主题</option>
          ${m.topics.map((tp) => `<option value="${tp.id}" ${gf.topic === tp.id ? "selected" : ""}>${esc(tp.label)}</option>`).join("")}
        </select>
        <span class="toolbar-count" id="galCount"></span>
      </div>

      <div id="galBox"></div>
    `;

    function paint() {
      const qLow = gf.q.toLowerCase();
      const filtered = allMedia.filter((im) => {
        if (gf.month !== "all" && im.month !== gf.month) return false;
        if (gf.topic !== "all" && !(im.tags || []).includes(gf.topic)) return false;
        if (qLow && !`${im.sender} ${im.caption} ${im.date}`.toLowerCase().includes(qLow)) return false;
        return true;
      });
      $("#galCount").innerHTML = `共 <strong>${fmtNum(filtered.length)}</strong> 张`;
      const slice = filtered.slice(0, gf.limit);
      $("#galBox").innerHTML = `
        <div class="gallery-grid">
          ${slice
            .map(
              (im, idx) => `<figure class="gallery-item" data-gal-idx="${idx}">
                <img src="${esc(im.thumb)}" width="${im.w}" height="${im.h}" loading="lazy" alt="${esc(im.caption || im.sender)}" />
                <figcaption class="gallery-meta">
                  <div class="gallery-meta-top">
                    <span>${esc(im.sender)}</span>
                    <span class="mono">${esc(im.date)}</span>
                  </div>
                  ${im.caption ? `<div class="gallery-cap">${esc(im.caption)}</div>` : ""}
                </figcaption>
              </figure>`
            )
            .join("")}
        </div>
        ${
          filtered.length > slice.length
            ? `<div class="load-more-wrap"><button id="galMoreBtn" class="btn-outline" type="button">再加载 120 张图片（剩余 ${filtered.length - slice.length} 张）</button></div>`
            : ""
        }
      `;
      $$("[data-gal-idx]", $("#galBox")).forEach((el) => {
        el.addEventListener("click", () => openLightbox(filtered, Number(el.dataset.galIdx)));
      });
      const mb = $("#galMoreBtn");
      if (mb) mb.addEventListener("click", () => { gf.limit += 120; paint(); });
    }

    $("#galSearch").addEventListener("input", (e) => { gf.q = e.target.value.trim(); gf.limit = 120; paint(); });
    $("#galMonth").addEventListener("change", (e) => { gf.month = e.target.value; gf.limit = 120; paint(); });
    $("#galTopic").addEventListener("change", (e) => { gf.topic = e.target.value; gf.limit = 120; paint(); });
    paint();
  }

  /* ==================== VIDEOS VIEW ==================== */
  async function renderVideos() {
    const root = $("#appRoot");
    root.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在加载 138 条视频号、直播与回放档案…</p></div>`;
    const allVids = await ensureVideos();
    const m = state.manifest;
    const vf = state.videosFilter;

    root.innerHTML = `
      <div class="catalog-header">
        <div>
          <h1>视频号、直播与会议回放</h1>
          <p>收录全年 ${fmtNum(allVids.length)} 条视频资产：92 条微信视频号/直播（100% 封面图已本地归档）、39 条外部视频/腾讯会议/飞书妙记回放及 7 条群内短视频索引</p>
        </div>
      </div>

      <div class="filter-bar">
        <input id="vidSearch" class="filter-input" type="search" placeholder="搜索视频标题、博主或会议主题…" value="${esc(vf.q)}" />
        <select id="vidSource" class="filter-select">
          <option value="all">全部来源</option>
          <option value="channel" ${vf.source === "channel" ? "selected" : ""}>微信视频号</option>
          <option value="live" ${vf.source === "live" ? "selected" : ""}>视频号直播</option>
          <option value="external_video" ${vf.source === "external_video" ? "selected" : ""}>外部视频 / 会议回放</option>
          <option value="chat_video" ${vf.source === "chat_video" ? "selected" : ""}>群聊短视频记录</option>
        </select>
        <select id="vidMonth" class="filter-select">
          <option value="all">全年月份</option>
          ${m.months.map((mo) => `<option value="${mo.key}" ${vf.month === mo.key ? "selected" : ""}>${esc(mo.full_label)}</option>`).join("")}
        </select>
        <span class="toolbar-count" id="vidCount"></span>
      </div>

      <div id="vidBox"></div>
    `;

    const badgeMap = {
      channel: ["视频号", ""],
      live: ["LIVE 直播", "live"],
      external_video: ["外部视频/回放", ""],
      chat_video: ["群短视频", ""],
    };

    function paint() {
      const qLow = vf.q.toLowerCase();
      const filtered = allVids.filter((v) => {
        if (vf.source !== "all" && v.source_type !== vf.source) return false;
        if (vf.month !== "all" && v.month !== vf.month) return false;
        if (qLow && !`${v.creator} ${v.title} ${v.sender}`.toLowerCase().includes(qLow)) return false;
        return true;
      });
      $("#vidCount").innerHTML = `共 <strong>${fmtNum(filtered.length)}</strong> 条`;
      $("#vidBox").innerHTML = `<div class="videos-grid">
        ${filtered
          .map((v) => {
            const [blbl, bcls] = badgeMap[v.source_type] || ["视频", ""];
            return `<article class="video-card">
              <div class="video-card-cover">
                ${
                  v.cover
                    ? `<img src="${esc(v.cover)}" loading="lazy" alt="${esc(v.title)}" />`
                    : `<div class="video-card-placeholder">${v.url ? `▶ ${esc(v.creator)}` : "🎬 群聊视频记录"}</div>`
                }
                <span class="video-badge-pill ${bcls}">${blbl}</span>
                ${v.duration ? `<span class="video-dur-pill">${fmtDur(v.duration)}</span>` : ""}
              </div>
              <div class="video-card-body">
                <div class="video-card-creator">@${esc(v.creator)}</div>
                <div class="video-card-title">${esc(v.title)}</div>
                <div class="video-card-foot">
                  <span class="mono">${esc(v.date)} · ${esc(v.sender)}</span>
                  <div style="display:flex;gap:6px">
                    <button class="chip" data-jump-msg="${v.month}|${v.id}" type="button">原对话</button>
                    ${v.url ? `<a class="chip active" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">观看 ↗</a>` : ""}
                  </div>
                </div>
              </div>
            </article>`;
          })
          .join("")}
      </div>`;
      $$("[data-jump-msg]", $("#vidBox")).forEach((b) =>
        b.addEventListener("click", () => {
          const [mo, id] = b.dataset.jumpMsg.split("|");
          jumpToMessage(mo, id);
        })
      );
    }

    $("#vidSearch").addEventListener("input", (e) => { vf.q = e.target.value.trim(); paint(); });
    $("#vidSource").addEventListener("change", (e) => { vf.source = e.target.value; paint(); });
    $("#vidMonth").addEventListener("change", (e) => { vf.month = e.target.value; paint(); });
    paint();
  }

  /* ==================== FILES VIEW ==================== */
  async function renderFiles() {
    const root = $("#appRoot");
    root.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在加载 56 份群文件档案…</p></div>`;
    const allFiles = await ensureFiles();
    const ff = state.filesFilter;

    root.innerHTML = `
      <div class="catalog-header">
        <div>
          <h1>文档与报告资料库</h1>
          <p>全年共分享 ${fmtNum(allFiles.length)} 份研究报告、PDF 手册、PPT 分享课件与 Markdown 纪要（其中 ${allFiles.filter((f) => f.available).length} 份已完整打包进本站支持直接下载 / 在线阅读）</p>
        </div>
      </div>

      <div class="filter-bar">
        <input id="flSearch" class="filter-input" type="search" placeholder="搜索文件名或分享人…" value="${esc(ff.q)}" />
        <label class="toggle-row">
          <input id="flOnlyAvail" type="checkbox" ${ff.onlyAvailable ? "checked" : ""} />
          <span>只看可直接下载的本地归档文件（${allFiles.filter((f) => f.available).length} 份）</span>
        </label>
        <span class="toolbar-count" id="flCount"></span>
      </div>

      <div id="flBox"></div>
    `;

    function paint() {
      const qLow = ff.q.toLowerCase();
      const filtered = allFiles.filter((f) => {
        if (ff.onlyAvailable && !f.available) return false;
        if (qLow && !`${f.name} ${f.sender} ${f.ext}`.toLowerCase().includes(qLow)) return false;
        return true;
      });
      $("#flCount").innerHTML = `共 <strong>${fmtNum(filtered.length)}</strong> 份`;
      $("#flBox").innerHTML = `<div class="files-grid">
        ${filtered
          .map(
            (f) => `<article class="file-card ${f.available ? "available" : ""}">
              <span class="file-ext-badge">${esc(f.ext || "DOC")}</span>
              <div class="file-card-body">
                <div class="file-card-name">${esc(f.name)}</div>
                <div class="file-card-meta">${esc(f.date)} · ${esc(f.sender)} · ${fmtSize(f.size)} ${f.available ? "· ✅ 可下载" : "· 仅索引"}</div>
                <div class="file-card-actions">
                  ${
                    f.available && f.ext === "md"
                      ? `<button class="btn-outline" data-read-md="${esc(f.url)}" data-md-title="${esc(f.name)}" type="button">在线阅读</button>`
                      : ""
                  }
                  ${f.available ? `<a class="btn-solid" href="${esc(f.url)}" target="_blank" download>下载原件</a>` : ""}
                  <button class="btn-outline" data-jump-msg="${f.month}|${f.id}" type="button">定位原对话</button>
                </div>
              </div>
            </article>`
          )
          .join("")}
      </div>`;

      $$("[data-jump-msg]", $("#flBox")).forEach((b) =>
        b.addEventListener("click", () => {
          const [mo, id] = b.dataset.jumpMsg.split("|");
          jumpToMessage(mo, id);
        })
      );
      bindMarkdownReaders($("#flBox"));
    }

    $("#flSearch").addEventListener("input", (e) => { ff.q = e.target.value.trim(); paint(); });
    $("#flOnlyAvail").addEventListener("change", (e) => { ff.onlyAvailable = e.target.checked; paint(); });
    paint();
  }

  /* ==================== GLOBAL SEARCH MODAL ==================== */
  async function openSearchModal() {
    $("#searchModal").classList.remove("hidden");
    const inp = $("#globalSearchInput");
    inp.focus();
    inp.select();
    await ensureSearchIndex();
    runGlobalSearch();
  }

  function closeSearchModal() {
    $("#searchModal").classList.add("hidden");
  }

  function runGlobalSearch() {
    if (!state.searchIndex) return;
    const q = $("#globalSearchInput").value.trim();
    const kind = state.search.kind;
    const resBox = $("#searchResults");
    const metaBox = $("#searchMeta");

    if (!q) {
      metaBox.textContent = `已就绪：可瞬时检索全年 ${fmtNum(state.searchIndex.length)} 条高信息密度记录（支持中英文、工具名、域名、人名）`;
      resBox.innerHTML = `<div style="padding:18px;color:var(--ink-3);font-size:13px">试试热门检索词：
        <div class="chip-wrap" style="margin-top:10px">
          ${["OpenClaw", "Seedance", "Claude", "Codex", "GEO", "出海", "GitHub", "飞书", "Manus", "Agent"].map((kw) => `<button class="chip" data-quick-kw="${kw}" type="button">${kw}</button>`).join("")}
        </div>
      </div>`;
      $$("[data-quick-kw]", resBox).forEach((b) =>
        b.addEventListener("click", () => {
          $("#globalSearchInput").value = b.dataset.quickKw;
          runGlobalSearch();
        })
      );
      return;
    }

    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [];
    for (const item of state.searchIndex) {
      if (kind !== "all" && item.k !== kind) continue;
      const hay = `${item.s} ${item.x} ${item.d}`.toLowerCase();
      if (terms.every((tm) => hay.includes(tm))) {
        hits.push(item);
        if (hits.length >= 120) break;
      }
    }

    metaBox.textContent = `找到 ${hits.length >= 120 ? "120+" : hits.length} 条匹配结果 · 点击任意结果直达原聊天上下文`;
    const reTerm = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    resBox.innerHTML = hits.length
      ? hits
          .map((h) => {
            const highlighted = esc(h.x).replace(reTerm, "<mark>$1</mark>");
            return `<div class="sr-item" data-sr-jump="${h.m}|${h.id}">
              <div class="sr-meta">
                <strong style="color:var(--ink)">${esc(h.s)}</strong>
                <span class="mono">${h.d} ${h.t}</span>
                <span class="tag-pill">${esc(KIND_LABELS[h.k] || h.k)}</span>
              </div>
              <div class="sr-text">${highlighted}</div>
            </div>`;
          })
          .join("")
      : `<div style="padding:28px;text-align:center;color:var(--ink-3)">未找到包含 “${esc(q)}” 的记录，请尝试更短的关键词。</div>`;

    $$("[data-sr-jump]", resBox).forEach((el) =>
      el.addEventListener("click", () => {
        const [mo, id] = el.dataset.srJump.split("|");
        jumpToMessage(mo, id);
      })
    );
  }

  /* ==================== LIGHTBOX ==================== */
  function openLightbox(list, index) {
    state.lightbox.list = list;
    state.lightbox.index = Math.max(0, Math.min(index, list.length - 1));
    $("#lightboxModal").classList.remove("hidden");
    paintLightbox();
  }

  function closeLightbox() {
    $("#lightboxModal").classList.add("hidden");
  }

  function paintLightbox() {
    const { list, index } = state.lightbox;
    const item = list[index];
    if (!item) return;
    $("#lbImg").src = item.full;
    $("#lbSender").textContent = item.sender;
    $("#lbDate").textContent = `${item.date} ${item.time || ""}`;
    $("#lbCaption").textContent = item.caption || "";
    $("#lbCounter").textContent = `${index + 1} / ${list.length}`;
    $("#lbDownload").href = item.full;
    $("#lbJumpBtn").onclick = () => jumpToMessage(item.month, item.id);
  }

  /* ==================== MARKDOWN READER ==================== */
  function bindMarkdownReaders(container) {
    $$("[data-read-md]", container).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const url = btn.dataset.readMd;
        const title = btn.dataset.mdTitle;
        $("#docModalTitle").textContent = title;
        $("#docModalMeta").textContent = "Markdown 文档在线全文预览";
        $("#docModalDownload").href = url;
        $("#docModalBody").textContent = "正在读取文档正文…";
        $("#docModal").classList.remove("hidden");
        try {
          const res = await fetch(url);
          $("#docModalBody").textContent = await res.text();
        } catch (err) {
          $("#docModalBody").textContent = `读取失败：${err.message}`;
        }
      });
    });
  }

  /* ==================== RENDER DISPATCH ==================== */
  async function renderCurrentView() {
    try {
      if (state.tab === "overview") renderOverview();
      else if (state.tab === "timeline") await renderTimeline();
      else if (state.tab === "links") await renderLinks();
      else if (state.tab === "gallery") await renderGallery();
      else if (state.tab === "videos") await renderVideos();
      else if (state.tab === "files") await renderFiles();
    } catch (err) {
      $("#appRoot").innerHTML = `<div class="panel" style="color:var(--accent)">渲染出错：${esc(err.message)}</div>`;
    }
  }

  /* ==================== BOOTSTRAP ==================== */
  async function boot() {
    initTheme();

    // Global nav listeners
    $$(".nav-tab").forEach((btn) => btn.addEventListener("click", () => navigateTo(btn.dataset.tab)));
    $$("[data-nav]").forEach((a) =>
      a.addEventListener("click", (e) => {
        e.preventDefault();
        navigateTo(a.dataset.nav);
      })
    );

    // Search modal listeners
    $("#openSearchBtn").addEventListener("click", openSearchModal);
    $("#closeSearchBtn").addEventListener("click", closeSearchModal);
    $("#searchModal").addEventListener("click", (e) => {
      if (e.target.id === "searchModal") closeSearchModal();
    });
    $("#globalSearchInput").addEventListener("input", runGlobalSearch);
    $$("[data-skind]", $("#searchKindBar")).forEach((chip) => {
      chip.addEventListener("click", () => {
        $$("[data-skind]", $("#searchKindBar")).forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        state.search.kind = chip.dataset.skind;
        runGlobalSearch();
      });
    });

    // Lightbox listeners
    $("#lbClose").addEventListener("click", closeLightbox);
    $("#lbPrev").addEventListener("click", () => {
      if (!state.lightbox.list.length) return;
      state.lightbox.index = (state.lightbox.index - 1 + state.lightbox.list.length) % state.lightbox.list.length;
      paintLightbox();
    });
    $("#lbNext").addEventListener("click", () => {
      if (!state.lightbox.list.length) return;
      state.lightbox.index = (state.lightbox.index + 1) % state.lightbox.list.length;
      paintLightbox();
    });
    $("#lightboxModal").addEventListener("click", (e) => {
      if (e.target.id === "lightboxModal" || e.target.classList.contains("lb-stage")) closeLightbox();
    });

    // Doc modal listeners
    $("#closeDocModal").addEventListener("click", () => $("#docModal").classList.add("hidden"));
    $("#docModal").addEventListener("click", (e) => {
      if (e.target.id === "docModal") $("#docModal").classList.add("hidden");
    });

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearchModal();
      } else if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
        e.preventDefault();
        openSearchModal();
      } else if (e.key === "Escape") {
        closeSearchModal();
        closeLightbox();
        $("#docModal").classList.add("hidden");
      } else if (!$("#lightboxModal").classList.contains("hidden")) {
        if (e.key === "ArrowLeft") $("#lbPrev").click();
        if (e.key === "ArrowRight") $("#lbNext").click();
      }
    });

    window.addEventListener("hashchange", () => {
      parseHash();
      renderCurrentView();
    });

    // Load manifest + editorial in parallel
    const [manifest, editorial] = await Promise.all([
      fetchJSON("data/manifest.json"),
      fetchJSON("data/editorial.json").catch(() => null),
    ]);
    state.manifest = manifest;
    state.editorial = editorial;
    for (const tp of manifest.topics || []) TOPIC_MAP[tp.id] = tp.label;

    $("#navCountMessages").textContent = fmtNum(manifest.totals.messages);
    $("#navCountLinks").textContent = fmtNum(manifest.totals.links);
    $("#navCountImages").textContent = fmtNum(manifest.totals.images);
    $("#navCountVideos").textContent = fmtNum(manifest.totals.videos);
    $("#navCountFiles").textContent = fmtNum(manifest.totals.files);
    $("#headerDateSpan").textContent = `${manifest.date_start.slice(0, 7).replace("-", ".")} — ${manifest.date_end.slice(0, 7).replace("-", ".")}`;

    parseHash();
    await renderCurrentView();
  }

  boot();
})();
