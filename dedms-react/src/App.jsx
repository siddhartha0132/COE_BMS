import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider, useSession } from './store/session';
import { ToastProvider } from './components/Toasts';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Search from './pages/Search';
import Assistant from './pages/Assistant';
import DocumentView from './pages/DocumentView';
import StudentFile from './pages/StudentFile';
import Upload from './pages/Upload';
import Approvals from './pages/Approvals';
import Reports from './pages/Reports';
import Masters from './pages/Masters';
import Users from './pages/Users';
import AuditLog from './pages/AuditLog';
import Settings from './pages/Settings';

// Sends signed-out visitors, and people who must still replace a temporary password, to the sign-in page.
function RequireAuth({ children }) {
  const { signedIn } = useSession();
  return signedIn ? children : <Navigate to="/login" replace />;
}

// Shows a page only if the current role holds the permission; otherwise goes to that role's first page.
function Guard({ perm, children }) {
  const { can, home } = useSession();
  return can(perm) ? children : <Navigate to={home} replace />;
}

function Home() {
  const { home } = useSession();
  return <Navigate to={home} replace />;
}

export default function App() {
  return (
    <HashRouter>
      <ToastProvider>
        <SessionProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<RequireAuth><Layout /></RequireAuth>}>
              <Route index element={<Home />} />
              <Route path="dashboard" element={<Guard perm="reports"><Dashboard /></Guard>} />
              <Route path="search" element={<Guard perm="search"><Search /></Guard>} />
              <Route path="assistant" element={<Guard perm="search"><Assistant /></Guard>} />
              <Route path="doc/:id" element={<Guard perm="search"><DocumentView /></Guard>} />
              <Route path="student/:usn" element={<Guard perm="search"><StudentFile /></Guard>} />
              <Route path="upload" element={<Guard perm="upload"><Upload /></Guard>} />
              <Route path="approvals" element={<Guard perm="approve"><Approvals /></Guard>} />
              <Route path="reports" element={<Guard perm="reports"><Reports /></Guard>} />
              <Route path="masters" element={<Guard perm="masters"><Masters /></Guard>} />
              <Route path="users" element={<Guard perm="users"><Users /></Guard>} />
              <Route path="audit" element={<Guard perm="audit"><AuditLog /></Guard>} />
              <Route path="settings" element={<Guard perm="storage"><Settings /></Guard>} />
              <Route path="*" element={<Home />} />
            </Route>
          </Routes>
        </SessionProvider>
      </ToastProvider>
    </HashRouter>
  );
}
