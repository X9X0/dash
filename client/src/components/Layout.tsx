import { useState, useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  Calendar,
  Cpu,
  ClipboardList,
  Wrench,
  Bell,
  Users,
  LogOut,
  Menu,
  X,
  Moon,
  Sun,
  Settings,
  Monitor,
  Printer,
  ExternalLink,
  MessageSquarePlus,
  Building2,
  Globe,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './common'
import { useAuthStore } from '@/store/authStore'
import { ALL_SITES, useSiteStore } from '@/store/siteStore'
import { siteService } from '@/services/sites'
import { bambuddyService } from '@/services/bambuddy'
import { notificationService } from '@/services/notifications'
import { systemService } from '@/services/system'
import type { BamBuddyConfig } from '@/types/bambuddy'
import type { VersionInfo } from '@/types'
import { useNotificationStore } from '@/store/notificationStore'
import { useThemeStore, applyTheme } from '@/store/themeStore'

interface NavItem {
  label: string
  href: string
  icon: React.ReactNode
  roles?: string[]
}

const navItems: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: 'Calendar', href: '/calendar', icon: <Calendar className="h-5 w-5" /> },
  { label: 'Machines', href: '/machines', icon: <Cpu className="h-5 w-5" /> },
  { label: 'Jobs & Logs', href: '/logs', icon: <ClipboardList className="h-5 w-5" /> },
  { label: 'Maintenance', href: '/maintenance', icon: <Wrench className="h-5 w-5" /> },
  { label: 'Feedback', href: '/feedback', icon: <MessageSquarePlus className="h-5 w-5" /> },
  { label: 'Users', href: '/users', icon: <Users className="h-5 w-5" />, roles: ['admin'] },
  { label: 'Sites', href: '/sites', icon: <Building2 className="h-5 w-5" />, roles: ['admin'] },
  { label: 'Fleet', href: '/fleet', icon: <Globe className="h-5 w-5" />, roles: ['admin'] },
  { label: 'Machine Types', href: '/machine-types', icon: <Cpu className="h-5 w-5" />, roles: ['admin'] },
]

interface LayoutProps {
  children: React.ReactNode
}

export function Layout({ children }: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [bbConfig, setBbConfig] = useState<BamBuddyConfig | null>(null)
  const [version, setVersion] = useState<VersionInfo | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logout } = useAuthStore()
  const { unreadCount, setUnreadCount } = useNotificationStore()
  const { theme, setTheme } = useThemeStore()
  const { sites, setSites, selectedSiteId, setSelectedSiteId } = useSiteStore()

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    bambuddyService.getConfig().then(setBbConfig).catch(() => {})
    systemService.getVersion().then(setVersion).catch(() => {})
  }, [])

  // Site list for the scope selector; refreshed when the Sites page changes it.
  useEffect(() => {
    siteService.getAll().then(setSites).catch(() => {})
  }, [setSites])

  // Seed the bell badge; socket pushes keep it current from here on.
  useEffect(() => {
    notificationService.getUnreadCount().then(setUnreadCount).catch(() => {})
  }, [setUnreadCount])

  const handleLogout = () => {
    logout()
    navigate('/')
  }

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }

  const filteredNavItems = navItems.filter(
    (item) => !item.roles || (user && item.roles.includes(user.role))
  )

  return (
    <div className="min-h-screen bg-background">
      {/* Mobile header */}
      <header className="sticky top-0 z-40 flex h-14 items-center gap-4 border-b bg-background px-4 lg:hidden">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </Button>
        <span className="font-semibold">Dash</span>
      </header>

      <div className="flex">
        {/* Sidebar */}
        <aside
          className={cn(
            'fixed inset-y-0 left-0 z-30 w-64 transform border-r bg-background transition-transform duration-200 ease-in-out lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 overflow-hidden',
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          )}
        >
          <div className="flex flex-col h-full overflow-hidden">
            <div className="flex h-12 items-center border-b px-4 shrink-0">
              <Link to="/dashboard" className="flex items-center gap-2 font-semibold">
                <Cpu className="h-5 w-5 text-primary" />
                <span>Dash</span>
              </Link>
            </div>

            {sites.length > 0 && (
              <div className="px-3 pt-3 shrink-0">
                <Select value={selectedSiteId} onValueChange={setSelectedSiteId}>
                  <SelectTrigger className="h-8 text-xs" title="Scope every page to one site">
                    <Building2 className="h-3.5 w-3.5 mr-1.5 shrink-0 text-muted-foreground" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_SITES}>All sites</SelectItem>
                    {sites.map((site) => (
                      <SelectItem key={site.id} value={site.id}>
                        {site.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <nav className="flex-1 flex flex-col gap-0.5 px-3 py-2 min-h-0">
              {filteredNavItems.map((item) => (
                <Link
                  key={item.href}
                  to={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition-colors shrink-0',
                    location.pathname === item.href
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                  )}
                >
                  {item.icon}
                  {item.label}
                </Link>
              ))}
              {bbConfig?.available && bbConfig.publicUrl && (
                <a
                  href={bbConfig.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors mt-1 border-t pt-2 shrink-0"
                >
                  <Printer className="h-5 w-5" />
                  BamBuddy
                  <ExternalLink className="h-3 w-3 ml-auto opacity-50" />
                </a>
              )}
            </nav>

            <div className="shrink-0 border-t px-3 py-3">
              <div className="flex items-center gap-2 mb-2">
                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="text-sm font-medium text-primary">
                    {user?.name?.charAt(0).toUpperCase()}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate leading-tight">{user?.name}</p>
                  <p className="text-[11px] text-muted-foreground capitalize leading-tight">{user?.role}</p>
                </div>
              </div>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={toggleTheme}
                  title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative h-8 w-8"
                  onClick={() => navigate('/notifications')}
                  title="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-destructive text-[10px] font-medium text-destructive-foreground flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => navigate('/settings')}
                  title="Settings"
                >
                  <Settings className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => navigate('/')}
                  title="Kiosk Mode"
                >
                  <Monitor className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={handleLogout}
                  title="Logout"
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </div>
              {version && (
                <p
                  className="mt-2 text-[10px] text-muted-foreground truncate"
                  title={version.commitDate ? `Commit from ${new Date(version.commitDate).toLocaleString()}` : undefined}
                >
                  Dash v{version.version}
                  {version.shortCommit && <span className="font-mono"> · {version.shortCommit}</span>}
                </p>
              )}
            </div>
          </div>
        </aside>

        {/* Backdrop for mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-20 bg-black/50 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Main content */}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  )
}
