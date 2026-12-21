import { adminPageMetadata } from "../_lib/admin-pages"
import { Suspense } from "react"
import { requireRole } from "@/lib/auth/role-helpers"
import { getAIModels } from "@/lib/db/drizzle"
import { ModelsPageClient } from "./_components"
import { enabledProviderOptions } from "./_lib/provider-options"
import { isProviderEnabled } from "@/lib/ai/enabled-providers"
import { StatsCardsSkeleton } from "./_components/stats-cards"
import { PageBranding } from "@/components/ui/page-branding"
import type { SelectAiModel } from "@/types/db-types"

export const metadata = adminPageMetadata("/admin/models")

export default async function ModelsPage() {
  await requireRole("administrator")

  // Fetch AI models from the database. Rows for providers this deployment
  // does not enable (AI_PROVIDERS) are hidden: they can never run here.
  const models = ((await getAIModels()) as SelectAiModel[] | null)?.filter((model) =>
    isProviderEnabled(model.provider)
  )

  return (
    <Suspense
      fallback={
        <div className="p-6 space-y-6">
          <div className="mb-6">
            <PageBranding />
            <h1 className="text-2xl font-semibold text-gray-900">AI Models Management</h1>
            <p className="text-sm text-muted-foreground mt-1">Loading...</p>
          </div>
          <StatsCardsSkeleton />
        </div>
      }
    >
      <ModelsPageClient
        initialModels={models ?? []}
        providerOptions={enabledProviderOptions()}
      />
    </Suspense>
  )
} 