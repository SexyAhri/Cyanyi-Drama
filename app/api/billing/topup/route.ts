import {
  createEpayOrder,
  getTopupConfiguration,
  listPaymentOrders,
} from "@/lib/billing/epay";
import { BillingError } from "@/lib/billing/service";
import { getCurrentUser } from "@/lib/server/auth";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.anonymous) {
    return Response.json({ message: "请先登录" }, { status: 401 });
  }
  const limit = Number(new URL(request.url).searchParams.get("limit") || 20);
  const [config, orders] = await Promise.all([
    getTopupConfiguration(),
    listPaymentOrders(user.id, limit),
  ]);
  return Response.json({ config, orders });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.anonymous) {
    return Response.json({ message: "请先登录" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const amount = typeof body?.amount === "string" || typeof body?.amount === "number"
    ? String(body.amount).trim()
    : "";
  // The gateway receives whole cents and its notification must match the stored amount exactly.
  if (!/^(?:\d+|\d*\.\d{1,2}0*)$/.test(amount)) {
    return Response.json({ message: "TOPUP_AMOUNT_INVALID" }, { status: 400 });
  }
  try {
    const result = await createEpayOrder({
      userId: user.id,
      amount,
      paymentMethod:
        typeof body.paymentMethod === "string" ? body.paymentMethod : "",
      request,
    });
    return Response.json(result, { status: 201 });
  } catch (error) {
    return Response.json(
      { message: error instanceof BillingError ? error.message : "充值订单创建失败，请检查支付配置" },
      { status: error instanceof BillingError ? error.status : 400 },
    );
  }
}
