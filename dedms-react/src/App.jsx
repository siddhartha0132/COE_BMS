import { lazy } from 'react';
import { Navigate, Outlet, Route, RouterProvider, createHashRouter, createRoutesFromElements, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from './store/session';
import { ToastProvider } from './components/Toasts';
import Layout from './components/Layout';
import Login from './pages/Login';
import { Empty } from './components/ui';

// Each page is loaded when it is first opened.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Search = lazy(() => import('./pages/Search'));
const Assistant = lazy(() => import('./pages/Assistant'));
const DocumentView = lazy(() => import('./pages/DocumentView'));
const StudentFile = lazy(() => import('./pages/StudentFile'));
const Upload = lazy(() => import('./pages/Upload'));
const Approvals = lazy(() => import('./pages/Approvals'));
const Reports = lazy(() => import('./pages/Reports'));
const Masters = lazy(() => import('./pages/Masters'));
const Users = lazy(() => import('./pages/Users'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const Settings = lazy(() => import('./pages/Settings'));

/** In place of a page that failed. Most often the portal was updated, and the files this tab still asks for are gone. */
function PageFailed() {
  return (
    <div className="card">
      <Empty title="This page could not be opened">
        <p>The portal may have been updated since you opened it, or the connection was lost.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Load the portal again</button>
      </Empty>
    </div>
  );
}

// Sends signed-out visitors, and people who must still replace a temporary password, to the sign-in page.
function RequireAuth({ children }) {
  const { signedIn, left } = useSession();
  const at = useLocation();                            // where to go once signed in, but not for the next person on this computer
  return signedIn ? children : <Navigate to="/login" replace state={left ? null : { at }} />;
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

const router = createHashRouter(createRoutesFromElements(
  <Route element={<ToastProvider><SessionProvider><Outlet /></SessionProvider></ToastProvider>}>
    <Route path="/login" element={<Login />} />
    <Route element={<RequireAuth><Layout /></RequireAuth>}>
      <Route errorElement={<PageFailed />}>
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
    </Route>
  </Route>,
));

export default function App() {
  return <RouterProvider router={router} />;
}
