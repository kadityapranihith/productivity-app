import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { format } from 'date-fns'
import type {
  User, UserProfile, Task, TaskCompletion, AdditionalTask,
  Goal, UserAchievement, Achievement, AchievementType, Group, GroupLeaderboardEntry,
  Announcement, JournalEntry, Notification, UserStats, DailySummary,
  CompletionStatus, GoalCategory
} from '@/types'
import { SYSTEM_ACHIEVEMENTS_CATALOG } from './achievementsCatalog'
import {
  computeStreakStats,
  getDaysInMonth,
  getDaysInYear,
  hasEarnedBadgeForYear,
} from './activityStats'
import {
  emailToUuid,
  generateUuid,
  syncGroupToSupabase,
  fetchPublicGroupsFromSupabase,
  findSupabaseGroupByCode,
  deleteGroupFromSupabase,
  syncMemberToSupabase,
  removeMemberFromSupabase,
  syncAnnouncementToSupabase,
  upsertUserProfileToSupabase,
  fetchGroupMembersFromSupabase,
  fetchUserGroupsFromSupabase,
  fetchUserProfileFromSupabase,
  fetchAnnouncementsFromSupabase
} from './supabaseGroups'
import {
  syncTaskToSupabase,
  deleteTaskFromSupabase,
  syncTaskCompletionToSupabase,
  deleteTaskCompletionFromSupabase,
  syncAdditionalTaskToSupabase,
  deleteAdditionalTaskFromSupabase,
  syncGoalToSupabase,
  deleteGoalFromSupabase,
  syncJournalEntryToSupabase,
  deleteJournalEntryFromSupabase,
  syncUserAchievementToSupabase,
  syncNotificationToSupabase,
  markNotificationReadInSupabase,
  markAllNotificationsReadInSupabase,
  resetUserDataInSupabase,
  fetchUserCloudData
} from './supabaseSync'

const initialStats: UserStats = {
  current_streak: 0,
  longest_streak: 0,
  active_days_this_year: 0,
  total_points: 0,
  points_today: 0,
  points_this_week: 0,
  points_this_month: 0,
}

const emptyUser: User = {
  id: '',
  email: '',
  display_name: '',
  avatar_url: '',
  bio: '',
  interests: ['coding', 'fitness', 'reading'],
  created_at: new Date().toISOString(),
}

const emptyProfile: UserProfile = {
  id: '',
  user_id: '',
  display_name: '',
  avatar_url: '',
  bio: '',
  interests: ['coding', 'fitness', 'reading'],
  show_heatmap: true,
  show_badges: true,
  show_streak: true,
  show_points: true,
  show_goals: true,
  announce_achievements: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
}

export interface AccountData {
  user: User
  profile: UserProfile
  stats: UserStats
  tasks: Task[]
  completions: TaskCompletion[]
  additionalTasks: AdditionalTask[]
  heatmapData: DailySummary[]
  userAchievements: UserAchievement[]
  notifications: Notification[]
  goals: Goal[]
  journalEntries: JournalEntry[]
  groups: Group[]
  activeGroupId: string
  leaderboard: GroupLeaderboardEntry[]
  announcements: Announcement[]
}

// Fake/demo group IDs and codes to filter out from old sessions
const FAKE_GROUP_IDS = new Set(['grp-5am', 'grp-code100', 'grp-deepwork', 'grp-movement'])
const FAKE_GROUP_CODES = new Set(['5AMCLUB', 'CODE100', 'DEEPWORK', 'MOVE2026'])
const FAKE_GROUP_NAMES = new Set(['5 am club', '100 days of code', 'deep work guild', 'daily movement'])

function isFakeGroup(g: Group): boolean {
  return (
    FAKE_GROUP_IDS.has(g.id) ||
    FAKE_GROUP_CODES.has((g.invite_code || '').toUpperCase()) ||
    FAKE_GROUP_NAMES.has((g.name || '').toLowerCase().trim())
  )
}

interface AppState {
  // Current user & profile
  user: User
  profile: UserProfile
  stats: UserStats

  // Groups & active selection
  groups: Group[]
  activeGroupId: string
  leaderboard: GroupLeaderboardEntry[]
  announcements: Announcement[]
  hasUnreadCircleActivity: boolean
  lastReadAnnouncementCount: number
  lastReadAnnouncementAt: string | null

  // Tasks & completions
  tasks: Task[]
  completions: TaskCompletion[]
  additionalTasks: AdditionalTask[]

  // Consistency & achievements
  heatmapData: DailySummary[]
  achievements: Achievement[]
  userAchievements: UserAchievement[]

  // Goals & journal
  goals: Goal[]
  journalEntries: JournalEntry[]
  notifications: Notification[]

  // Selected friend for modal profile preview
  viewingFriendId: string | null

  // Selected achievement for badge modal
  inspectingBadge: Achievement | null

  // Authentication
  isAuthenticated: boolean
  login: (email: string, pass: string) => Promise<void>
  signup: (email: string, pass: string, name: string) => Promise<void>
  loginWithGoogle: () => Promise<void>
  resetPassword: (email: string) => Promise<void>
  logout: () => void

  // Profile actions
  updateUserProfile: (data: Partial<User> & Partial<UserProfile>) => void
  updateProfilePrivacy: (key: keyof UserProfile, val: boolean) => void

  // Actions
  setActiveGroup: (groupId: string) => void
  setViewingFriend: (userId: string | null) => void
  setInspectingBadge: (badge: Achievement | null) => void

  // Task actions
  completeTask: (taskId: string, level: CompletionStatus) => void
  addTask: (task: Omit<Task, 'id' | 'user_id' | 'created_at' | 'updated_at'>) => void
  updateTask: (taskId: string, updates: Partial<Omit<Task, 'id' | 'user_id' | 'created_at'>>) => void
  deleteTask: (taskId: string) => void
  addAdditionalTask: (title: string, category: GoalCategory, points?: number) => void
  toggleAdditionalTask: (id: string) => void
  deleteAdditionalTask: (id: string) => void

