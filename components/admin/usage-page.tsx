"use client";

import { AdminPage } from "@/components/admin/admin-page";
import { UsageRecordsPanel } from "@/components/usage/usage-records-panel";

export function UsagePage() {
  return (
    <AdminPage title="用量记录">
      <UsageRecordsPanel admin />
    </AdminPage>
  );
}
