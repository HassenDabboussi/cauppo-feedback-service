import type { ListFeedbackItem } from './list-feedback'

export const feedbackSummaryPeriods = [
  'today',
  'week',
  'month',
  'year',
  'all',
] as const

export type FeedbackSummaryPeriod = (typeof feedbackSummaryPeriods)[number]

export type ManagerFeedbackSummary = {
  period: FeedbackSummaryPeriod
  startDate: string | null
  endDate: string | null
  summary: {
    averageRating: number
    totalCount: number
    newCount: number
    readCount: number
    archivedCount: number
  }
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>
}

const toIsoDate = (value: Date) => value.toISOString().slice(0, 10)

const startOfUtcDay = (value: Date) =>
  new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  )

const getSummaryWindow = (
  period: FeedbackSummaryPeriod,
  now: Date,
): { start: Date | null; end: Date | null } => {
  const end = startOfUtcDay(now)

  switch (period) {
    case 'today':
      return { start: end, end }

    case 'week': {
      const start = new Date(end)
      start.setUTCDate(start.getUTCDate() - 6)
      return { start, end }
    }

    case 'month':
      return {
        start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
        end,
      }

    case 'year':
      return {
        start: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)),
        end,
      }

    default:
      return { start: null, end: null }
  }
}

const isWithinWindow = (
  createdAt: Date,
  window: { start: Date | null; end: Date | null },
) => {
  if (!window.start || !window.end) {
    return true
  }

  const createdAtDay = startOfUtcDay(createdAt)

  return createdAtDay >= window.start && createdAtDay <= window.end
}

export const summarizeFeedback = (
  items: ReadonlyArray<ListFeedbackItem>,
  period: FeedbackSummaryPeriod,
  now = new Date(),
): ManagerFeedbackSummary => {
  const window = getSummaryWindow(period, now)
  const filteredItems = items.filter(
    (item) => item.createdAt && isWithinWindow(item.createdAt, window),
  )
  const totalCount = filteredItems.length
  const totalRating = filteredItems.reduce((sum, item) => sum + item.rating, 0)

  const distribution: ManagerFeedbackSummary['distribution'] = {
    '1': 0,
    '2': 0,
    '3': 0,
    '4': 0,
    '5': 0,
  }

  for (const item of filteredItems) {
    const clampedRating = Math.min(5, Math.max(1, Math.round(item.rating))) as
      | 1
      | 2
      | 3
      | 4
      | 5

    distribution[String(clampedRating) as keyof typeof distribution] += 1
  }

  return {
    period,
    startDate: window.start ? toIsoDate(window.start) : null,
    endDate: window.end ? toIsoDate(window.end) : null,
    summary: {
      averageRating: totalCount === 0 ? 0 : totalRating / totalCount,
      totalCount,
      newCount: filteredItems.filter((item) => item.status === 'SUBMITTED')
        .length,
      readCount: filteredItems.filter((item) => item.status === 'READ').length,
      archivedCount: filteredItems.filter((item) => item.status === 'ARCHIVED')
        .length,
    },
    distribution,
  }
}
