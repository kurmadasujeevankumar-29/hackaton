# JANASETU AI — Complete Project Documentation

**Speak. Report. Track. Get It Resolved.**

JANASETU AI is a full-stack multilingual civic grievance platform built with React, TypeScript, Vite, Tailwind CSS v4, Express, Firebase (Firestore & Google Authentication), server-side Gemini AI, optional Sarvam AI support, and OpenStreetMap Nominatim reverse geocoding.

---

## Table of Contents
1. [Project Overview](#project-overview)
2. [Architecture & Tech Stack](#architecture--tech-stack)
3. [Project Structure](#project-structure)
4. [Implemented Features (Phases 1–7)](#implemented-features)
5. [API Endpoints](#api-endpoints)
6. [Database Schema & Security Rules](#database-schema--security-rules)
7. [Environment Variables](#environment-variables)
8. [Local Development & Build](#local-development--build)
9. [Optional Integrations](#optional-integrations)
10. [Production Notes](#production-notes)

---

## Project Overview

Citizens can report municipal issues (water leakage, drainage problems, garbage accumulation, road damage, damaged streetlights, electricity interruptions, or other civic issues) via voice or text in English, Telugu, or Hindi (with automatic detection for other Indian languages).

Core guarantees:
- **Greetings receive greetings** (`"Hi"`, `"Hello"`, `"Namaste"`, `"నమస్కారం"`, `"नमस्ते"` never trigger a complaint category).
- **Unclear inputs ask for clarification** (never defaults to `Water leakage`).
- **Explicit confirmation before submission** (citizen reviews category, department, priority, description, location, and optional photo evidence).
- **On-demand permissions only** (camera and GPS activate strictly after clicking the button).
- **No mock data or fake success** (complaints are saved atomically to Cloud Firestore before displaying the generated `JSA-YYYY-XXXXXX` Complaint ID).

---

## Architecture & Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`
- **Backend:** Express 4 (`server.ts`, run via `tsx` in development)
- **Database & Auth:** Firebase Firestore (Enterprise Edition) + Firebase Google Authentication
- **AI Classification:**
  - Primary default: `@google/genai` Interactions API (`gemini-3.5-flash-lite`, `thinking_level: "minimal"`, server-side JSON validation, automatic retry)
  - Optional: Sarvam AI v2 Chat Completions (`POST https://api.sarvam.ai/v2/chat/completions`, `sarvam-105b-conversations`) when `SARVAM_API_KEY` is configured
- **Geocoding & Maps:** OpenStreetMap Nominatim server-side reverse-geocoding proxy + embedded OpenStreetMap preview iframe
- **Evidence Storage:** Validated server-side image storage (`/api/evidence/*` stored in confined `uploads/` directory)
- **Typography:** Plus Jakarta Sans + IBM Plex Mono (tabular numerals)

---

## Project Structure

```text
.
├── .env.example                    # Required & optional environment variables (no secrets)
├── .gitignore                      # Git ignore rules
├── eslint.config.js                # ESLint config with Firebase security rules plugin
├── firebase-applet-config.json     # Firebase client configuration (databaseId included)
├── firebase-blueprint.json         # Firestore entity & collection schema blueprint
├── firestore.rules                 # Hardened production Firestore security rules
├── index.html                      # HTML entry point & fonts/metadata
├── metadata.json                   # Application metadata & frame permissions
├── package.json                    # Dependencies & npm scripts
├── README.md                       # Complete project documentation (this file)
├── security_spec.md                # Security invariants & adversarial payload spec
├── server.ts                       # Express backend + Vite middleware + API routes
├── tsconfig.json                   # TypeScript configuration
├── vite.config.ts                  # Vite bundler & Tailwind plugin config
├── public/
│   └── assets/aistudio/            # Original attached prototype HTML reference
└── src/
    ├── App.tsx                     # Root SPA shell, navigation, auth, notifications
    ├── index.css                   # Tailwind v4 tokens, theme & motion styles
    ├── main.tsx                    # React root wrapped in ErrorBoundary
    ├── components/
    │   ├── AdminDashboard.tsx      # RBAC admin console, filters, evidence viewer, updates
    │   ├── CameraEvidence.tsx      # Live getUserMedia camera, preview, upload & validation
    │   ├── ErrorBoundary.tsx       # React runtime error boundary
    │   ├── LocationPicker.tsx      # GPS detection, Nominatim lookup, manual edit & map
    │   ├── ReportPage.tsx          # Voice/chat assistant, AI classification & confirmation
    │   └── TrackPage.tsx           # Public tracking lookup, citizen list & history timeline
    ├── lib/
    │   ├── complaintsService.ts    # Atomic Firestore batch writes & scoped queries
    │   └── firebase.ts             # Firebase init, startup testConnection & error wrapper
    └── shared/
        └── constants.ts            # Shared types, enums, mappings, limits & ID generator
```

---

## Implemented Features

### 1. Bug Fixes & Classification
- Greeting guard for English, Telugu, and Hindi greetings.
- Deterministic clarification for empty, numeric-only, punctuation-only, or ultra-short inputs.
- Server-side multilingual intent detection, language identification, English translation, and department routing with strict server-side normalization.
- Graceful `SpeechRecognition` error handling (`not-allowed`, `no-speech`, `audio-capture`, `network`), unmount cleanup, and muteable TTS (`speechSynthesis`).
- Duplicate submission lock (`useRef` + disabled states).
- Full manual complaint form fallback if voice, AI, camera, or GPS fails.
- Responsive mobile navigation drawer.

### 2. Camera Access & Evidence Upload (`src/components/CameraEvidence.tsx`)
- On-demand `navigator.mediaDevices.getUserMedia()` with desktop webcam fallback and mobile rear/front camera switching.
- Live video preview, canvas capture (compressed JPEG, max 1600px), preview before upload, Retake, and Remove controls.
- Existing image file upload alternative (`JPEG`, `PNG`, `WebP`, max 5 MB).
- Client & server validation including **magic-byte signature verification**.
- Real upload progress bar via `XMLHttpRequest` (`upload.onprogress`).
- Automatic cleanup of all `MediaStream` tracks on capture, close, switch, or unmount.
- Automatic server cleanup (`DELETE /api/evidence/:filename`) when removing/retaking evidence before submission.

### 3. Real-Time Location Detection (`src/components/LocationPicker.tsx`)
- On-demand `navigator.geolocation.getCurrentPosition()` (`enableHighAccuracy: true`, 15s timeout).
- Displays real latitude, longitude, and accuracy in meters (with poor-accuracy warning when `> 100m`).
- Server-side reverse geocoding via OpenStreetMap Nominatim (`POST /api/reverse-geocode`).
- Editable confirmed address input and full manual entry fallback when GPS or reverse geocoding fails.
- Embedded OpenStreetMap preview iframe + external map link when real GPS coordinates exist.
- Never invents coordinates or fake addresses.

### 4. Complaint Submission & Tracking
- Atomic Firestore `writeBatch` creates:
  1. `/complaints/{complaintCode}` (full record)
  2. `/publicTracking/{complaintCode}` (non-PII lookup mirror)
  3. `/complaints/{complaintCode}/history/evt_initial` (status history entry)
  4. `/notifications/notif_{complaintCode}_created` (citizen notification)
- Unique Complaint ID format: `JSA-YYYY-XXXXXX` (crypto-random suffix).
- 6-stage progress timeline:
  1. Complaint Submitted
  2. AI Verified
  3. Forwarded to Department
  4. Department Reviewing
  5. Work in Progress
  6. Issue Resolved
- Public single-document tracking by exact Complaint ID (no list enumeration).
- Signed-in citizens see their recent complaints, uploaded photo evidence, GPS coordinates, and status history.

### 5. Admin Dashboard (`src/components/AdminDashboard.tsx`)
- Protected by Firebase Google Sign-In and verified Firestore RBAC (`admins/{uid}` + bootstrap admin email `26l31a43f1@gmail.com`).
- KPI summary cards (Total, Pending, In Progress, Resolved, Critical) with tabular numerals.
- Category and status breakdowns, live search, and status filter.
- Manage modal showing full description, GPS map link, uploaded evidence photo, department reassignment, priority, estimated resolution window, and remarks.
- Updates atomically synchronize `/complaints`, `/publicTracking`, append `/history`, and notify the citizen.

---

## API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Returns non-secret integration readiness flags (`geminiConfigured`, `sarvamConfigured`, `geocodingProvider`). |
| `POST` | `/api/classify` | Classifies intent, detects language, translates, and routes civic complaints (`{ text, preferredLanguage, hasLocation, locationAddress }`). |
| `POST` | `/api/reverse-geocode` | Reverse-geocodes `{ latitude, longitude }` via OpenStreetMap Nominatim with timeout & error handling. |
| `POST` | `/api/evidence` | Validates MIME type, size (≤ 5 MB), and magic bytes, then stores image in confined `uploads/` directory. |
| `GET` | `/api/evidence/:filename` | Streams validated evidence image with strict filename regex, path-traversal guard, and `nosniff`. |
| `DELETE` | `/api/evidence/:filename` | Deletes temporary uploaded evidence image if removed/retaken before submission. |

---

## Database Schema & Security Rules

See `firebase-blueprint.json`, `firestore.rules`, and `security_spec.md` for full specifications.

Collections:
- `/complaints/{complaintCode}` — Owner/admin readable; verified-user creation only; admin-only updates on workflow fields.
- `/complaints/{complaintCode}/history/{eventId}` — Append-only timeline subcollection.
- `/publicTracking/{complaintCode}` — Non-PII single-doc `get` lookup; `list` denied to prevent scraping.
- `/notifications/{notificationId}` — Strictly owner-scoped read/update (`read` flag only).
- `/admins/{adminUid}` — Read-by-self only; never client-writable.

---

## Environment Variables

Copy `.env.example` to `.env` and populate values on your server (never commit `.env` or expose private keys to the browser):

```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
GEOCODING_CONTACT_EMAIL="contact@janasetu.example"
SARVAM_API_KEY=""
XAI_API_KEY=""
XAI_MODEL="grok-4.7"
```

---

## Local Development & Build

```bash
# Install dependencies
npm install

# Run full-stack development server (Express + Vite on port 3000)
npm run dev

# TypeScript type-check
npm run lint

# Build production client bundle
npm run build

# Start production server
npm start
```

---

## Optional Integrations

- **Sarvam AI:** Set `SARVAM_API_KEY` in your server environment / Secrets panel. The backend calls `POST https://api.sarvam.ai/v2/chat/completions` (`model: "sarvam-105b-conversations"`, header `api-subscription-key`).
- **xAI (Grok):** Set `XAI_API_KEY` (and optional `XAI_MODEL`, default `"grok-4.7"`) in your server environment / Secrets panel. The backend calls `POST https://api.x.ai/v1/chat/completions` (`Authorization: Bearer`, `response_format: { type: "json_object" }`).
- **Provider Order:** `Sarvam AI` (if configured) → `xAI (Grok)` (if configured) → `Gemini` (`gemini-3.5-flash-lite`, default).

---

## Production Notes

- **Evidence Storage:** Currently, validated evidence images are stored on the server's local `uploads/` directory. For multi-instance or persistent cloud deployments, move image storage to Firebase Cloud Storage or Google Cloud Storage with authenticated access rules.
- **Firestore Rules:** Always review and test `firestore.rules` before sharing the app broadly.
- **Security:** Never commit `.env` files, service-account keys, or private credentials into version control or ZIP archives.
