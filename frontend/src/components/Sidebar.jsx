import {
  ChevronLeft,
  ChevronRight,
  Files,
  LayoutDashboard,
  MessageSquareText,
  Moon,
  Sun,
} from "lucide-react";

const navigation = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "workspace", label: "Analyst Workspace", icon: MessageSquareText },
  { id: "policies", label: "Policy Hub", icon: Files },
];

export default function Sidebar({
  activePage,
  collapsed,
  light,
  onNavigate,
  onToggleCollapsed,
  onToggleTheme,
}) {
  return (
    <aside className={`sidebar ${collapsed ? "sidebar-collapsed" : ""}`}>
      <div className="sidebar-brand">
        <div className="brand-monogram">
          <img src="/finpulse-logo.webp" alt="FinPulse logo" />
        </div>
        {!collapsed && <span className="brand-wordmark">FinPulse</span>}
        <button
          className="sidebar-collapse icon-button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <nav className="sidebar-navigation" aria-label="Main navigation">
        <p className="sidebar-section-label">{!collapsed && "WORKSPACE"}</p>
        {navigation.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`nav-item ${activePage === id ? "nav-item-active" : ""}`}
            onClick={() => onNavigate(id)}
            title={collapsed ? label : undefined}
            aria-current={activePage === id ? "page" : undefined}
          >
            <Icon size={17} strokeWidth={1.8} />
            {!collapsed && <span>{label}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <button className="nav-item sidebar-theme" onClick={onToggleTheme} title={light ? "Switch to dark mode" : "Switch to light mode"}>
          {light ? <Moon size={17} /> : <Sun size={17} />}
          {!collapsed && <span>{light ? "Dark appearance" : "Light appearance"}</span>}
        </button>
        {!collapsed && (
          <div className="sidebar-footer">
            <span className="status-dot" />
            <span>Secure financial workspace</span>
          </div>
        )}
      </div>
    </aside>
  );
}
