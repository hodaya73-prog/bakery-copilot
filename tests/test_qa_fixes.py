"""Fixes from QA-Report.md: what the user sees and does. Each test names its QA id."""
import re
from datetime import datetime, timezone

from app.config import ROOT
from app.db import Invoice, utc_iso

HTML = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
APP_JS = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
CSS = (ROOT / "static" / "styles.css").read_text(encoding="utf-8")
MOBILE_CSS = CSS[CSS.index("@media (max-width: 900px)"):]


def _tag(html: str, element_id: str) -> str:
    return re.search(rf"<[a-z]+[^>]*\bid=\"{element_id}\"[^>]*>", html).group(0)


# ---- QA-04: times are marked UTC so the browser can show them in local time -------------------------

def test_qa04_utc_iso_marks_a_stored_time_as_utc():
    assert utc_iso(datetime(2026, 12, 6, 6, 59, 39)) == "2026-12-06T06:59:39+00:00"
    assert utc_iso(datetime(2026, 12, 6, 6, 59, 39, tzinfo=timezone.utc)) == "2026-12-06T06:59:39+00:00"
    assert utc_iso(None) is None


def test_qa04_the_api_sends_utc_times(client, db, logged_in, fake):
    from app.db import Conversation, Message
    from tests.conftest import read_sse

    events = read_sse(client.post("/api/chat", json={"message": "time check"}))
    conv_id = events[0]["conversation_id"]

    messages = client.get(f"/api/conversations/{conv_id}/messages").json()
    chats = client.get("/api/conversations").json()
    stored = db.get(Message, messages[0]["id"]).created_at
    assert messages[0]["created_at"] == stored.replace(tzinfo=timezone.utc).isoformat(timespec="seconds")
    assert all(m["created_at"].endswith("+00:00") for m in messages)
    assert next(c for c in chats if c["id"] == conv_id)["updated_at"].endswith("+00:00")
    assert db.get(Conversation, conv_id) is not None


def test_qa04_invoice_times_are_utc(client, db, logged_in):
    db.add(Invoice(supplier="QA Flour Ltd", invoice_number="QA-1", amount=10.0, status="logged"))
    db.commit()

    rows = client.get("/api/invoices").json()

    assert rows and all(r["created_at"].endswith("+00:00") for r in rows)


# ---- QA-03, QA-06: the text box ---------------------------------------------------------------------

def test_qa03_a_photo_can_be_sent_without_text():
    assert not re.search(r"\brequired\b", _tag(HTML, "input"))  # the script itself refuses an empty send
    assert "if (!text && !state.image) return;" in APP_JS


def test_qa06_the_text_box_stops_at_the_server_limit_and_errors_are_sentences():
    assert 'maxlength="4000"' in _tag(HTML, "input")
    assert "Array.isArray" in APP_JS  # a list of validation problems is turned into text, not "[object Object]"


# ---- QA-01: the sign-in message ---------------------------------------------------------------------

def test_qa01_the_wrong_password_message_comes_from_the_server(client):
    r = client.post("/api/login", json={"name": "Dana", "password": "wrong"})

    assert r.status_code == 401 and r.json()["detail"] == "Wrong password."
    # the front end must not swallow a 401 on the sign-in call
    assert "keepAuthError: true" in APP_JS  # the sign-in call asks to keep it
    assert "!keepAuthError" in APP_JS.split("async function api")[1].split("function errorText")[0]  # and api() honours it


# ---- QA-02, QA-10: phone layout ---------------------------------------------------------------------

def test_qa02_the_phone_sidebar_row_cannot_collapse():
    rule = re.search(r"\.app\s*\{[^}]*grid-template-rows:\s*([^;}]+)", MOBILE_CSS).group(1)

    assert "max-content" in rule  # `auto` plus overflow-x on the sidebar let the row shrink to 0 px


def test_qa10_phone_inputs_are_at_least_16px():
    assert re.search(r"\.composer textarea\s*\{[^}]*font-size:\s*16px", MOBILE_CSS)
    assert re.search(r"\.card input\s*\{[^}]*font-size:\s*16px", MOBILE_CSS)


def test_qa18_the_phone_header_has_no_scrollbar_and_the_hint_fits_one_line():
    assert re.search(r"\.sidebar::-webkit-scrollbar\s*\{\s*display:\s*none", MOBILE_CSS)
    placeholder = re.search(r'placeholder="([^"]+)"', _tag(HTML, "input")).group(1)
    assert len(placeholder) <= 20  # at 16 px the box on a 375 px phone is about 190 px wide: a longer hint wraps and is cut off


def test_qa19_the_internal_image_reference_is_not_shown_in_reopened_chats():
    assert r"\[image img_[0-9a-f]+\]" in APP_JS


# ---- QA-05: Hebrew ----------------------------------------------------------------------------------

def test_qa05_text_picks_its_own_direction():
    assert 'dir="auto"' in _tag(HTML, "input")
    assert 'dir="auto"' in _tag(HTML, "login-name")
    assert re.search(r"<p dir=\"auto\">\$\{escapeHtml\(text\)", APP_JS)  # the user's own bubble


# ---- QA-07: reply styling ---------------------------------------------------------------------------

def test_qa07_every_block_a_reply_can_contain_is_styled():
    for selector in (".body h1", ".body h2", ".body blockquote", ".body hr", ".body pre"):
        assert re.search(re.escape(selector) + r"[^{]*\{", CSS), selector


# ---- QA-08, QA-09, QA-11 to QA-17: behaviour in the page script -------------------------------------

def test_qa08_scrolling_follows_the_reply_only_when_the_user_is_at_the_bottom():
    body = APP_JS.split("function scrollDown")[1].split("\n")[0]

    assert "force" in body and "scrollHeight" in body and "clientHeight" in body


def test_qa09_chats_cannot_be_switched_while_a_reply_streams():
    assert "if (state.streaming) return;" in "\n".join(APP_JS.split("async function openConversation")[1].split("\n")[:2])
    assert "setBusy(true)" in APP_JS and "setBusy(false)" in APP_JS
    new_chat = [line for line in APP_JS.splitlines() if '$("new-chat").addEventListener' in line][0]
    assert "state.streaming" in new_chat


def test_qa11_an_attachment_can_be_removed_and_the_size_message_is_inline():
    assert 'id="remove-image"' in HTML
    assert "alert(" not in APP_JS
    assert "type=\"file\"" in HTML and "display: none" not in CSS.split(".attach input")[1].split("\n")[0]


def test_qa12_focus_goes_where_the_user_types():
    assert "autofocus" in _tag(HTML, "login-name")
    assert APP_JS.count('$("input").focus()') >= 3  # hints, new chat, after sign-in and after a reply


def test_qa13_a_401_on_the_chat_request_goes_back_to_sign_in():
    chat = APP_JS.split('fetch("/api/chat"')[1].split("const reader")[0]

    assert "401" in chat and "showLogin()" in chat


def test_qa14_enter_is_ignored_while_an_input_method_is_composing():
    assert "isComposing" in APP_JS


def test_qa15_suggested_questions_are_buttons():
    assert '<button type="button" class="hint"' in APP_JS


def test_qa16_a_finished_tool_call_replaces_its_start_chip():
    handler = [line for line in APP_JS.splitlines() if 'ev.type === "tool"' in line][0]

    assert "querySelector" in handler or "toolChip" in handler


def test_qa17_the_invoice_panel_reports_errors_and_refreshes():
    assert "Couldn't load the invoices" in APP_JS
    assert "refreshInvoicesIfOpen" in APP_JS
