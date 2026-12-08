# TPL Greige Fabric Lifecycle & Delivery Management System

Full-stack textile greige operations platform covering **Receive -> Stock -> Delivery**, FIFO batch allocation, receive aging analysis, overdue-vs-plan tracking, AI requisition slip OCR, manpower reconciliation, daily executive reporting, and backup/audit governance.

---

## Architecture & Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, SheetJS (`xlsx`)
- **Backend**: Express + `tsx` (`server.ts`, port `3000`) with Vite SSR/SPA middleware in dev
- **Persistence**:
  - Atomic JSON store (`data/records.json`, `data/receives.json`, `data/settings.json`, `data/users.json`, `data/manpower.json`, `data/audit.json`) with `.bak` recovery
  - Optional SQLite engine (`data/tpl_greige.db` via `better-sqlite3`, WAL mode, parameterized queries) enabled with `STORAGE_DRIVER=sqlite`
- **AI OCR**: `@google/genai` server-side proxy (`POST /api/scan-document`) for dyeing/greige requisition slip extraction

---

## Lifecycle & Domain Rules (`RECEIVE -> STOCK -> DELIVERY`)

1. **Receiving (`ReceiveRecord`)**:
   - Tracks Grade (`A` | `B` | `C` | `D` | `Sample`), Development, Customer, Batch Code, Batch Delivery Date, Knitting PO, Yarn Lot, Rolls, KG, Receive Date (`YYYY-MM-DD` wall-clock), and `isOpeningStock`.
   - **Knitting PO Prefix Rule**: `Sample` grade requires `SK...`; all production grades (`A`, `B`, `C`, `D`) require `K...`.
   - **Duplicate Handling**: Uniqueness key is `(Batch, Knitting PO, Yarn Lot)`. Identical full key + date + KG is blocked (`409`); different date/KG on an existing key emits a non-blocking warning.
2. **FIFO Allocation (`allocateDeliveriesToReceives`)**:
   - Links `ReceiveRecord.batch` to `DeliveryRecord.batch` (`status === 'Delivered'` and `!isCancelled`).
   - Allocates delivered KG across multi-lot receives oldest-first (`receiveDate`, then `sl`), deriving `'In Stock'`, `'Partial'` (blue badge), or `'Delivered'`.
3. **Stock & Aging Engine (`src/services/stockService.ts`)**:
   - **Formula**: `Closing Stock = Opening Stock + Received in Period - Delivered in Period`.
   - **Opening Stock**: `isOpeningStock = true` rows count into Opening Stock for `asOfDate >= receiveDate` and are excluded from "Received in Period" KPIs while remaining included in Closing Stock and Aging.
   - **Receive Aging**: Wall-clock calendar day math (`0-3d`, `4-7d`, `8-15d`, `16-30d`, `31-60d`, `60+d`) grouped by Grade, Development, Customer, Knitting PO, and Yarn Lot.
   - **Overdue vs Plan**: Classifies active in-stock lots against `batchDeliveryDate` as `Overdue`, `Due Today`, or `Due Soon` (next 3 days).
   - **Sample Consolidation & Cancelled Exclusion**: All `Sample` records consolidate to `'Sample'` across analytics and exports; `isCancelled === true` rows are excluded from all stock, aging, and delivery metrics.

---

## Security & Role-Based Access Control (RBAC)

- **Public Viewer**: Delivery-only overview dashboard (with optional aggregate-only `Current Stock KG` KPI when enabled by Admin). Requisition slip images and receive ledgers are never exposed publicly.
- **Editor (`editor`)**: Delivery Management workspace, status toggling, OCR scanning, and bulk modify (Delivery only). All Receiving, Stock, Audit Log, and Backup routes return `403 Forbidden`.
- **Admin (`admin`)**: Full Delivery, Receiving, Opening Stock Excel/CSV import, Stock & Aging analytics, Holiday Calendar notes, Branding, User Management, Manpower (`Ctrl+Alt+M`), Audit Log Viewer, and Backups & Restore.
- **Auth Hardening**:
  - Per-user `bcryptjs` password hashes (`cost >= 10`) with forced password rotation on seeded defaults (`mustChangePassword`)
  - HMAC-SHA256 signed sliding session tokens delivered via both `HttpOnly; Secure; SameSite=None; Partitioned` cookies and `Authorization: Bearer` headers
  - `helmet`, allowlisted `cors`, strict Zod request validation, optimistic concurrency `version` checks (`409`), and rate limiting on `/api/login` & `/api/scan-document`.

---

## Backups, Restore & Audit Trail

- **Daily Snapshots (`src/server/backupService.ts`)**: Automated daily snapshots under `data/backups/YYYY-MM-DD` (30-day retention) plus on-demand snapshots, full ZIP export, and safe ZIP/snapshot restore (automatically creating a `pre-restore-*` rollback snapshot first).
- **Audit Log (`src/server/auditLog.ts`)**: Records authentication events, delivery/receive mutations, user changes, settings updates, and backup/restore actions filterable inside **Admin Panel -> Audit Log**.

---

## Getting Started & Scripts

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables in `.env` (see `.env.example`):
   - `GEMINI_API_KEY`: Gemini API key for requisition slip OCR
   - `APP_URL`: Deployed origin URL for CORS allowlist
   - `STORAGE_DRIVER`: `"json"` (default) or `"sqlite"`
3. Run development & production server (port `3000`):
   ```bash
   npm run dev
   ```
4. Verification scripts:
   ```bash
   npm run lint    # TypeScript type-check (tsc --noEmit)
   npm run build   # Production bundle (vite build)
   npm test        # Vitest unit & repository test suite
   ```
