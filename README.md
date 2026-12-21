# Eco-Cycle-Server

Smart Waste Collection & Recycling Platform — Express.js + TypeScript + MongoDB Backend API.

## Tech Stack
- Express.js + TypeScript (ESM)
- MongoDB + Mongoose 8
- Better Auth + MongoDB Adapter + JWT (JWKS via jose)
- SSLCommerz Sandbox, Google Gemini AI, Cloudinary, Zod

## Setup
1. Copy `.env.example` to `.env` and fill in your credentials.
2. Run `npm install`.
3. Run `npm run seed` to create initial Admin, Operator, Customer, categories, and areas.
4. Run `npm run dev`.

## Scripts
- `npm run dev` — development server
- `npm run build` — compile TypeScript
- `npm start` — run compiled production server
- `npm run seed` — idempotent seed
- `npm run test:e2e` — run 17-suite E2E tests

## Deployment
Deploy to Render or Railway with build command `npm install && npm run build` and start command `npm start`.
