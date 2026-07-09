# Inventra — Backend Repo

> **NestJS API for decentralized inventory management on Stellar**

This is **Repo 2 of 3** in the Inventra project:

| Repo | Description |
|------|-------------|
| `inventra-contract` | Soroban smart contract (Rust) — on-chain registry, transfers, certificates |
| `inventra-backend` ← you are here | NestJS REST API — metadata, audit trail, low-stock alerts |
| `inventra-frontend` | Next.js inventory dashboard |

---

## What This Backend Does

- Stores off-chain inventory metadata (descriptions, images, tags, low-stock thresholds)
- Mirrors every on-chain state change in PostgreSQL via a 5-second Stellar event poller
- Provides a full REST API for the dashboard
- Sends low-stock notifications when item quantity falls below a configured threshold
- Notifies recipients when stock is transferred to them
- Alerts owners when their items are flagged for audit
- Cross-checks DB ownership against on-chain state via `verify_ownership()`
- Issues JWT tokens via Sign-In With Stellar

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                    NestJS Application                         │
│                                                              │
│  ┌──────────┐  ┌──────────┐  ┌───────────┐  ┌────────────┐  │
│  │Warehouses│  │  Items   │  │ Transfers │  │Adjustments │  │
│  │  Module  │  │  Module  │  │  Module   │  │   Module   │  │
│  └──────────┘  └──────────┘  └───────────┘  └────────────┘  │
│                                    ↑                          │
│                          EventsService (5s Stellar poller)   │
│                          handles all 10 contract events       │
│                                                              │
│  ┌──────────────────┐  ┌──────────────────────────────────┐  │
│  │  PrismaService   │  │        StellarService            │  │
│  │  (PostgreSQL)    │  │  (RPC + ownership verification)  │  │
│  └──────────────────┘  └──────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

---

## Module Overview

| Module | Responsibility |
|--------|---------------|
| `AuthModule` | Sign-In With Stellar (nonce + JWT). Supports OWNER, WAREHOUSE_MANAGER, AUDITOR, ADMIN roles. |
| `UsersModule` | Profile management — name, email, company |
| `WarehousesModule` | Warehouse CRUD, active/inactive status, stock view per warehouse |
| `ItemsModule` | Item CRUD, low-stock detection, on-chain ownership cross-check, sync |
| `TransfersModule` | Record transfers, update item ownership, notify recipients |
| `AdjustmentsModule` | Record stock adjustments, update quantities, trigger consumed state |
| `EventsModule` | Stellar RPC poller (5s cron) — handles all 10 contract events |
| `NotificationsModule` | In-app + email notifications via Nodemailer |
| `HealthModule` | `/health` DB ping endpoint |

---

## API Endpoints

All endpoints prefixed with `/api/v1`. Protected routes require `Authorization: Bearer <JWT>`.

### Auth
| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/auth/nonce?address=G...` | Get challenge nonce |
| `POST` | `/auth/login`              | Submit signed nonce, receive JWT |

### Warehouses
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST`  | `/warehouses`             | ✓ ADMIN | Register warehouse after on-chain tx |
| `GET`   | `/warehouses`             | ✓ | List warehouses (filter: isActive) |
| `GET`   | `/warehouses/:id`         | ✓ | Warehouse detail + current stock |
| `PATCH` | `/warehouses/:id/deactivate` | ✓ ADMIN | Deactivate warehouse |
| `PATCH` | `/warehouses/:id/reactivate` | ✓ ADMIN | Reactivate warehouse |

### Items
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST`  | `/items`                         | ✓ | Register item after on-chain tx |
| `GET`   | `/items`                         | ✓ | List items (filter: owner, warehouse, category, status, search) |
| `GET`   | `/items/my`                      | ✓ | Items owned by authenticated user |
| `GET`   | `/items/:id`                     | ✓ | Full item detail + transfer + adjustment history |
| `GET`   | `/items/:id/verify-ownership?address=G...` | ✓ | Cross-check DB and on-chain ownership |
| `POST`  | `/items/:id/sync`                | ✓ | Sync quantity from chain |

### Transfers
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST`  | `/transfers`              | ✓ | Record transfer after on-chain tx |
| `GET`   | `/transfers`              | ✓ | List transfers (filter: itemId, fromOwner, toOwner, warehouse) |
| `GET`   | `/transfers/my?direction=sent\|received` | ✓ | User's sent or received transfers |
| `GET`   | `/transfers/:id`          | ✓ | Single transfer record |

### Adjustments
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/adjustments`           | ✓ | Record adjustment after on-chain tx |
| `GET`  | `/adjustments/item/:id`  | ✓ | All adjustments for an item |
| `GET`  | `/adjustments/:id`       | ✓ | Single adjustment record |

### Events, Notifications, Health — standard across all Inventra repos

---

## Key Inventra-Specific Feature: Low-Stock Notifications

Every inventory item can have a `lowStockThreshold` configured when it's first registered via `POST /items`. This is a backend-only field — it's not stored on-chain. Whenever `ItemsService.updateQuantity()` is called (by EventsService after a `stock_adjusted` event, or by TransfersService after a partial transfer), it checks:

```typescript
if (item.lowStockThreshold && item.quantity <= item.lowStockThreshold) {
  await notifications.notifyUser(owner, STOCK_LOW, ...)
}
```

This gives businesses a practical alerting layer on top of the on-chain audit trail.

---

## Project Structure

```
inventra-backend/
├── .env.example
├── .gitignore
├── nest-cli.json
├── package.json
├── tsconfig.json
├── README.md
│
├── prisma/
│   └── schema.prisma
│
└── src/
    ├── main.ts
    ├── app.module.ts
    │
    ├── common/
    │   ├── prisma/
    │   ├── stellar/
    │   ├── filters/
    │   ├── interceptors/
    │   ├── guards/
    │   └── decorators/
    │
    └── modules/
        ├── auth/
        ├── users/
        ├── warehouses/
        ├── items/            ← includes items.service.spec.ts
        ├── transfers/
        ├── adjustments/
        ├── events/           ← handles all 10 contract events
        ├── notifications/
        └── health/
```

---

## Setup

```bash
cp .env.example .env
npm install
npx prisma migrate dev --name init
npx prisma generate
npm run start:dev
```

API: `http://localhost:3000/api/v1`
Swagger: `http://localhost:3000/docs`

---

## Running Tests

```bash
npm run test
npm run test:cov
```

---

## Production Checklist

- [ ] Replace in-memory nonce store with Redis
- [ ] Wire up `Keypair.verify()` in `auth.service.ts`
- [ ] Persist `lastProcessedLedger` in DB for crash recovery
- [ ] Set strong `JWT_SECRET`
- [ ] Deploy behind HTTPS

---

## License

MIT
