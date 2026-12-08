(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const cache = new Map();

  // Sommige sites (Reddit) geven een JS-challenge i.p.v. de pagina; probeer dan eerst een betere bron.
  function candidateUrls(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^(www|old|new|np|m|sh)\./, "");
      // Persberichten van de Europese Commissie: inhoud komt uit een API
      const ec = u.hostname === "ec.europa.eu" && u.pathname.match(/\/presscorner\/detail\/([a-z]{2})\/([a-z]+_\d+_\d+)/i);
      if (ec) return [
        `https://ec.europa.eu/commission/presscorner/api/documents?reference=${encodeURIComponent(ec[2].toUpperCase().replace(/_/g, "/"))}&language=${ec[1]}`,
        url
      ];
      if (host === "reddit.com" || host === "redd.it") {
        const m = u.pathname.match(/\/comments\/([a-z0-9]+)/i) || (host === "redd.it" && u.pathname.match(/^\/([a-z0-9]+)/i));
        if (m) return [
          `https://www.reddit.com/comments/${m[1]}/.json?raw_json=1`,
          `https://old.reddit.com/comments/${m[1]}/`,
          url
        ];
        return [u.origin + u.pathname];
      }
    } catch (e) { /* ongeldige url */ }
    return [url];
  }

  async function fetchPage(url) {
    try { return await api.runtime.sendMessage({ type: "fetchUrl", url }); }
    catch (e) { return { ok: false, error: "extensiefout" }; }
  }

  // canonieke link en artikeltitel, voor het herkennen van dubbele submits
  function pageInfo(page) {
    const info = { finalUrl: page && page.finalUrl };
    if (!page || !page.ok || !page.html || page.status >= 400) return info;
    try {
      const doc = new DOMParser().parseFromString(page.html, "text/html");
      const attr = (sel, a) => doc.querySelector(sel)?.getAttribute(a)?.trim();
      const base = page.finalUrl || undefined;
      const canon = attr('link[rel="canonical"]', "href") || attr('meta[property="og:url"]', "content");
      if (canon) { try { info.canonical = new URL(canon, base).href; } catch (e) {} }
      info.title = attr('meta[property="og:title"]', "content") || attr('meta[name="twitter:title"]', "content") || doc.title?.trim();
    } catch (e) { /* negeren */ }
    return info;
  }

  async function checkUrl(url) {
    if (cache.has(url)) return cache.get(url);
    let page = null, r = null, weak = null;
    const cands = candidateUrls(url);
    for (let i = 0; i < cands.length; i++) {
      const p = await fetchPage(cands[i]);
      if (!page || (p && p.ok)) page = p;
      r = p && p.ok ? detectPublishDate(p.html, [url, p.finalUrl]) : null;
      // een datum uit losse tekst is zwak: liever nog de volgende bron proberen
      if (r && /^tekst op pagina/.test(r.source) && i < cands.length - 1) { weak = weak || { r, p }; r = null; }
      if (r) { page = p; break; }
    }
    if (!r && weak) { r = weak.r; page = weak.p; }
    const info = pageInfo(page);
    if (!r) r = page && page.ok ? null : detectPublishDate("", [url]);
    const result = r
      ? { ok: true, date: r.date.toISOString(), source: r.source + (page && page.ok ? "" : " (pagina niet bereikbaar)"), finalUrl: page && page.finalUrl, ...info }
      : { ok: false, ...info, error: page && page.ok ? "geen datum gevonden" + (page.status >= 400 ? " (HTTP " + page.status + ")" : "") : (page && page.error) || "onbekend" };
    if (result.ok) cache.set(url, result);
    return result;
  }

  const DAY = 86400000;
  const CONCURRENCY = 4;
  let settings = { days: 2, auto: true, feed: true, filter: "all", sort: "page" };
  let running = false;
  let currentRows = [];

  const isInternal = (a) => {
    try { return /(^|\.)tweakers\.net$/i.test(new URL(a.href, location.href).hostname); }
    catch (e) { return true; }
  };
  const isHttp = (a) => /^https?:/i.test(a.href || "");

  // Zoek in een rij de link naar het bronartikel.
  function sourceLink(row) {
    const links = [...row.querySelectorAll("a[href]")].filter(isHttp);
    // 1. externe link (niet tweakers.net)
    const ext = links.find((a) => !isInternal(a));
    if (ext) return ext.href;
    // 2. link met een "link"-icoon (kan een redirect via tweakers zijn)
    const icon = links.find((a) => {
      const img = a.querySelector("img, i, span, svg");
      const txt = [a.title, a.className, img && (img.getAttribute("src") || ""), img && img.getAttribute("alt"), img && img.getAttribute("title"), img && img.className && String(img.className)].join(" ");
      return /link|bron|source|extern/i.test(txt);
    });
    return icon ? icon.href : null;
  }

  // Oorspronkelijke volgorde van Tweakers onthouden, ook nadat we de rijen hebben verplaatst.
  let nextIndex = 0;
  function findRows() {
    return [...document.querySelectorAll("tr")]
      .map((tr) => ({ tr, cb: tr.querySelector('input[type="checkbox"]') }))
      .filter((r) => r.cb && !r.tr.closest("thead") && !r.tr.querySelector("th"))
      .map((r) => {
        if (r.tr.dataset.scIndex == null) r.tr.dataset.scIndex = nextIndex++;
        return { ...r, url: sourceLink(r.tr), index: +r.tr.dataset.scIndex };
      })
      .sort((a, b) => a.index - b.index);
  }

  function titleCell(tr) {
    const cells = [...tr.cells];
    // breedste tekstcel = titel
    return cells.reduce((best, c) => (c.textContent.trim().length > (best ? best.textContent.trim().length : -1) ? c : best), null) || tr.lastElementChild;
  }

  function setStatus(tr, cls, text, tip) {
    let s = tr.querySelector(".sc-status:not(.sc-dup):not(.sc-feed)");
    if (!s) { s = document.createElement("span"); const dup = tr.querySelector(".sc-dup, .sc-feed"); dup ? dup.before(s) : titleCell(tr).appendChild(s); }
    s.className = "sc-status " + cls;
    s.textContent = text;
    s.title = tip || "";
  }

  const fmt = (d) => d.toLocaleDateString("nl-NL", { day: "2-digit", month: "2-digit", year: "numeric" });
  const daysOld = (d) => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    return Math.round((today - day) / DAY);
  };

  // ---- Dubbele submits ----
  const TRACKING = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ref|ref_src|ref_url|source|src|ocid|cmpid|cid|igshid|si|share|smid|taid|at_.*|_ga|_gl|js_challenge|jsc_.*|solution|output|outputtype|amp|s|feature)$/i;

  function normUrl(url) {
    try {
      const u = new URL(url);
      let host = u.hostname.toLowerCase().replace(/^(www\d?|m|mobile|amp|old|new|np)\./, "");
      let path = u.pathname.replace(/\/(amp|amp\.html)\/?$/i, "/").replace(/\/+$/, "").replace(/\.amp$/i, "");
      if (host === "reddit.com" || host === "redd.it") {
        const m = path.match(/\/comments\/([a-z0-9]+)/i) || (host === "redd.it" && path.match(/^\/([a-z0-9]+)/i));
        if (m) return "reddit:" + m[1].toLowerCase();
      }
      if (host === "youtu.be") return "youtube:" + path.slice(1);
      if (host === "youtube.com" && u.searchParams.get("v")) return "youtube:" + u.searchParams.get("v");
      const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
      return host + path.toLowerCase() + (params.length ? "?" + new URLSearchParams(params).toString() : "");
    } catch (e) { return url; }
  }

  function rowTitle(tr) {
    const c = titleCell(tr).cloneNode(true);
    c.querySelectorAll(".sc-status, .sc-dup, .sc-feed").forEach((e) => e.remove());
    return c.textContent.replace(/\s+/g, " ").trim();
  }

  const STOP = new Set("een het van voor met dit dat die deze nog niet ook naar over door bij uit als aan zijn wordt worden heeft hebben kan zal zou wil gaat meer the and for with from that this will has have are was its into new nieuwe".split(" "));
  const ROMAN = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };
  const SYN = { executable: "exe", executables: "exe", exes: "exe", playstation: "ps", ps5: "ps5", "6s": "6s" };
  // Woorden voor een hack of datalek tellen als hetzelfde woord ("Solvari ook gehackt" = "Datalek Solvari").
  const INCIDENT = /^((ge)?hack(s|t|ed|er|ers)?|hackaanval(len)?|.*datalek(ken)?|cyber(aanval(len)?|incident(en)?|attack(s)?|criminelen)|ransomware(aanval(len)?)?|(data)?(inbraak|inbreuk|breach(es)?)|(uit)?gelekt|leak(ed|s)?|(beveiligings|security)incident(en)?)$/;
  // Gewone woorden waarmee een titel vaak begint: met hoofdletter, maar geen naam.
  const COMMON_START = new Set(("de het een hoe waarom wat wie waar wanneer welke nieuwe nieuw grote groot kleine eerste laatste " +
    "meer minder veel steeds bijna ook nog geen alle onderzoek onderzoekers hackers gebruikers klanten bedrijven overheid " +
    "rechter rechtbank kabinet politie experts studie gerucht update review preview video podcast column analyse interview " +
    "the a an how why what who when where new first last more most report study rumor rumour hackers users researchers " +
    "officiele officieel eindelijk opnieuw weer zo dit deze die dat er is zijn wordt komt gaat krijgt brengt toont " +
    "verloren originele populaire bekende oude europese amerikaanse chinese nederlandse belgische duitse britse japanse " +
    "iets niets niemand iedereen nu hier daar al toch maar alleen enkel mogelijk waarschijnlijk volgens na voor met in op bij " +
    "van uit over tegen door om tot zonder kort gratis goedkope dure snelle eigen echte valse ruim half dubbel twee drie vier " +
    "vijf tien honderden duizenden miljoenen kabinet ministerie gemeente deal korting aanbieding tip vraag waarschuwing " +
    "is are this that these there here now just still only after before with in on at for from over against without " +
    "free cheap big small major huge two three").split(" "));
  // Overheden en instanties, ook als ze als gewoon woord geschreven zijn.
  const INSTITUTIONS = new Set(("belastingdienst rijksoverheid overheid kabinet ministerie politie gemeente provincie " +
    "commissie parlement tweede kamer rechter rechtbank toezichthouder autoriteit consumentenbond ncsc acm afm rdw uwv duo " +
    "svb cbs knmi rivm defensie justitie europol interpol pentagon congres senaat").split(" ").map((w) => w.length > 4 ? w.replace(/(ing|en|es|s|e)$/, "") : w));

  // Woorden uit een titel; .strong bevat de "kenmerkende" woorden: namen, afkortingen, getallen.
  function words(t) {
    const set = new Set();
    set.strong = new Set();
    const raw = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
    raw.forEach((orig, i) => {
      let w = orig.toLowerCase();
      if (ROMAN[w] && orig === orig.toUpperCase()) w = ROMAN[w];
      w = SYN[w] || w;
      if (INCIDENT.test(w)) w = "hack";
      if (!((w.length >= 3 || /^\d+$/.test(w) || /^[A-Z0-9]{2,}$/.test(orig)) && !STOP.has(w))) return;
      w = stem(w);
      set.add(w);
      const strong = /\d/.test(w) || /^[A-Z0-9]{2,}$/.test(orig) || /[a-z][A-Z]/.test(orig) || INSTITUTIONS.has(w) ||
        (/^[A-Z]/.test(orig) && (i > 0 || !COMMON_START.has(orig.toLowerCase())));
      if (strong) set.strong.add(w);
    });
    return set;
  }
  function stem(w) {
    if (/^\d+$/.test(w) || w.length <= 4) return w;
    // Nederlandse voltooide deelwoorden: (uit)gelekt -> lekt, gestolen -> stolen
    if (w.length >= 7) w = w.replace(/^(uitge|opge|aange|ge)/, "");
    return w.replace(/(ing|en|es|s|e)$/, "");
  }
  // true als twee titels over hetzelfde lijken te gaan
  function similar(a, b) {
    if (!a || !b || !a.size || !b.size) return false;
    const shared = [...a].filter((w) => b.has(w));
    const inter = shared.length;
    // exact dezelfde woorden (bv. twee keer "Todoist beveiligingsincident")
    if (inter === a.size && inter === b.size) return true;
    if (a.size < 2 || b.size < 2) return false;
    const jaccard = inter / (a.size + b.size - inter);
    const overlap = inter / Math.min(a.size, b.size);
    // dezelfde kenmerkende namen/getallen (bv. "Cyberleek", "GTA", "6") en een flink deel van de korte titel
    const strong = shared.filter((w) => a.strong.has(w) || b.strong.has(w)).length;
    if ((jaccard >= 0.4 && (inter >= 3 || strong >= 1)) || (inter >= 3 && overlap >= 0.5)) return true;
    // twee gedeelde woorden waarvan minstens één een naam van een bedrijf of overheid is
    if (inter >= 2 && strong >= 1) return true;
    // korte titel die helemaal in de andere zit
    if (inter >= 2 && overlap === 1 && (jaccard >= 0.5 || strong >= 1)) return true;
    return strong >= 3 || (strong >= 2 && inter >= 3 && overlap >= 0.35);
  }

  // ---- Wanneer is een tip ingestuurd? ----
  const MONTHS = { jan: 0, feb: 1, mrt: 2, maa: 2, mar: 2, apr: 3, mei: 4, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, dec: 11 };
  function parseSubmitTime(text) {
    const t = text.toLowerCase().replace(/\s+/g, " ");
    const now = new Date();
    const hm = (m, i) => [m[i] ? +m[i] : 0, m[i + 1] ? +m[i + 1] : 0];
    const fix = (d) => (d > now.getTime() + DAY ? new Date(d).setFullYear(new Date(d).getFullYear() - 1) : d);
    let m = t.match(/(\d{4})-(\d{2})-(\d{2})[t ](\d{1,2}):(\d{2})/);
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime();
    m = t.match(/\b(vandaag|gisteren|eergisteren)\b(?:[^0-9]{0,5}(\d{1,2})[:.](\d{2}))?/);
    if (m) { const d = new Date(); d.setDate(d.getDate() - { vandaag: 0, gisteren: 1, eergisteren: 2 }[m[1]]); d.setHours(...hm(m, 2), 0, 0); return d.getTime(); }
    m = t.match(/\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b(?:[^0-9]{0,5}(\d{1,2})[:.](\d{2}))?/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && (m[3] || m[4])) {
      const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
      const d = new Date(y, m[2] - 1, +m[1], ...hm(m, 4)).getTime();
      return m[3] ? d : fix(d);
    }
    m = t.match(/\b(\d{1,2}) ([a-z]{3})[a-z]*\.?(?: (\d{4}))?(?:[^0-9]{0,5}(\d{1,2})[:.](\d{2}))?/);
    if (m && m[2] in MONTHS) {
      const d = new Date(m[3] ? +m[3] : now.getFullYear(), MONTHS[m[2]], +m[1], ...hm(m, 4)).getTime();
      return m[3] ? d : fix(d);
    }
    return null;
  }
  function submitTime(r) {
    if (r.submitted !== undefined) return r.submitted;
    let found = null;
    const tc = titleCell(r.tr);
    const el = r.tr.querySelector("time[datetime], [data-timestamp], [data-time], [data-date]");
    if (el) {
      const v = el.getAttribute("datetime") || el.getAttribute("data-timestamp") || el.getAttribute("data-time") || el.getAttribute("data-date");
      const d = /^\d{9,13}$/.test(v) ? +v * (v.length <= 10 ? 1000 : 1) : Date.parse(v);
      if (!isNaN(d)) found = d;
    }
    for (const c of r.tr.cells) {
      if (found != null) break;
      if (c === tc) continue;
      found = parseSubmitTime(c.textContent) ?? (c.title ? parseSubmitTime(c.title) : null);
    }
    return (r.submitted = found);
  }
  // Oudste submit eerst. Zonder leesbare submittijd: Tweakers zet de nieuwste bovenaan.
  function chronological(rows) {
    const known = rows.every((r) => submitTime(r) != null);
    return rows.slice().sort((a, b) => known ? submitTime(a) - submitTime(b) || b.index - a.index : b.index - a.index);
  }

  // Een rij is "niet eerste" als een eerder ingestuurde rij hetzelfde tipt.
  function markDuplicates(rows) {
    let n = 0;
    rows.forEach((r) => { r.group = null; });
    rows = chronological(rows);
    rows.forEach((r, i) => {
      r.tr.querySelector(".sc-dup")?.remove();
      if (!r.title) r.title = rowTitle(r.tr);
      const info = r.info || {};
      r.keys = new Set([r.url, info.finalUrl, info.canonical].filter(Boolean).map(normUrl));
      r.titles = [words(r.title), info.title && words(info.title)].filter(Boolean);
      let first = null, why = "";
      for (let j = 0; j < i && !first; j++) {
        const o = rows[j];
        if ([...r.keys].some((k) => o.keys.has(k))) { first = o; why = "zelfde artikel"; }
        else if (r.titles.some((a) => o.titles.some((b) => similar(a, b)))) { first = o; why = "bijna dezelfde titel"; }
      }
      if (!first) return;
      if (!first.group) first.group = [first];
      r.group = first.group;
      r.group.push(r);
      const s = document.createElement("span");
      s.className = "sc-status sc-dup";
      s.textContent = "niet eerste submit";
      s.title = `${why} als eerdere submit:\n${first.title}`;
      titleCell(r.tr).appendChild(s);
    });
    return n;
  }

  // ---- Groepen op bedrijfsnaam ----
  const NOT_NAMES = new Set(("januari februari maart april mei juni juli augustus september oktober november december " +
    "maandag dinsdag woensdag donderdag vrijdag zaterdag zondag nederland belgie europa europese amerika amerikaanse " +
    "china chinese nederlandse duitse britse eu vs usa").split(" "));
  // namen (bedrijven, producten, instanties) uit een titel
  function names(title) {
    const out = new Set();
    title.normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).forEach((orig, i) => {
      const w = orig.toLowerCase();
      if (w.length < 3 || /\d/.test(w) || STOP.has(w) || NOT_NAMES.has(w) || COMMON_START.has(w) || INCIDENT.test(w)) return;
      const isName = /^[A-Z0-9]{2,}$/.test(orig) || /[a-z][A-Z]/.test(orig) || (/^[A-Z]/.test(orig) && i > 0) ||
        (/^[A-Z]/.test(orig) && i === 0) || INSTITUTIONS.has(stem(w));
      if (isName) out.add(stem(w));
    });
    return out;
  }

  // Clusters: dubbele submits plus tips met dezelfde naam. Label met de gedeelde naam.
  function clusterRows(rows) {
    const parent = new Map(rows.map((r) => [r, r]));
    const find = (r) => { while (parent.get(r) !== r) r = parent.get(r); return r; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(b, a); };
    rows.forEach((r) => { if (r.group) union(r.group[0], r); });
    const byName = new Map();
    rows.forEach((r) => {
      r.names = names(r.title);
      if (r.info && r.info.title) names(r.info.title).forEach((n) => r.names.add(n));
      r.names.forEach((n) => { if (!byName.has(n)) byName.set(n, []); byName.get(n).push(r); });
    });
    byName.forEach((list) => { if (list.length > 1 && list.length <= Math.max(3, rows.length / 3)) list.slice(1).forEach((o) => union(list[0], o)); });
    const clusters = new Map();
    rows.forEach((r) => { const k = find(r); if (!clusters.has(k)) clusters.set(k, []); clusters.get(k).push(r); });
    rows.forEach((r) => { r.cluster = clusters.get(find(r)); });
    rows.forEach((r) => {
      r.tr.querySelector(".sc-group")?.remove();
      const c = r.cluster;
      if (c.length < 2) { r.clusterName = null; return; }
      if (!c.label) {
        // naam die in de meeste tips van het cluster voorkomt
        const count = new Map();
        c.forEach((o) => o.names.forEach((n) => count.set(n, (count.get(n) || 0) + 1)));
        const best = [...count].sort((a, b) => b[1] - a[1])[0];
        const pick = best && best[1] > 1 ? best[0] : null;
        let label = "zelfde onderwerp";
        if (pick) {
          const m = (c[0].title + " " + c.map((o) => o.title).join(" ")).match(new RegExp("\\b(" + pick + "\\w*)", "i"));
          label = m ? m[1] : pick;
        }
        c.label = label;
      }
      const tag = document.createElement("span");
      tag.className = "sc-status sc-group";
      tag.textContent = `${c.label} · ${c.length} tips`;
      tag.title = `${c.length} tips over hetzelfde:\n` + c.map((o) => "• " + o.title).join("\n");
      titleCell(r.tr).appendChild(tag);
    });
  }

  // ---- Wat is waarschijnlijk een goede tip? ----
  // Interne score, wordt niet getoond.
  function score(r) {
    const dupGroup = r.group ? r.group.length : 1;
    const related = r.cluster.length - dupGroup;
    let s = 2 * (dupGroup - 1) + Math.min(related, 3);
    if (r.age != null) s += r.age >= settings.days ? -3 - Math.min(r.age - settings.days, 3) : 3 - r.age;
    if (r.feedHit) s -= 6;
    if (!r.url) s -= 1;
    return s;
  }
  function rateRows(rows) {
    clusterRows(rows);
    // per groep dubbele submits telt alleen de eerste submit als tip
    rows.forEach((r) => {
      r.score = score(r);
      r.good = r.score >= 3 && !(r.group && r.group[0] !== r);
      r.tr.classList.toggle("sc-good", r.good);
      r.tr.querySelector(".sc-goodtag")?.remove();
      if (r.good) {
        const t = document.createElement("span");
        t.className = "sc-status sc-goodtag";
        t.textContent = "goede tip";
        titleCell(r.tr).insertBefore(t, titleCell(r.tr).querySelector(".sc-status"));
      }
    });
  }
  function setChecked(r, on) {
    if (r.cb.checked === on) return false;
    r.cb.checked = on;
    r.cb.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  // goede tips aanvinken; eerder door ons aangevinkte tips die niet meer goed zijn weer uitvinken
  function tickGood(rows) {
    let n = 0;
    rows.forEach((r) => {
      if (r.good) { if (setChecked(r, true)) { r.tr.dataset.scTicked = "1"; } n++; }
      else if (r.tr.dataset.scTicked) { setChecked(r, false); delete r.tr.dataset.scTicked; }
    });
    return n;
  }
  function tickWeak() {
    currentRows.forEach((r) => { setChecked(r, !r.good); delete r.tr.dataset.scTicked; });
    applyView();
  }

  // ---- Filter en sortering ----
  const isDoubt = (r) => !!r.tr.querySelector(".sc-unknown, .sc-dup, .sc-feed");
  function applyView() {
    const rows = currentRows;
    if (!rows.length) return;
    // sorteren
    const time = (r) => (r.info && r.info.ok ? new Date(r.info.date).getTime() : null);
    let order = rows.slice().sort((a, b) => a.index - b.index);
    if (settings.sort === "oldest" || settings.sort === "newest") {
      const dir = settings.sort === "oldest" ? 1 : -1;
      order.sort((a, b) => {
        const ta = time(a), tb = time(b);
        if (ta == null || tb == null) return (ta == null) - (tb == null) || a.index - b.index;
        return (ta - tb) * dir || a.index - b.index;
      });
    } else if (settings.sort === "group") {
      const key = (r) => (r.cluster ? Math.min(...r.cluster.map((o) => o.index)) : r.index);
      order.sort((a, b) => key(a) - key(b) || a.index - b.index);
    } else if (settings.sort === "best") {
      order.sort((a, b) => (b.good - a.good) || ((b.score ?? 0) - (a.score ?? 0)) || a.index - b.index);
    }
    order.forEach((r) => r.tr.parentNode && r.tr.parentNode.appendChild(r.tr));
    // filteren
    let hidden = 0;
    rows.forEach((r) => {
      const show = settings.filter === "unchecked" ? !r.cb.checked
        : settings.filter === "doubt" ? isDoubt(r)
        : settings.filter === "group" ? !!(r.cluster && r.cluster.length > 1)
        : settings.filter === "good" ? !!r.good
        : settings.filter === "weak" ? !r.good
        : true;
      r.tr.classList.toggle("sc-hidden", !show);
      if (!show) hidden++;
    });
    const h = document.querySelector(".sc-hidden-count");
    if (h) h.textContent = hidden ? `${hidden} verborgen` : "";
  }

  // ---- Staat het al op Tweakers? (vergelijking met de RSS-feed) ----
  const FEED_URL = "https://tweakers.net/feeds/mixed.xml";
  let feedPromise = null;
  function loadFeed() {
    if (!feedPromise) feedPromise = (async () => {
      const page = await fetchPage(FEED_URL + "?_=" + Date.now());
      if (!page || !page.ok || !page.html) return [];
      const xml = new DOMParser().parseFromString(page.html, "text/xml");
      return [...xml.querySelectorAll("item, entry")].map((it) => {
        const txt = (sel) => it.querySelector(sel)?.textContent?.trim() || "";
        const link = txt("link") || it.querySelector("link")?.getAttribute("href") || txt("guid");
        const descHtml = txt("description") || txt("summary") || txt("content");
        const desc = new DOMParser().parseFromString(descHtml, "text/html");
        const hrefs = [...desc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).filter((h) => /^https?:/i.test(h));
        const title = txt("title");
        return { title, link, words: words(title), keys: new Set(hrefs.filter((h) => !/tweakers\.net/i.test(h)).map(normUrl)), date: txt("pubDate") || txt("published") };
      }).filter((f) => f.title);
    })().catch(() => []);
    return feedPromise;
  }

  async function markFeed(rows) {
    if (!settings.feed) return 0;
    const feed = await loadFeed();
    let n = 0;
    for (const r of rows) {
      r.tr.querySelector(".sc-feed")?.remove();
      if (!r.keys) continue;
      let hit = null, why = "";
      for (const f of feed) {
        if ([...r.keys].some((k) => f.keys.has(k))) { hit = f; why = "zelfde bron"; break; }
        if (r.titles.some((a) => similar(a, f.words))) { hit = f; why = "lijkt op"; break; }
      }
      r.feedHit = !!hit;
      if (!hit) continue;
      const a = document.createElement("a");
      a.className = "sc-status sc-feed";
      a.textContent = "mogelijk al op Tweakers";
      a.href = hit.link;
      a.target = "_blank";
      a.rel = "noopener";
      a.title = `${why} Tweakers-artikel:\n${hit.title}${hit.date ? "\n" + hit.date : ""}`;
      titleCell(r.tr).appendChild(a);
    }
    return n;
  }

  async function run() {
    if (running) return;
    running = true;
    const rows = findRows();
    currentRows.forEach((r) => r.tr.classList.remove("sc-hidden"));
    currentRows = rows;
    const counter = document.querySelector(".sc-count");
    let done = 0, unknown = 0;
    feedPromise = null; // feed opnieuw ophalen bij elke controle
    let good = 0;
    markDuplicates(rows);
    await markFeed(rows);
    const update = () => { counter && (counter.textContent = `${done}/${rows.length} gecontroleerd · ${unknown} onbekend` + (done === rows.length ? ` · ${good} goede tips` : "")); if (settings.filter !== "all") applyView(); };
    update();

    const queue = rows.slice();
    const worker = async () => {
      while (queue.length) {
        const r = queue.shift();
        if (!r.url) { setStatus(r.tr, "sc-unknown", "geen bronlink gevonden"); unknown++; done++; update(); continue; }
        setStatus(r.tr, "sc-busy", "bezig…", r.url);
        let res;
        try { res = await checkUrl(r.url); }
        catch (e) { res = { ok: false, error: "fout bij uitlezen" }; }
        r.info = res;
        if (res && res.ok) {
          const d = new Date(res.date);
          const age = daysOld(d);
          const old = age >= settings.days;
          r.age = age;
          setStatus(r.tr, old ? "sc-old" : "sc-new", `${fmt(d)} · ${age} d${old ? " · oud" : ""}`, `${res.source}\n${res.finalUrl || r.url}`);
        } else {
          setStatus(r.tr, "sc-unknown", "datum onbekend", `${(res && res.error) || "onbekend"}\n${r.url}`);
          unknown++;
        }
        done++; update();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    // nogmaals, nu met de echte artikellinks en -titels
    markDuplicates(rows);
    await markFeed(rows);
    rateRows(rows);
    good = tickGood(rows);
    update();
    applyView();
    running = false;
  }

  function panel() {
    const table = document.querySelector("table input[type=checkbox]")?.closest("table");
    if (!table) return;
    const p = document.createElement("div");
    p.className = "sc-panel";
    p.innerHTML = `<strong>Submitchecker</strong>
      <label title="Oudere artikelen tellen als minder goede tip">Oud vanaf <input type="number" min="0" class="sc-days"> dagen</label>
      <label><input type="checkbox" class="sc-auto"> automatisch bij laden</label>
      <label title="Vergelijk met de Tweakers-feed: tips die er al lijken te staan zijn minder goed"><input type="checkbox" class="sc-feed-opt"> check Tweakers-feed</label>
      <button type="button" class="sc-run">Nu controleren</button>
      <button type="button" class="sc-weak" title="Vinkt alle tips aan die niet als goede tip gemarkeerd zijn, en vinkt de goede tips uit, zodat je ze in één keer kunt verwijderen">Vink alle minder goede tips aan</button>
      <label>Toon <select class="sc-filter">
        <option value="all">alles</option>
        <option value="unchecked">niet aangevinkt</option>
        <option value="good">goede tips</option>
        <option value="weak">minder goede tips</option>
        <option value="doubt">twijfelgevallen</option>
        <option value="group">groepen</option>
      </select></label>
      <label>Volgorde <select class="sc-sort">
        <option value="page">zoals Tweakers</option>
        <option value="best">goede tips eerst</option>
        <option value="oldest">oudste artikel eerst</option>
        <option value="newest">nieuwste artikel eerst</option>
        <option value="group">groepen bij elkaar</option>
      </select></label>
      <span class="sc-count"></span>
      <span class="sc-hidden-count"></span>`;
    table.parentNode.insertBefore(p, table);
    const days = p.querySelector(".sc-days"), auto = p.querySelector(".sc-auto"), feedOpt = p.querySelector(".sc-feed-opt");
    const filter = p.querySelector(".sc-filter"), sort = p.querySelector(".sc-sort");
    filter.title = "Twijfelgevallen: datum onbekend, geen bronlink, niet eerste submit of mogelijk al op Tweakers";
    days.value = settings.days; auto.checked = settings.auto; feedOpt.checked = settings.feed !== false;
    filter.value = settings.filter || "all"; sort.value = settings.sort || "page";
    const save = () => {
      settings = { days: Math.max(0, parseInt(days.value, 10) || 0), auto: auto.checked, feed: feedOpt.checked, filter: filter.value, sort: sort.value };
      api.storage.local.set({ settings }).catch(() => {});
    };
    days.addEventListener("change", save);
    auto.addEventListener("change", save);
    feedOpt.addEventListener("change", save);
    [filter, sort].forEach((el) => el.addEventListener("change", () => { save(); applyView(); }));
    // na zelf (uit)vinken het filter bijwerken
    table.addEventListener("change", (e) => {
      if (e.isTrusted && e.target.matches('input[type="checkbox"]') && settings.filter === "unchecked") setTimeout(applyView, 400);
    });
    p.querySelector(".sc-run").addEventListener("click", (e) => { e.preventDefault(); run(); });
    p.querySelector(".sc-weak").addEventListener("click", (e) => { e.preventDefault(); if (!running) tickWeak(); });
  }

  (async () => {
    try { const s = await api.storage.local.get("settings"); if (s.settings) settings = { ...settings, ...s.settings }; } catch (e) {}
    panel();
    if (settings.auto) run();
  })();
})();
