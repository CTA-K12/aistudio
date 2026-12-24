"use client"

import { useEffect, useState } from "react"
import { getNexusAccessibleRepositoriesAction } from "@/actions/repositories/repository.actions"
import { Badge } from "@/components/ui/badge"

interface RepositoryBadgesProps {
  repositoryIds: number[]
  onRemove: (id: number) => void
}

/**
 * The repositories attached to a prompt, by name. A repository the user can't
 * read (someone else's private one) keeps its number, as does every badge
 * until the names load.
 */
export function RepositoryBadges({ repositoryIds, onRemove }: RepositoryBadgesProps) {
  const [names, setNames] = useState<ReadonlyMap<number, string>>(new Map())
  // Reload when the selection changes: a repository may have just been created.
  const selection = repositoryIds.join(",")

  useEffect(() => {
    if (!selection) return
    let cancelled = false
    getNexusAccessibleRepositoriesAction()
      .then((result) => {
        if (cancelled || !result.isSuccess) return
        setNames(new Map(result.data.map((repository) => [repository.id, repository.name])))
      })
      .catch(() => {
        // The numbers stay; the selection itself still works.
      })
    return () => {
      cancelled = true
    }
  }, [selection])

  if (repositoryIds.length === 0) return null

  return (
    <div className="flex flex-wrap gap-2">
      {repositoryIds.map((id) => {
        const name = names.get(id) ?? `Repository ${id}`
        return (
          <Badge key={id} variant="secondary" className="max-w-full">
            <span className="truncate" title={name}>{name}</span>
            <button
              type="button"
              onClick={() => onRemove(id)}
              className="ml-1 text-xs hover:text-destructive"
              aria-label={`Remove ${name}`}
              title="Remove"
            >
              ×
            </button>
          </Badge>
        )
      })}
    </div>
  )
}