  // Goal actions
  addGoal: (goal: Omit<Goal, 'id' | 'user_id' | 'current_value' | 'is_completed' | 'created_at' | 'updated_at'>) => void
  updateGoal: (id: string, updates: Partial<Omit<Goal, 'id' | 'user_id' | 'current_value' | 'created_at'>>) => void
  updateGoalProgress: (id: string, delta: number) => void
  deleteGoal: (id: string) => void

  // Journal actions
  addJournalEntry: (entry: Omit<JournalEntry, 'id' | 'user_id' | 'created_at' | 'updated_at'>) => void
  updateJournalEntry: (id: string, content: string, title?: string) => void
  deleteJournalEntry: (id: string) => void

  // Notifications
  markNotificationRead: (id: string) => void
  markAllNotificationsRead: () => void

  // Groups
  createGroup: (name: string, description: string, visibility: Group['visibility'], minPoints?: number) => void
  joinGroupWithCode: (code: string) => boolean
  joinGroup: (group: Group) => void
  addAnnouncement: (content: string, type?: Announcement['type']) => void
  markCircleActivityRead: () => void
  setHasUnreadCircleActivity: (hasUnread: boolean) => void
  deleteGroup: (groupId: string) => void
  leaveGroup: (groupId: string) => void
  kickMember: (groupId: string, userId: string) => void
  setGroups: (groups: Group[]) => void
  refreshGroupsFromCloud: () => Promise<void>

  // Reset & Cloud Sync
  resetToFreshAccount: () => void
  syncWithCloud: () => Promise<void>
}

/**
 * Resolves a complete account snapshot purely from Supabase cloud data.
 * When logging in on ANY machine or refreshing, all domain data is fetched from Supabase.
 */
