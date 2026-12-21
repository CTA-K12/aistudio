import { adminPageMetadata } from "../_lib/admin-pages"
import { requireRole } from "@/lib/auth/role-helpers"
import { RoutingReviewClient } from "./_components/routing-review-client"

export const metadata = adminPageMetadata("/admin/routing")

export default async function RoutingReviewPage() {
  await requireRole("administrator")
  return <RoutingReviewClient />
}
