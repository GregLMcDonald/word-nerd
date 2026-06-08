/* =========================================================================
   Word Nerd — app.js  (vanilla JS, no dependencies)

   Responsibilities:
     - Theme toggle (persisted, defaults to OS preference)
     - Service worker registration (relative scope for GitHub Pages subpath)
     - Load dictionary.json once, build an in-memory search index
     - Tiered, ranked, debounced search (exact > prefix > substring > fuzzy)
     - Definition rendering + "Add to flashcards"
     - Flashcards (localStorage) + SM-2 spaced-repetition review
     - Hash-based routing between Search / Flashcards / Review views
   ========================================================================= */

"use strict";

(function () {
  // ----- Small DOM helpers ------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /** Create an element with optional props and children. */
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k in node) node[k] = v;
      else node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null) continue;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return node;
  }

  const MS_PER_DAY = 86400000;
  const AGAIN_DELAY_MS = 60 * 1000; // "Again" reappears ~1 minute later

  // =======================================================================
  // Theme
  // =======================================================================
  const themeMeta = $('meta[name="theme-color"]');
  const themeToggle = $("#theme-toggle");
  const THEME_COLORS = { light: "#f4f6fb", dark: "#131c31" };

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const isDark = theme === "dark";
    themeToggle.setAttribute("aria-pressed", String(isDark));
    const target = isDark ? "light" : "dark";
    themeToggle.setAttribute("aria-label", `Switch to ${target} theme`);
    if (themeMeta) themeMeta.setAttribute("content", THEME_COLORS[theme]);
  }

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") || "light";
  }

  // The inline <head> script already set the initial theme; sync the button.
  applyTheme(currentTheme());

  themeToggle.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem("wordnerd.theme", next);
    } catch (e) {
      /* storage may be blocked; the theme still applies for this session */
    }
  });

  // =======================================================================
  // Service worker (relative path => scopes to the project subpath)
  // =======================================================================
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch((err) => {
        console.warn("Service worker registration failed:", err);
      });
    });
  }

  // =======================================================================
  // Flashcard store (localStorage)
  // =======================================================================
  const CARDS_KEY = "wordnerd.cards";

  /** @type {Object<string, Card>} keyed by lowercased word */
  let cards = loadCards();

  function loadCards() {
    try {
      const raw = localStorage.getItem(CARDS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      console.warn("Could not read flashcards:", e);
      return {};
    }
  }

  function saveCards() {
    try {
      localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
    } catch (e) {
      console.warn("Could not save flashcards:", e);
    }
  }

  const cardKey = (word) => word.toLowerCase();
  const hasCard = (word) => Object.prototype.hasOwnProperty.call(cards, cardKey(word));

  /** Add a card from a dictionary entry (snapshots its definitions). */
  function addCard(entry) {
    const key = cardKey(entry.w);
    if (cards[key]) return false;
    cards[key] = {
      word: entry.w,
      wordset_id: entry.id || null,
      defs: entry.m.map((m) => ({ def: m.def, pos: m.pos || null })),
      srs: { ease: 2.5, interval: 0, reps: 0, due: Date.now(), lapses: 0 },
    };
    saveCards();
    refreshDueBadge();
    return true;
  }

  function removeCard(word) {
    delete cards[cardKey(word)];
    saveCards();
    refreshDueBadge();
  }

  function dueCards(now = Date.now()) {
    return Object.values(cards)
      .filter((c) => c.srs.due <= now)
      .sort((a, b) => a.srs.due - b.srs.due);
  }

  /**
   * SM-2 update. q maps: Again=2, Hard=3, Good=4, Easy=5.
   * Mutates and persists the card; returns it.
   */
  function rateCard(card, q) {
    const srs = card.srs;
    const now = Date.now();

    if (q < 3) {
      // Lapse: reset repetitions, short interval, re-queue this session.
      srs.reps = 0;
      srs.interval = 1;
      srs.lapses += 1;
    } else {
      srs.reps += 1;
      if (srs.reps === 1) srs.interval = 1;
      else if (srs.reps === 2) srs.interval = 6;
      else srs.interval = Math.round(srs.interval * srs.ease);

      // Small Hard / Easy interval modifiers.
      if (q === 3) srs.interval = Math.max(1, Math.round(srs.interval * 1.2));
      else if (q === 5) srs.interval = Math.round(srs.interval * 1.3);
    }

    // Ease update applies on every rating (standard SM-2).
    srs.ease = Math.max(
      1.3,
      srs.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    );

    srs.due = q < 3 ? now + AGAIN_DELAY_MS : now + srs.interval * MS_PER_DAY;

    saveCards();
    return card;
  }

  // =======================================================================
  // Dictionary load + search index
  // =======================================================================
  /** @type {Array<{w:string,id?:string,m:Array<{def:string,pos?:string,id?:string}>}>} */
  let DICT = [];
  /** Lowercased words, index-aligned with DICT, for fast matching. */
  let WORDS_LC = [];

  const loadingEl = $("#loading");

  async function loadDictionary() {
    try {
      const res = await fetch("data/dictionary.json");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DICT = await res.json();
      WORDS_LC = DICT.map((e) => e.w.toLowerCase());
      loadingEl.hidden = true;
      onReady();
    } catch (err) {
      loadingEl.textContent =
        "Could not load the dictionary. If this is your first visit, check your connection and reload.";
      console.error(err);
    }
  }

  // ----- Search engine ----------------------------------------------------
  const RESULT_CAP = 50;
  const FUZZY_TRIGGER = 5; // run fuzzy only when higher tiers yield fewer than this
  const FUZZY_MIN_LEN = 3;
  const FUZZY_MAX_DIST = 2;

  /**
   * Bounded Levenshtein distance with early exit at `max`.
   * Returns a number > max if the distance exceeds the bound.
   */
  function boundedLevenshtein(a, b, max) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;

    let prev = new Array(lb + 1);
    let curr = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;

    for (let i = 1; i <= la; i++) {
      curr[0] = i;
      let rowMin = curr[0];
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= lb; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        if (curr[j] < rowMin) rowMin = curr[j];
      }
      if (rowMin > max) return max + 1; // whole row exceeded the bound
      [prev, curr] = [curr, prev];
    }
    return prev[lb];
  }

  /**
   * Returns ranked match objects: { index, tier }.
   * tier: 0 exact, 1 prefix, 2 substring, 3 fuzzy (lower = better).
   */
  function search(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const exact = [];
    const prefix = [];
    const substring = [];
    const seen = new Set();

    for (let i = 0; i < WORDS_LC.length; i++) {
      const w = WORDS_LC[i];
      if (w === q) {
        exact.push(i);
        seen.add(i);
      } else if (w.startsWith(q)) {
        prefix.push(i);
        seen.add(i);
      } else if (w.includes(q)) {
        substring.push(i);
        seen.add(i);
      }
      if (exact.length + prefix.length >= RESULT_CAP * 3) break; // plenty already
    }

    // Prefer shorter words (closer in length to the query) within prefix matches.
    prefix.sort((a, b) => WORDS_LC[a].length - WORDS_LC[b].length || (WORDS_LC[a] < WORDS_LC[b] ? -1 : 1));
    substring.sort((a, b) => (WORDS_LC[a] < WORDS_LC[b] ? -1 : 1));

    let results = [
      ...exact.map((index) => ({ index, tier: 0 })),
      ...prefix.map((index) => ({ index, tier: 1 })),
      ...substring.map((index) => ({ index, tier: 2 })),
    ];

    // Light fuzzy fallback only when higher tiers are sparse (typo tolerance).
    if (results.length < FUZZY_TRIGGER && q.length >= FUZZY_MIN_LEN) {
      const fuzzy = [];
      for (let i = 0; i < WORDS_LC.length; i++) {
        if (seen.has(i)) continue;
        const w = WORDS_LC[i];
        if (Math.abs(w.length - q.length) > FUZZY_MAX_DIST) continue;
        const d = boundedLevenshtein(q, w, FUZZY_MAX_DIST);
        if (d <= FUZZY_MAX_DIST) fuzzy.push({ index: i, dist: d });
      }
      fuzzy.sort((a, b) => a.dist - b.dist || WORDS_LC[a.index].length - WORDS_LC[b.index].length);
      results = results.concat(fuzzy.map((f) => ({ index: f.index, tier: 3 })));
    }

    return results.slice(0, RESULT_CAP);
  }

  // =======================================================================
  // Rendering: definitions
  // =======================================================================
  const TIER_LABELS = ["exact", "prefix", "contains", "≈ fuzzy"];

  const searchInput = $("#search-input");
  const searchForm = $("#search-form");
  const resultStatus = $("#result-status");
  const definitionEl = $("#definition");
  const matchListEl = $("#match-list");

  /** Build the definition <article> content for a dictionary entry. */
  function renderDefinition(entry) {
    definitionEl.replaceChildren();

    const heading = el("h2", { class: "definition__word", text: entry.w, tabindex: "-1" });
    definitionEl.appendChild(heading);

    const list = el("ol", { class: "definition__defs" });
    for (const m of entry.m) {
      const li = el("li");
      if (m.pos) li.appendChild(el("span", { class: "pos", text: m.pos }));
      li.appendChild(document.createTextNode(m.def));
      list.appendChild(li);
    }
    definitionEl.appendChild(list);

    definitionEl.appendChild(buildAddButton(entry));
  }

  function buildAddButton(entry) {
    const saved = hasCard(entry.w);
    const btn = el("button", {
      type: "button",
      class: "btn add-card",
      "data-saved": String(saved),
    });
    setAddButtonState(btn, entry, saved);
    btn.addEventListener("click", () => {
      if (hasCard(entry.w)) return;
      addCard(entry);
      setAddButtonState(btn, entry, true);
      btn.setAttribute("data-saved", "true");
    });
    return btn;
  }

  function setAddButtonState(btn, entry, saved) {
    btn.replaceChildren(
      iconCheckOrPlus(saved),
      document.createTextNode(saved ? "In flashcards" : "Add to flashcards")
    );
    btn.disabled = saved;
  }

  function iconCheckOrPlus(saved) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute(
      "d",
      saved
        ? "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" // check
        : "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" // plus
    );
    svg.appendChild(path);
    return svg;
  }

  /** Render the list of other matches below the primary definition. */
  function renderMatchList(results, activeIndex) {
    matchListEl.replaceChildren();
    const others = results.filter((r) => r.index !== activeIndex);
    if (others.length === 0) {
      matchListEl.hidden = true;
      return;
    }
    matchListEl.hidden = false;
    matchListEl.appendChild(
      el("h2", { class: "match-list__heading", text: `Other matches (${others.length})` })
    );

    for (const r of others) {
      const entry = DICT[r.index];
      const btn = el("button", { type: "button", class: "match-list__item" }, [
        el("span", { class: "match-list__word", text: entry.w }),
        el("span", { class: "match-list__snippet", text: entry.m[0] ? entry.m[0].def : "" }),
        el("span", { class: "match-list__tier", text: TIER_LABELS[r.tier] }),
      ]);
      btn.addEventListener("click", () => {
        renderDefinition(entry);
        renderMatchList(results, r.index);
        $(".definition__word", definitionEl).focus();
      });
      matchListEl.appendChild(btn);
    }
  }

  function runSearch() {
    const query = searchInput.value;
    if (!query.trim()) {
      definitionEl.replaceChildren();
      matchListEl.hidden = true;
      matchListEl.replaceChildren();
      resultStatus.textContent = "";
      return;
    }

    const results = search(query);
    if (results.length === 0) {
      definitionEl.replaceChildren(
        el("p", { class: "empty", text: `No matches for “${query.trim()}”.` })
      );
      matchListEl.hidden = true;
      matchListEl.replaceChildren();
      resultStatus.textContent = "No results.";
      return;
    }

    const best = results[0];
    renderDefinition(DICT[best.index]);
    renderMatchList(results, best.index);

    const n = results.length;
    resultStatus.textContent =
      `${n} result${n === 1 ? "" : "s"}` + (n === RESULT_CAP ? " (showing first 50)" : "") + ".";
  }

  // Debounced input handling (~150ms).
  let debounceTimer = null;
  function onSearchInput() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runSearch, 150);
  }

  searchInput.addEventListener("input", onSearchInput);
  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(debounceTimer);
    runSearch();
  });

  // =======================================================================
  // Rendering: flashcards list
  // =======================================================================
  const cardsListEl = $("#cards-list");
  const cardsEmptyEl = $("#cards-empty");
  const cardsSummaryEl = $("#cards-summary");

  function renderCardsList() {
    const all = Object.values(cards).sort((a, b) =>
      a.word.toLowerCase() < b.word.toLowerCase() ? -1 : 1
    );

    cardsListEl.replaceChildren();
    cardsEmptyEl.hidden = all.length > 0;

    const due = dueCards().length;
    cardsSummaryEl.textContent = all.length
      ? `${all.length} card${all.length === 1 ? "" : "s"} · ${due} due now`
      : "";

    for (const card of all) {
      const item = el("li", { class: "card-item" });

      const head = el("div", { class: "card-item__head" }, [
        el("h2", { class: "card-item__word", text: card.word }),
        el("span", {
          class: "card-item__meta",
          text: dueLabel(card.srs.due),
        }),
      ]);
      item.appendChild(head);

      const defs = el("ol", { class: "card-item__defs" });
      for (const d of card.defs) {
        const li = el("li");
        if (d.pos) li.appendChild(el("span", { class: "pos", text: d.pos }));
        li.appendChild(document.createTextNode(d.def));
        defs.appendChild(li);
      }
      item.appendChild(defs);

      const remove = el("button", {
        type: "button",
        class: "btn btn--small",
        text: "Remove",
        "aria-label": `Remove ${card.word} from flashcards`,
      });
      remove.addEventListener("click", () => {
        removeCard(card.word);
        renderCardsList();
      });
      item.appendChild(remove);

      cardsListEl.appendChild(item);
    }
  }

  function dueLabel(due) {
    const now = Date.now();
    if (due <= now) return "Due now";
    const days = Math.round((due - now) / MS_PER_DAY);
    if (days <= 0) return "Due soon";
    return `Due in ${days} day${days === 1 ? "" : "s"}`;
  }

  // =======================================================================
  // Review (spaced repetition)
  // =======================================================================
  const reviewEmptyEl = $("#review-empty");
  const reviewAreaEl = $("#review-area");
  const reviewProgressEl = $("#review-progress");
  const reviewWordEl = $("#review-word");
  const reviewAnswerEl = $("#review-answer");
  const showAnswerBtn = $("#show-answer");
  const ratingEl = $("#rating");
  const reviewFeedbackEl = $("#review-feedback");

  /** Session queue of card keys to review (re-enqueues "Again" cards). */
  let reviewQueue = [];
  let reviewDoneCount = 0;
  let reviewTotal = 0;
  let answerShown = false;

  function startReview() {
    reviewQueue = dueCards().map((c) => cardKey(c.word));
    reviewDoneCount = 0;
    reviewTotal = reviewQueue.length;
    showNextCard();
  }

  function showNextCard() {
    answerShown = false;
    reviewAnswerEl.hidden = true;
    reviewAnswerEl.replaceChildren();
    ratingEl.hidden = true;
    showAnswerBtn.hidden = false;

    if (reviewQueue.length === 0) {
      reviewAreaEl.hidden = true;
      reviewEmptyEl.hidden = false;
      reviewEmptyEl.textContent = reviewTotal
        ? "Review complete. Nice work — nothing else is due right now."
        : "Nothing due right now. Add cards or come back later.";
      refreshDueBadge();
      return;
    }

    reviewEmptyEl.hidden = true;
    reviewAreaEl.hidden = false;

    const card = cards[reviewQueue[0]];
    reviewWordEl.textContent = card.word;
    reviewProgressEl.textContent = `${reviewQueue.length} card${
      reviewQueue.length === 1 ? "" : "s"
    } remaining in this session.`;
    showAnswerBtn.focus();
  }

  function revealAnswer() {
    if (answerShown || reviewQueue.length === 0) return;
    answerShown = true;
    const card = cards[reviewQueue[0]];

    const list = el("ol");
    for (const d of card.defs) {
      const li = el("li");
      if (d.pos) li.appendChild(el("span", { class: "pos", text: d.pos }));
      li.appendChild(document.createTextNode(d.def));
      list.appendChild(li);
    }
    reviewAnswerEl.replaceChildren(list);
    reviewAnswerEl.hidden = false;
    showAnswerBtn.hidden = true;
    ratingEl.hidden = false;
    // Move focus to the first rating button for keyboard users.
    $(".rating__btn", ratingEl).focus();
  }

  const RATING_NAMES = { 2: "Again", 3: "Hard", 4: "Good", 5: "Easy" };

  function submitRating(q) {
    if (!answerShown || reviewQueue.length === 0) return;
    const key = reviewQueue.shift();
    const card = cards[key];
    rateCard(card, q);
    reviewDoneCount += 1;

    // "Again" → comes back later this session.
    if (q < 3) reviewQueue.push(key);

    const next = dueLabel(card.srs.due);
    reviewFeedbackEl.textContent = `Rated ${RATING_NAMES[q]}. Next review: ${next.toLowerCase()}.`;

    refreshDueBadge();
    showNextCard();
  }

  showAnswerBtn.addEventListener("click", revealAnswer);
  ratingEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-q]");
    if (btn) submitRating(Number(btn.dataset.q));
  });

  // Keyboard shortcuts: Space reveals, 1–4 rate — only on the review view.
  document.addEventListener("keydown", (e) => {
    if (currentRoute() !== "review" || reviewAreaEl.hidden) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea") return;

    if (e.code === "Space" && !answerShown) {
      e.preventDefault();
      revealAnswer();
    } else if (answerShown && e.key >= "1" && e.key <= "4") {
      e.preventDefault();
      submitRating(Number(e.key) + 1); // 1→2 Again, 2→3 Hard, 3→4 Good, 4→5 Easy
    }
  });

  // =======================================================================
  // Due-count badge
  // =======================================================================
  const dueBadge = $("#due-badge");
  function refreshDueBadge() {
    const n = dueCards().length;
    dueBadge.textContent = String(n);
    dueBadge.hidden = n === 0;
  }

  // =======================================================================
  // Routing
  // =======================================================================
  const ROUTES = ["search", "cards", "review"];
  const views = {
    search: $("#view-search"),
    cards: $("#view-cards"),
    review: $("#view-review"),
  };
  const navLinks = $$(".main-nav__link");

  function currentRoute() {
    const hash = location.hash.replace(/^#\/?/, "");
    return ROUTES.includes(hash) ? hash : "search";
  }

  function showRoute() {
    const route = currentRoute();
    for (const name of ROUTES) views[name].hidden = name !== route;
    for (const link of navLinks) {
      const isCurrent = link.dataset.route === route;
      if (isCurrent) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }

    if (route === "search") {
      searchInput.focus();
    } else if (route === "cards") {
      renderCardsList();
    } else if (route === "review") {
      startReview();
    }
  }

  window.addEventListener("hashchange", showRoute);

  // =======================================================================
  // Init (called once the dictionary is loaded)
  // =======================================================================
  function onReady() {
    refreshDueBadge();
    showRoute();
    if (currentRoute() === "search") searchInput.focus();
  }

  loadDictionary();
})();
