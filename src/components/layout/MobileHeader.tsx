import { NavLink } from 'react-router-dom'
import { BookOpen, Bell } from 'lucide-react'
import { Logo, Avatar } from '@/components/ui'
import { GroupSwitcher } from './GroupSwitcher'
import { useAppStore } from '@/lib/store'
import { cn } from '@/lib/utils'

export function MobileHeader() {
  const user = useAppStore(state => state.user)
  const groups = useAppStore(state => state.groups)
  const notifications = useAppStore(state => state.notifications)
  const unreadCount = notifications.filter(n => !n.read).length

  return (
    <header className="md:hidden shrink-0 bg-[#181B19]/95 backdrop-blur-md border-b border-[#262C28] pt-safe z-40">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        {/* Brand & Group Switcher */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <NavLink to="/overview" className="shrink-0">
            <Logo showText={groups.length === 0} size="sm" />
          </NavLink>
          {groups.length > 0 && (
            <div className="min-w-0 max-w-[165px] flex-1">
              <GroupSwitcher />
            </div>
          )}
        </div>

        {/* Quick-access routes not in bottom bar (Journal, Notifications, Profile) */}
        <div className="flex items-center gap-1 shrink-0">
          <NavLink
            to="/journal"
            aria-label="Journal"
            className={({ isActive }) =>
              cn(
                'w-9 h-9 rounded-lg flex items-center justify-center transition-colors',
                isActive
                  ? 'bg-[#252A27] text-[#C5F36B]'
                  : 'text-[#8B9A8E] hover:text-[#F5F5F0] active:bg-[#252A27]'
              )
            }
          >
            <BookOpen className="w-4 h-4" />
          </NavLink>

          <NavLink
            to="/notifications"
            aria-label="Notifications"
            className={({ isActive }) =>
              cn(
                'w-9 h-9 rounded-lg flex items-center justify-center relative transition-colors',
                isActive
                  ? 'bg-[#252A27] text-[#C5F36B]'
                  : 'text-[#8B9A8E] hover:text-[#F5F5F0] active:bg-[#252A27]'
              )
            }
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 bg-[#C5F36B] text-[#101211] text-[9px] font-bold rounded-full flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </NavLink>

          <NavLink
            to="/profile"
            aria-label="Profile"
            className={({ isActive }) =>
              cn(
                'p-0.5 rounded-full transition-all ml-0.5',
                isActive ? 'ring-2 ring-[#C5F36B]' : 'ring-1 ring-[#2E3530]'
              )
            }
          >
            <Avatar src={user.avatar_url} name={user.display_name || 'User'} size="sm" className="w-7 h-7" />
          </NavLink>
        </div>
      </div>
    </header>
  )
}
