# 🔊 Ultrasonic Automatic Attendance System (FFT + WebSocket) — v4

Smartboard **or** laptop speakers transmit a short repeated ultrasonic tone. Student
phones detect it with the Web Audio API and FFT, the student picks one of three
options, and the server verifies it. If the phone has no internet at that moment,
the record is saved on the phone and sent automatically later.

- What changed: [CHANGES.md](CHANGES.md)
- What was and was not tested, and known limits: [TEST_REPORT.md](TEST_REPORT.md)

---

## 1. Required software (Windows)

```powershell
winget install OpenJS.NodeJS.LTS
winget install ngrok -s msstore     # only for testing with a phone
```

Close and reopen PowerShell, then check (Node 18 or newer):

```powershell
node -v
npm.cmd -v
```

Use `npm.cmd` (as below) so PowerShell's script policy does not block `npm`.

## 2. Database (MongoDB)

Use your existing MongoDB Atlas database, or a local MongoDB server. For a new
Atlas cluster follow *Deployment → Step 1* below. No migration is needed:
existing users, students, sessions and attendance records are kept as they are.

## 3. Backend

```powershell
cd ultrasonic-v3\backend
npm.cmd install
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"   # a JWT_SECRET
notepad .env
```

Your old `.env` is **not** in this package. Copy it over, or set at least:

| Variable | Value |
|---|---|
| `MONGODB_URI` | your Atlas string, or `mongodb://localhost:27017/ultrasonic_attendance` |
| `JWT_SECRET` | the long random value from above |
| `CLIENT_URL` | `http://localhost:5173` locally; your Vercel URL in production |
| `NODE_ENV`, `PORT` | `development`, `5000` locally |

Optional tuning (defaults shown in `.env.example`): `SESSION_MAX_MINUTES`,
`ROUND_SECONDS`, `OFFLINE_SYNC_WINDOW_HOURS`, `FREQ_TOLERANCE_HZ`,
`MAX_ANSWER_ATTEMPTS`, `MAX_SIGNAL_ATTEMPTS`.

```powershell
npm.cmd start
```

Check http://localhost:5000/api/health and that the log says `MongoDB : Connected`.

## 4. Frontend

In a **second** PowerShell window:

```powershell
cd ultrasonic-v3\frontend
npm.cmd install
npm.cmd run dev          # everyday development: http://localhost:5173
```

**To test offline behaviour use the production build.** The development server
has no service worker, so an offline refresh would fail there.

```powershell
npm.cmd run build
npm.cmd run preview      # http://localhost:4173
```

Both forward `/api` and `/socket.io` to the backend on port 5000, so no frontend
environment variable is needed locally.

## 5. Teacher on the laptop

1. Open http://localhost:4173, register or sign in as a teacher.
2. **Students** → add each student. The roll number must match the one on the
   student's account exactly.
3. **Live Attendance** → choose **Laptop** or **Smartboard** → **Test audio output**
   → confirm you heard the beep.
4. Choose class and subject → **Start attendance session**. Leave the computer
   volume at the level you will use in class.

## 6. A phone as the student (ngrok)

In a **third** PowerShell window (backend and `preview` still running):

```powershell
ngrok config add-authtoken "<YOUR_AUTHTOKEN>"     # once, from dashboard.ngrok.com
ngrok http 4173
```

1. On the phone open the **https** address ngrok prints. Never type `localhost` or
   the laptop's IP address on the phone (the microphone needs https).
2. If ngrok shows a warning page, tap **Visit Site**.
3. Register / sign in as a student with a roll number the teacher added.
4. Open **Mark Attendance** and wait for **Session ready**.
5. Tap **Start listening**, allow the microphone, hold the phone near the laptop.
6. Pick the option highlighted on the teacher's screen → **Attendance confirmed by server**.

A new ngrok address counts as a new website: sign in again each time it changes.

## 7. Test Smartboard transmission

On the Smartboard (or its connected computer) open the teacher site: the deployed
Vercel URL, or the ngrok https address. In the operating system, select the
Smartboard speakers as the sound output. Choose **Smartboard**, run **Test audio
output**, start a session, and repeat step 6 with the phone.

## 8. Test laptop transmission

Disconnect HDMI (or select the laptop speakers as output), choose **Laptop**, test
audio, start a session, repeat step 6.

## 9. Offline attendance and automatic sync

1. Phone online and signed in. Teacher starts a session.
2. Phone shows **Session ready** (this is the download of the session ticket).
3. Turn on **airplane mode** on the phone. The laptop keeps transmitting.
4. **Start listening** → choose the option → **Attendance saved on this phone**.
5. Refresh the page. The saved record is still there. The teacher sees
   **Awaiting phone**, not Confirmed.
6. Turn airplane mode off. Within a few seconds the phone shows **Attendance
   confirmed by server** and the teacher list shows **Confirmed / synced from
   offline**. There is no Sync button and no new login.

If the app was closed while pending, it syncs when next opened (Chrome on Android
may also send it in the background).

## 10. Classroom calibration (15 m × 25 m room)

Do this before relying on the system in a class.

1. Transmitter computer: **Calibration** → choose the transmitter and a test
   frequency → **Play test signal**.
2. A phone, signed in with the **teacher** account: **Calibration** → same
   transmitter and frequency.
3. Stand at each of the nine positions → **Measure**. Each measurement is five attempts.
4. Record: **Download all results (CSV)**. Repeat with other phones, other
   frequencies (start with 18,000, 19,000 and 20,000 Hz) and with the other transmitter.
