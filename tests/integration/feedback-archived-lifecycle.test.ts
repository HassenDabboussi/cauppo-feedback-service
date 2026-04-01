import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'bun:test'

const readWorkspaceFile = async (relativePath: string) =>
  readFile(new URL(relativePath, import.meta.url), 'utf8')

describe('feedback archived lifecycle', () => {
  it('keeps ARCHIVED non-terminal in every lifecycle source by reserving only explicit unarchive as the ARCHIVED -> READ transition', async () => {
    const [
      moderationDomainSource,
      reviewRouteSource,
      feedbackRepositorySource,
    ] = await Promise.all([
      readWorkspaceFile('../../src/domains/feedback/moderate-feedback.ts'),
      readWorkspaceFile('../../src/routes/feedback-review.ts'),
      readWorkspaceFile('../../src/persistence/feedback-repository.ts'),
    ])

    const archivedTransitions = [
      ...moderationDomainSource.matchAll(
        /(\w+)\s*:\s*\{\s*from:\s*'ARCHIVED',\s*to:\s*'([A-Z]+)'/gms,
      ),
    ]

    expect(archivedTransitions).toHaveLength(1)
    expect(archivedTransitions[0]?.[1]).toBe('unarchive')
    expect(archivedTransitions[0]?.[2]).toBe('READ')

    const terminalArchivedSources: string[] = []

    if (
      reviewRouteSource.includes("newStatus === 'READ' ? 'SUBMITTED' : 'READ'")
    ) {
      terminalArchivedSources.push('src/routes/feedback-review.ts')
    }

    if (
      feedbackRepositorySource.includes("case 'READ':") &&
      feedbackRepositorySource.includes("return 'SUBMITTED'")
    ) {
      terminalArchivedSources.push('src/persistence/feedback-repository.ts')
    }

    if (terminalArchivedSources.length > 0) {
      throw new Error(
        `ARCHIVED is still treated as terminal outside the canonical moderation state machine in: ${terminalArchivedSources.join(', ')}`,
      )
    }
  })
})
