import { NavLink } from 'react-router-dom';
import { LayoutDashboard, History, ShieldAlert, Settings, ChevronLeft, ChevronRight } from 'lucide-react';
import { StatusDot } from './StatusDot';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  wsConnected: boolean;
  telegramStatus: 'connected' | 'disconnected' | 'not-configured';
}

const navItems = [
  { to: '/', icon: LayoutDashboard, label: 'Overview' },
  { to: '/trades', icon: History, label: 'Trade History' },
  { to: '/risk', icon: ShieldAlert, label: 'Risk & Exposure' },
  { to: '/chains', icon: Settings, label: 'Chain Controls' },
];

export function Sidebar({ collapsed, onToggle, wsConnected, telegramStatus }: SidebarProps) {
  return (
    <nav
      className={`flex h-screen shrink-0 flex-col border-r border-border bg-surface-light transition-all duration-200 ${collapsed ? 'w-[56px]' : 'w-[240px]'}`}
    >
      {/* Navigation items */}
      <div className="flex-1 py-4">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            aria-label={item.label}
            title={collapsed ? item.label : undefined}
            className={({ isActive }) =>
              `flex min-h-[44px] items-center gap-3 px-4 py-3 text-sm transition-colors ${
                isActive
                  ? 'border-l-[3px] border-accent bg-surface-lighter pl-[13px] text-text'
                  : 'border-l-[3px] border-transparent pl-[13px] text-text-muted hover:bg-surface-lighter hover:text-text'
              }`
            }
          >
            <item.icon size={20} className="shrink-0" />
            {!collapsed && <span>{item.label}</span>}
          </NavLink>
        ))}
      </div>

      {/* Footer: WebSocket status + toggle */}
      <div className="border-t border-border p-3">
        <div className="mb-1 flex items-center gap-2">
          <StatusDot status={wsConnected ? 'connected' : 'reconnecting'} />
          {!collapsed && <span className="text-xs text-text-muted">{wsConnected ? 'Connected' : 'Reconnecting...'}</span>}
        </div>
        {/* Telegram status */}
        <div className="mt-1 mb-3 flex items-center gap-2">
          <StatusDot status={telegramStatus === 'connected' ? 'connected' : 'disconnected'} />
          {!collapsed && (
            <span className="text-xs text-text-muted">
              {telegramStatus === 'connected'
                ? 'Telegram: Connected'
                : telegramStatus === 'not-configured'
                  ? 'Telegram: Not configured'
                  : 'Telegram: Disconnected'}
            </span>
          )}
        </div>
        <button
          onClick={onToggle}
          className="flex w-full items-center justify-center py-1 text-text-muted transition-colors hover:text-text"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>
      </div>
    </nav>
  );
}
