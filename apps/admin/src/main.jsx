import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/auth.css';
import './styles/ticket-auth.css';
import './styles/shell.css';
import './styles/staff-notifications.css';
import './styles/dashboard.css';
import './styles/overview.css';
import './styles/audit-logs.css';
import './styles/management.css';
import './styles/pages.css';
import './styles/recipes-page.css';
import './styles/ingredients-page.css';
import './styles/substitutions-page.css';
import './styles/swap-page.css';
import './styles/users-page.css';
import './styles/staff-page.css';
import './styles/picker.css';
import './styles/density.css';
import './styles/ai-usage.css';
import './styles/account.css';
import './styles/consistency.css';
import './styles/consistency-forms.css';
import WeCookedAdmin from './App.jsx';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <WeCookedAdmin />
  </React.StrictMode>
);