5. Set that transmitter's **profile settings** (lowest / highest frequency, level,
   threshold) to what worked, then start a new session.

Results are stored on the measuring phone. A position you did not measure is unknown.

## 11. Automated tests

```powershell
cd ultrasonic-v3\frontend ; npm.cmd install ; npm.cmd test
cd ..\backend            ; npm.cmd install ; npm.cmd test
```

By default the backend tests use a small in-memory stand-in for MongoDB. To run
them against a real server (the database name must contain `test`, **it is erased**):

```powershell
$env:TEST_MONGODB_URI = "mongodb://localhost:27017/ultrasonic_test"
npm.cmd test
Remove-Item Env:TEST_MONGODB_URI
```

`npm.cmd run test:server` starts the backend with the stand-in, for trying the
screens without MongoDB (data is lost when it stops).

---

## Upgrading an existing deployment

1. End any running attendance session.
2. Push to GitHub and let **both** Render (backend) and Vercel (frontend) redeploy.
   The old frontend does not work with the new backend, or the reverse.
3. Environment variables stay the same. Nothing in the database is changed or removed.
4. Teachers and students reload the site once.

## Deployment (Vercel + Render + MongoDB Atlas)

### Step 1 — MongoDB Atlas (Free Cloud Database)

1. Go to https://cloud.mongodb.com → Create free account
2. Create a free cluster (M0 — Free Forever)
3. Database Access → Add user → username + password → note them down
4. Network Access → Add IP Address → Allow Access from Anywhere (0.0.0.0/0)
5. Clusters → Connect → Drivers → Copy connection string
6. Replace `<password>` in the string with your actual password

```
mongodb+srv://youruser:yourpass@cluster0.xxxxx.mongodb.net/ultrasonic_attendance
```

---

### Step 2 — Deploy Backend to Render.com

1. Push your code to GitHub (backend folder)
2. Go to https://render.com → New → Web Service
3. Connect your GitHub repo
4. Settings:
   - Root Directory: `backend`
   - Build Command: `npm install`
   - Start Command: `npm start`
5. Add Environment Variables:
   ```
   NODE_ENV        = production
   PORT            = 10000
   MONGODB_URI     = (your Atlas connection string)
   JWT_SECRET      = (generate: openssl rand -hex 64)
   JWT_EXPIRES_IN  = 7d
   CLIENT_URL      = https://your-app.vercel.app
   ```
6. Deploy → Copy the URL: `https://your-backend.onrender.com`

---

### Step 3 — Deploy Frontend to Vercel

1. Go to https://vercel.com → New Project
2. Import your GitHub repo
3. Root Directory: `frontend`
4. Add Environment Variables:
   ```
   VITE_API_URL    = https://your-backend.onrender.com/api
   VITE_SOCKET_URL = https://your-backend.onrender.com
   ```
5. Deploy → Copy the URL: `https://your-app.vercel.app`

---

### Step 4 — Update Backend CORS

Go back to Render → your service → Environment → Update:
```
CLIENT_URL = https://your-app.vercel.app
```
Render will auto-redeploy.

---

### Step 5 — Prevent Render Free Tier Sleep

Option A — UptimeRobot (recommended, free):
1. Go to https://uptimerobot.com → Sign up free
2. Add Monitor → HTTP(s)
3. URL: `https://your-backend.onrender.com/api/health`
4. Interval: Every 5 minutes
5. Done — server stays awake 24/7

Option B — Run locally:
```bash
cd backend
BACKEND_URL=https://your-backend.onrender.com/api/health node keep-alive.js
```

---

## Environment Variables Reference

| Where | Variable | Notes |
|---|---|---|
| Render | `NODE_ENV`, `PORT`, `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_URL` | unchanged |
| Vercel | `VITE_API_URL` | `https://your-backend.onrender.com/api` |
| Vercel | `VITE_SOCKET_URL` | `https://your-backend.onrender.com` |

## Troubleshooting Deployment

| Problem | Cause | Fix |
|---------|-------|-----|
| CORS error in browser | CLIENT_URL wrong | Update backend env to match Vercel URL exactly |
| Socket not connecting | VITE_SOCKET_URL wrong | Must be Render URL without /api |
| Mic blocked on phone | HTTP instead of HTTPS | Vercel and Render both provide HTTPS automatically |
| Server timeout (30-60s) | Render free tier sleeping | Set up UptimeRobot |
| "Student not found" | Roll number mismatch | Roll number student types must exactly match teacher's student record |
| Login works, attendance fails | VITE_API_URL wrong | Check both env vars are set on Vercel |
| MongoDB connection failed | IP not whitelisted | MongoDB Atlas → Network Access → Allow 0.0.0.0/0 |

---

## Project structure

```
backend/src
  controllers/  services/attendanceService.js   one place that verifies attendance
  models/       + AttendanceEvent, SessionParticipant
  utils/        rounds, ticket (signed offline proof), profiles
  middleware/   auth, rateLimit
  sockets/
frontend/src
  audio/        profiles, transmitter, detector, dsp, calibration
  offline/      IndexedDB queue, signing, SyncProvider
  sw.template.js   service worker (built into /sw.js)
  pages/
```
#   u l t r a s o n i c - c o d e - c l a s s r o o m  
 #   u l t r a s o n i c - c o d e - c l a s s r o o m  
 