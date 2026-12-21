import { env } from "../config/env.js";
import { AppError } from "../utils/errors.js";

export function isSSLCommerzConfigured(): boolean {
  return Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD);
}

function getBaseUrl(): string {
  return env.SSLCOMMERZ_IS_LIVE
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

export interface SSLCommerzInitParams {
  transactionId: string;
  amount: number;
  currency?: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  productName: string;
  requestNumber: string;
}

export async function initiateSSLCommerzPayment(params: SSLCommerzInitParams): Promise<{
  gatewayPageURL: string;
  sessionkey: string;
}> {
  if (!isSSLCommerzConfigured()) {
    throw new AppError(
      "SSLCommerz payment gateway is not configured. Please set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD in server/.env.",
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED"
    );
  }

  const backendUrl = env.BETTER_AUTH_URL.replace(/\/$/, "");
  const formData = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    total_amount: params.amount.toFixed(2),
    currency: params.currency || "BDT",
    tran_id: params.transactionId,
    success_url: `${backendUrl}/api/payments/sslcommerz/success`,
    fail_url: `${backendUrl}/api/payments/sslcommerz/fail`,
    cancel_url: `${backendUrl}/api/payments/sslcommerz/cancel`,
    ipn_url: `${backendUrl}/api/payments/sslcommerz/ipn`,
    shipping_method: "NO",
    product_name: params.productName,
    product_category: "Waste Collection Service",
    product_profile: "general",
    cus_name: params.customerName || "Customer",
    cus_email: params.customerEmail,
    cus_add1: params.customerAddress || "Dhaka",
    cus_city: params.customerCity || "Dhaka",
    cus_country: "Bangladesh",
    cus_phone: params.customerPhone || "01700000000",
    value_a: params.requestNumber,
  });

  const response = await fetch(`${getBaseUrl()}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formData.toString(),
  });

  if (!response.ok) {
    throw new AppError(
      `SSLCommerz gateway returned HTTP ${response.status}`,
      502,
      "PAYMENT_GATEWAY_ERROR"
    );
  }

  const data = (await response.json()) as {
    status?: string;
    failedreason?: string;
    GatewayPageURL?: string;
    sessionkey?: string;
  };

  if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw new AppError(
      data.failedreason || "Failed to create SSLCommerz payment session",
      502,
      "PAYMENT_SESSION_FAILED"
    );
  }

  return {
    gatewayPageURL: data.GatewayPageURL,
    sessionkey: data.sessionkey || "",
  };
}

export interface SSLCommerzValidationResult {
  isValid: boolean;
  status: string;
  tran_id: string;
  val_id: string;
  amount: number;
  currency: string;
  bank_tran_id?: string;
  card_type?: string;
  raw: Record<string, unknown>;
}

export async function validateSSLCommerzTransaction(
  valId: string
): Promise<SSLCommerzValidationResult> {
  if (!isSSLCommerzConfigured()) {
    throw new AppError(
      "SSLCommerz payment gateway is not configured.",
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED"
    );
  }

  const query = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    format: "json",
  });

  const response = await fetch(
    `${getBaseUrl()}/validator/api/validationserverAPI.php?${query.toString()}`,
    { method: "GET" }
  );

  if (!response.ok) {
    throw new AppError(
      `SSLCommerz validation API returned HTTP ${response.status}`,
      502,
      "PAYMENT_VALIDATION_ERROR"
    );
  }

  const raw = (await response.json()) as Record<string, unknown>;
  const status = String(raw.status || "");
  const isValid = status === "VALID" || status === "VALIDATED";

  return {
    isValid,
    status,
    tran_id: String(raw.tran_id || ""),
    val_id: String(raw.val_id || valId),
    amount: Number(raw.amount || 0),
    currency: String(raw.currency || "BDT"),
    bank_tran_id: raw.bank_tran_id ? String(raw.bank_tran_id) : undefined,
    card_type: raw.card_type ? String(raw.card_type) : undefined,
    raw,
  };
}