async function resolveAccountWithCloud(
  canonicalUserId: string,
  cleanEmail: string,
  displayName: string,
  avatarUrl?: string
): Promise<AccountData> {
  const [cloud, profileRes] = await Promise.all([
    fetchUserCloudData(canonicalUserId).catch(() => null),
    fetchUserProfileFromSupabase(canonicalUserId).catch(() => null)
  ])

  const effectiveDisplayName = profileRes?.user?.display_name || displayName || cleanEmail.split('@')[0]
  const effectiveAvatar = profileRes?.user?.avatar_url || avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(effectiveDisplayName)}`

  const updatedUser: User = {
    id: canonicalUserId,
    email: cleanEmail,
    display_name: effectiveDisplayName,
    avatar_url: effectiveAvatar,
    bio: profileRes?.user?.bio || '',
    interests: profileRes?.user?.interests || ['coding', 'fitness', 'reading'],
    created_at: profileRes?.user?.created_at || new Date().toISOString(),
  }

  const updatedProfile: UserProfile = profileRes?.profile || {
    ...emptyProfile,
    id: canonicalUserId,
    user_id: canonicalUserId,
    display_name: effectiveDisplayName,
    avatar_url: effectiveAvatar,
  }

  const cloudGroups = (cloud?.groups || []).filter(g => !isFakeGroup(g))
  const activeGroupId = cloudGroups[0]?.id || ''

  // Fetch announcements for ALL circles the user belongs to
  let announcements: Announcement[] = []
  if (cloudGroups.length > 0) {
    try {
      const lists = await Promise.all(
        cloudGroups.map(g => fetchAnnouncementsFromSupabase(g.id).catch(() => []))
      )
      announcements = lists
        .flat()
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    } catch {}
  }

  return {
    user: updatedUser,
    profile: updatedProfile,
    stats: cloud?.stats || { ...initialStats },
    tasks: cloud?.tasks || [],
    completions: cloud?.completions || [],
    additionalTasks: cloud?.additionalTasks || [],
    heatmapData: cloud?.heatmapData || [],
    userAchievements: cloud?.userAchievements || [],
    notifications: cloud?.notifications || [],
    goals: cloud?.goals || [],
    journalEntries: cloud?.journalEntries || [],
    groups: cloudGroups,
    activeGroupId,
    leaderboard: [],
    announcements,
  }
}
export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      user: emptyUser,
      profile: emptyProfile,
      stats: initialStats,
      groups: [],
      activeGroupId: '',
      leaderboard: [],
      announcements: [],
      hasUnreadCircleActivity: false,
      lastReadAnnouncementCount: 0,
      lastReadAnnouncementAt: null,
      tasks: [],
      completions: [],
      additionalTasks: [],
      heatmapData: [],
      achievements: SYSTEM_ACHIEVEMENTS_CATALOG, // Catalog of badges
      userAchievements: [], // Zero earned badges
      goals: [],
      journalEntries: [],
      notifications: [],
      viewingFriendId: null,
      inspectingBadge: null,
      isAuthenticated: false,

      login: async (email: string, pass: string) => {
        const cleanEmail = email.trim().toLowerCase()
        let displayName: string | undefined
        let photoUrl: string | undefined

        const { firebaseAuth } = await import('./firebase')
        if (firebaseAuth) {
          const { signInWithEmailAndPassword } = await import('firebase/auth')
          try {
            const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, pass)
            if (cred.user) {
              displayName = cred.user.displayName || undefined
              photoUrl = cred.user.photoURL || undefined
            }
          } catch (err: any) {
            const code = err?.code
            if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
              throw new Error('Account not found or invalid credentials. Please switch to "Create Account" if you are new.')
            } else if (code === 'auth/wrong-password') {
              throw new Error('Incorrect password. Please verify your password.')
            } else if (code === 'auth/too-many-requests') {
              throw new Error('Too many failed attempts. Please try again later or reset your password.')
            } else {
              throw new Error(err?.message || 'Authentication failed. Please verify your credentials.')
            }
          }
        }

        const canonicalUserId = emailToUuid(cleanEmail)
        const defaultName = displayName || cleanEmail.split('@')[0].replace('.', ' ')
        const defaultAvatar = photoUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(defaultName)}`

        const account = await resolveAccountWithCloud(canonicalUserId, cleanEmail, defaultName, defaultAvatar)
        set({
          ...account,
          isAuthenticated: true,
        })
        upsertUserProfileToSupabase(account.user, account.profile, account.stats).catch(() => {})
      },

      signup: async (email: string, pass: string, name: string) => {
        const cleanEmail = email.trim().toLowerCase()
        const cleanName = name.trim() || cleanEmail.split('@')[0]
        let photoUrl: string | undefined

        const { firebaseAuth } = await import('./firebase')
        if (firebaseAuth) {
          const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth')
          try {
            const cred = await createUserWithEmailAndPassword(firebaseAuth, cleanEmail, pass)
            if (cred.user) {
              await updateProfile(cred.user, { displayName: cleanName })
              photoUrl = cred.user.photoURL || undefined
            }
          } catch (err: any) {
            const code = err?.code
            if (code === 'auth/email-already-in-use') {
              throw new Error('An account with this email already exists. Please switch to "Sign In".')
            } else if (code === 'auth/weak-password') {
              throw new Error('Password should be at least 6 characters.')
            } else {
              throw new Error(err?.message || 'Failed to create account. Please try again.')
            }
          }
        }

        const canonicalUserId = emailToUuid(cleanEmail)
        const avatar = photoUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(cleanName)}`

        const account = await resolveAccountWithCloud(canonicalUserId, cleanEmail, cleanName, avatar)
        set({
          ...account,
          isAuthenticated: true,
        })
        upsertUserProfileToSupabase(account.user, account.profile, account.stats).catch(() => {})
      },

      resetToFreshAccount: () => {
        const userId = get().user.id
        set(state => ({
          stats: { ...initialStats },
          tasks: [],
          completions: [],
          additionalTasks: [],
          heatmapData: [],
          userAchievements: [],
          goals: [],
          journalEntries: [],
          notifications: [],
          leaderboard: state.leaderboard.map(entry =>
            entry.user_id === userId
              ? { ...entry, points: 0, streak: 0, active_days: 0 }
              : entry
          ),
        }))
        if (userId) {
          resetUserDataInSupabase(userId).catch(() => {})
        }
      },

      syncWithCloud: async () => {
        const state = get()
        if (!state.isAuthenticated || !state.user?.id || !state.user.email) return
        const cleanEmail = state.user.email.toLowerCase().trim()
        const account = await resolveAccountWithCloud(
          state.user.id,
          cleanEmail,
          state.user.display_name,
          state.user.avatar_url
        )
        const preservedGroupId = state.activeGroupId && account.groups.some(g => g.id === state.activeGroupId)
          ? state.activeGroupId
          : account.activeGroupId

        const latestAnnAt = account.announcements[0]?.created_at
        const hasUnread = Boolean(
          latestAnnAt &&
          (!state.lastReadAnnouncementAt || new Date(latestAnnAt).getTime() > new Date(state.lastReadAnnouncementAt).getTime())
        )

        set({
          ...account,
          activeGroupId: preservedGroupId,
          hasUnreadCircleActivity: hasUnread || state.hasUnreadCircleActivity,
          isAuthenticated: true,
        })
      },

      loginWithGoogle: async () => {
        let uid: string | undefined
        let email: string = ''
        let name: string = ''
        let avatar: string | undefined

        try {
          const { firebaseAuth } = await import('./firebase')
          if (firebaseAuth) {
            const { signInWithPopup, GoogleAuthProvider } = await import('firebase/auth')
            const provider = new GoogleAuthProvider()
            const cred = await signInWithPopup(firebaseAuth, provider)
            if (cred.user) {
              uid = cred.user.uid
              email = cred.user.email || ''
              name = cred.user.displayName || email.split('@')[0]
              avatar = cred.user.photoURL || undefined
            }
          }
        } catch (e) {
          console.warn('[Google Auth] Operating with fallback auth state:', e)
        }

        if (!email) {
          console.warn('[Google Auth] No email returned')
          return
        }

        const cleanEmail = email.trim().toLowerCase()
        const canonicalUserId = emailToUuid(cleanEmail)
        const cleanName = name.trim() || cleanEmail.split('@')[0]
        const finalAvatar = avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(cleanName)}`

        const account = await resolveAccountWithCloud(canonicalUserId, cleanEmail, cleanName, finalAvatar)
        set({
          ...account,
          isAuthenticated: true,
        })
        upsertUserProfileToSupabase(account.user, account.profile, account.stats).catch(() => {})
      },

      resetPassword: async (email: string) => {
        try {
          const { firebaseAuth } = await import('./firebase')
          if (firebaseAuth) {
            const { sendPasswordResetEmail } = await import('firebase/auth')
            await sendPasswordResetEmail(firebaseAuth, email)
            return
          }
        } catch (e) {
          console.warn('[Reset Password] Firebase error:', e)
          throw e
        }
      },

      updateUserProfile: (data) => {
        set(state => {
          const updatedUser = {
            ...state.user,
            ...(data.display_name ? { display_name: data.display_name } : {}),
            ...(data.avatar_url ? { avatar_url: data.avatar_url } : {}),
            ...(data.bio !== undefined ? { bio: data.bio } : {}),
            ...(data.interests ? { interests: data.interests } : {}),
          }
          const updatedProfile = {
            ...state.profile,
            ...(data.display_name ? { display_name: data.display_name } : {}),
            ...(data.avatar_url ? { avatar_url: data.avatar_url } : {}),
            ...(data.bio !== undefined ? { bio: data.bio } : {}),
            ...(data.interests ? { interests: data.interests } : {}),
            updated_at: new Date().toISOString(),
          }
          const updatedLeaderboard = state.leaderboard.map(e =>
            e.user_id === state.user.id
              ? { ...e, display_name: updatedUser.display_name, avatar_url: updatedUser.avatar_url }
              : e
          )
          upsertUserProfileToSupabase(updatedUser, updatedProfile, state.stats).catch(() => {})
          return {
            user: updatedUser,
            profile: updatedProfile,
            leaderboard: updatedLeaderboard,
          }
        })
      },

      updateProfilePrivacy: (key, val) => {
        set(state => {
          const updatedProfile = {
            ...state.profile,
            [key]: val,
            updated_at: new Date().toISOString(),
          }
          upsertUserProfileToSupabase(state.user, updatedProfile, state.stats).catch(() => {})
          return { profile: updatedProfile }
        })
      },

      logout: () => {
        import('./firebase').then(({ firebaseAuth }) => {
          if (firebaseAuth) {
            import('firebase/auth').then(({ signOut }) => signOut(firebaseAuth).catch(() => {}))
          }
        })
        set({
          isAuthenticated: false,
          user: emptyUser,
          profile: emptyProfile,
          stats: { ...initialStats },
          tasks: [],
          completions: [],
          additionalTasks: [],
          heatmapData: [],
          userAchievements: [],
          goals: [],
          journalEntries: [],
          groups: [],
          activeGroupId: '',
          leaderboard: [],
          announcements: [],
          hasUnreadCircleActivity: false,
          notifications: [],
          viewingFriendId: null,
          inspectingBadge: null,
        })
      },

      setActiveGroup: (groupId) => set({ activeGroupId: groupId }),
      setViewingFriend: (userId) => set({ viewingFriendId: userId }),
      setInspectingBadge: (badge) => set({ inspectingBadge: badge }),

      completeTask: (taskId, level) => {
        const todayStr = format(new Date(), 'yyyy-MM-dd')
        const state = get()
        const task = state.tasks.find(t => t.id === taskId)
        if (!task) return

        const taskNormalPoints = 20
        const taskMinPoints = 10
        const upgradePoints = taskNormalPoints - taskMinPoints

        const existingCompletion = state.completions.find(
          c => c.task_id === taskId && c.date === todayStr
        )

        let newCompletions = [...state.completions]
        let pointDelta = 0

        if (existingCompletion) {
          if (level === 'none') {
            newCompletions = newCompletions.filter(c => c.id !== existingCompletion.id)
            pointDelta = -existingCompletion.points_awarded
            deleteTaskCompletionFromSupabase(existingCompletion.id).catch(() => {})
          } else if (level === 'normal' && existingCompletion.status === 'bare_minimum') {
            const updated = { ...existingCompletion, status: 'normal' as CompletionStatus, points_awarded: taskNormalPoints }
            newCompletions = newCompletions.map(c => c.id === existingCompletion.id ? updated : c)
            pointDelta = upgradePoints
            syncTaskCompletionToSupabase(updated).catch(() => {})
          } else if (level === existingCompletion.status) {
            newCompletions = newCompletions.filter(c => c.id !== existingCompletion.id)
            pointDelta = -existingCompletion.points_awarded
            deleteTaskCompletionFromSupabase(existingCompletion.id).catch(() => {})
          } else {
            const newPts = taskMinPoints
            pointDelta = newPts - existingCompletion.points_awarded
            const updated = { ...existingCompletion, status: level as CompletionStatus, points_awarded: newPts }
            newCompletions = newCompletions.map(c => c.id === existingCompletion.id ? updated : c)
            syncTaskCompletionToSupabase(updated).catch(() => {})
          }
        } else if (level !== 'none') {
          const awarded = level === 'normal' ? taskNormalPoints : taskMinPoints
          pointDelta = awarded
          const newComp: TaskCompletion = {
            id: generateUuid(),
            task_id: taskId,
            user_id: state.user.id,
            date: todayStr,
            status: level,
            points_awarded: awarded,
            completed_at: new Date().toISOString(),
          }
          newCompletions.push(newComp)
          syncTaskCompletionToSupabase(newComp).catch(() => {})
        }

        const newTotalPoints = Math.max(0, state.stats.total_points + pointDelta)
        const newPointsToday = Math.max(0, state.stats.points_today + pointDelta)

        // Update heatmap entry for today using main task completions only (matches cloud recomputation)
        // Colour is based on points ratio: >50% of total possible = bright green (normal), ≤50% = dim green (bare_minimum)
        const activeTaskCount = state.tasks.filter(t => t.is_active).length
        const todayMainPoints = newCompletions
          .filter(c => c.date === todayStr)
          .reduce((acc, c) => acc + (c.points_awarded || 0), 0)
        const totalPossibleToday = activeTaskCount * 20
        const todayStatus: CompletionStatus =
          todayMainPoints === 0
            ? 'none'
            : totalPossibleToday > 0 && todayMainPoints > totalPossibleToday * 0.5
              ? 'normal'
              : 'bare_minimum'

        const otherDaysHeatmap = state.heatmapData.filter(d => d.date !== todayStr)
        const newHeatmap = [
          ...otherDaysHeatmap,
          {
            date: todayStr,
            status: todayStatus,
            normal_completed: newCompletions.filter(c => c.date === todayStr && c.status === 'normal').length,
            bare_completed: newCompletions.filter(c => c.date === todayStr && c.status === 'bare_minimum').length,
            total_tasks: Math.max(activeTaskCount, newCompletions.filter(c => c.date === todayStr).length),
            points_earned: todayMainPoints,
            qualifies_for_consistency: todayStatus !== 'none',
          }
        ].sort((a, b) => a.date.localeCompare(b.date))

        const currentYear = new Date().getFullYear()
        const currentYearPrefix = `${currentYear}-`
        const qualifyingDates = Array.from(
          new Set(newHeatmap.filter(d => d.qualifies_for_consistency).map(d => d.date))
        )
        const activeDaysCount = qualifyingDates.filter(d => d.startsWith(currentYearPrefix)).length
        const allTimeDaysCount = qualifyingDates.length
        const { currentStreak: newStreak, longestStreak: computedLongestStreak } = computeStreakStats(qualifyingDates)

        const updatedLeaderboard = state.leaderboard.map(entry =>
          entry.user_id === state.user.id
            ? {
                ...entry,
                points: newTotalPoints,
                streak: newStreak,
                active_days: activeDaysCount,
              }
            : entry
        )

        // Check milestone / badge unlocking (Strictly the 21 official badges, year-scoped where applicable)
        const userCanonicalId = state.user.id || emailToUuid(state.user.email)
        const newEarned: UserAchievement[] = []
        const announcementsToBroadcast: Announcement[] = []
        const newNotifications: Notification[] = []
        const displayName = state.user.display_name || state.user.email.split('@')[0]

        // Helper to register an unlocked badge (prevents duplicates within the same year/all-time)
        const awardBadge = (
          id: string,
          type: AchievementType,
          name: string,
          icon: string,
          year?: number,
          month?: number
        ) => {
          const allEarnedSoFar = [...state.userAchievements, ...newEarned]
          const checkYear = year ?? currentYear
          if (hasEarnedBadgeForYear(allEarnedSoFar, id, type, checkYear)) return
          const newUa: UserAchievement = {
            id: generateUuid(),
            user_id: userCanonicalId,
            achievement_id: id,
            earned_at: new Date().toISOString(),
            year,
            month,
          }
          newEarned.push(newUa)
          syncUserAchievementToSupabase(newUa).catch(() => {})

          // Broadcast announcement to all circles the user is in
          state.groups.forEach(g => {
            const ann: Announcement = {
              id: generateUuid(),
              group_id: g.id,
              user_id: userCanonicalId,
              content: `${displayName} unlocked the "${name}" badge ${icon}`,
              type: 'achievement',
              created_at: new Date().toISOString(),
              user: {
                display_name: displayName,
                avatar_url: state.user.avatar_url,
              },
            }
            announcementsToBroadcast.push(ann)
            syncAnnouncementToSupabase(ann).catch(() => {})
          })

          // Add to personal notifications
          const newNotif: Notification = {
            id: generateUuid(),
            user_id: userCanonicalId,
            type: 'achievement_unlocked',
            title: `${name} ${icon}`,
            body: `You unlocked the ${name} badge.`,
            read: false,
            created_at: new Date().toISOString(),
          }
          newNotifications.push(newNotif)
          syncNotificationToSupabase(newNotif).catch(() => {})
        }

        // 1. All-time worked badges (365d, 500d, 1000d, 2000d)
        const allTimeMilestones: { id: string; type: AchievementType; name: string; threshold: number; icon: string }[] = [
          { id: 'ach-alltime-365', type: 'all_time_worked', name: '365 Days Worked', threshold: 365, icon: '🏅' },
          { id: 'ach-alltime-500', type: 'all_time_worked', name: '500 Days Worked', threshold: 500, icon: '💎' },
          { id: 'ach-alltime-1000', type: 'all_time_worked', name: '1,000 Days Worked', threshold: 1000, icon: '⚡' },
          { id: 'ach-alltime-2000', type: 'all_time_worked', name: '2,000 Days Worked', threshold: 2000, icon: '🌌' },
        ]
        for (const m of allTimeMilestones) {
          if (allTimeDaysCount >= m.threshold) {
            awardBadge(m.id, m.type, m.name, m.icon)
          }
        }

        // 2. Calendar year active day badges (50d, 100d, 200d, 300d in current year)
        const yearMilestones: { id: string; type: AchievementType; name: string; threshold: number; icon: string }[] = [
          { id: 'ach-50', type: 'active_days_50', name: `50 Days Badge (${currentYear})`, threshold: 50, icon: '🌱' },
          { id: 'ach-100', type: 'active_days_100', name: `100 Days Badge (${currentYear})`, threshold: 100, icon: '🌿' },
          { id: 'ach-200', type: 'active_days_200', name: `200 Days Badge (${currentYear})`, threshold: 200, icon: '🌳' },
          { id: 'ach-300', type: 'active_days_300', name: `300 Days Badge (${currentYear})`, threshold: 300, icon: '🏔️' },
        ]
        for (const m of yearMilestones) {
          if (activeDaysCount >= m.threshold) {
            awardBadge(m.id, m.type, m.name, m.icon, currentYear)
          }
        }

        // 3. Monthly consistency badges (Jan through Dec — requires every calendar day in that month)
        const MONTH_CONFIG = [
          { id: 'ach-jan', name: 'January Consistency', month: 1, icon: '❄️' },
          { id: 'ach-feb', name: 'February Consistency', month: 2, icon: '💝' },
          { id: 'ach-mar', name: 'March Consistency', month: 3, icon: '🌸' },
          { id: 'ach-apr', name: 'April Consistency', month: 4, icon: '🌺' },
          { id: 'ach-may', name: 'May Consistency', month: 5, icon: '🌻' },
          { id: 'ach-jun', name: 'June Consistency', month: 6, icon: '☀️' },
          { id: 'ach-jul', name: 'July Consistency', month: 7, icon: '🌊' },
          { id: 'ach-aug', name: 'August Consistency', month: 8, icon: '🌙' },
          { id: 'ach-sep', name: 'September Consistency', month: 9, icon: '🍂' },
          { id: 'ach-oct', name: 'October Consistency', month: 10, icon: '🍁' },
          { id: 'ach-nov', name: 'November Consistency', month: 11, icon: '🌨️' },
          { id: 'ach-dec', name: 'December Consistency', month: 12, icon: '⭐' },
        ]
        for (const mc of MONTH_CONFIG) {
          const daysInMonth = getDaysInMonth(currentYear, mc.month)
          const monthPrefix = `${currentYear}-${String(mc.month).padStart(2, '0')}-`
          const activeInMonth = qualifyingDates.filter(d => d.startsWith(monthPrefix)).length
          if (activeInMonth >= daysInMonth) {
            awardBadge(mc.id, 'monthly_consistency', `${mc.name} (${currentYear})`, mc.icon, currentYear, mc.month)
          }
        }

        // 4. Complete Year GOAT Badge (leap-year safe: 366 on leap years, or all 12 monthly badges earned in currentYear)
        const allEarnedAfterMonths = [...state.userAchievements, ...newEarned]
        const daysInYear = getDaysInYear(currentYear)
        const hasAllMonthsThisYear = MONTH_CONFIG.every(m =>
          hasEarnedBadgeForYear(allEarnedAfterMonths, m.id, 'monthly_consistency', currentYear)
        )
        if (activeDaysCount >= daysInYear || hasAllMonthsThisYear) {
          awardBadge('ach-year-goat', 'complete_year_goat', `${currentYear} Complete Year GOAT Badge`, '🐐', currentYear)
        }

        const updatedAchievements = newEarned.length > 0
          ? [...state.userAchievements, ...newEarned]
          : state.userAchievements
        const updatedAnnouncements = announcementsToBroadcast.length > 0
          ? [...announcementsToBroadcast, ...state.announcements]
          : state.announcements
        const updatedNotifications = newNotifications.length > 0
          ? [...newNotifications, ...state.notifications]
          : state.notifications

        const newStats = {
          ...state.stats,
          total_points: newTotalPoints,
          points_today: newPointsToday,
          active_days_this_year: activeDaysCount,
          all_time_active_days: allTimeDaysCount,
          current_streak: newStreak,
          longest_streak: computedLongestStreak,
        }

        set({
          completions: newCompletions,
          heatmapData: newHeatmap,
          leaderboard: updatedLeaderboard,
          userAchievements: updatedAchievements,
          announcements: updatedAnnouncements,
          hasUnreadCircleActivity: announcementsToBroadcast.length > 0 ? true : state.hasUnreadCircleActivity,
          notifications: updatedNotifications,
          stats: newStats,
        })

        upsertUserProfileToSupabase(state.user, state.profile, newStats).catch(() => {})
      },

      addTask: (taskData) => {
        const newTask: Task = {
          ...taskData,
          normal_points: 20,
          min_points: 10,
          id: generateUuid(),
          user_id: get().user.id,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        set(state => ({ tasks: [...state.tasks, newTask] }))
        syncTaskToSupabase(newTask).catch(() => {})
      },

      updateTask: (taskId, updates) => {
        let updatedTask: Task | null = null
        set(state => ({
          tasks: state.tasks.map(t => {
            if (t.id === taskId) {
              updatedTask = {
                ...t,
                ...updates,
                updated_at: new Date().toISOString(),
              }
              return updatedTask
            }
            return t
          }),
        }))
        if (updatedTask) {
          syncTaskToSupabase(updatedTask).catch(() => {})
        }
      },

      deleteTask: (taskId) => {
        set(state => ({
          tasks: state.tasks.filter(t => t.id !== taskId),
          // Historical completions are intentionally preserved so past showing-up records,
          // 30-day consistency proof, streaks, heatmaps, and points are never erased.
        }))
        deleteTaskFromSupabase(taskId).catch(() => {})
      },

      addAdditionalTask: (title, category) => {
        const newTask: AdditionalTask = {
          id: generateUuid(),
          user_id: get().user.id,
          date: format(new Date(), 'yyyy-MM-dd'),
          title,
          category,
          points: 5,
          completed: false,
          created_at: new Date().toISOString(),
        }
        set(state => ({ additionalTasks: [...state.additionalTasks, newTask] }))
        syncAdditionalTaskToSupabase(newTask).catch(() => {})
      },

      toggleAdditionalTask: (id) => {
        const state = get()
        const target = state.additionalTasks.find(t => t.id === id)
        if (!target) return
        const nextState = !target.completed
        const delta = nextState ? 5 : -5
        const newTotal = Math.max(0, state.stats.total_points + delta)
        const newToday = Math.max(0, state.stats.points_today + delta)

        const updatedTask = { ...target, completed: nextState }
        syncAdditionalTaskToSupabase(updatedTask).catch(() => {})

        const updatedLeaderboard = state.leaderboard.map(entry =>
          entry.user_id === state.user.id
            ? { ...entry, points: newTotal }
            : entry
        )

        const newStats = {
          ...state.stats,
          total_points: newTotal,
          points_today: newToday,
        }

        set({
          additionalTasks: state.additionalTasks.map(t =>
            t.id === id ? updatedTask : t
          ),
          leaderboard: updatedLeaderboard,
          stats: newStats,
        })

        upsertUserProfileToSupabase(state.user, state.profile, newStats).catch(() => {})
      },

      deleteAdditionalTask: (id) => {
        set(state => ({
          additionalTasks: state.additionalTasks.filter(t => t.id !== id),
        }))
        deleteAdditionalTaskFromSupabase(id).catch(() => {})
      },

      addGoal: (goalData) => {
        const newGoal: Goal = {
          ...goalData,
          id: generateUuid(),
          user_id: get().user.id,
          current_value: 0,
          is_completed: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        set(state => ({ goals: [newGoal, ...state.goals] }))
        syncGoalToSupabase(newGoal).catch(() => {})
      },

      updateGoal: (id, updates) => {
        let updatedGoal: Goal | null = null
        set(state => ({
          goals: state.goals.map(g => {
            if (g.id !== id) return g
            // Only re-evaluate is_completed when explicitly set or target_value changes.
            // For plain field edits (title, description, period, etc.) preserve the existing value.
            const newTarget = updates.target_value ?? g.target_value
            const newUnit = updates.unit ?? g.unit
            // Only auto-complete if goal has a real numeric target (not the '%' sentinel)
            const hasRealTarget = newUnit !== '%' && newTarget > 0
            const isCompletedNext =
              updates.is_completed !== undefined
                ? updates.is_completed          // explicit toggle (checkmark button)
                : hasRealTarget
                  ? g.current_value >= newTarget // real target → recalculate
                  : g.is_completed              // no-target goal → keep as-is
            updatedGoal = {
              ...g,
              ...updates,
              is_completed: isCompletedNext,
              updated_at: new Date().toISOString(),
            }
            return updatedGoal
          }),
        }))
        if (updatedGoal) {
          syncGoalToSupabase(updatedGoal).catch(() => {})
        }
      },

      updateGoalProgress: (id, delta) => {
        let updatedGoal: Goal | null = null
        set(state => ({
          goals: state.goals.map(g => {
            if (g.id !== id) return g
            const nextVal = Math.max(0, g.current_value + delta)
            // Only auto-complete if goal has a real numeric target (not the '%' sentinel)
            const hasRealTarget = g.unit !== '%' && g.target_value > 0
            updatedGoal = {
              ...g,
              current_value: nextVal,
              is_completed: hasRealTarget ? nextVal >= g.target_value : g.is_completed,
              updated_at: new Date().toISOString(),
            }
            return updatedGoal
          }),
        }))
        if (updatedGoal) {
          syncGoalToSupabase(updatedGoal).catch(() => {})
        }
      },

      deleteGoal: (id) => {
        set(state => ({ goals: state.goals.filter(g => g.id !== id) }))
        deleteGoalFromSupabase(id).catch(() => {})
      },

      addJournalEntry: (entryData) => {
        const newEntry: JournalEntry = {
          ...entryData,
          id: generateUuid(),
          user_id: get().user.id,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        set(state => ({ journalEntries: [newEntry, ...state.journalEntries] }))
        syncJournalEntryToSupabase(newEntry).catch(() => {})
      },

      updateJournalEntry: (id, content, title) => {
        let updatedEntry: JournalEntry | null = null
        set(state => ({
          journalEntries: state.journalEntries.map(e => {
            if (e.id !== id) return e
            updatedEntry = { ...e, content, title, updated_at: new Date().toISOString() }
            return updatedEntry
          }),
        }))
        if (updatedEntry) {
          syncJournalEntryToSupabase(updatedEntry).catch(() => {})
        }
      },

      deleteJournalEntry: (id) => {
        set(state => ({
          journalEntries: state.journalEntries.filter(e => e.id !== id),
        }))
        deleteJournalEntryFromSupabase(id).catch(() => {})
      },

      markNotificationRead: (id) => {
        set(state => ({
          notifications: state.notifications.map(n =>
            n.id === id ? { ...n, read: true } : n
          ),
        }))
        markNotificationReadInSupabase(id).catch(() => {})
      },

      markAllNotificationsRead: () => {
        const userId = get().user.id
        set(state => ({
          notifications: state.notifications.map(n => ({ ...n, read: true })),
        }))
        if (userId) {
          markAllNotificationsReadInSupabase(userId).catch(() => {})
        }
      },

      createGroup: (name, description, visibility, minPoints = 0) => {
        const user = get().user
        const stats = get().stats
        const prefix = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'CIR'
        const suffix = Math.random().toString(36).substring(2, 6).toUpperCase().padEnd(4, 'X')
        const cleanCode = `${prefix}${suffix}`
        const newGroupId = generateUuid()
        const userCanonicalId = user.id || emailToUuid(user.email)
        const userEmail = (user.email || '').toLowerCase().trim()
        const normalizedMinPoints = Number.isFinite(minPoints) ? Math.max(0, Math.floor(minPoints)) : 0

        const newGroup: Group = {
          id: newGroupId,
          name,
          description,
          visibility,
          invite_code: cleanCode,
          min_points: normalizedMinPoints,
          created_by: userCanonicalId,
          creator_email: userEmail,
          member_count: 1,
          created_at: new Date().toISOString(),
        }

        const creatorEntry: GroupLeaderboardEntry = {
          user_id: userCanonicalId,
          display_name: user.display_name || userEmail.split('@')[0],
          avatar_url: user.avatar_url,
          points: stats.total_points,
          rank: 1,
          streak: stats.current_streak,
          active_days: stats.active_days_this_year,
        }

        set(state => ({
          groups: [...state.groups, newGroup],
          activeGroupId: newGroup.id,
          leaderboard: [creatorEntry],
        }))

        // Sync directly to Supabase in background
        syncGroupToSupabase(newGroup).catch(err => {
          console.warn('[Store] syncGroupToSupabase error:', err)
        })
        upsertUserProfileToSupabase(user, get().profile, stats).catch(() => {})
      },

      addAnnouncement: (content, type = 'general') => {
        const user = get().user
        const activeGroupId = get().activeGroupId
        const userCanonicalId = user.id || emailToUuid(user.email)

        const newAnn: Announcement = {
          id: generateUuid(),
          group_id: activeGroupId || 'general',
          user_id: userCanonicalId,
          content,
          type,
          created_at: new Date().toISOString(),
          user: {
            display_name: user.display_name || 'Member',
            avatar_url: user.avatar_url,
          },
        }

        set(state => ({
          announcements: [newAnn, ...state.announcements],
          hasUnreadCircleActivity: true,
        }))

        syncAnnouncementToSupabase(newAnn).catch(() => {})
      },

      markCircleActivityRead: () => {
        set(state => {
          const newest = state.announcements[0]?.created_at || new Date().toISOString()
          return {
            hasUnreadCircleActivity: false,
            lastReadAnnouncementCount: state.announcements.length,
            lastReadAnnouncementAt: newest,
          }
        })
      },

      setHasUnreadCircleActivity: (hasUnread) => set({ hasUnreadCircleActivity: hasUnread }),

      joinGroup: (group) => {
        const user = get().user
        const stats = get().stats
        const userCanonicalId = user.id || emailToUuid(user.email)

        let existingMembers = [...get().leaderboard]
        const hasUser = existingMembers.some(e => e.user_id === userCanonicalId)
        const updatedLeaderboard = hasUser
          ? existingMembers
          : [
              ...existingMembers,
              {
                user_id: userCanonicalId,
                display_name: user.display_name || user.email.split('@')[0],
                avatar_url: user.avatar_url,
                points: stats.total_points,
                rank: existingMembers.length + 1,
                streak: stats.current_streak,
                active_days: stats.active_days_this_year,
              },
            ]

        const alreadyInList = get().groups.some(g => g.id === group.id)
        const updatedGroup: Group = {
          ...group,
          member_count: Math.max(updatedLeaderboard.length, alreadyInList ? group.member_count : (group.member_count || 1) + 1),
        }

        set(s => ({
          groups: alreadyInList ? s.groups : [...s.groups, updatedGroup],
          activeGroupId: group.id,
          leaderboard: updatedLeaderboard,
        }))

        // Sync membership to Supabase and immediately fetch fresh members list
        syncMemberToSupabase(group.id, userCanonicalId, 'member').then(async () => {
          const freshMembers = await fetchGroupMembersFromSupabase(group.id)
          if (freshMembers.length > 0) {
            set(s => ({
              leaderboard: freshMembers,
              groups: s.groups.map(g => g.id === group.id ? { ...g, member_count: freshMembers.length } : g)
            }))
          }
        }).catch(() => {})
        upsertUserProfileToSupabase(user, get().profile, get().stats).catch(() => {})
      },

      joinGroupWithCode: (code) => {
        const clean = code.trim().toUpperCase()
        const existing = get().groups.find(g => g.invite_code?.toUpperCase() === clean)

        if (existing) {
          get().joinGroup(existing)
          return true
        }

        // Try lookup in Supabase in background
        findSupabaseGroupByCode(clean).then(supaGroup => {
          if (supaGroup) {
            const requiredPts = Math.max(0, supaGroup.min_points ?? 0)
            if (requiredPts > 0 && get().stats.total_points < requiredPts) return
            get().joinGroup(supaGroup)
          }
        }).catch(() => {})

        return false
      },

      deleteGroup: (groupId) => {
        const state = get()
        const user = state.user
        const group = state.groups.find(g => g.id === groupId)
        if (!group) return

        const userCanonicalId = user.id || emailToUuid(user.email)
        const isAdmin =
          group.created_by === userCanonicalId ||
          group.created_by === user.id ||
          (group.creator_email && user.email && group.creator_email.toLowerCase() === user.email.toLowerCase())

        if (!isAdmin) {
          console.warn('[Store] Only the circle admin can delete this circle.')
          return
        }

        const remaining = state.groups.filter(g => g.id !== groupId)
        const newActiveId = state.activeGroupId === groupId
          ? (remaining[0]?.id ?? '')
          : state.activeGroupId
        set({
          groups: remaining,
          activeGroupId: newActiveId,
          leaderboard: remaining.length === 0 ? [] : state.leaderboard,
          announcements: state.announcements.filter(a => a.group_id !== groupId),
        })

        // Delete from Supabase
        deleteGroupFromSupabase(groupId).catch(() => {})
      },

      leaveGroup: (groupId) => {
        const state = get()
        const user = state.user
        const group = state.groups.find(g => g.id === groupId)
        if (!group) return

        const userCanonicalId = user.id || emailToUuid(user.email)
        const isAdmin = group.created_by === userCanonicalId ||
          (group.creator_email && group.creator_email.toLowerCase() === user.email.toLowerCase())
        const otherMembers = state.leaderboard.filter(e => e.user_id !== userCanonicalId)

        // Circle admin cannot leave if other members remain (must delete circle to close it)
        if (isAdmin && otherMembers.length > 0) {
          console.warn('[Store] Circle admin cannot leave while other members are present.')
          return
        }

        // Remove group from user's joined circles
        const remainingGroups = state.groups.filter(g => g.id !== groupId)
        const nextActiveId = state.activeGroupId === groupId
          ? (remainingGroups[0]?.id ?? '')
          : state.activeGroupId

        set({
          groups: remainingGroups,
          activeGroupId: nextActiveId,
          leaderboard: remainingGroups.length === 0 ? [] : otherMembers,
          announcements: state.announcements.filter(a => a.group_id !== groupId),
        })

        removeMemberFromSupabase(groupId, userCanonicalId).catch(() => {})
      },

      kickMember: (groupId, userId) => {
        const state = get()
        const user = state.user
        const group = state.groups.find(g => g.id === groupId)
        if (!group) return

        const userCanonicalId = user.id || emailToUuid(user.email)
        const isAdmin =
          group.created_by === userCanonicalId ||
          group.created_by === user.id ||
          (group.creator_email && user.email && group.creator_email.toLowerCase() === user.email.toLowerCase())

        if (!isAdmin || userId === userCanonicalId || userId === user.id) {
          console.warn('[Store] Only the circle admin can remove other members.')
          return
        }

        set({
          groups: state.groups.map(g =>
            g.id === groupId
              ? { ...g, member_count: Math.max(1, g.member_count - 1) }
              : g
          ),
          leaderboard: state.leaderboard.filter(e => e.user_id !== userId),
        })
        removeMemberFromSupabase(groupId, userId).catch(() => {})
      },

      setGroups: (groups) => set({ groups }),

      refreshGroupsFromCloud: async () => {
        const user = get().user
        if (!user?.id) return
        const cloudGroups = await fetchUserGroupsFromSupabase(user.id)
        if (cloudGroups.length > 0) {
          set(s => ({
            groups: cloudGroups,
            activeGroupId: cloudGroups.some(g => g.id === s.activeGroupId) ? s.activeGroupId : cloudGroups[0].id
          }))
        }
      },
    }),
    {
      name: 'barely-productive-auth-session',
      partialize: (state) => ({
        isAuthenticated: state.isAuthenticated,
        user: {
          id: state.user.id,
          email: state.user.email,
          display_name: state.user.display_name,
          avatar_url: state.user.avatar_url,
        },
        activeGroupId: state.activeGroupId,
        lastReadAnnouncementCount: state.lastReadAnnouncementCount,
        lastReadAnnouncementAt: state.lastReadAnnouncementAt,
      }),
      onRehydrateStorage: () => (state) => {
        // Strip any lingering fake groups from the persisted Zustand state
        if (state && state.groups) {
          state.groups = state.groups.filter(g => !isFakeGroup(g))
          // If the active group was a fake one, clear it
          if (state.activeGroupId && state.groups.every(g => g.id !== state.activeGroupId)) {
            state.activeGroupId = state.groups[0]?.id ?? ''
          }
        }
      },
    }
  )
)
