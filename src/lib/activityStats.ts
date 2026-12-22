import { format, subDays, parseISO, differenceInCalendarDays } from 'date-fns'
import type { AchievementType, CompletionStatus, DailySummary, UserAchievement, UserStats } from '@/types'

export interface ActivityCompletionRow {
  date: string
  status?: string
  points_awarded?: number
}

export interface ActivityAdditionalRow {
  date: string
  points?: number
  completed?: boolean
}

export interface MonthlyConsistencyStat {
  month: number // 0-indexed (0 = Jan .. 11 = Dec)
  monthNumber: number // 1-indexed (1 = Jan .. 12 = Dec)
  name: string
  activeDays: number
  total: number
  pct: number
}

const SHORT_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/**
 * Returns the exact number of calendar days in a 1-indexed month (1 = Jan .. 12 = Dec),
 * properly handling leap-year February (29 days).
 */
export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate()
}

/**
 * Returns 366 for leap years and 365 otherwise.
 */
export function getDaysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365
}

/**
 * Computes current and longest consecutive-day streaks from qualifying date strings (YYYY-MM-DD).
 * Current streak counts backwards from referenceDate, or from yesterday if referenceDate has no
 * qualifying entry yet (so undoing or not yet completing today never wipes yesterday's streak).
 */
export function computeStreakStats(
  qualifyingDates: string[],
  referenceDate: Date = new Date()
): { currentStreak: number; longestStreak: number } {
  const uniqueSorted = Array.from(new Set(qualifyingDates)).sort()
  if (uniqueSorted.length === 0) return { currentStreak: 0, longestStreak: 0 }

  const qualifyingSet = new Set(uniqueSorted)
  const todayStr = format(referenceDate, 'yyyy-MM-dd')
  const yesterdayStr = format(subDays(referenceDate, 1), 'yyyy-MM-dd')

  let currentStreak = 0
  let cursor: Date | null = qualifyingSet.has(todayStr)
    ? referenceDate
    : qualifyingSet.has(yesterdayStr)
      ? subDays(referenceDate, 1)
      : null

  while (cursor && qualifyingSet.has(format(cursor, 'yyyy-MM-dd'))) {
    currentStreak++
    cursor = subDays(cursor, 1)
  }

  let longestStreak = 0
  let run = 0
  for (let i = 0; i < uniqueSorted.length; i++) {
    if (i === 0) {
      run = 1
    } else {
      const diff = differenceInCalendarDays(parseISO(uniqueSorted[i]), parseISO(uniqueSorted[i - 1]))
      run = diff === 1 ? run + 1 : 1
    }
    if (run > longestStreak) longestStreak = run
  }

  return { currentStreak, longestStreak: Math.max(longestStreak, currentStreak) }
}

/**
 * Computes monthly consistency stats strictly scoped to `year` using string prefixes
 * (avoiding UTC/local timezone shifts) and real calendar day counts per month.
 */
export function getMonthlyConsistencyStats(
  data: DailySummary[],
  year: number = new Date().getFullYear()
): MonthlyConsistencyStat[] {
  return SHORT_MONTH_NAMES.map((name, i) => {
    const monthNumber = i + 1
    const monthPrefix = `${year}-${String(monthNumber).padStart(2, '0')}-`
    const uniqueActiveDates = new Set(
      data
        .filter(d => d.date.startsWith(monthPrefix) && d.qualifies_for_consistency)
        .map(d => d.date)
    )
    const activeDays = uniqueActiveDates.size
    const total = getDaysInMonth(year, monthNumber)
    const pct = total > 0 ? Math.min(100, Math.round((activeDays / total) * 100)) : 0
    return { month: i, monthNumber, name, activeDays, total, pct }
  })
}

/**
 * Finds the earned UserAchievement record matching a catalog badge.
 * - `all_time_worked` badges are cumulative across all years.
 * - Year/month/GOAT badges are scoped to `year` so 2026 earnings don't collide with 2027.
 */
