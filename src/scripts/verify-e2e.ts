import assert from "node:assert/strict";
import http from "node:http";
import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { initAuth } from "../config/auth.js";
import { createApp } from "../app.js";
import { runSeed } from "./seed.js";
import { env } from "../config/env.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";

async function loginAndGetJwt(baseUrl: string, email: string, password: string): Promise<string> {
  const signInRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(signInRes.status, 200, `Login failed for ${email}: ${await signInRes.clone().text()}`);

  const setCookies = signInRes.headers.getSetCookie?.() || [];
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");

  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    method: "GET",
    headers: { Cookie: cookieHeader, Origin: env.CLIENT_URL },
  });
  assert.equal(tokenRes.status, 200, `Token fetch failed for ${email}`);
  const tokenJson = (await tokenRes.json()) as { token?: string };
  assert.ok(tokenJson.token, `Missing JWT token for ${email}`);
  return tokenJson.token;
}

async function api(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

async function runTests() {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();

  await connectDatabase(uri);
  initAuth();
  await runSeed();
  // Verify seed is idempotent
  await runSeed();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  // Align BETTER_AUTH_URL issuer/audience for test run if needed
  console.log(`[E2E] Server running on ${baseUrl}`);

  let passed = 0;
  const check = (name: string) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${name}`);
  };

  try {
    // 1. Health & Public Categories / Areas
    const health = await api(baseUrl, "/api/health");
    assert.equal(health.status, 200);
    const catsRes = await api(baseUrl, "/api/categories");
    assert.equal(catsRes.status, 200);
    const categories = catsRes.json.data as Array<{ _id: string; name: string; pricePerKg: number }>;
    assert.ok(categories.length >= 6);
    const areasRes = await api(baseUrl, "/api/areas");
    const areas = areasRes.json.data as Array<{ _id: string; name: string }>;
    assert.ok(areas.length >= 5);
    check("Public health, active categories, and active areas load from MongoDB");

    // 2. Public Registration CANNOT escalate role to ADMIN
    const regRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "Attempted Escalation",
        email: "customer2@ecocycle.com",
        password: "Password@123",
        phone: "+8801700000099",
        role: "ADMIN", // Must be ignored!
      }),
    });
    assert.equal(regRes.status, 200);
    const customer2Token = await loginAndGetJwt(baseUrl, "customer2@ecocycle.com", "Password@123");
    const me2 = await api(baseUrl, "/api/users/me", { token: customer2Token });
    assert.equal((me2.json.data as { role: string }).role, "CUSTOMER");
    check("Public registration strictly forces CUSTOMER role (privilege escalation blocked)");

    // 3. Login Admin, Operator, Customer & Verify JWT + Unauthorized Rejection
    const adminToken = await loginAndGetJwt(baseUrl, env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
    const operatorToken = await loginAndGetJwt(baseUrl, "operator@ecocycle.com", "Operator@123456");
    const customerToken = await loginAndGetJwt(baseUrl, "customer@ecocycle.com", "Customer@123456");

    const noToken = await api(baseUrl, "/api/requests");
    assert.equal(noToken.status, 401);
    const badToken = await api(baseUrl, "/api/requests", { token: "invalid.jwt.token" });
    assert.equal(badToken.status, 401);
    const custHitsAdmin = await api(baseUrl, "/api/dashboard/admin", { token: customerToken });
    assert.equal(custHitsAdmin.status, 403);
    const opHitsAdmin = await api(baseUrl, "/api/dashboard/admin", { token: operatorToken });
    assert.equal(opHitsAdmin.status, 403);
    check("JWT Bearer verification & RBAC enforce 401/403 across all roles");

    // 4. Admin Category CRUD (create -> update -> delete unused)
    const createCat = await api(baseUrl, "/api/categories", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Textile Scrap",
        description: "Clean cotton and fabric offcuts for textile recycling.",
        image: "https://images.unsplash.com/photo-1558769132-cb1aea458c5e?auto=format&fit=crop&w=800&q=80",
        pricePerKg: 20,
        acceptedExamples: ["Old clothes", "Fabric scraps"],
      },
    });
    assert.equal(createCat.status, 201);
    const tempCatId = (createCat.json.data as { _id: string })._id;
    const delUnusedCat = await api(baseUrl, `/api/categories/${tempCatId}`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.equal(delUnusedCat.status, 200);
    assert.equal(delUnusedCat.json.action, "DELETED");
    check("Admin Category CRUD (create & delete unused) verified");

    // 5. Admin Creates Operator 2 via Trusted Backend
    const op2Create = await api(baseUrl, "/api/users/operators", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Kamrul Hasan",
        email: "operator2@ecocycle.com",
        phone: "+8801700000022",
        password: "Operator2@123",
      },
    });
    assert.equal(op2Create.status, 201);
    assert.equal((op2Create.json.data as { role: string }).role, "OPERATOR");
    const operator2Token = await loginAndGetJwt(baseUrl, "operator2@ecocycle.com", "Operator2@123");
    check("Admin trusted Operator creation verified");

    // 6. Customer Creates Multi-Category Request + Estimated Fee Calculation + Duplicate/Date Guards
    const cat1 = categories[0]; // Plastic 15/kg
    const cat2 = categories[1]; // Paper 12/kg

    // Duplicate category in same request must be rejected
    const dupCatReq = await api(baseUrl, "/api/requests", {
      method: "POST",
      token: customerToken,
      body: {
        items: [
          { categoryId: cat1._id, estimatedWeightKg: 5 },
          { categoryId: cat1._id, estimatedWeightKg: 3 },
        ],
        pickupAddress: "House 14, Road 7, Dhanmondi",
        areaId: areas[0]._id,
        preferredDate: "2026-12-28",
        preferredTimeSlot: "09:00 AM - 11:00 AM",
      },
    });
    assert.equal(dupCatReq.status, 400);

    // Invalid date year (20026) must be rejected
    const badDateReq = await api(baseUrl, "/api/requests", {
      method: "POST",
      token: customerToken,
      body: {
        items: [{ categoryId: cat1._id, estimatedWeightKg: 5 }],
        pickupAddress: "House 14, Road 7, Dhanmondi",
        areaId: areas[0]._id,
        preferredDate: "20026-12-28",
        preferredTimeSlot: "09:00 AM - 11:00 AM",
      },
    });
    assert.equal(badDateReq.status, 400);

    const createReq = await api(baseUrl, "/api/requests", {
      method: "POST",
      token: customerToken,
      body: {
        items: [
          { categoryId: cat1._id, estimatedWeightKg: 10, description: "PET bottles" },
          { categoryId: cat2._id, estimatedWeightKg: 5, description: "Cardboard boxes" },
        ],
        pickupAddress: "House 14, Road 7, Dhanmondi",
        areaId: areas[0]._id,
        preferredDate: "2026-12-28",
        preferredTimeSlot: "09:00 AM - 11:00 AM",
      },
    });
    assert.equal(createReq.status, 201);
    const reqDoc = createReq.json.data as {
      _id: string;
      requestNumber: string;
      estimatedFee: number;
      status: string;
      paymentStatus: string;
    };
    const expectedEst = Number((10 * cat1.pricePerKg + 5 * cat2.pricePerKg).toFixed(2));
    assert.equal(reqDoc.estimatedFee, expectedEst);
    assert.equal(reqDoc.status, "REQUESTED");
    assert.equal(reqDoc.paymentStatus, "UNPAID");

    // Historical Price Snapshot Test: Admin raises cat1 price AFTER request creation; old request must keep original price!
    const priceBump = await api(baseUrl, `/api/categories/${cat1._id}`, {
      method: "PATCH",
      token: adminToken,
      body: { pricePerKg: cat1.pricePerKg + 50 },
    });
    assert.equal(priceBump.status, 200);
    check("Customer multi-category request, duplicate/date guards, and historical price snapshot verified");

    // 7. Resource Ownership: Customer 2 blocked from Customer 1's request
    const crossCust = await api(baseUrl, `/api/requests/${reqDoc._id}`, { token: customer2Token });
    assert.equal(crossCust.status, 403);
    check("Customer resource ownership isolation verified (403 on other customer's request)");

    // 8. Admin Approves & Assigns Operator 1
    const opsList = await api(baseUrl, "/api/users/operators", { token: adminToken });
    const op1 = (opsList.json.data as Array<{ _id: string; email: string }>).find(
      (o) => o.email === "operator@ecocycle.com"
    )!;
    const approveRes = await api(baseUrl, `/api/requests/${reqDoc._id}/approve`, {
      method: "PATCH",
      token: adminToken,
      body: { operatorId: op1._id },
    });
    assert.equal(approveRes.status, 200);
    assert.equal((approveRes.json.data as { status: string }).status, "APPROVED");
    check("Admin request approval & operator assignment verified");

    // 9. Operator Ownership: Operator 2 blocked from Operator 1's assigned request
    const crossOp = await api(baseUrl, `/api/requests/${reqDoc._id}`, { token: operator2Token });
    assert.equal(crossOp.status, 403);
    check("Operator resource ownership isolation verified (403 on other operator's request)");

    // 10. Operator Schedules Pickup -> Records Actual Weights -> Confirms Backend Final Fee
    const schedRes = await api(baseUrl, `/api/requests/${reqDoc._id}/schedule`, {
      method: "PATCH",
      token: operatorToken,
      body: { confirmedPickupDate: "2026-12-28", confirmedTimeSlot: "09:00 AM - 11:00 AM" },
    });
    assert.equal(schedRes.status, 200);
    assert.equal((schedRes.json.data as { status: string }).status, "SCHEDULED");

    const collectRes = await api(baseUrl, `/api/requests/${reqDoc._id}/collect`, {
      method: "PATCH",
      token: operatorToken,
      body: {
        items: [
          { categoryId: cat1._id, actualWeightKg: 12 },
          { categoryId: cat2._id, actualWeightKg: 6 },
        ],
        collectionNotes: "Weighed on calibrated scale",
      },
    });
    assert.equal(collectRes.status, 200);
    assert.equal((collectRes.json.data as { status: string }).status, "COLLECTED");

    const feeRes = await api(baseUrl, `/api/requests/${reqDoc._id}/confirm-fee`, {
      method: "PATCH",
      token: operatorToken,
    });
    assert.equal(feeRes.status, 200);
    const expectedFinal = Number((12 * cat1.pricePerKg + 6 * cat2.pricePerKg).toFixed(2));
    assert.equal((feeRes.json.data as { finalFee: number }).finalFee, expectedFinal);
    assert.equal((feeRes.json.data as { status: string }).status, "AWAITING_PAYMENT");
    check("Operator scheduling, actual weight recording, and backend final fee calculation verified");

    // 11. Security: Customer cannot cancel after collection; Recycling blocked before payment
    const lateCancel = await api(baseUrl, `/api/requests/${reqDoc._id}/cancel`, {
      method: "PATCH",
      token: customerToken,
    });
    assert.equal(lateCancel.status, 400);

    const prematureRecycle = await api(baseUrl, `/api/recycling/${reqDoc._id}`, {
      method: "POST",
      token: operatorToken,
      body: {
        categoryId: cat1._id,
        recyclableWeightKg: 10,
        nonRecyclableWeightKg: 2,
        processingStatus: "PROCESSED",
      },
    });
    assert.equal(prematureRecycle.status, 400);
    check("Post-collection cancellation blocked & pre-payment recycling blocked");

    // 12. Payment Security: Customer 2 cannot initiate payment for Customer 1's request
    const crossPay = await api(baseUrl, "/api/payments/initiate", {
      method: "POST",
      token: customer2Token,
      body: { requestId: reqDoc._id },
    });
    assert.equal(crossPay.status, 403);
    check("Payment ownership check blocks paying for another customer's request (403)");

    // 13. Simulate Verified DB Payment Record + Duplicate PAID Prevention + Payment Ownership
    const paidTx = await PaymentTransaction.create({
      requestId: reqDoc._id,
      requestNumber: reqDoc.requestNumber,
      customerId: (await CollectionRequest.findById(reqDoc._id))!.customerId,
      transactionId: "TXN-TEST-VERIFIED-001",
      gateway: "SSLCOMMERZ",
      amount: expectedFinal,
      currency: "BDT",
      status: "PAID",
      paidAt: new Date(),
      verifiedAt: new Date(),
    });
    await CollectionRequest.findByIdAndUpdate(reqDoc._id, {
      $set: { status: "PAID", paymentStatus: "PAID" },
    });

    // Customer 2 must be blocked from viewing Customer 1's payment transaction
    const crossTx = await api(baseUrl, `/api/payments/${paidTx._id}`, { token: customer2Token });
    assert.equal(crossTx.status, 403);

    // Attempting to initiate payment again on PAID request must return 409 ALREADY_PAID
    const dupPay = await api(baseUrl, "/api/payments/initiate", {
      method: "POST",
      token: customerToken,
      body: { requestId: reqDoc._id },
    });
    assert.equal(dupPay.status, 409);
    check("Duplicate payment prevention (409) & payment transaction ownership (403) verified");

    // 14. Recycling Validation & Completion
    const centersRes = await api(baseUrl, "/api/recycling-centers", { token: operatorToken });
    const center1 = (centersRes.json.data as Array<{ _id: string }>)[0];

    // Mismatched sum MUST fail (10 + 3 != 12)
    const badRecycle = await api(baseUrl, `/api/recycling/${reqDoc._id}`, {
      method: "POST",
      token: operatorToken,
      body: {
        categoryId: cat1._id,
        recyclableWeightKg: 10,
        nonRecyclableWeightKg: 3,
        recyclingCenterId: center1._id,
        processingStatus: "PROCESSED",
      },
    });
    assert.equal(badRecycle.status, 400);

    // Valid recycling for cat1 (10 + 2 = 12)
    const rec1 = await api(baseUrl, `/api/recycling/${reqDoc._id}`, {
      method: "POST",
      token: operatorToken,
      body: {
        categoryId: cat1._id,
        recyclableWeightKg: 10,
        nonRecyclableWeightKg: 2,
        recyclingCenterId: center1._id,
        processingStatus: "PROCESSED",
      },
    });
    assert.equal(rec1.status, 200);

    // Premature completion MUST fail because cat2 is not yet PROCESSED
    const earlyComplete = await api(baseUrl, `/api/recycling/${reqDoc._id}/complete`, {
      method: "PATCH",
      token: operatorToken,
    });
    assert.equal(earlyComplete.status, 400);

    // Valid recycling for cat2 (5 + 1 = 6)
    const rec2 = await api(baseUrl, `/api/recycling/${reqDoc._id}`, {
      method: "POST",
      token: operatorToken,
      body: {
        categoryId: cat2._id,
        recyclableWeightKg: 5,
        nonRecyclableWeightKg: 1,
        recyclingCenterId: center1._id,
        processingStatus: "PROCESSED",
      },
    });
    assert.equal(rec2.status, 200);

    // Now completion MUST succeed
    const completeRes = await api(baseUrl, `/api/recycling/${reqDoc._id}/complete`, {
      method: "PATCH",
      token: operatorToken,
    });
    assert.equal(completeRes.status, 200);
    assert.equal((completeRes.json.data as { status: string }).status, "COMPLETED");
    check("Recycling weight validation & all-categories-processed completion verified");

    // 15. Challenge 3: Dashboard Aggregations (Customer, Operator, Admin)
    const [custDash, opDash, adminDash] = await Promise.all([
      api(baseUrl, "/api/dashboard/customer", { token: customerToken }),
      api(baseUrl, "/api/dashboard/operator", { token: operatorToken }),
      api(baseUrl, "/api/dashboard/admin", { token: adminToken }),
    ]);
    assert.equal(custDash.status, 200);
    assert.equal(opDash.status, 200);
    assert.equal(adminDash.status, 200);
    const adminSummary = (adminDash.json.data as { summary: Record<string, number> }).summary;
    assert.equal(adminSummary.completedRequests, 1);
    assert.equal(adminSummary.totalWasteCollectedKg, 18);
    assert.equal(adminSummary.totalRecycledWasteKg, 15);
    assert.equal(adminSummary.totalRevenue, expectedFinal);
    check("Challenge 3 MongoDB aggregations (Customer, Operator, Admin) verified");

    // 16. Notifications & Deactivating Used Category
    const notifs = await api(baseUrl, "/api/notifications", { token: customerToken });
    assert.equal(notifs.status, 200);
    assert.ok((notifs.json.unreadCount as number) >= 3);
    const readAll = await api(baseUrl, "/api/notifications/read-all", {
      method: "PATCH",
      token: customerToken,
    });
    assert.equal(readAll.status, 200);

    const delUsedCat = await api(baseUrl, `/api/categories/${cat1._id}`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.equal(delUsedCat.status, 200);
    assert.equal(delUsedCat.json.action, "DEACTIVATED");
    check("In-app notifications & safe deactivation of used categories verified");

    // 17. Pagination NaN Safety, Inactive Category Privacy, & Deactivated Operator Block
    const badPage = await api(baseUrl, "/api/requests?page=abc&limit=-5", { token: adminToken });
    assert.equal(badPage.status, 200);
    assert.equal((badPage.json.pagination as { page: number }).page, 1);

    // Non-admin calling ?includeInactive=true must NOT see deactivated cat1
    const pubInactiveTry = await api(baseUrl, "/api/categories?includeInactive=true");
    const pubIds = (pubInactiveTry.json.data as Array<{ _id: string }>).map((c) => c._id);
    assert.ok(!pubIds.includes(cat1._id), "Public caller should not see inactive categories");

    // Admin calling ?includeInactive=true MUST see deactivated cat1
    const adminInactiveTry = await api(baseUrl, "/api/categories?includeInactive=true", {
      token: adminToken,
    });
    const adminIds = (adminInactiveTry.json.data as Array<{ _id: string }>).map((c) => c._id);
    assert.ok(adminIds.includes(cat1._id), "Admin should see inactive categories");

    // Deactivate Operator 2 and verify immediate 403 block
    const op2Id = (op2Create.json.data as { _id: string })._id;
    await api(baseUrl, `/api/users/operators/${op2Id}`, {
      method: "PATCH",
      token: adminToken,
      body: { isActive: false },
    });
    const deactAttempt = await api(baseUrl, "/api/requests", { token: operator2Token });
    assert.equal(deactAttempt.status, 403);
    check("Pagination NaN guard, inactive category privacy, and deactivated operator block verified");

    console.log(`\n[E2E] ALL ${passed} VERIFICATION SUITES PASSED!`);
  } finally {
    server.close();
    await disconnectDatabase();
    await mongod.stop();
  }
}

runTests().catch((err) => {
  console.error("[E2E] FAILED:", err);
  process.exit(1);
});
