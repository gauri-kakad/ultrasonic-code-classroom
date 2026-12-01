# What changed in v4

## Offline-first attendance
- When a session is running, a signed-in student's phone downloads a **session
  ticket**: server-signed, bound to that account, student record and session. It
  contains the three options, but **not** the frequency or the correct answer.
- Every answer is written to IndexedDB first, then sent over HTTPS. Retries use
  exponential backoff (2 s up to 60 s), run on reconnect, app focus and reopen,
  plus Background Sync where the browser has it.
- Each record has a unique ID and an integrity signature. The server processes an
  ID once, rejects altered records, and validates frequency, answer and time.
- A service worker caches the app so it opens and refreshes with no connection.
- Records can sync up to 24 hours after the session ends.

## Transmitters and audio
- Manual **Smartboard** / **Laptop** selection, separate editable profiles, audio
  output test. One shared engine, repeated bursts (600 ms on, 250 ms off, groups of 5).
- Bursts are now generated as samples. Chrome's `OscillatorNode`, used before,
  loses level near the top of the band (about −13 dB at 21 kHz and −31 dB at
  21.9 kHz on a 44.1 kHz output).
- Detector uses the phone's own sample rate, a median noise floor (works even if
  the tone is already playing), peak prominence, adaptive threshold and
  multi-frame confirmation.
- The teacher's device holds the whole round schedule, so it keeps transmitting
  and rotating if its own connection drops.
- Calibration screen for the nine classroom positions.

## Interface
- Light blue/green theme, top navigation instead of the left sidebar.
- Student sees: waiting, microphone permission, listening, detected, choose,
  saved on phone, waiting to sync, confirmed, rejected with a reason.
- Teacher sees: transmitter choice, start/stop transmission, class size,
  confirmed, awaiting sync, rejected, recent attendance, server connection.

## Behaviour that is deliberately different
| Before | Now | Why |
|---|---|---|
| Frequency **and correct answer** were broadcast to every connected client | Only the owning teacher receives them | Anyone could mark themselves without hearing or seeing anything |
| A typed roll number was trusted | The account's roll number is used | A student could mark a friend present |
| ±800 Hz accepted | ±75 Hz (`FREQ_TOLERANCE_HZ`) | Random guesses were often accepted |
| Unlimited wrong answers | 2 per session | Three options could simply be tried one by one |
| Any student of the teacher could mark any class's session | Class must match | |
| Option set changed every ~2 min | Same three options for the whole session; correct one and tone still change every ~105 s | An offline phone must show the same choices as the board |
| Session ran until ended | Also stops after 60 minutes | Offline proofs must not stay open indefinitely |
| Any signed-in user could read a session's live data or send "session ended" | Owning teacher only | |

## Other fixes found on the way
- `backend/.env` was loaded after the database setting had already been read.
- Behind Render's proxy every user shared one rate limit (10 verifications a
  minute for the whole class). Limits are now per user.
- Socket reconnection gave up after 10 attempts.
- A wrong password reloaded the login page instead of showing the error.
- Vite's `allowedHosts: 'all'` replaced with the supported value; local proxy now
  works through one ngrok address.

## Database
Additive only: new collections `attendanceevents` and `sessionparticipants`, a
few optional fields on `sessions` and `attendances`. No migration.

## Not changed (noticed, outside this scope)
- Attendance percentages count only "present" rows (no "absent" rows are ever
  written), so they show 100% for anyone who attended once.
- Anyone can register as a teacher, or as a student with any roll number.

## Packaging
`backend/.env` and `node_modules` are not included. Empty folders with names like
`{frontend/src/...` (left by a failed shell command) were removed.
