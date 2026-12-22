import { deleteGroup, listGroups, moveChannels, saveGroup, searchGroupMembers } from "@/lib/channel-groups/service";
import { modelAdminRequest } from "@/lib/server/model-admin";

export async function GET(request: Request) {
  return modelAdminRequest(async adminId => {
    const search = new URL(request.url).searchParams.get("accounts");
    if (search !== null) return { accounts: await searchGroupMembers(search) };
    return { groups: await listGroups(adminId), adminId };
  });
}

export async function PUT(request: Request) {
  return modelAdminRequest(async () => saveGroup(await request.json().catch(() => null)));
}

export async function PATCH(request: Request) {
  return modelAdminRequest(async adminId => moveChannels(adminId, await request.json().catch(() => null)));
}

export async function DELETE(request: Request) {
  return modelAdminRequest(async adminId => deleteGroup(adminId, await request.json().catch(() => null)));
}
