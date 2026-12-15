import Navbar from "./Navbar";
import { useAuth } from "../lib/auth";

function RoleDashboardLayout({
  title,
  subtitle,
  tabs,
  activeTab,
  onSelectTab,
  cartCount = 0,
  children,
}) {
  const { user } = useAuth();

  return (
    <div className="home-page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content dashboard-content">
        <header className="dashboard-header">
          <div>
            <h1 className="dashboard-title">{title}</h1>
            <p className="dashboard-subtitle">{subtitle}</p>
          </div>
          {user?.email ? (
            <span className="dashboard-operator-meta">{user.email}</span>
          ) : null}
        </header>

        <div className="manager-tabs" role="tablist" aria-label={title}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`manager-tab-btn${isActive ? " is-active" : ""}`}
                onClick={() => onSelectTab(tab.id)}
              >
                {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden="true" /> : null}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <section className="manager-tab-panel" role="tabpanel">
          {children}
        </section>
      </main>
    </div>
  );
}

export default RoleDashboardLayout;
