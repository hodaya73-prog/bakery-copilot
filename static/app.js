// Bakery Copilot — the UI layer. It displays what the backend sends; it remembers nothing itself.
(() => {
  const $ = (id) => document.getElementById(id);
  const state = { user: null, conversations: [], current: null, image: null, streaming: false };

  // ---------- helpers ----------
  // keepAuthError: the sign-in call itself answers 401 for a wrong password, and that message must reach the user.
  async function api(path, options = {}, { keepAuthError = false } = {}) {
    const res = await fetch(path, { headers: { "Content-Type": "application/json" }, credentials: "same-origin", ...options });
    if (res.status === 401 && !keepAuthError) { showLogin(); throw new Error("Please sign in."); }
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) {}
      throw new Error(errorText(detail, res.statusText));
    }
    return res.status === 204 ? null : res.json();
  }
  // The server's `detail` is a sentence, or (for a rejected field) a list of problems; either way show a sentence.
  function errorText(detail, fallback) {
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail.length) {
      const where = (detail[0].loc || []).join(".");
      if (where.includes("message")) return "That message is too long (4,000 characters at most).";
      if (where.includes("image")) return "That image can't be used. Try a PNG, JPEG, WebP or GIF under 5 MB.";
      return "Something in that request was not valid.";
    }
    return fallback || "Something went wrong. Please try again.";
  }
  function render(md) {
    // Replies come from the model, so they never go into the page as raw HTML: SafeMarkdown escapes first (static/render.js).
    if (window.SafeMarkdown) { try { return SafeMarkdown.render(md); } catch (_) {} }
    const div = document.createElement("div"); div.textContent = md; return div.innerHTML.replace(/\n/g, "<br>");
  }
  function escapeHtml(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
  function setStatus(text) { $("status").textContent = text || ""; }
  // Follow the reply only while the reader is at the bottom; `force` (own message, opening a chat) always goes down.
  function scrollDown(force) { const m = $("messages"); if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 120) m.scrollTop = m.scrollHeight; }
  // While a reply streams, leaving the chat would leave the reply writing into a page that is gone.
  function setBusy(busy) { state.streaming = busy; $("send").disabled = busy; $("new-chat").disabled = busy; document.querySelectorAll("#conversations button").forEach((b) => { b.disabled = busy; }); }

  // ---------- auth ----------
  function showLogin() { $("login").classList.remove("hidden"); $("app").classList.add("hidden"); $("login-name").focus(); }
  function showApp() { $("login").classList.add("hidden"); $("app").classList.remove("hidden"); $("who").textContent = state.user ? `signed in as ${state.user.name}` : ""; }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-error").textContent = "";
    try {
      const user = await api("/api/login", { method: "POST", body: JSON.stringify({ name: $("login-name").value.trim(), password: $("login-password").value }) }, { keepAuthError: true });
      if (!state.user || state.user.id !== user.id) state.current = null; // a different person must not inherit the last open chat
      state.user = user;
      $("login-password").value = "";
      showApp();
      await loadConversations();
      $("input").focus();
    } catch (err) { $("login-error").textContent = err.message; }
  });
  $("logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); state.user = null; state.current = null; $("conv-title").textContent = ""; showLogin(); });

  // ---------- conversations ----------
  async function loadConversations() {
    state.conversations = await api("/api/conversations");
    renderConversations();
    if (state.current) await openConversation(state.current); else renderEmpty();
  }
  function renderConversations() {
    const nav = $("conversations"); nav.innerHTML = "";
    for (const c of state.conversations) {
      const b = document.createElement("button");
      b.textContent = c.title; b.title = c.title; b.disabled = state.streaming;
      if (c.id === state.current) b.classList.add("active");
      b.addEventListener("click", () => openConversation(c.id));
      nav.appendChild(b);
    }
  }
  async function openConversation(id) {
    if (state.streaming) return;
    state.current = id;
    const conv = state.conversations.find((c) => c.id === id);
    $("conv-title").textContent = conv ? conv.title : "Chat";
    renderConversations();
    const messages = await api(`/api/conversations/${id}/messages`);
    const box = $("messages"); box.innerHTML = "";
    // The saved text of an invoice message ends with the internal "[image img_…]" reference; people should not see it.
    for (const m of messages) addBubble(m.role, m.has_image ? (m.content.replace(/\n?\[image img_[0-9a-f]+\]\s*$/, "") || "(invoice photo)") : m.content, { hasImage: m.has_image, time: m.created_at });
    if (!messages.length) renderEmpty();
    scrollDown(true);
  }
  function renderEmpty() {
    $("messages").innerHTML = `<div class="empty"><p>Ask about sales, or attach an invoice photo.</p>
      <button type="button" class="hint" data-q="What sold best last week?">What sold best last week?</button>
      <button type="button" class="hint" data-q="Revenue by branch this month">Revenue by branch this month</button>
      <button type="button" class="hint" data-q="How many Challah did we sell in August 2026?">Challah in August 2026</button></div>`;
    $("messages").querySelectorAll(".hint").forEach((h) => h.addEventListener("click", () => { $("input").value = h.dataset.q; $("input").focus(); }));
  }
  // No title until a chat has started: the name only appears once the first message creates the conversation.
  $("new-chat").addEventListener("click", () => { if (state.streaming) return; state.current = null; $("conv-title").textContent = ""; renderConversations(); renderEmpty(); $("input").focus(); });

  // ---------- messages ----------
  function addBubble(role, text, { hasImage = false, imageDataUrl = null, time = null } = {}) {
    const div = document.createElement("div");
    div.className = `msg ${role}`;
    const who = role === "user" ? (state.user ? state.user.name : "You") : "Bakery Copilot";
    const initial = role === "user" ? who.trim().charAt(0).toUpperCase() : "🥐";
    const when = time ? new Date(time) : new Date();
    const stamp = when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    let inner = "";
    if (imageDataUrl) inner += `<img class="img" src="${imageDataUrl}" alt="attached invoice">`;
    else if (hasImage) inner += `<span class="chip">📎 image</span><br>`;
    inner += role === "user" ? `<p dir="auto">${escapeHtml(text).replace(/\n/g, "<br>")}</p>` : render(text);
    div.innerHTML = `<div class="avatar ${role}">${initial}</div><div class="msg-body"><div class="msg-head"><span class="author">${escapeHtml(who)}</span>${role === "assistant" ? '<span class="tag">BOT</span>' : ""}<span class="time">${stamp}</span></div><div class="body">${inner}</div></div>`;
    $("messages").appendChild(div);
    scrollDown(role === "user");
    return div;
  }

  // ---------- image attach ----------
  function clearAttachment() { state.image = null; $("image").value = ""; $("attachment").classList.add("hidden"); $("attachment").classList.remove("bad"); $("attachment-name").textContent = ""; }
  function showAttachment(text, bad) { $("attachment-name").textContent = text; $("attachment").classList.toggle("bad", !!bad); $("attachment").classList.remove("hidden"); }
  $("image").addEventListener("change", () => {
    const file = $("image").files[0];
    if (!file) { clearAttachment(); return; }
    // Anything wrong with the new file also drops an earlier attachment, so the label never describes a file that will not be sent.
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { clearAttachment(); showAttachment("Please choose a PNG, JPEG, WebP or GIF image.", true); return; }
    if (file.size > 5 * 1024 * 1024) { clearAttachment(); showAttachment("That image is larger than 5 MB.", true); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      state.image = { media_type: file.type, data: dataUrl.split(",")[1], dataUrl, name: file.name };
      showAttachment(`Attached: ${file.name}`, false);
    };
    reader.readAsDataURL(file);
  });
  $("remove-image").addEventListener("click", () => { clearAttachment(); $("input").focus(); });

  // ---------- send + stream ----------
  $("input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); } });
  $("input").addEventListener("input", () => { const t = $("input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; });

  $("composer").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.streaming) return;
    const text = $("input").value.trim();
    if (!text && !state.image) return;
    const image = state.image;
    $("input").value = ""; $("input").style.height = "auto"; clearAttachment();
    if ($("messages").querySelector(".empty")) $("messages").innerHTML = "";
    addBubble("user", text || "(invoice photo)", { imageDataUrl: image ? image.dataUrl : null });

    const bot = addBubble("assistant", "");
    const body = bot.querySelector(".body"); body.classList.add("cursor");
    const meta = document.createElement("div"); meta.className = "meta"; bot.querySelector(".msg-body").appendChild(meta);
    setBusy(true); setStatus("thinking…");
    let full = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: state.current, message: text, image: image ? { media_type: image.media_type, data: image.data } : null }),
      });
      if (res.status === 401) { showLogin(); throw new Error("Your session ended. Please sign in again."); }
      if (!res.ok) { let d = res.statusText; try { d = (await res.json()).detail || d; } catch (_) {} throw new Error(errorText(d, res.statusText)); }
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const raw = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
          const line = raw.split("\n").find((l) => l.startsWith("data: ")); if (!line) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.type === "meta") { state.current = ev.conversation_id; if (ev.title) $("conv-title").textContent = ev.title; }
          else if (ev.type === "text") { full += ev.text; body.innerHTML = render(full); scrollDown(); }
          else if (ev.type === "tool") { toolChip(meta, ev); setStatus(`using ${ev.name}…`); }
          else if (ev.type === "done") { const u = ev.usage || {}; const c = document.createElement("span"); c.className = "chip"; c.textContent = `${u.input_tokens || 0} in · ${u.output_tokens || 0} out · $${(ev.cost_usd || 0).toFixed(4)}`; meta.appendChild(c); }
          else if (ev.type === "error") { full += `\n\n**Error:** ${ev.message}`; body.innerHTML = render(full); }
        }
      }
    } catch (err) {
      full += `\n\n**Error:** ${err.message}`; body.innerHTML = render(full);
    } finally {
      body.classList.remove("cursor"); setBusy(false); setStatus("");
      await loadConversationsQuiet();
      refreshInvoicesIfOpen();
      if ($("login").classList.contains("hidden")) $("input").focus(); // still signed in: back to the text box
    }
  });
  // One chip per tool call: the "done" event turns the earlier "start" chip of the same tool into the result.
  function toolChip(meta, ev) {
    const text = `${ev.status === "start" ? "⚙" : "✓"} ${ev.name}${ev.summary ? ": " + ev.summary : ""}`;
    const pending = ev.status === "start" ? null : [...meta.querySelectorAll(".chip.tool.start")].find((c) => c.dataset.tool === ev.name);
    const c = pending || document.createElement("span");
    c.className = `chip tool ${ev.status}`; c.dataset.tool = ev.name; c.textContent = text;
    if (!pending) meta.appendChild(c);
  }
  async function loadConversationsQuiet() { try { state.conversations = await api("/api/conversations"); renderConversations(); } catch (_) {} }

  // ---------- invoices panel ----------
  async function loadInvoices() {
    let rows;
    try { rows = await api("/api/invoices"); }
    catch (err) { $("invoice-rows").textContent = ""; const td = document.createElement("td"); td.colSpan = 4; td.textContent = `Couldn't load the invoices. ${err.message}`; $("invoice-rows").appendChild(document.createElement("tr")).appendChild(td); return; }
    $("invoice-rows").innerHTML = rows.map((r) => `<tr><td>${escapeHtml(r.invoice_date || (r.created_at || "").slice(0, 10))}</td><td>${escapeHtml(r.supplier)}<br><small>${escapeHtml(r.invoice_number || "")}</small></td><td>${r.amount == null ? "—" : escapeHtml(r.amount.toLocaleString()) + " " + escapeHtml(r.currency)}</td><td><span class="badge ${escapeHtml(r.status)}">${escapeHtml(r.status.replace(/_/g, " "))}</span>${r.flagged ? '<span class="badge flag">flag</span>' : ""}</td></tr>`).join("") || `<tr><td colspan="4"><small>No invoices yet.</small></td></tr>`;
  }
  function refreshInvoicesIfOpen() { if (!$("invoices").classList.contains("hidden")) loadInvoices(); }
  $("toggle-invoices").addEventListener("click", async () => { $("invoices").classList.toggle("hidden"); if (!$("invoices").classList.contains("hidden")) await loadInvoices(); });
  $("close-invoices").addEventListener("click", () => $("invoices").classList.add("hidden"));

  // ---------- boot ----------
  (async () => {
    try { state.user = await api("/api/me"); showApp(); await loadConversations(); }
    catch (_) { showLogin(); }
  })();
})();
