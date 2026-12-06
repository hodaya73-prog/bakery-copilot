# QA report

Branch `QA-Branch`, started from `security-fixes` on 2026-12-06. Scope: everything that hurts the user's experience of the app (what a bakery employee sees and does), not code style and not security (that is in `SecurityProblems.md`).

**How it was tested.** The full test suite (92 passed before any change). Then the real app in a browser, run locally with the fake model (`MODEL_PROVIDER=fake`, `APP_ENV=local`): the sign-in screen with a wrong and a right password, sending messages (English, Hebrew, 4,100 characters), attaching an image with and without text, reopening a saved chat, a reply with headings, a table, a quote, a rule and a code block, and the same screens at phone width (375 × 812). The code of `static/` and `app/main.py` was read for the things a browser run cannot show (what happens while a reply is streaming, a session that expires mid-chat).

**Status key.** Open = found, not yet fixed. Fixed = fixed on this branch; the test that covers it is in `tests/test_qa_fixes.py` (or `tests/js/render_check.js`), and every fix was also checked in the running app.

| ID | Severity | Status | Problem |
|---|---|---|---|
| QA-01 | High | Fixed | A wrong password shows "Please sign in." instead of "Wrong password." |
| QA-02 | High | Fixed | On a phone the whole sidebar is invisible: no New chat, no chat list, no Invoices, no Sign out |
| QA-03 | High | Fixed | An invoice photo cannot be sent unless some text is typed too |
| QA-04 | Medium | Fixed | Reopened chats show every time two hours early |
| QA-05 | Medium | Fixed | Hebrew text is laid out left to right, with the punctuation on the wrong side |
| QA-06 | Medium | Fixed | A message over 4,000 characters fails with "Error: [object Object]" |
| QA-07 | Medium | Fixed | Headings, quotes, rules and code blocks in a reply look unstyled |
| QA-08 | Medium | Fixed | The chat jumps to the bottom on every word of a streaming reply |
| QA-09 | Medium | Fixed | Switching chats while a reply is streaming mixes the two chats up |
| QA-10 | Medium | Fixed | On an iPhone the page zooms in when the user taps a text field |
| QA-11 | Low | Fixed | The attached image cannot be removed; a too-large image gives a pop-up and a stale label |
| QA-12 | Low | Fixed | No field has focus on the sign-in screen or after signing in |
| QA-13 | Low | Fixed | A session that expires during a chat leaves the user on the chat screen with an error |
| QA-14 | Low | Fixed | Enter sends the message while an input method (IME) is still composing |
| QA-15 | Low | Fixed | The suggested questions and the attach button cannot be reached with the keyboard |
| QA-16 | Low | Fixed | Every tool call shows two chips, a "start" and a "done" one |
| QA-17 | Low | Fixed | The Invoices panel shows nothing when loading fails, and does not refresh after the bot logs an invoice |

## Found while verifying the fixes

| ID | Severity | Status | Problem |
|---|---|---|---|
| QA-18 | Low | Fixed | With the phone sidebar back (QA-02) a grey scrollbar shows under the header, and at 16 px (QA-10) the text box hint wraps to two lines and is cut off |
| QA-19 | Low | Fixed | A reopened chat shows the internal text `[image img_e427046b90]` under every photo message |