export function findEarnedBadgeForYear(
  userAchievements: UserAchievement[],
  achievementId: string,
  type: AchievementType,
  year: number
): UserAchievement | undefined {
  return userAchievements.find(ua => {
    if (ua.achievement_id !== achievementId) return false
    if (type === 'all_time_worked') return true
    const earnedYear = ua.year ?? new Date(ua.earned_at).getFullYear()
    return earnedYear === year
  })
}

export function hasEarnedBadgeForYear(
  userAchievements: UserAchievement[],
  achievementId: string,
  type: AchievementType,
  year: number
): boolean {
  return Boolean(findEarnedBadgeForYear(userAchievements, achievementId, type, year))
}

/**
 * Computes daily heatmap summaries and aggregate stats from raw task completion
 * and completed additional-task rows without requiring private titles or notes.
 */
export function computeUserActivitySummary(
  activeTaskCount: number,
  completions: ActivityCompletionRow[],
  completedAdditionalTasks: ActivityAdditionalRow[] = [],
  referenceDate: Date = new Date()
): { heatmapData: DailySummary[]; stats: UserStats } {
  const todayStr = format(referenceDate, 'yyyy-MM-dd')
  const currentYearPrefix = `${referenceDate.getFullYear()}-`
  const currentMonthPrefix = format(referenceDate, 'yyyy-MM-')
  const weekCutoffStr = format(subDays(referenceDate, 6), 'yyyy-MM-dd')

  const dateMap = new Map<string, ActivityCompletionRow[]>()
  completions.forEach(c => {
    if (!c.date) return
    const existing = dateMap.get(c.date) || []
    existing.push(c)
    dateMap.set(c.date, existing)
  })

  const totalPossible = activeTaskCount * 20
  const heatmapData: DailySummary[] = Array.from(dateMap.entries())
    .map(([date, comps]) => {
      const pts = comps.reduce((acc, c) => acc + (c.points_awarded || 0), 0)
      const status: CompletionStatus =
        pts === 0
          ? 'none'
          : totalPossible > 0 && pts > totalPossible * 0.5
            ? 'normal'
            : 'bare_minimum'
      const normalCount = comps.filter(c => c.status === 'normal').length
      const bareCount = comps.filter(c => c.status === 'bare_minimum').length

      return {
        date,
        status,
        normal_completed: normalCount,
        bare_completed: bareCount,
        total_tasks: Math.max(activeTaskCount, comps.length),
        points_earned: pts,
        qualifies_for_consistency: status !== 'none',
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date))

  // Qualifying dates for streaks and active-day counts
  const qualifyingDates = heatmapData
    .filter(d => d.qualifies_for_consistency)
    .map(d => d.date)
  const activeDaysThisYear = qualifyingDates.filter(d => d.startsWith(currentYearPrefix)).length
  const allTimeActiveDays = qualifyingDates.length

  const { currentStreak, longestStreak } = computeStreakStats(qualifyingDates, referenceDate)

  // Points totals (task completions + completed additional tasks)
  let totalPoints = 0
  let pointsToday = 0
  let pointsThisWeek = 0
  let pointsThisMonth = 0

  const accumulatePoints = (date: string, pts: number) => {
    totalPoints += pts
    if (date === todayStr) pointsToday += pts
    if (date >= weekCutoffStr && date <= todayStr) pointsThisWeek += pts
    if (date.startsWith(currentMonthPrefix)) pointsThisMonth += pts
  }

  completions.forEach(c => {
    if (c.date) accumulatePoints(c.date, c.points_awarded || 0)
  })
  completedAdditionalTasks.forEach(a => {
    if (a.date && a.completed !== false) accumulatePoints(a.date, a.points ?? 5)
  })

  return {
    heatmapData,
    stats: {
      current_streak: currentStreak,
      longest_streak: longestStreak,
      active_days_this_year: activeDaysThisYear,
      all_time_active_days: allTimeActiveDays,
      total_points: totalPoints,
      points_today: pointsToday,
      points_this_week: pointsThisWeek,
      points_this_month: pointsThisMonth,
    },
  }
}
