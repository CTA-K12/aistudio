"use client"

import { useEffect, useState } from "react"
import { ThumbsDown, ThumbsUp } from "lucide-react"
import { PageBranding } from "@/components/ui/page-branding"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { getRoutingReviewAction } from "@/actions/admin/routing-review.actions"
import type { RoutingReviewRow } from "@/lib/db/drizzle/nexus-message-feedback"
import { meridianPortalClassName } from "@/lib/meridian/fonts"

type Days = 1 | 7 | 30 | 90
type Family = "all" | "openai" | "anthropic" | "google"
type Tier = "all" | "light" | "medium" | "high"
type FeedbackFilter = "all" | "rated" | "negative"

const FAMILY_LABELS: Record<string, string> = {
  openai: "ChatGPT",
  anthropic: "Claude",
  google: "Gemini",
}

const SOURCE_LABELS: Record<string, string> = {
  classifier: "Judge",
  deterministic: "Rule",
  fallback: "Fallback",
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function modeLabel(row: RoutingReviewRow): string {
  if (row.experienceMode === "advanced" && row.requestedFamily) {
    return `Advanced · ${FAMILY_LABELS[row.requestedFamily] ?? row.requestedFamily}`
  }
  return "Standard"
}

interface FilterSelectProps<T extends string> {
  label: string
  value: T
  onChange: (value: T) => void
  options: Array<{ value: T; label: string }>
  testId: string
}

function FilterSelect<T extends string>({ label, value, onChange, options, testId }: FilterSelectProps<T>) {
  return (
    <div className="space-y-1">
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      <Select value={value} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger className="w-40" data-testid={testId} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={meridianPortalClassName}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function FeedbackCell({ row }: { row: RoutingReviewRow }) {
  if (row.thumbsUp === 0 && row.thumbsDown === 0) {
    return <span className="text-muted-foreground text-xs">—</span>
  }
  return (
    <div className="space-y-1">
      <div className="flex gap-3 text-sm">
        {row.thumbsUp > 0 && (
          <span className="flex items-center gap-1 text-emerald-700">
            <ThumbsUp className="h-3.5 w-3.5" aria-label="thumbs up" /> {row.thumbsUp}
          </span>
        )}
        {row.thumbsDown > 0 && (
          <span className="flex items-center gap-1 text-red-700">
            <ThumbsDown className="h-3.5 w-3.5" aria-label="thumbs down" /> {row.thumbsDown}
          </span>
        )}
      </div>
      {row.comments.map((comment, index) => (
        <p key={index} className="text-muted-foreground max-w-64 text-xs italic">
          “{comment}”
        </p>
      ))}
    </div>
  )
}

function RoutingTable({ rows }: { rows: RoutingReviewRow[] }) {
  return (
    <Table data-testid="routing-review-table">
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Question (preview)</TableHead>
          <TableHead>Mode</TableHead>
          <TableHead>Decision</TableHead>
          <TableHead>Model</TableHead>
          <TableHead>Feedback</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={`${row.answeredAt}-${index}`}>
            <TableCell className="whitespace-nowrap text-xs">{formatWhen(row.answeredAt)}</TableCell>
            <TableCell className="max-w-72 text-sm">
              {row.questionPreview || <span className="text-muted-foreground">(no text)</span>}
              {row.questionTruncated && "…"}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs">{modeLabel(row)}</TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1">
                {row.tier && <Badge variant="secondary">{row.tier}</Badge>}
                {row.intent && row.intent !== "general" && <Badge variant="outline">{row.intent}</Badge>}
                {row.decisionSource && (
                  <span className="text-muted-foreground text-xs">
                    {SOURCE_LABELS[row.decisionSource] ?? row.decisionSource}
                    {row.confidence !== null && ` ${Math.round(row.confidence * 100)}%`}
                  </span>
                )}
              </div>
              {row.reasonCodes.length > 0 && (
                <p className="text-muted-foreground mt-1 font-mono text-[11px]">
                  {row.reasonCodes.join(", ")}
                </p>
              )}
            </TableCell>
            <TableCell className="text-sm">
              {row.modelName ?? row.modelId ?? "—"}
              {row.fallbackUsed && <span className="text-muted-foreground block text-xs">fallback</span>}
            </TableCell>
            <TableCell><FeedbackCell row={row} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function RoutingReviewClient() {
  const [days, setDays] = useState<Days>(7)
  const [family, setFamily] = useState<Family>("all")
  const [tier, setTier] = useState<Tier>("all")
  const [feedback, setFeedback] = useState<FeedbackFilter>("all")
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState<RoutingReviewRow[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Loading is derived: the filters in view differ from the ones last loaded.
  const queryKey = `${days}|${family}|${tier}|${feedback}|${page}`
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const loading = loadedKey !== queryKey

  useEffect(() => {
    let cancelled = false
    getRoutingReviewAction({
      days,
      family: family === "all" ? undefined : family,
      tier: tier === "all" ? undefined : tier,
      feedback: feedback === "all" ? undefined : feedback,
      page,
    }).then((result) => {
      if (cancelled) return
      if (result.isSuccess) {
        setRows(result.data.rows)
        setHasMore(result.data.hasMore)
        setError(null)
      } else {
        setRows([])
        setHasMore(false)
        setError(result.message)
      }
      setLoadedKey(`${days}|${family}|${tier}|${feedback}|${page}`)
    })
    return () => {
      cancelled = true
    }
  }, [days, family, tier, feedback, page])

  const changeFilter = <T,>(setter: (value: T) => void) => (value: T) => {
    setPage(0)
    setter(value)
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <PageBranding />
        <h1 className="text-2xl font-semibold text-gray-900">Routing Review</h1>
        <p className="text-muted-foreground mt-1 max-w-3xl text-sm">
          How Nexus routed recent questions: the level it chose (light, medium, high),
          whether the judge model, a built-in rule or the fallback decided, which model
          answered, and the feedback staff gave. Questions are shown as a short preview
          only, without names of who asked.
        </p>
      </div>

      <div className="flex flex-wrap gap-4">
        <FilterSelect<string>
          label="Period"
          value={String(days)}
          onChange={(value) => changeFilter(setDays)(Number(value) as Days)}
          options={[
            { value: "1", label: "Last 24 hours" },
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "90", label: "Last 90 days" },
          ]}
          testId="routing-filter-days"
        />
        <FilterSelect<Family>
          label="Vendor"
          value={family}
          onChange={changeFilter(setFamily)}
          options={[
            { value: "all", label: "All vendors" },
            { value: "anthropic", label: "Claude" },
            { value: "openai", label: "ChatGPT" },
            { value: "google", label: "Gemini" },
          ]}
          testId="routing-filter-family"
        />
        <FilterSelect<Tier>
          label="Level"
          value={tier}
          onChange={changeFilter(setTier)}
          options={[
            { value: "all", label: "All levels" },
            { value: "light", label: "Light" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ]}
          testId="routing-filter-tier"
        />
        <FilterSelect<FeedbackFilter>
          label="Feedback"
          value={feedback}
          onChange={changeFilter(setFeedback)}
          options={[
            { value: "all", label: "All answers" },
            { value: "rated", label: "With feedback" },
            { value: "negative", label: "Thumbs down" },
          ]}
          testId="routing-filter-feedback"
        />
      </div>

      {error && (
        <p role="alert" className="text-destructive text-sm">{error}</p>
      )}
      {loading ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : rows.length === 0 && !error ? (
        <p className="text-muted-foreground text-sm" data-testid="routing-review-empty">
          No routed Nexus answers match these filters.
        </p>
      ) : (
        <RoutingTable rows={rows} />
      )}

      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>
          Newer
        </Button>
        <Button variant="outline" size="sm" disabled={!hasMore || loading} onClick={() => setPage(page + 1)}>
          Older
        </Button>
      </div>
    </div>
  )
}
