import { Router } from "express";
import { Types } from "mongoose";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { generateTransactionId } from "../utils/requestNumber.js";
import { escapeRegex, parsePagination } from "../utils/queryHelpers.js";
import { env } from "../config/env.js";
import {
  initiateSSLCommerzPayment,
  validateSSLCommerzTransaction,
} from "../services/sslcommerz.service.js";
import { createNotification, notifyAllAdmins } from "../services/notification.service.js";

const router = Router();

// Helper: idempotent server-side SSLCommerz transaction verification
async function processVerifiedSSLCommerzPayment(tranId: string, valId: string) {
  const tx = await PaymentTransaction.findOne({ transactionId: tranId });
  if (!tx) {
    throw new AppError("Transaction record not found.", 404, "TRANSACTION_NOT_FOUND");
  }

  // Idempotent: if already PAID, return immediately without double-processing
  if (tx.status === "PAID") {
    return { alreadyProcessed: true, transaction: tx };
  }

  // Server-side validation with SSLCommerz validation API (NEVER trust client/redirect params alone)
  const validation = await validateSSLCommerzTransaction(valId);
  if (!validation.isValid) {
    tx.status = "FAILED";
    tx.gatewayResponse = validation.raw;
    await tx.save();
    throw new AppError("Gateway transaction verification failed.", 400, "VERIFICATION_FAILED");
  }

  // Verify transaction ID and amount match strictly
  if (validation.tran_id !== tx.transactionId) {
    throw new AppError("Transaction ID mismatch during verification.", 400, "TRAN_ID_MISMATCH");
  }

  const request = await CollectionRequest.findById(tx.requestId);
  if (!request) {
    throw new AppError("Associated collection request not found.", 404, "REQUEST_NOT_FOUND");
  }

  const expectedAmount = Number((request.finalFee ?? tx.amount).toFixed(2));
  if (Math.abs(validation.amount - expectedAmount) > 0.5) {
    throw new AppError(
      `Verified amount (${validation.amount}) does not match expected fee (${expectedAmount}).`,
      400,
      "AMOUNT_MISMATCH"
    );
  }

  // Check duplicate PAID payment prevention for the same request
  const existingPaid = await PaymentTransaction.findOne({
    requestId: request._id,
    status: "PAID",
  });
  if (existingPaid && existingPaid._id.toString() !== tx._id.toString()) {
    return { alreadyProcessed: true, transaction: existingPaid };
  }

  // Atomic conditional update to prevent race-condition double processing
  const updatedTx = await PaymentTransaction.findOneAndUpdate(
    { _id: tx._id, status: { $ne: "PAID" } },
    {
      $set: {
        status: "PAID",
        valId: validation.val_id,
        bankTranId: validation.bank_tran_id,
        cardType: validation.card_type,
        paymentMethod: validation.card_type || "SSLCommerz",
        gatewayResponse: validation.raw,
        verifiedAt: new Date(),
        paidAt: new Date(),
      },
    },
    { new: true }
  );

  if (!updatedTx) {
    return { alreadyProcessed: true, transaction: tx };
  }

  // Update CollectionRequest statuses atomically
  await CollectionRequest.findOneAndUpdate(
    { _id: request._id, paymentStatus: { $ne: "PAID" } },
    {
      $set: {
        paymentStatus: "PAID",
        status: "PAID",
      },
      $push: {
        statusHistory: {
          status: "PAID",
          note: `Payment verified via SSLCommerz (TXN: ${tx.transactionId})`,
          changedBy: request.customerId,
          changedAt: new Date(),
        },
      },
    }
  );

  const notifications = [
    createNotification({
      recipientId: request.customerId,
      title: "Payment Successful",
      message: `Your payment of BDT ${expectedAmount.toFixed(2)} for request ${request.requestNumber} (TXN: ${tx.transactionId}) is confirmed.`,
      type: "PAYMENT_COMPLETED",
      relatedRequestId: request._id,
    }),
    notifyAllAdmins({
      title: "Payment Received",
      message: `Payment of BDT ${expectedAmount.toFixed(2)} received for request ${request.requestNumber}.`,
      type: "PAYMENT_COMPLETED",
      relatedRequestId: request._id,
    }),
  ];

  if (request.assignedOperatorId) {
    notifications.push(
      createNotification({
        recipientId: request.assignedOperatorId,
        title: "Request Paid — Ready for Recycling",
        message: `Customer completed payment for request ${request.requestNumber}. You can now record sorting and recycling details.`,
        type: "PAYMENT_COMPLETED",
        relatedRequestId: request._id,
      })
    );
  }

  await Promise.all(notifications);

  return { alreadyProcessed: false, transaction: updatedTx };
}

