import { Link } from 'react-router-dom';
import { ChevronRight, SlidersHorizontal, Users, WalletCards } from 'lucide-react';

export function Settings() {
  return <main className="dashboard settings-page">
    <div className="page-heading"><div><h1>Settings<span className="wave">.</span></h1></div></div>
    <nav className="settings-list" aria-label="Settings">
      <Link to="/settings/budget" className="settings-entry">
        <span className="settings-entry-icon"><SlidersHorizontal size={22}/></span>
        <span className="settings-entry-copy"><strong>Salary & budgets</strong><span>Manage your salary, categories and allocations</span></span>
        <ChevronRight className="settings-entry-chevron" size={20} aria-hidden="true"/>
      </Link>
      <Link to="/settings/debts" className="settings-entry">
        <span className="settings-entry-icon"><Users size={22}/></span>
        <span className="settings-entry-copy"><strong>Add debt</strong><span>Track people who owe you and manage their debts</span></span>
        <ChevronRight className="settings-entry-chevron" size={20} aria-hidden="true"/>
      </Link>
      <Link to="/settings/add-money" className="settings-entry">
        <span className="settings-entry-icon"><WalletCards size={22}/></span>
        <span className="settings-entry-copy"><strong>Add money</strong><span>Add extra money to a category budget</span></span>
        <ChevronRight className="settings-entry-chevron" size={20} aria-hidden="true"/>
      </Link>
    </nav>
  </main>;
}