- **QA-19 seen:** the saved text of a photo message ends with a technical image reference (the model needs it to avoid logging the same invoice twice); the page printed it. **Fix:** the page hides that line, and shows "(invoice photo)" when nothing else was typed.
- **QA-18 fix:** the phone header scrolls sideways without drawing a scrollbar; the hint is shortened to "Ask about sales…" (the paper-clip and the empty chat's own text already say invoices can be attached).

## Details

### QA-01 (High): wrong password says "Please sign in."
- **Steps:** open the app, enter any name and a wrong password, press Enter.
- **Seen:** the line under the button reads "Please sign in." The server's answer is "Wrong password." (401), but `api()` in `static/app.js` treats every 401 as an expired session and replaces the message. The "too many wrong passwords, try again in N minutes" message (429) is a different status and is shown correctly.
- **Expected:** "Wrong password." (`spec.md` §7 check 2: a wrong password is refused, and the user has to be able to tell why.)
- **Fix:** the sign-in form calls the API in a way that keeps the server's message.

### QA-02 (High): the sidebar disappears on a phone
- **Steps:** open the app at 375 px width and sign in.
- **Seen:** only the empty top bar and the chat show. `.sidebar` has a height of 0: at phone width it becomes a horizontal strip with `overflow-x: auto`, and a grid item with a scrolling overflow can shrink to nothing, so the first grid row collapses. The page also scrolls 9 px because of it.
- **Impact:** on a phone, which is where the shops use the app (`spec.md` §1), there is no way to start a new chat, open an old one, see the invoices or sign out.
- **Fix:** the first row of the grid is sized to its content.

### QA-03 (High): photo without text cannot be sent
- **Steps:** attach an image, leave the text box empty, press Send.
- **Seen:** the browser says "this field is required" and nothing is sent, although the script and the server both accept an image with no text. The `required` attribute on the text box blocks it.
- **Impact:** the second job of the app is "log an invoice from a photo" (`spec.md` §2), and the natural way to do it is to send only the photo.
- **Fix:** the text box is required only while no image is attached.

### QA-04 (Medium): wrong times in reopened chats
- **Steps:** send a message, reload the page, open the chat.
- **Seen:** the message shows 06:59 although it was sent at 08:59 (Israel, UTC+2). While chatting, the page uses the browser's clock (correct); after a reload it uses `created_at` from the server, which is UTC with no zone marker (`2026-12-06T06:59:39`), and the browser reads that as local time.
- **Fix:** the API marks its times as UTC (`...+00:00`), so the browser converts them correctly. Same for the chat list and the invoices.

### QA-05 (Medium): Hebrew is laid out left to right
- **Steps:** send "מה נמכר הכי טוב בשבוע שעבר? (test 123)".
- **Seen:** the text is aligned left and the question mark and brackets land on the wrong end; the same in the bot's replies, tables and the text box. The users write Hebrew and English (`spec.md` §1).
- **Fix:** each paragraph, list item, heading, table cell and the text box picks its direction from its own text (`dir="auto"`).

### QA-06 (Medium): "Error: [object Object]" for long messages
- **Steps:** paste more than 4,000 characters and send.
- **Seen:** the bot's bubble says "Error: [object Object]". The server answers 422 with a list of problems, and the page puts that list into an error message. The box has no length limit, so the user cannot know.
- **Fix:** the text box has `maxlength="4000"`; and the page turns a list of problems into a sentence.

### QA-07 (Medium): replies with headings, quotes, rules or code look unstyled
- **Seen:** `# Heading` renders as a very large sans-serif heading with big margins, in a page that is serif everywhere else; a quote has the browser's default 40 px indent; a rule is a grey default line; a code block has no background.
- **Fix:** styles for `h1`–`h6`, `blockquote`, `hr`, `pre` inside the bot's replies, in the same palette. (The reply format itself is unchanged.)

### QA-08 (Medium): the chat jumps while the reply streams
- **Seen (code):** `scrollDown()` runs on every streamed word. A user who scrolls up to re-read an earlier answer is pulled back to the bottom several times a second.
- **Fix:** scroll down only if the user is already at (or near) the bottom, or has just sent a message.

### QA-09 (Medium): switching chats during a reply
- **Seen (code):** while a reply streams, a click on another chat or on New chat clears the message area. The stream keeps writing into a bubble that is no longer on the page, and when its first event arrives it sets `state.current` again, so the highlighted chat and the title can show a chat that is not on screen.
- **Fix:** the chat list and New chat are disabled while a reply is streaming.

### QA-10 (Medium): iPhone zooms in on the text fields
- **Seen:** the phone layout sets the text box to 14 px and the sign-in fields are 15 px. iOS Safari zooms the page in when a field under 16 px gets focus, and does not zoom back out.
- **Fix:** 16 px inputs at phone width.

### QA-11 (Low): attachment handling
- **Seen:** after choosing a picture there is no way to take it off (only to send it). A picture over 5 MB opens a browser `alert()`, and if another picture was attached before, its label stays while the file chooser is cleared. The real attach input is `display: none`, so it cannot be reached with Tab.
- **Fix:** a remove button next to the label; the size message is shown inline and the earlier attachment is cleared consistently; the input is hidden visually but stays focusable.

### QA-12 (Low): no focus
- **Seen:** the sign-in screen opens with nothing focused, and after signing in or after sending a message the text box is not focused either.
- **Fix:** focus goes to the name field, then to the text box.

### QA-13 (Low): session expired in the middle of a chat
- **Seen (code):** if the 72-hour session ends, the chat request answers 401 and the page prints "Error: Please sign in." inside the bot's bubble. Unlike every other request it does not go back to the sign-in screen.
- **Fix:** a 401 on the chat request shows the sign-in screen.

### QA-14 (Low): Enter during composition
- **Seen (code):** the Enter key submits even while an input method is confirming a character, which sends half-written text for users of such keyboards.
- **Fix:** ignore Enter while composing.

### QA-15 (Low): keyboard access
- **Seen:** the three suggested questions are `<span>` elements, so Tab skips them; the attach control is unreachable (QA-11).
- **Fix:** the suggestions become buttons.

### QA-16 (Low): two chips per tool
- **Seen:** the agent sends a "start" and a "done" event for each tool, and the page adds a chip for each: "⚙ sales_query: …" and then "✓ sales_query: …".
- **Fix:** the "done" event replaces the "start" chip.

### QA-17 (Low): Invoices panel
- **Seen:** if the request fails, the panel stays empty (the error is thrown and nobody catches it). While the panel is open and the bot logs an invoice in the chat, the table does not change until the user closes and reopens it.
- **Fix:** a short message when loading fails, and a refresh when a reply finishes while the panel is open.

## Noted, not changed

- Each reply ends with a chip such as `10 in · 5 out · $0.0004` (tokens and cost). Staff do not need it, but the owner may want the spend visible; it is a product decision, so it was left as it is.
- The chat list shows the latest 100 chats and the Invoices panel the latest 50; there is no way to delete or rename a chat. Both match `spec.md` (no deleting from the app in v1).
- The layout was checked in Chrome only (the in-app browser). Safari on iPhone is covered by reasoning (QA-10), not by a test on a device.

## Result

All 19 items are fixed on this branch. The suite went from 92 to 113 tests (21 new in `tests/test_qa_fixes.py`, one new renderer check, the renderer's existing checks updated for `dir="auto"`); everything passes. In the running app (fake model) these were checked by hand: the wrong-password message, focus on sign-in, correct times in a reopened chat, sending a photo with no text, removing an attachment, a wrong file type, the 4,000-character limit and its message, the chat and sidebar locked while a reply streams and unlocked after, one chip per tool call, the sign-in screen coming back on an expired session, Hebrew replies right-aligned, styled headings, quotes and code, and the phone layout with the sidebar back.

**Not done.** `tests/test_db_views.py` (untracked, from the earlier database-view experiment) still fails because the view it tests no longer exists; it was left out of every run and not touched. Nothing was checked on a real iPhone or Safari, and no real model was used, so the invoice flow with a real photo is untested here.
