import { changeBindings, listBindingChoices, previewBindings } from "@/lib/model-catalog/bindings";
import { prisma } from "@/lib/server/prisma";
import { modelAdminRequest } from "@/lib/server/model-admin";

export async function GET() {
  return modelAdminRequest(async adminId => {
    const [choices, models] = await Promise.all([
      listBindingChoices(adminId),
      prisma.catalogModel.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true, key: true, enabled: true, capabilities: true, version: true },
      }),
    ]);
    return { choices, models };
  });
}

export async function POST(request: Request) {
  return modelAdminRequest(async adminId => previewBindings(adminId, await request.json().catch(() => null)));
}

export async function PUT(request: Request) {
  return modelAdminRequest(async adminId => changeBindings(adminId, await request.json().catch(() => null)));
}
