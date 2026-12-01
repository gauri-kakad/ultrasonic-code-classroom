# Test report

## Environment
Linux cloud machine, Node 22, Google Chrome (headless). The backend database was
an **in-memory stand-in** (`backend/test/memory-db.js`), **not MongoDB**.
The microphone was Chrome's fake device playing a generated burst recording; no
sound travelled through air.

## Performed — all passed on the final code
| Suite | Result |
|---|---|
| Backend API and security tests (`npm test` in backend) | 12 / 12 |
| Detector and burst tests on synthesised audio (`npm test` in frontend) | 6 / 6 |
| Browser end-to-end: offline, retry, duplicates, teacher offline, both modes, calibration | 31 / 31 |
| Browser: existing screens, wrong answer, background sync | 12 / 12 |
| Production build; dev and preview proxy; production-mode CORS and boot | passed |

The browser tests are not part of the package (they need this machine's setup).

| Requested test | What was actually checked |
|---|---|
| A Smartboard mode | Mode selection, audio test routine, session start and transmission **in a browser, not on a Smartboard** |
| B Laptop mode | Same, plus the transmitted signal measured inside the browser: bursts with gaps at the round frequency. **Not through a real speaker** |
| C Offline | Link to the server cut: detect, answer, save, refresh, navigate, reconnect, automatic confirm, teacher update, close and reopen |
| D Duplicates | 8 simultaneous submissions of one record, resubmission, second record for the same session, reload: one attendance row |
| E Interrupted connection | Repeated drops; weak link where the browser still reports "online"; backoff retries |
| F Classroom coverage | **Not performed** |

## Found and fixed during testing
1. Offline refresh showed a blank page (cached files not matched).
2. Transmission refused to start on 44.1 kHz audio outputs.
3. Top-of-band tones were played much quieter than set (see CHANGES.md).
4. Class list stayed empty if the teacher page was opened offline.
5. Offline screen flickered between "saved" and "sending".

## Not tested
- Real MongoDB / Atlas. Run `npm test` with `TEST_MONGODB_URI` (README §11).
- Real speakers, Smartboard, microphones, rooms, range, or any real phone.
- iPhone / Safari, Firefox, Edge on Windows. Windows PowerShell commands were not
  run on Windows.
- ngrok, Vercel and Render themselves.
- A full-class load, and a 60-minute session run in real time.

## Remaining limitations
- A student must be signed in, and the phone must have had a connection **after
  the teacher started that session**, long enough to show "Session ready". A phone
  that was offline the whole time cannot take part. First login cannot be offline.
- Starting a session needs the teacher's device to be online.
- Offline, the phone cannot know whether the tone and answer were right. A mistake
  appears as "rejected" only after sync.
- Sync needs the app to be open, except where Background Sync exists (not iPhone).
  Records older than 24 hours after the session are refused.
- "Awaiting sync" means the phone downloaded the session and nothing has arrived.
  The server cannot count records it has not received.
- Detection time is reported by the phone. It only selects the round; the proof is
  the measured frequency and the answer.
- Proof of presence is not absolute: someone in the room could relay the measured
  frequency and the answer to a person whose phone has the session ticket.
- Many phones and speakers are weak above 20 kHz. Calibrate, and narrow the band
  if needed. Full coverage of 375 m² is **not** claimed.
