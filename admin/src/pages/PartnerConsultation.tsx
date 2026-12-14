import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Header from '../components/layout/Header';
import OwnerCall from '../components/partners/OwnerCall';
import { loadApplications } from '../lib/partnerApplications';
import { firstCallOk } from '../lib/partnerFirstCall';
import { useAuthStore } from '../store/useAuthStore';
import type { PartnerApplication } from '../types';

/* /partners/:id/consultation — the consultation on its own page: every question on one screen
   (or one by one), for the employee on the call with the owner. Same answers as the window. */
export default function PartnerConsultation() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const by = useAuthStore((s) => s.currentUser?.name ?? 'Admin');
  const may = useAuthStore((s) => s.isAdmin() || s.can('canPartnerConsult'));
  const [app, setApp] = useState<PartnerApplication | null | undefined>(undefined);

  useEffect(() => {
    loadApplications().then((l) => setApp(l.find((a) => a.id === id) ?? null)).catch(() => setApp(null));
  }, [id]);

  const back = `/partners?open=${encodeURIComponent(id)}`;
  const problem = app === null ? 'This application was not found.'
    : app && !may ? 'The consultation needs the "Consultation & documents" permission.'
    : app && !firstCallOk(app) ? 'The consultation opens after the first call gives the OK.'
    : app && ['Approved', 'Rejected', 'Withdrawn'].includes(app.status) && !app.verification ? 'This application is closed.'
    : '';

  return (
    <div>
      <Header title={app ? `Consultation — ${app.name}` : 'Consultation'} subtitle={app ? `${app.brand} ${app.model} (${app.vehicleNumber}) · ${app.id}` : undefined} />
      <Link to={back} className="inline-flex items-center gap-1.5 text-sm text-navy-500 hover:text-navy-800 mb-3"><ArrowLeft size={14} /> Back to the application</Link>
      <div className="card !p-5">
        {app === undefined ? <p className="text-sm text-navy-400">Loading…</p>
          : problem ? <p className="text-sm text-navy-600">{problem}</p>
          : <OwnerCall page app={app!} by={by} onChange={setApp} onClose={() => navigate(back)} />}
      </div>
    </div>
  );
}
