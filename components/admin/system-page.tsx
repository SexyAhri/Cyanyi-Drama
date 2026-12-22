"use client";

import { useState } from "react";
import { LoaderCircle, Save } from "lucide-react";

import { AdminPage } from "@/components/admin/admin-page";
import {
  ADMIN_SETTINGS_FORM_ID,
  AdminSettingsPanel,
  type AdminSettingsPanelStatus,
} from "@/components/agent/shell/admin-settings-panel";
import { Button } from "@/components/ui/button";

export function SystemPage() {
  const [status, setStatus] = useState<AdminSettingsPanelStatus>({
    loading: true,
    saving: false,
  });
  const busy = status.loading || status.saving;
  const saveLabel = status.saving ? "保存中..." : "保存设置";

  return (
    <AdminPage title="系统设置">
      <AdminSettingsPanel
        actions={
          <Button
            aria-label={saveLabel}
            className="max-[380px]:size-8 max-[380px]:px-0"
            disabled={busy}
            form={ADMIN_SETTINGS_FORM_ID}
            title={saveLabel}
            type="submit"
          >
            {status.saving ? <LoaderCircle className="animate-spin" /> : <Save />}
            <span className="max-[380px]:hidden">{saveLabel}</span>
          </Button>
        }
        formId={ADMIN_SETTINGS_FORM_ID}
        onStatusChange={setStatus}
        showPricing={false}
        sectioned
      />
    </AdminPage>
  );
}
