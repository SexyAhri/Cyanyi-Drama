import { NextResponse, type NextRequest } from "next/server";
import { apiRequestPolicy } from "@/lib/server/public-api-policy";
import { checkRequestRate } from "@/lib/server/request-rate-limit";

const noStore = { "Cache-Control": "private, no-store" };

export async function proxy(request: NextRequest) {
  const policy = apiRequestPolicy(request);
  if (!policy.allowed)
    return NextResponse.json({ message: "请从本站的安全页面提交请求" }, { status: 403, headers: noStore });
  if (process.env.NODE_ENV === "production") {
    const rejection = await checkRequestRate(request);
    if (rejection) {
      return NextResponse.json({ message: rejection.message }, {
        status: rejection.status, headers: { ...noStore, "Retry-After": String(rejection.retryAfter) },
      });
    }
  }
  const response = NextResponse.next();
  if (policy.privateResponse) response.headers.set("Cache-Control", noStore["Cache-Control"]);
  return response;
}

export const config = { matcher: "/api/:path*" };
