import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import TodayReportPage from './pages/TodayReportPage';
import ResidentDashboard from './pages/ResidentDashboard';
import RequireAuth from './components/common/RequireAuth';
import NoticeHost from './components/common/NoticeHost';
import PageSwitchOverlay from './components/common/PageSwitchOverlay';
import './stores/useThemeStore';

export default function App() {
  return (
    <>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/today" element={<TodayReportPage />} />
            <Route path="/resident" element={<ResidentDashboard key="dashboard" />} />
            <Route path="/resident/tasks" element={<ResidentDashboard key="tasks" view="tasks" />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <PageSwitchOverlay />
      </BrowserRouter>
      <NoticeHost />
    </>
  );
}