// List payment history (Customer: own only; Admin: all)
router.get(
  "/",
  authenticate,
  requireRole("CUSTOMER", "ADMIN"),
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const { page, limit, skip } = parsePagination(req.query, 15);

    const filter: Record<string, unknown> = {};
    if (req.user!.role === "CUSTOMER") {
      filter.customerId = new Types.ObjectId(req.user!.id);
    }
    if (status && status !== "ALL") {
      filter.status = status;
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { transactionId: { $regex: safeSearch, $options: "i" } },
        { requestNumber: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [transactions, total] = await Promise.all([
      PaymentTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PaymentTransaction.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: transactions,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

// View single transaction details (ownership verified)
router.get(
  "/:id",
  authenticate,
  requireRole("CUSTOMER", "ADMIN"),
  asyncHandler(async (req, res) => {
    const tx = await PaymentTransaction.findById(req.params.id).lean();
    if (!tx) {
      throw new AppError("Payment transaction not found.", 404, "TRANSACTION_NOT_FOUND");
    }

    if (
      req.user!.role === "CUSTOMER" &&
      tx.customerId.toString() !== req.user!.id
    ) {
      throw new AppError("Access denied to this payment record.", 403, "FORBIDDEN");
    }

    res.json({ success: true, data: tx });
  })
);

// Customer: initiate SSLCommerz payment session
router.post(
  "/initiate",
  authenticate,
  requireRole("CUSTOMER"),
  asyncHandler(async (req, res) => {
    const requestId = String(req.body?.requestId || "");
    if (!requestId) {
      throw new AppError("Collection requestId is required.", 400, "MISSING_REQUEST_ID");
    }

    const request = await CollectionRequest.findById(requestId);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.customerId.toString() !== req.user!.id) {
      throw new AppError("You can only pay for your own collection requests.", 403, "FORBIDDEN");
    }

    if (request.paymentStatus === "PAID" || request.status === "PAID" || request.status === "COMPLETED") {
      throw new AppError(
        "This collection request has already been paid.",
        409,
        "ALREADY_PAID"
      );
    }

    if (request.status !== "AWAITING_PAYMENT") {
      throw new AppError(
        `Payment can only be initiated when request status is AWAITING_PAYMENT (current: ${request.status}).`,
        400,
        "NOT_AWAITING_PAYMENT"
      );
    }

    if (!request.finalFee || request.finalFee <= 0) {
      throw new AppError(
        "Final collection fee is not available yet.",
        400,
        "INVALID_FINAL_FEE"
      );
    }

    // Check if an existing PAID transaction already exists
    const existingPaid = await PaymentTransaction.findOne({
      requestId: request._id,
      status: "PAID",
    });
    if (existingPaid) {
      throw new AppError("Duplicate payment blocked: request is already paid.", 409, "ALREADY_PAID");
    }

    const transactionId = generateTransactionId();

    const session = await initiateSSLCommerzPayment({
      transactionId,
      amount: request.finalFee,
      currency: "BDT",
      customerName: req.user!.name,
      customerEmail: req.user!.email,
      customerPhone: req.user!.phone || request.customerSnapshot.phone || "01700000000",
      customerAddress: request.pickupAddress,
      customerCity: request.city,
      productName: `Waste Collection ${request.requestNumber}`,
      requestNumber: request.requestNumber,
    });

    const tx = await PaymentTransaction.create({
      requestId: request._id,
      requestNumber: request.requestNumber,
      customerId: request.customerId,
      transactionId,
      gateway: "SSLCOMMERZ",
      amount: request.finalFee,
      currency: "BDT",
      status: "PENDING",
    });

    request.paymentStatus = "PENDING";
    await request.save();

    res.json({
      success: true,
      message: "Payment session created.",
      data: {
        gatewayPageURL: session.gatewayPageURL,
        transactionId: tx.transactionId,
        amount: tx.amount,
      },
    });
  })
);

// SSLCommerz Success Callback (POST from gateway)
router.post(
  "/sslcommerz/success",
  asyncHandler(async (req, res) => {
    const tranId = String(req.body?.tran_id || "");
    const valId = String(req.body?.val_id || "");

    if (!tranId || !valId) {
      return res.redirect(`${env.CLIENT_URL}/dashboard/payments?status=failed&reason=missing_params`);
    }

    try {
      await processVerifiedSSLCommerzPayment(tranId, valId);
      return res.redirect(
        `${env.CLIENT_URL}/dashboard/payments?status=success&tran_id=${encodeURIComponent(tranId)}`
      );
    } catch (err) {
      console.error("[SSLCommerz Success Verification Failed]", err);
      return res.redirect(
        `${env.CLIENT_URL}/dashboard/payments?status=failed&tran_id=${encodeURIComponent(tranId)}`
      );
    }
  })
);

// SSLCommerz IPN (Instant Payment Notification - server-to-server idempotent webhook)
router.post(
  "/sslcommerz/ipn",
  asyncHandler(async (req, res) => {
    const tranId = String(req.body?.tran_id || "");
    const valId = String(req.body?.val_id || "");
    const status = String(req.body?.status || "");

    if (!tranId) {
      return res.status(400).json({ success: false, message: "Missing tran_id" });
    }

    if (status === "VALID" && valId) {
      const result = await processVerifiedSSLCommerzPayment(tranId, valId);
      return res.json({ success: true, ...result });
    }

    // Mark failed if IPN reports failure
    const tx = await PaymentTransaction.findOne({ transactionId: tranId });
    if (tx && tx.status !== "PAID") {
      tx.status = "FAILED";
      tx.gatewayResponse = req.body;
      await tx.save();
      await CollectionRequest.findOneAndUpdate(
        { _id: tx.requestId, paymentStatus: { $ne: "PAID" } },
        { $set: { paymentStatus: "FAILED" } }
      );
    }

    res.json({ success: true, message: "IPN processed" });
  })
);

// SSLCommerz Fail Callback
router.post(
  "/sslcommerz/fail",
  asyncHandler(async (req, res) => {
    const tranId = String(req.body?.tran_id || "");
    if (tranId) {
      const tx = await PaymentTransaction.findOne({ transactionId: tranId });
      if (tx && tx.status !== "PAID") {
        tx.status = "FAILED";
        tx.gatewayResponse = req.body;
        await tx.save();
        // Keep request in AWAITING_PAYMENT so customer can retry
        await CollectionRequest.findOneAndUpdate(
          { _id: tx.requestId, paymentStatus: { $ne: "PAID" } },
          { $set: { paymentStatus: "FAILED" } }
        );
      }
    }

    return res.redirect(
      `${env.CLIENT_URL}/dashboard/payments?status=failed&tran_id=${encodeURIComponent(tranId)}`
    );
  })
);

// SSLCommerz Cancel Callback
router.post(
  "/sslcommerz/cancel",
  asyncHandler(async (req, res) => {
    const tranId = String(req.body?.tran_id || "");
    if (tranId) {
      const tx = await PaymentTransaction.findOne({ transactionId: tranId });
      if (tx && tx.status !== "PAID") {
        tx.status = "CANCELLED";
        tx.gatewayResponse = req.body;
        await tx.save();
        // Reset paymentStatus to UNPAID so customer can retry cleanly
        await CollectionRequest.findOneAndUpdate(
          { _id: tx.requestId, paymentStatus: { $ne: "PAID" } },
          { $set: { paymentStatus: "UNPAID" } }
        );
      }
    }

    return res.redirect(
      `${env.CLIENT_URL}/dashboard/payments?status=cancelled&tran_id=${encodeURIComponent(tranId)}`
    );
  })
);

export default router;
